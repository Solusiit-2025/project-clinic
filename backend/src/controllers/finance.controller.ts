import { Request, Response } from 'express'
import { prisma } from '../lib/prisma'
import { getPaginationOptions, PaginatedResult } from '../utils/pagination'
import { parseLocalDate } from '../utils/date'
import { roundCurrency } from '../utils/currency'
import { assertSufficientCashBalance, InsufficientBalanceError } from '../utils/cashBalanceGuard'

/**
 * Get all invoices with filtering (Paginated)
 */
export const getInvoices = async (req: Request, res: Response) => {
  try {
    const { status, search, startDate, endDate, page: pageParam } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const where: any = {
      ...(!isAdminView ? { clinicId: currentClinicId } : {}),
      ...(status ? { status: String(status) } : {}),
      ...(search ? {
        OR: [
          { invoiceNo: { contains: String(search), mode: 'insensitive' } },
          { patient: { name: { contains: String(search), mode: 'insensitive' } } },
          { patient: { medicalRecordNo: { contains: String(search), mode: 'insensitive' } } },
        ]
      } : {}),
      ...(startDate || endDate ? {
        invoiceDate: {
          ...(startDate ? { gte: parseLocalDate(String(startDate)) } : {}),
          ...(endDate ? { lte: parseLocalDate(String(endDate), true) } : {}),
        }
      } : {}),
    }

    const [total, invoices] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({
        where,
        include: {
          patient: { select: { id: true, name: true, medicalRecordNo: true, phone: true, corporatePartnerId: true } },
          registration: {
            include: {
              queueNumbers: {
                select: { status: true, queueDate: true },
                orderBy: { createdAt: 'desc' },
                take: 1
              }
            }
          },
          bank: true,
          items: { include: { service: true } },
          payments: true
        },
        orderBy: { createdAt: 'desc' },
        skip: pageParam ? skip : undefined,
        take: pageParam ? take : undefined,
      })
    ])

    if (pageParam) {
      const result: PaginatedResult<any> = {
        data: invoices,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit)
        }
      }
      return res.json(result)
    }

    res.json(invoices)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Process payment for an invoice
 */
export const processPayment = async (req: Request, res: Response) => {
  try {
    const { invoiceId, amount, paymentMethod, notes, transactionRef, bankId, discount, discountType, corporateCoverageAmount } = req.body
    const currentClinicIdContext = (req as any).clinicId
    const amountToPay = parseFloat(amount) || 0
    const corpCoverage = corporateCoverageAmount ? parseFloat(corporateCoverageAmount) : 0

    if (!invoiceId || (!paymentMethod && corpCoverage <= 0)) {
      return res.status(400).json({ message: 'Data pembayaran tidak lengkap' })
    }

    const discountValue = discount ? parseFloat(discount) : 0

    if (amountToPay <= 0 && discountValue <= 0 && corpCoverage <= 0) {
      return res.status(400).json({ message: 'Jumlah pembayaran, diskon, atau plafon perusahaan harus lebih dari 0' })
    }

    // --- ATOMIC TRANSACTION ---
    const result = await prisma.$transaction(async (tx) => {
      // 1. Fetch Invoice (with payments) inside transaction
      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: { payments: true }
      })

      if (!invoice) throw new Error('Invoice tidak ditemukan')
      if (invoice.status === 'cancelled') throw new Error('Invoice sudah dibatalkan')

      // Guard: block if already fully paid
      if (invoice.status === 'paid') {
        throw new Error('Invoice ini sudah LUNAS. Tidak dapat memproses pembayaran tambahan.')
      }

      // --- NEW: Apply Discount to Invoice ---
      let currentTotal = invoice.total
      let updatedDiscount = invoice.discount || 0
      if (discountValue !== 0) {
        updatedDiscount += discountValue
        currentTotal = Math.max(0, invoice.subtotal - updatedDiscount + (invoice.tax || 0))
      }

      // 2. IDEMPOTENCY: prevent double clicks via transactionRef
      if (transactionRef) {
        const existingByRef = await tx.payment.findFirst({
          where: { transactionRef, invoiceId }
        })
        if (existingByRef) return { alreadyProcessed: true, data: existingByRef }
      }

      // 3. Balance Validation
      const freshPayments = await tx.payment.findMany({ where: { invoiceId } })
      const totalPaidSoFar = freshPayments.reduce((sum, p) => sum + p.amount, 0)

      // Calculate split billing values
      const currentCorporateCoverage = (invoice.corporateCoverageAmount || 0) + corpCoverage
      const totalCovered = totalPaidSoFar + currentCorporateCoverage
      const remainingBalance = currentTotal - totalCovered

      if (remainingBalance <= -0.01) {
        throw new Error('Invoice ini sudah LUNAS berdasarkan riwayat pembayaran & plafon.')
      }
      if (amountToPay > remainingBalance + 0.01) {
        throw new Error(`Kelebihan Bayar: Jumlah bayar (Rp ${amountToPay.toLocaleString('id-ID')}) melebihi sisa tagihan (Rp ${remainingBalance.toFixed(0)})`)
      }

      const targetClinicId = invoice.clinicId || currentClinicIdContext
      if (!targetClinicId) throw new Error('Klinik tidak teridentifikasi.')

      // 4. Resolve COA accounts from System Accounts (configured in /master/system-accounts)
      const sysAccountKeys = ['CASH_ACCOUNT', 'BANK_ACCOUNT', 'ACCOUNTS_RECEIVABLE']
      const sysAccounts = await tx.systemAccount.findMany({
        where: { key: { in: sysAccountKeys }, OR: [{ clinicId: targetClinicId }, { clinicId: null }] },
        include: { coa: true },
        orderBy: { clinicId: 'desc' } // clinic-specific takes priority over global
      })
      const getSysAccount = (key: string) => sysAccounts.find(s => s.key === key)

      let debitCoaId: string | undefined
      if (amountToPay > 0) {
        if (paymentMethod === 'cash') {
          // Cash: check System Accounts, then fallback to automatic clinic-code mapping
          debitCoaId = getSysAccount('CASH_ACCOUNT')?.coaId
          if (!debitCoaId) {
            const clinic = await tx.clinic.findUnique({ where: { id: targetClinicId } })
            if (clinic?.code) {
              const pettyCashCode = `1-1101-${clinic.code}`
              const specificCoa = await tx.chartOfAccount.findFirst({ where: { code: pettyCashCode } })
              debitCoaId = specificCoa?.id
            }
          }
          if (!debitCoaId) {
            debitCoaId = (await tx.chartOfAccount.findFirst({ where: { code: '1-1101' } }))?.id
          }
          if (!debitCoaId) throw new Error('Akun Kas (Petty Cash) tidak ditemukan. Mohon petakan CASH_ACCOUNT di System Accounts atau buat akun 1-1101.')
        } else {
          // Transfer: prefer bank attached to invoice, fallback to BANK_ACCOUNT system account
          const finalBankId = bankId || (invoice as any).bankId
          if (finalBankId) {
            const bank = await tx.bank.findUnique({ where: { id: finalBankId } })
            debitCoaId = bank?.coaId
          }
          if (!debitCoaId) {
            // Fallback: use BANK_ACCOUNT system account
            debitCoaId = getSysAccount('BANK_ACCOUNT')?.coaId
          }
          if (!debitCoaId) throw new Error('Akun Bank belum dikonfigurasi. Pilih bank di invoice atau petakan BANK_ACCOUNT di System Accounts.')
        }
      }

      // Resolve AR (Piutang) COA: prefer ACCOUNTS_RECEIVABLE system account, fallback to code 1-1201
      const arSysAccount = getSysAccount('ACCOUNTS_RECEIVABLE')
      const specificArAccount = arSysAccount
        ? arSysAccount.coa
        : await tx.chartOfAccount.findFirst({
          where: { code: '1-1201', OR: [{ clinicId: targetClinicId }, { clinicId: null }] }
        })
      if (!specificArAccount) throw new Error('Akun Piutang (ACCOUNTS_RECEIVABLE) belum dipetakan di System Accounts.')

      // 5. Create Payment record (only if amount > 0)
      let payment = null
      if (amountToPay > 0) {
        const count = await tx.payment.count()
        const paymentNo = `PAY-${Math.floor(Math.random() * 1000000).toString().padStart(6, '0')}-${(count + 1).toString().padStart(3, '0')}`

        payment = await tx.payment.create({
          data: {
            paymentNo,
            invoiceId,
            amount: amountToPay,
            paymentMethod,
            transactionRef,
            bankId: paymentMethod === 'transfer' || paymentMethod === 'card' ? bankId : null,
            notes,
            paymentDate: new Date()
          }
        })
      }

      // 6. Create GL Journal — DEFERRED to postInvoice() per centralized posting workflow
      //    Payments no longer affect the GL immediately. Clicking 'Post' will trigger synchronization.

      // 7. Update Invoice totals
      const allPaymentsAfter = await tx.payment.findMany({ where: { invoiceId } })
      const updatedTotalPaid = allPaymentsAfter.reduce((sum, p) => sum + p.amount, 0)
      const updatedPersonalAmount = (invoice.personalAmount || 0) + amountToPay

      let newStatus = 'partial'
      const totalCoveredFinal = updatedTotalPaid + currentCorporateCoverage
      if (totalCoveredFinal >= currentTotal - 0.01) {
        if (currentCorporateCoverage > 0) {
          newStatus = 'pending_corporate'
        } else {
          newStatus = 'paid'
        }
      }

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          amountPaid: updatedTotalPaid,
          status: newStatus,
          discount: updatedDiscount,
          total: currentTotal,
          corporateCoverageAmount: currentCorporateCoverage,
          personalAmount: updatedPersonalAmount
        },
        include: {
          items: { include: { service: true } },
          patient: { select: { id: true, name: true, medicalRecordNo: true } }
        }
      })

      // 8. UPDATE WORK ORDERS (SPK) STATUS if DP is received
      if (updatedInvoice.treatmentPlanId && (newStatus === 'partial' || newStatus === 'paid' || newStatus === 'pending_corporate')) {
        await tx.dentalLabWorkOrder.updateMany({
          where: {
            treatmentPlanId: updatedInvoice.treatmentPlanId,
            status: { in: ['PENDING_DP', 'DRAFT'] }
          },
          data: {
            status: 'SENT_TO_LAB',
            sentDate: new Date()
          }
        })
      }

      // 9. AUTOMATIC DP RELEASE
      // Jika invoice yang dibayar BUKAN DP (Pelunasan), maka rilis semua DP yang ditahan untuk Treatment Plan ini
      if (updatedInvoice.treatmentPlanId && updatedInvoice.isLabDeposit === false && (newStatus === 'partial' || newStatus === 'paid' || newStatus === 'pending_corporate')) {
        const { getJakartaDateString } = require('../utils/date')
        const today = new Date(`${getJakartaDateString()}T00:00:00+07:00`)
        await tx.invoice.updateMany({
          where: {
            treatmentPlanId: updatedInvoice.treatmentPlanId,
            isLabDeposit: true
          },
          data: {
            isLabDeposit: false,
            depositReleasedAt: today
          }
        })
      }

      return { payment, invoice: updatedInvoice }
    }, {
      timeout: 30000
    })

    if ((result as any).alreadyProcessed) return res.json((result as any).data)
    res.status(201).json(result)
  } catch (e: any) {
    res.status(400).json({ message: e.message || 'Gagal memproses pembayaran' })
  }
}

/**
 * Post an invoice to the General Ledger
 */
export const postInvoice = async (req: Request, res: Response) => {
  try {
    const { invoiceId } = req.body
    const currentClinicId = (req as any).clinicId

    if (!invoiceId) return res.status(400).json({ message: 'Invoice ID is required' })

    const result = await prisma.$transaction(async (tx) => {
      // 1. Fetch Fresh State
      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: {
          items: {
            include: {
              service: {
                include: {
                  coa: true,
                  serviceCategory: true
                }
              }
            }
          },
          registration: true,
          patient: {
            include: {
              medicalRecords: {
                orderBy: { recordDate: 'desc' },
                take: 1
              }
            }
          },
          payments: true,
          bank: true
        }
      })

      if (!invoice) throw new Error('Invoice tidak ditemukan')

      // 2. VALIDATION: Check if at least one payment exists or it is fully covered by corporate
      if (invoice.amountPaid <= 0 && (invoice.corporateCoverageAmount || 0) <= 0 && invoice.total > 0) {
        throw new Error('Invoice belum dibayar. Mohon lakukan pembayaran atau tentukan plafon perusahaan terlebih dahulu sebelum posting ke Buku Besar.')
      }

      if (invoice.isLabDeposit) {
        throw new Error('Invoice merupakan Titipan DP Lab Eksternal dan tidak dapat di-posting ke Buku Besar sebelum dilakukan pelunasan akhir.')
      }

      const commissionRecords: any[] = []

      const targetClinicId = invoice.clinicId || currentClinicId
      if (!targetClinicId) throw new Error('Klinik tidak teridentifikasi.')

      // 3. Resolve System Accounts & COAs
      const sysAccountKeys = ['CASH_ACCOUNT', 'BANK_ACCOUNT', 'ACCOUNTS_RECEIVABLE', 'SALES_REVENUE', 'SERVICE_REVENUE', 'SALES_DISCOUNT', 'LAB_REVENUE', 'DOCTOR_FEE_PAYABLE', 'DOCTOR_FEE_EXPENSE']
      const sysAccounts = await tx.systemAccount.findMany({
        where: { key: { in: sysAccountKeys }, OR: [{ clinicId: targetClinicId }, { clinicId: null }] },
        include: { coa: true },
        orderBy: { clinicId: 'desc' }
      })

      // Helper to find specific COA by suffix (e.g. 4-1101-K001)
      const resolveSpecificCoa = async (coa: any, clinicId: string) => {
        if (!coa || !clinicId) return coa
        const clinic = await tx.clinic.findUnique({ where: { id: clinicId }, select: { code: true } })
        if (!clinic?.code) return coa

        const baseCode = coa.code.split('-').length > 2
          ? coa.code.split('-').slice(0, 2).join('-')
          : coa.code

        const specificCode = `${baseCode}-${clinic.code}`
        const specificCoa = await tx.chartOfAccount.findFirst({
          where: { code: specificCode, OR: [{ clinicId }, { clinicId: null }] }
        })
        return specificCoa || coa
      }

      const getSysAcc = async (key: string) => {
        const sys = sysAccounts.find(s => s.key === key)
        if (!sys?.coa) return null
        return await resolveSpecificCoa(sys.coa, targetClinicId)
      }

      const getCoaByCode = async (code: string) => {
        let coa = await tx.chartOfAccount.findFirst({
          where: { code, OR: [{ clinicId: targetClinicId }, { clinicId: null }] }
        })
        if (!coa) {
          coa = await tx.chartOfAccount.findFirst({
            where: { code: { startsWith: code }, OR: [{ clinicId: targetClinicId }, { clinicId: null }] }
          })
        }
        return await resolveSpecificCoa(coa, targetClinicId)
      }

      // --- SECTION A: ACCRUAL JOURNAL (REVENUE) ---
      const existingMainJournal = await tx.journalEntry.findFirst({
        where: { referenceNo: invoice.invoiceNo, entryType: 'SYSTEM' }
      })

      if (!existingMainJournal) {
        const revenueMap = new Map<string, { amount: number; coaName: string }>()

        // [OPSI B - FULL PENDAPATAN KLINIK]
        // Fee Jasa Pemeriksaan CONS-DOC sudah dialihkan ke pendapatan klinik secara penuh.
        // AUTO_CONSULTATION commission tidak dibuat lagi di medicalRecord.controller.ts.
        // Hasilnya: preCalculatedFees = 0, doctorFee pada CONS-DOC = 0,
        // sehingga tidak ada entry GL DOCTOR_FEE_EXPENSE / DOCTOR_FEE_PAYABLE untuk Jasa Pemeriksaan.
        // Commission tipe INVOICE (dari tindakan medis non-CONS-DOC) tetap berjalan normal.
        const existingCommissions = await (tx as any).doctorCommission.findMany({
          where: { invoiceId: invoice.id, type: { not: 'AUTO_CONSULTATION' } }
        })
        const preCalculatedFees = existingCommissions.reduce((sum: number, c: any) => sum + Number(c.amount || 0), 0)

        let totalDoctorFees = preCalculatedFees
        let totalDoctorSubsidies = 0

        for (const item of invoice.items) {
          // --- PROFESSIONAL MAPPING LOGIC (Tiered) ---
          const serviceData = item.service as any
          const sName = (serviceData?.serviceName || '').trim().toLowerCase()
          const cName = (serviceData?.serviceCategory?.categoryName || '').trim().toLowerCase()
          const sCode = (serviceData?.serviceCode || '').trim().toUpperCase()

          let targetCoa: any = null

          // 1. Priority 1: Direct Service Mapping (Specific override)
          if (item.service?.coaId) {
            targetCoa = await resolveSpecificCoa(item.service.coa, targetClinicId)
          }

          // 2. Priority 2: System Account Category mapping (Logic-driven)
          if (!targetCoa) {
            if (cName.includes('obat') || cName.includes('farmasi') || sName.includes('obat')) {
              targetCoa = await getSysAcc('SALES_REVENUE') || await getCoaByCode('4-1301')
            } else if (cName.includes('lab') || sName.includes('lab') || sName.includes('diagnostik')) {
              targetCoa = await getSysAcc('LAB_REVENUE') || await getCoaByCode('4-1401')
            } else if (cName.includes('tindakan') || sName.includes('konsul') || sName.includes('admin')) {
              targetCoa = await getSysAcc('SERVICE_REVENUE')
            }
          }

          // 3. Priority 3: Legacy Keyword Search (Dynamic Fallback)
          if (!targetCoa) {
            if (sName.includes('obat')) {
              targetCoa = await getSysAcc('SALES_REVENUE') || await getCoaByCode('4-1301')
            } else if (sName.includes('pendaftaran') || sName.includes('admin') || sName.includes('kartu')) {
              targetCoa = await getCoaByCode('4-1501')
            } else if (sName.includes('lab') || sName.includes('diagnostik')) {
              targetCoa = await getSysAcc('LAB_REVENUE') || await getCoaByCode('4-1401')
            } else if (sName.includes('tindakan')) {
              targetCoa = await getCoaByCode('4-1201')
            }
          }

          // 4. Ultimate Fallback: Default Service Revenue
          if (!targetCoa) {
            targetCoa = await getSysAcc('SERVICE_REVENUE') || await getCoaByCode('4-1101')
          }

          if (!targetCoa) throw new Error(`Akun Pendapatan tidak ditemukan untuk item: ${item.description}`)

          const totalItemSubtotal = item.subtotal || 0

          // Specific logic: Medicine/Pharmacy items NEVER generate doctor fees/commissions
          const isPharmacyItem = cName.includes('obat') || cName.includes('farmasi') || sName.includes('obat')
          const doctorFeePerUnit = isPharmacyItem ? 0 : ((serviceData?.doctorFee as number) || 0)

          const totalDoctorFee = doctorFeePerUnit * item.quantity

          // PRO ACCOUNTING: Record full revenue (Gross) and full expense (Commission)
          const current = revenueMap.get(targetCoa.id) || { amount: 0, coaName: targetCoa.name }
          revenueMap.set(targetCoa.id, { amount: current.amount + totalItemSubtotal, coaName: current.coaName })

          if (totalDoctorFee > 0) {
            totalDoctorFees += totalDoctorFee

            // Track for centralized report (skip auto-consultation items to prevent duplicates)
            const isConsultation = sCode === 'CONS-DOC' || sName.includes('pemeriksaan') || sName.includes('konsultasi')
            const isLab = sName.includes('laboratorium') || cName.includes('lab')
            if (!(isConsultation && !isLab)) {
              commissionRecords.push({
                doctorId: invoice.registration?.doctorId || invoice.patient.medicalRecords[0]?.doctorId, // Fallback
                clinicId: targetClinicId,
                invoiceId: invoice.id,
                description: item.description,
                amount: totalDoctorFee,
                type: 'INVOICE',
                sourceId: item.id,
                date: invoice.invoiceDate
              })
            }
          }
        }

        const arAccount = await getSysAcc('ACCOUNTS_RECEIVABLE') || await getCoaByCode('1-1201')
        const arB2bAccount = await getSysAcc('ACCOUNTS_RECEIVABLE_B2B') || await getCoaByCode('1-1202')
        if (!arAccount) throw new Error('Akun Piutang (ACCOUNTS_RECEIVABLE) tidak tersedia.')

        const discountAccount = await getSysAcc('SALES_DISCOUNT') || await getCoaByCode('4-1199')
        const otherRevenueAccount = await getSysAcc('OTHER_REVENUE') || await getCoaByCode('8-1201') || await getCoaByCode('8-1100') || discountAccount

        const doctorPayableAccount = await getSysAcc('DOCTOR_FEE_PAYABLE') || await getCoaByCode('2-1102')

        // OPSI C: Resolusi Akun Bagian Jasa Dokter (Contra-Revenue)
        let doctorShareAccount = await getSysAcc('DOCTOR_FEE_EXPENSE')
        if (!doctorShareAccount) {
          doctorShareAccount = await getCoaByCode('4-0101')
        }
        if (!doctorShareAccount) {
          doctorShareAccount = await getCoaByCode('6-1102')
        }

        const isContraRevenue = doctorShareAccount?.code?.startsWith('4-0') || false
        const doctorFeeDesc = isContraRevenue
          ? 'Bagian Jasa Dokter (Profit Sharing)'
          : 'Beban Jasa Medik Dokter'

        const totalGrossRevenue = roundCurrency(
          Array.from(revenueMap.values()).reduce((sum, d) => sum + d.amount, 0)
        )
        const defaultRevCoa = await getSysAcc('SERVICE_REVENUE') || await getCoaByCode('4-1101')
        if (totalGrossRevenue === 0 && (invoice.subtotal || 0) > 0 && defaultRevCoa) {
          revenueMap.set(defaultRevCoa.id, {
            amount: roundCurrency(invoice.subtotal),
            coaName: defaultRevCoa.name,
          })
        }

        const effectiveGrossRevenue = roundCurrency(
          Array.from(revenueMap.values()).reduce((sum, d) => sum + d.amount, 0)
        )
        const discountVal = roundCurrency(invoice.discount || 0)
        const netReceivable = roundCurrency(effectiveGrossRevenue - discountVal)
        const b2bAmount = roundCurrency(
          Math.min(Math.max(0, netReceivable), Math.max(0, invoice.corporateCoverageAmount || 0))
        )
        const personalAmount = roundCurrency(Math.max(0, netReceivable - b2bAmount))
        const roundedDoctorFees = roundCurrency(totalDoctorFees)
        const canPostDoctorFee = Boolean(
          roundedDoctorFees > 0 && doctorShareAccount?.id && doctorPayableAccount?.id
        )

        const journalDetails = [
          ...(b2bAmount > 0 ? [
            { coaId: arB2bAccount?.id || arAccount.id, debit: b2bAmount, credit: 0, description: `Piutang Corporate B2B - Inv ${invoice.invoiceNo}` }
          ] : []),
          ...(personalAmount > 0 ? [
            { coaId: arAccount.id, debit: personalAmount, credit: 0, description: `Piutang Pasien Umum - Inv ${invoice.invoiceNo}` }
          ] : []),
          ...(discountVal > 0 ? [
            { coaId: discountAccount?.id || arAccount.id, debit: discountVal, credit: 0, description: `Potongan Harga - Inv ${invoice.invoiceNo}` }
          ] : []),
          ...(discountVal < 0 ? [
            { coaId: otherRevenueAccount?.id || arAccount.id, debit: 0, credit: Math.abs(discountVal), description: `Pembulatan (Pendapatan Lain) - Inv ${invoice.invoiceNo}` }
          ] : []),
          ...Array.from(revenueMap.entries()).map(([coaId, data]) => ({
            coaId, debit: 0, credit: roundCurrency(data.amount), description: `Pendapatan ${data.coaName} - Inv ${invoice.invoiceNo}`
          })),
          ...(canPostDoctorFee ? [
            {
              coaId: doctorShareAccount!.id,
              debit: roundedDoctorFees,
              credit: 0,
              description: `${doctorFeeDesc} - Inv ${invoice.invoiceNo}`
            },
            {
              coaId: doctorPayableAccount!.id,
              debit: 0,
              credit: roundedDoctorFees,
              description: `Hutang Jasa Medik Dokter - Inv ${invoice.invoiceNo}`
            }
          ] : [])
        ].filter(d => d.coaId !== '')

        await tx.journalEntry.create({
          data: {
            date: invoice.invoiceDate,
            description: `Pengakuan Piutang & Pendapatan - Inv #${invoice.invoiceNo}`,
            referenceNo: invoice.invoiceNo,
            entryType: 'SYSTEM',
            clinicId: targetClinicId,
            details: {
              create: journalDetails
            }
          }
        })
      }

      // --- SECTION B: PAYMENT JOURNALS (CASH/BANK) ---
      const payments = await tx.payment.findMany({ where: { invoiceId } })
      const arAccountForPay = await getSysAcc('ACCOUNTS_RECEIVABLE') || await getCoaByCode('1-1201')

      let paymentSyncCount = 0
      for (const pay of payments) {
        const existingPayJournal = await tx.journalEntry.findFirst({
          where: { referenceNo: pay.paymentNo, entryType: 'SYSTEM' }
        })
        if (existingPayJournal) continue

        // Resolve Bank/Cash Coa for this payment
        let debitCoaId: string | null = null
        const normalizedMethod = (pay.paymentMethod || '').toUpperCase()

        if (normalizedMethod === 'CASH') {
          const cashAcc = await getSysAcc('CASH_ACCOUNT')

          // Priority 1: Check System Accounts (CASH_ACCOUNT) for this clinic
          debitCoaId = cashAcc?.coaId || null

          // Priority 2: Automatic mapping based on Clinic Code (Petty Cash)
          if (!debitCoaId) {
            const clinic = await tx.clinic.findUnique({ where: { id: targetClinicId } })
            if (clinic?.code) {
              const pettyCashCode = `1-1101-${clinic.code}`
              const specificCoa = await tx.chartOfAccount.findFirst({
                where: { code: pettyCashCode }
              })
              debitCoaId = specificCoa?.id || null
            }
          }

          // Priority 3: Fallback to global Petty Cash (1-1101)
          if (!debitCoaId) {
            debitCoaId = (await tx.chartOfAccount.findFirst({
              where: { code: '1-1101' }
            }))?.id || null
          }
        } else {
          const bankAcc = await getSysAcc('BANK_ACCOUNT')
          // Priority 1: Use bank from the payment itself (NEW: More accurate for individual transfers)
          // Priority 2: Fallback to bank from invoice bankId
          // Priority 3: Fallback to System Account
          const finalBankIdForPay = (pay as any).bankId || (invoice as any).bankId

          if (finalBankIdForPay) {
            const bank = await tx.bank.findUnique({ where: { id: finalBankIdForPay } })
            debitCoaId = bank?.coaId || null
          }

          if (!debitCoaId) {
            debitCoaId = bankAcc?.coaId || (await tx.chartOfAccount.findFirst({ where: { code: '1-1102' } }))?.id || null
          }
        }

        if (!debitCoaId) throw new Error(`Akun Kas/Bank untuk pembayaran ${pay.paymentNo} tidak ditemukan.`)

        await tx.journalEntry.create({
          data: {
            date: pay.paymentDate || new Date(),
            description: `Pelunasan - Invoice #${invoice.invoiceNo}`,
            referenceNo: pay.paymentNo,
            entryType: 'SYSTEM',
            clinicId: targetClinicId,
            details: {
              create: [
                { coaId: debitCoaId, debit: pay.amount, credit: 0, description: `Penerimaan Pembayaran - Inv ${invoice.invoiceNo}` },
                { coaId: arAccountForPay!.id, debit: 0, credit: pay.amount, description: `Pengurangan Piutang - Inv ${invoice.invoiceNo}` }
              ]
            }
          }
        })
        paymentSyncCount++
      }

      // 4. FINALIZE: Update invoice isPosted flag
      if (!invoice.isPosted) {
        await tx.invoice.update({ where: { id: invoiceId }, data: { isPosted: true } })
      }

      // 4. Create centralized commission records
      for (const comm of commissionRecords) {
        if (comm.doctorId) {
          await (tx as any).doctorCommission.create({ data: comm })
        }
      }

      return {
        success: true,
        message: existingMainJournal
          ? `Sudah terposting sebelumnya. Berhasil sinkronisasi ${paymentSyncCount} pembayaran baru.`
          : `Berhasil memposting invoice dan ${paymentSyncCount} pembayaran ke Buku Besar.`
      }
    }, {
      timeout: 30000
    })

    res.json({ message: 'Invoice berhasil terposting ke Buku Besar', data: result })
  } catch (e: any) {
    res.status(400).json({ message: e.message })
  }
}

/**
 * Get financial summary for dashboard
 */
export const getFinancialSummary = async (req: Request, res: Response) => {
  try {
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { getJakartaDateString } = require('../utils/date')
    const jakartaTodayStr = getJakartaDateString()
    const today = new Date(`${jakartaTodayStr}T00:00:00+07:00`)

    console.log('[Finance] getFinancialSummary filters:', {
      currentClinicId,
      isAdminView,
      today: today.toISOString(),
      jakartaDate: jakartaTodayStr
    })

    const [revenueToday, totalUnpaid, unpostedInvoicesCount] = await Promise.all([
      prisma.payment.aggregate({
        where: {
          paymentDate: { gte: today },
          invoice: {
            ...(!isAdminView ? { clinicId: currentClinicId } : {}),
            isLabDeposit: false
          }
        },
        _sum: { amount: true }
      }),
      prisma.invoice.aggregate({
        where: {
          status: { in: ['unpaid', 'partial'] },
          isLabDeposit: false,
          ...(!isAdminView ? { clinicId: currentClinicId } : {}),
        },
        _sum: { total: true }
      }),
      prisma.invoice.findMany({
        where: {
          amountPaid: { gt: 0 },
          isPosted: false,
          isLabDeposit: false,
          ...(!isAdminView ? { clinicId: currentClinicId } : {})
        },
        select: { id: true, invoiceNo: true, invoiceDate: true, total: true, patient: { select: { name: true } } },
        orderBy: { invoiceDate: 'desc' }
      })
    ])

    console.log('[Finance] Summary raw totals:', {
      revenueToday: revenueToday._sum.amount,
      totalUnpaid: totalUnpaid._sum.total
    })

    const unpostedInvoicesList = unpostedInvoicesCount as any[]
    res.json({
      todayRevenue: revenueToday._sum.amount || 0,
      pendingRevenue: totalUnpaid._sum.total || 0,
      unpostedPaidCount: unpostedInvoicesList.length,
      unpostedInvoices: unpostedInvoicesList.map(inv => ({
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        invoiceDate: inv.invoiceDate,
        total: inv.total,
        patientName: inv.patient.name
      }))
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Reset all payments for an invoice (Undo Payment)
 * Only allowed if the invoice hasn't been posted to General Ledger
 */
export const resetInvoicePayment = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const currentClinicId = (req as any).clinicId

    const result = await prisma.$transaction(async (tx) => {
      // 1. Fetch Invoice
      const invoice = await tx.invoice.findUnique({
        where: { id },
        include: { payments: true }
      })

      if (!invoice) throw new Error('Invoice tidak ditemukan')

      // 2. SAFETY GUARD: Cannot reset if already posted
      if (invoice.isPosted) {
        throw new Error('Invoice sudah diposting ke Buku Besar. Pembayaran tidak dapat dibatalkan.')
      }

      if (invoice.amountPaid === 0) {
        throw new Error('Invoice memang belum memiliki pembayaran.')
      }

      // 3. Delete all payments associated with this invoice
      await tx.payment.deleteMany({
        where: { invoiceId: id }
      })

      // 4. Reset Invoice status and amountPaid
      const updated = await tx.invoice.update({
        where: { id },
        data: {
          status: 'unpaid',
          amountPaid: 0
        }
      })

      return updated
    })

    res.json({ message: 'Pembayaran berhasil direset ke Belum Bayar', data: result })
  } catch (e: any) {
    res.status(400).json({ message: e.message })
  }
}

/**
 * Update Bank Account associated with an invoice (Billing Instructions)
 */
export const updateInvoiceBank = async (req: Request, res: Response) => {
  try {
    const { invoiceId, bankId } = req.body
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId }
    })

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice tidak ditemukan' })
    }

    if (invoice.isPosted) {
      return res.status(400).json({ message: 'Invoice sudah diposting dan tidak dapat diubah.' })
    }

    const updated = await prisma.invoice.update({
      where: { id: invoiceId },
      data: { bankId: bankId || null },
      include: {
        bank: true,
        patient: true,
        items: { include: { service: true } }
      }
    })

    res.json(updated)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Get all expenses with filtering
 */
export const getExpenses = async (req: Request, res: Response) => {
  try {
    const { categoryId, search, startDate, endDate, page: pageParam } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const where: any = {
      ...(!isAdminView ? { clinicId: currentClinicId } : {}),
      ...(categoryId ? { categoryId: String(categoryId) } : {}),
      ...(search ? {
        description: { contains: String(search), mode: 'insensitive' }
      } : {}),
      ...(startDate || endDate ? {
        expenseDate: {
          ...(startDate ? { gte: parseLocalDate(String(startDate)) } : {}),
          ...(endDate ? { lte: parseLocalDate(String(endDate), true) } : {}),
        }
      } : {}),
    }

    const [total, expenses] = await Promise.all([
      prisma.expense.count({ where }),
      prisma.expense.findMany({
        where,
        include: {
          category: { select: { id: true, categoryName: true, coaId: true } as any },
          clinic: { select: { id: true, name: true } }
        },
        orderBy: { expenseDate: 'desc' },
        skip: pageParam ? skip : undefined,
        take: pageParam ? take : undefined,
      })
    ])

    if (pageParam) {
      const result: PaginatedResult<any> = {
        data: expenses,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit)
        }
      }
      return res.json(result)
    }

    res.json(expenses)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Create a new expense and post to General Ledger
 */
export const createExpense = async (req: Request, res: Response) => {
  try {
    const {
      expenseDate, categoryId, amount, paymentMethod, paymentCoaId,
      description, bankId, notes, attachmentUrl
    } = req.body
    const currentClinicId = (req as any).clinicId

    // Jika ada file upload, gunakan path file; jika tidak, gunakan attachmentUrl dari body
    const finalAttachmentUrl = req.file
      ? `/uploads/procurement/${req.file.filename}`
      : (attachmentUrl || null)

    if (!categoryId || !amount || !expenseDate) {
      return res.status(400).json({ message: 'Data pengeluaran tidak lengkap' })
    }

    // 1. Fetch Category
    const category = await prisma.expenseCategory.findUnique({
      where: { id: categoryId }
    })
    if (!category) return res.status(404).json({ message: 'Kategori pengeluaran tidak ditemukan' })

    const debitCoaId = (category as any).coaId
    if (!debitCoaId) {
      return res.status(400).json({
        message: `Kategori "${category.categoryName}" belum dihubungkan ke akun biaya di COA. Silakan hubungkan terlebih dahulu di Master Kategori.`
      })
    }

    // 2. Determine Credit COA (Cash/Bank)
    let creditCoaId: string | undefined
    let resolvedPaymentMethod = paymentMethod || 'cash'

    if (paymentCoaId) {
      const coaAcc = await prisma.chartOfAccount.findUnique({ where: { id: paymentCoaId } })
      if (!coaAcc) return res.status(404).json({ message: 'Akun Kas/Bank tidak ditemukan.' })
      creditCoaId = coaAcc.id
      resolvedPaymentMethod = coaAcc.name.toLowerCase().includes('bank') ? 'bank_transfer' : 'cash'
    } else if (paymentMethod === 'cash') {
      const sysCash = await prisma.systemAccount.findFirst({
        where: { key: 'CASH_ACCOUNT', OR: [{ clinicId: currentClinicId }, { clinicId: null }] }
      })
      creditCoaId = sysCash?.coaId
      if (!creditCoaId) return res.status(400).json({ message: 'Konfigurasi Akun Kas Utama belum diatur.' })
    } else {
      if (!bankId) return res.status(400).json({ message: 'Akun Bank / Kas harus dipilih.' })
      const bank = await prisma.bank.findUnique({ where: { id: bankId } })
      creditCoaId = bank?.coaId
      if (!creditCoaId) return res.status(400).json({ message: 'Akun Bank tujuan belum terhubung ke COA.' })
    }

    // Check balance sufficiency using shared guard (shows clear PERHATIAN message for minus/insufficient balance)
    const numericAmount = parseFloat(amount)
    const coaTarget = await prisma.chartOfAccount.findUnique({ where: { id: creditCoaId }, select: { name: true } })
    try {
      await assertSufficientCashBalance(prisma, creditCoaId, numericAmount, currentClinicId, { forceCheck: true })
    } catch (balErr: any) {
      return res.status(400).json({ message: balErr.message })
    }

    // 3. ATOMIC TRANSACTION
    const result = await prisma.$transaction(async (tx) => {
      // a. Generate Expense No
      const count = await tx.expense.count()
      const expenseNo = `EXP-${Date.now().toString().slice(-6)}-${(count + 1).toString().padStart(3, '0')}`

      // b. Create Expense Record
      const expense = await tx.expense.create({
        data: {
          expenseNo,
          categoryId,
          // Kompensasi UTC+7: "2026-04-24" → jam 00:00 WIB
          expenseDate: new Date(`${expenseDate}T00:00:00+07:00`),
          amount: numericAmount,
          paymentMethod: resolvedPaymentMethod,
          description,
          notes,
          attachmentUrl: finalAttachmentUrl,
          bankId: bankId || null,
          clinicId: currentClinicId,
          status: 'approved'
        } as any,
        include: { category: true }
      })

      // c. Create Journal Entry
      await tx.journalEntry.create({
        data: {
          date: new Date(`${expenseDate}T00:00:00+07:00`),
          description: `Pengeluaran: ${description || category.categoryName}`,
          referenceNo: expenseNo,
          entryType: 'SYSTEM',
          clinicId: currentClinicId,
          details: {
            create: [
              { coaId: debitCoaId, debit: numericAmount, credit: 0, description: `Biaya ${category.categoryName} - ${expenseNo}` },
              { coaId: creditCoaId!, debit: 0, credit: numericAmount, description: `Pembayaran via ${resolvedPaymentMethod.toUpperCase()} (${coaTarget?.name || ''}) - ${expenseNo}` }
            ]
          }
        }
      })

      return expense
    }, { timeout: 15000 })

    res.status(201).json(result)
  } catch (e: any) {
    console.error('❌ [Finance] Create Expense Error:', e)
    res.status(500).json({ message: e.message || 'Gagal mencatat pengeluaran' })
  }
}

/**
 * Delete an expense (hanya jika belum ada jurnal yang terkait dengan periode tutup buku)
 */
export const deleteExpense = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const currentClinicId = (req as any).clinicId

    const expense = await prisma.expense.findUnique({ where: { id } })
    if (!expense) return res.status(404).json({ message: 'Pengeluaran tidak ditemukan' })
    if (expense.clinicId !== currentClinicId) return res.status(403).json({ message: 'Akses ditolak' })

    await prisma.$transaction(async (tx) => {
      // Hapus jurnal GL terkait
      const journal = await tx.journalEntry.findFirst({
        where: { referenceNo: expense.expenseNo, entryType: 'SYSTEM' }
      })
      if (journal) {
        await tx.journalDetail.deleteMany({ where: { journalEntryId: journal.id } })
        await tx.journalEntry.delete({ where: { id: journal.id } })
      }
      // Hapus expense
      await tx.expense.delete({ where: { id } })
    })

    res.json({ message: 'Pengeluaran dan jurnal GL berhasil dihapus' })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

/**
 * Get all cash transfers with filtering (Paginated)
 */
export const getCashTransfers = async (req: Request, res: Response) => {
  try {
    const { status, search, startDate, endDate, page: pageParam } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const where: any = {
      ...(!isAdminView ? { clinicId: currentClinicId } : {}),
      ...(status ? { status: String(status) } : {}),
      ...(search ? {
        transferNo: { contains: String(search), mode: 'insensitive' }
      } : {}),
      ...(startDate || endDate ? {
        date: {
          ...(startDate ? { gte: parseLocalDate(String(startDate), false) } : {}),
          ...(endDate ? { lte: parseLocalDate(String(endDate), true) } : {}),
        }
      } : {}),
    }

    const [total, transfers] = await Promise.all([
      prisma.cashTransfer.count({ where }),
      prisma.cashTransfer.findMany({
        where,
        include: {
          fromCoa: true,
          toCoa: true,
          journalEntry: true
        },
        orderBy: { date: 'desc' },
        skip: pageParam ? skip : undefined,
        take: pageParam ? take : undefined,
      })
    ])

    if (pageParam) {
      return res.json({
        data: transfers,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit)
        }
      })
    }

    res.json(transfers)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Create a new cash transfer (DRAFT)
 */
export const createCashTransfer = async (req: Request, res: Response) => {
  try {
    const { date, fromCoaId, toCoaId, amount, description } = req.body
    const clinicId = req.body.clinicId || (req as any).clinicId

    if (!date || !fromCoaId || !toCoaId || !amount) {
      return res.status(400).json({ message: 'Data transfer tidak lengkap' })
    }

    const numericAmount = parseFloat(amount)
    if (!numericAmount || numericAmount <= 0) {
      return res.status(400).json({ message: 'Jumlah transfer harus lebih dari 0' })
    }
    if (fromCoaId === toCoaId) {
      return res.status(400).json({ message: 'Akun asal dan akun tujuan tidak boleh sama' })
    }

    await assertSufficientCashBalance(prisma, fromCoaId, numericAmount, clinicId, { forceCheck: true })

    const count = await prisma.cashTransfer.count()
    const transferNo = `TRF-${Date.now().toString().slice(-6)}-${(count + 1).toString().padStart(3, '0')}`

    const transfer = await prisma.cashTransfer.create({
      data: {
        transferNo,
        date: new Date(`${date}T00:00:00+07:00`),
        fromCoaId,
        toCoaId,
        amount: numericAmount,
        description,
        status: 'DRAFT',
        clinicId
      }
    })

    res.status(201).json(transfer)
  } catch (e: any) {
    res.status(e instanceof InsufficientBalanceError ? 400 : 500).json({ message: e.message })
  }
}

/**
 * Update a cash transfer (only if DRAFT)
 */
export const updateCashTransfer = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { date, fromCoaId, toCoaId, amount, description } = req.body

    const existing = await prisma.cashTransfer.findUnique({ where: { id } })
    if (!existing) return res.status(404).json({ message: 'Data tidak ditemukan' })
    if (existing.status === 'POSTED') return res.status(400).json({ message: 'Data sudah diposting dan tidak dapat diubah' })

    const updated = await prisma.cashTransfer.update({
      where: { id },
      data: {
        ...(date ? { date: new Date(`${date}T00:00:00+07:00`) } : {}),
        fromCoaId,
        toCoaId,
        ...(amount ? { amount: parseFloat(amount) } : {}),
        description
      }
    })

    res.json(updated)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Delete a cash transfer (only if DRAFT)
 */
export const deleteCashTransfer = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const existing = await prisma.cashTransfer.findUnique({ where: { id } })
    if (!existing) return res.status(404).json({ message: 'Data tidak ditemukan' })
    if (existing.status === 'POSTED') return res.status(400).json({ message: 'Data sudah diposting dan tidak dapat dihapus' })

    await prisma.cashTransfer.delete({ where: { id } })
    res.json({ message: 'Data berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Post cash transfer to General Ledger
 */
export const postCashTransfer = async (req: Request, res: Response) => {
  try {
    const { id } = req.params

    const transfer = await prisma.cashTransfer.findUnique({
      where: { id },
      include: { fromCoa: true, toCoa: true }
    })

    if (!transfer) return res.status(404).json({ message: 'Data tidak ditemukan' })
    if (transfer.status === 'POSTED') return res.status(400).json({ message: 'Data sudah diposting' })

    const result = await prisma.$transaction(async (tx) => {
      // Validasi saldo akun pengirim sebelum posting transfer
      await assertSufficientCashBalance(tx, transfer.fromCoaId, transfer.amount, transfer.clinicId, { forceCheck: true })

      // 1. Create Journal Entry
      const journal = await tx.journalEntry.create({
        data: {
          date: transfer.date,
          description: `Transfer Antar Kas: ${transfer.description || ''} (${transfer.transferNo})`,
          referenceNo: transfer.transferNo,
          entryType: 'SYSTEM',
          clinicId: transfer.clinicId,
          details: {
            create: [
              {
                coaId: transfer.toCoaId,
                debit: transfer.amount,
                credit: 0,
                description: `Penerimaan Transfer - ${transfer.transferNo}`
              },
              {
                coaId: transfer.fromCoaId,
                debit: 0,
                credit: transfer.amount,
                description: `Pengiriman Transfer - ${transfer.transferNo}`
              }
            ]
          }
        }
      })

      // 2. Update Transfer status and link journal
      return await tx.cashTransfer.update({
        where: { id },
        data: {
          status: 'POSTED',
          journalEntryId: journal.id
        }
      })
    })

    res.json(result)
  } catch (e: any) {
    res.status(e instanceof InsufficientBalanceError ? 400 : 500).json({ message: e.message })
  }
}

/**
 * Delete an invoice
 */
export const deleteInvoice = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const invoice = await prisma.invoice.findUnique({
      where: { id }
    })

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice tidak ditemukan' })
    }

    if (invoice.isPosted) {
      return res.status(400).json({ message: 'Invoice sudah diposting dan tidak dapat dihapus.' })
    }
    
    if (invoice.status !== 'unpaid') {
      return res.status(400).json({ message: 'Hanya invoice dengan status Belum Bayar yang dapat dihapus.' })
    }

    await prisma.invoice.delete({
      where: { id }
    })

    res.json({ message: 'Invoice berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Release a Lab Deposit invoice so it appears in financial reports
 */
export const releaseDeposit = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    
    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice) return res.status(404).json({ message: 'Invoice tidak ditemukan' });
    
    if (!invoice.isLabDeposit) {
      return res.status(400).json({ message: 'Invoice ini bukan merupakan Titipan DP Lab.' });
    }

    const { getJakartaDateString } = require('../utils/date')
    const jakartaTodayStr = getJakartaDateString()
    const today = new Date(`${jakartaTodayStr}T00:00:00+07:00`)

    const updated = await prisma.invoice.update({
      where: { id },
      data: {
        isLabDeposit: false,
        depositReleasedAt: today
      }
    });

    res.json({ message: 'DP Lab berhasil dirilis dan kini masuk ke laporan keuangan.', data: updated });
  } catch (e: any) {
    res.status(500).json({ message: e.message });
  }
}
