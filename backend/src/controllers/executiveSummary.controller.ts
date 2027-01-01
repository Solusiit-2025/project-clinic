import { Request, Response } from 'express'
import { prisma } from '../lib/prisma'
import { calculateClinicInventoryValuation } from '../utils/inventoryValuation'
import { roundCurrency } from '../utils/currency'
import { getJakartaDate, getJakartaDateString, getJakartaMonthRange } from '../utils/date'

export const getExecutiveSummary = async (req: Request, res: Response) => {
  try {
    const clinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const jakartaTodayStr = getJakartaDateString()

    const actualToday = new Date(`${jakartaTodayStr}T00:00:00.000+07:00`)
    const actualTodayEnd = new Date(`${jakartaTodayStr}T23:59:59.999+07:00`)

    // Helper: ambil (year, month0) dalam zona waktu WIB (+07:00)
    const getWIBYearMonth = (d: Date) => {
      const jkt = getJakartaDate(d)
      return { year: jkt.getUTCFullYear(), month0: jkt.getUTCMonth() }
    }

    const shiftWIBMonth = (year: number, month0: number, deltaMonths: number) => {
      const d = new Date(Date.UTC(year, month0 + deltaMonths, 1))
      return { year: d.getUTCFullYear(), month0: d.getUTCMonth() }
    }

    const getMonthRange = (queryMonth: any, defaultDate: Date) => {
      if (queryMonth && typeof queryMonth === 'string' && /^\d{4}-\d{2}$/.test(queryMonth)) {
        const [y, m] = queryMonth.split('-').map(Number)
        const { start, end } = getJakartaMonthRange(y, m - 1)
        return { start, end, ref: start }
      }
      const { year, month0 } = getWIBYearMonth(defaultDate)
      const { start, end } = getJakartaMonthRange(year, month0)
      return { start, end, ref: start }
    }

    let referenceDate = actualToday
    if (req.query.month && typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) {
      referenceDate = new Date(`${req.query.month}-01T00:00:00.000+07:00`)
    }

    const { start: doctorStart, end: doctorEnd } = getMonthRange(req.query.doctorMonth, referenceDate)
    const { start: kpiStart, end: kpiEnd, ref: kpiRef } = getMonthRange(req.query.kpiMonth, referenceDate)
    const { start: branchStart, end: branchEnd } = getMonthRange(req.query.branchMonth, referenceDate)

    const today = actualToday
    const todayEnd = actualTodayEnd

    const clinicFilter = isAdminView ? {} : (clinicId ? { clinicId } : {})
    const branchFilter = isAdminView ? {} : (clinicId ? { branchId: clinicId } : {})

    // ── Period Helpers (WIB-safe) ────────────────────────────────────────
    const refYM = getWIBYearMonth(referenceDate)
    const { start: thisMonthStart, end: thisMonthEnd } = getJakartaMonthRange(refYM.year, refYM.month0)
    const lastYM = shiftWIBMonth(refYM.year, refYM.month0, -1)
    const { start: lastMonthStart, end: lastMonthEnd } = getJakartaMonthRange(lastYM.year, lastYM.month0)
    const thisYearStart = new Date(`${refYM.year}-01-01T00:00:00.000+07:00`)
    const lastYearStart = new Date(`${refYM.year - 1}-01-01T00:00:00.000+07:00`)
    const { end: lastYearEnd } = getJakartaMonthRange(refYM.year - 1, refYM.month0)

    // ─────────────────────────────────────────────────────────────────────
    // 1. NET PROFIT & PROFITABILITY (Revenue, Expense, Margin)
    // ─────────────────────────────────────────────────────────────────────
    const [thisMonthRev, thisMonthExp, lastMonthRev, lastMonthExp, thisYearRev, thisYearExp, lastYearRev, lastYearExp] =
      await Promise.all([
        prisma.journalDetail.aggregate({
          _sum: { credit: true, debit: true },
          where: { coa: { category: 'REVENUE' }, journalEntry: { date: { gte: thisMonthStart, lte: thisMonthEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { debit: true, credit: true },
          where: { coa: { category: 'EXPENSE' }, journalEntry: { date: { gte: thisMonthStart, lte: thisMonthEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { credit: true, debit: true },
          where: { coa: { category: 'REVENUE' }, journalEntry: { date: { gte: lastMonthStart, lte: lastMonthEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { debit: true, credit: true },
          where: { coa: { category: 'EXPENSE' }, journalEntry: { date: { gte: lastMonthStart, lte: lastMonthEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { credit: true, debit: true },
          where: { coa: { category: 'REVENUE' }, journalEntry: { date: { gte: thisYearStart, lte: todayEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { debit: true, credit: true },
          where: { coa: { category: 'EXPENSE' }, journalEntry: { date: { gte: thisYearStart, lte: todayEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { credit: true, debit: true },
          where: { coa: { category: 'REVENUE' }, journalEntry: { date: { gte: lastYearStart, lte: lastYearEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { debit: true, credit: true },
          where: { coa: { category: 'EXPENSE' }, journalEntry: { date: { gte: lastYearStart, lte: lastYearEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        }),
      ])

    const rev_m = (thisMonthRev._sum.credit || 0) - (thisMonthRev._sum.debit || 0)
    const exp_m = (thisMonthExp._sum.debit || 0) - (thisMonthExp._sum.credit || 0)
    const profit_m = rev_m - exp_m
    const margin_m = rev_m > 0 ? (profit_m / rev_m) * 100 : 0

    const rev_lm = (lastMonthRev._sum.credit || 0) - (lastMonthRev._sum.debit || 0)
    const exp_lm = (lastMonthExp._sum.debit || 0) - (lastMonthExp._sum.credit || 0)
    const profit_lm = rev_lm - exp_lm

    const rev_y = (thisYearRev._sum.credit || 0) - (thisYearRev._sum.debit || 0)
    const exp_y = (thisYearExp._sum.debit || 0) - (thisYearExp._sum.credit || 0)
    const profit_y = rev_y - exp_y
    const margin_y = rev_y > 0 ? (profit_y / rev_y) * 100 : 0

    const rev_ly = (lastYearRev._sum.credit || 0) - (lastYearRev._sum.debit || 0)
    const exp_ly = (lastYearExp._sum.debit || 0) - (lastYearExp._sum.credit || 0)
    const profit_ly = rev_ly - exp_ly

    const mom_revenue = rev_lm > 0 ? ((rev_m - rev_lm) / rev_lm) * 100 : null
    const mom_profit = profit_lm !== 0 ? ((profit_m - profit_lm) / Math.abs(profit_lm)) * 100 : null
    const yoy_revenue = rev_ly > 0 ? ((rev_y - rev_ly) / rev_ly) * 100 : null
    const yoy_profit = profit_ly !== 0 ? ((profit_y - profit_ly) / Math.abs(profit_ly)) * 100 : null

    // ─────────────────────────────────────────────────────────────────────
    // 2. CASH & BANK BALANCES (Real-time)
    // ─────────────────────────────────────────────────────────────────────
    const banks = await prisma.bank.findMany({
      where: isAdminView ? { isActive: true } : (clinicId ? { clinicId, isActive: true } : { isActive: true }),
      select: {
        id: true,
        bankName: true,
        accountNumber: true,
        accountHolder: true,
        coaId: true,
        coa: { select: { openingBalance: true } },
        clinic: { select: { name: true, code: true } }
      },
    })

    // Calculate balance for each bank from JournalDetails via COA (filtered by clinic)
    const banksWithBalance = []
    for (const bank of banks) {
      const coaBalance = await prisma.journalDetail.aggregate({
        _sum: { debit: true, credit: true },
        where: {
          coaId: bank.coaId,
          journalEntry: { ...clinicFilter }
        },
      })
      const opening = bank.coa?.openingBalance || 0
      const balance = opening + (coaBalance._sum.debit || 0) - (coaBalance._sum.credit || 0)
      banksWithBalance.push({ ...bank, balance })
    }
    banksWithBalance.sort((a, b) => b.balance - a.balance)
    const totalCashBank = banksWithBalance.reduce((sum, b) => sum + b.balance, 0)

    // ─────────────────────────────────────────────────────────────────────
    // 3. AGING PIUTANG — ALL UNPAID INVOICES (B2B + Reguler)
    // ─────────────────────────────────────────────────────────────────────
    // CorporateInvoice: for top-debtor names only
    const unpaidCorporateInvoices = await prisma.corporateInvoice.findMany({
      where: {
        status: { in: ['unpaid', 'partial'] },
        ...(clinicId && !isAdminView ? { clinicId } : {}),
      },
      include: {
        corporatePartner: { select: { name: true } },
        clinic: { select: { name: true, code: true } },
      },
      orderBy: { invoiceDate: 'asc' },
    })

    // All unpaid/partial Invoice records — split B2B vs regular
    const unpaidAllInvoices = await prisma.invoice.findMany({
      where: {
        status: { in: ['unpaid', 'partial'] },
        ...(clinicId && !isAdminView ? { clinicId } : {}),
      },
      select: {
        id: true,
        invoiceDate: true,
        total: true,
        amountPaid: true,
        corporateInvoiceId: true,
        patient: { select: { name: true } },
        corporateInvoice: { select: { corporatePartner: { select: { name: true } } } },
      },
      orderBy: { invoiceDate: 'asc' },
    })

    const now = today.getTime()
    const agingBuckets = { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 }
    const agingCount  = { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 }
    const agingDetails: Record<string, any[]> = { '0-30': [], '31-60': [], '61-90': [], '>90': [] }

    let totalReceivableB2B = 0  // Invoice linked to CorporateInvoice
    let totalReceivableReg = 0  // Regular patient invoice
    let totalReceivableRegCount = 0

    unpaidAllInvoices.forEach((inv) => {
      const outstanding = (inv.total || 0) - (inv.amountPaid || 0)
      if (outstanding <= 0) return

      const days = Math.floor((now - new Date(inv.invoiceDate).getTime()) / (1000 * 60 * 60 * 24))
      const safeDays = Math.max(0, days) // guard against future dates

      const detailItem = {
        id: inv.id,
        invoiceDate: inv.invoiceDate,
        total: inv.total,
        amountPaid: inv.amountPaid,
        outstanding,
        days: safeDays,
        type: inv.corporateInvoiceId ? 'B2B/Asuransi' : 'Reguler',
        name: inv.corporateInvoice?.corporatePartner?.name || inv.patient?.name || 'Unknown',
      }

      // Accumulate into bucket regardless of B2B or regular
      if (safeDays <= 30)       { agingBuckets['0-30']  += outstanding; agingCount['0-30']++; agingDetails['0-30'].push(detailItem) }
      else if (safeDays <= 60)  { agingBuckets['31-60'] += outstanding; agingCount['31-60']++; agingDetails['31-60'].push(detailItem) }
      else if (safeDays <= 90)  { agingBuckets['61-90'] += outstanding; agingCount['61-90']++; agingDetails['61-90'].push(detailItem) }
      else                      { agingBuckets['>90']   += outstanding; agingCount['>90']++; agingDetails['>90'].push(detailItem) }

      if (inv.corporateInvoiceId) {
        totalReceivableB2B += outstanding
      } else {
        totalReceivableReg += outstanding
        totalReceivableRegCount++
      }
    })

    // Also add CorporateInvoice that might not have linked Invoice records
    let totalReceivableCorp = 0
    const corpOnlyInvoices: typeof unpaidCorporateInvoices = []
    unpaidCorporateInvoices.forEach((inv) => {
      const outstanding = (inv.total || 0) - (inv.amountPaid || 0)
      if (outstanding <= 0) return
      // Only add to bucket if not already counted via Invoice model
      // (CorporateInvoice entries without linked Invoice records)
      totalReceivableCorp += outstanding
      corpOnlyInvoices.push(inv)
    })

    const totalReceivable = totalReceivableB2B + totalReceivableReg + totalReceivableCorp
    const totalB2B = totalReceivableB2B + totalReceivableCorp

    // ─────────────────────────────────────────────────────────────────────
    // 4. DOCTOR FINANCIAL PERFORMANCE
    // ─────────────────────────────────────────────────────────────────────
    const doctors = await prisma.doctor.findMany({
      where: { isActive: true },
      select: { id: true, name: true, specialization: true },
    })

    const doctorPerf = []
    for (const doc of doctors.slice(0, 15)) {
      const [regCount, commissions] = await Promise.all([
        prisma.registration.count({
          where: {
            doctorId: doc.id,
            registrationDate: { gte: doctorStart, lte: doctorEnd },
            ...(clinicId && !isAdminView ? { clinicId } : {}),
          },
        }),
        prisma.doctorCommission.aggregate({
          _sum: { amount: true },
          where: { doctorId: doc.id, date: { gte: doctorStart, lte: doctorEnd } },
        }),
      ])
      const commissionTotal = commissions._sum?.amount || 0

      // Estimate revenue from invoices where doctor is linked (via registration)
      const invoiceRevAgg = await prisma.invoice.aggregate({
        _sum: { total: true },
        where: {
          status: 'paid',
          registration: { doctorId: doc.id, registrationDate: { gte: doctorStart, lte: doctorEnd } },
        },
      })
      const docRevenue = invoiceRevAgg._sum.total || 0
      const netContribution = docRevenue - commissionTotal
      const commissionRatio = docRevenue > 0 ? (commissionTotal / docRevenue) * 100 : 0

      if (regCount > 0 || docRevenue > 0) {
        doctorPerf.push({
          id: doc.id,
          name: doc.name,
          specialization: doc.specialization,
          patients: regCount,
          revenue: Math.round(docRevenue),
          commission: Math.round(commissionTotal),
          netContribution: Math.round(netContribution),
          commissionRatio: Math.round(commissionRatio * 10) / 10,
          arpv: regCount > 0 ? Math.round(docRevenue / regCount) : 0,
        })
      }
    }
    doctorPerf.sort((a, b) => b.revenue - a.revenue)

    // ─────────────────────────────────────────────────────────────────────
    // 5. INVENTORY FINANCIAL VALUE (Terpadu dengan Modul Stok & Rekonsiliasi GL)
    // ─────────────────────────────────────────────────────────────────────
    const targetBranchId = clinicId && !isAdminView ? String(clinicId) : undefined
    const valuation = await calculateClinicInventoryValuation(prisma, {
      branchId: targetBranchId,
    })

    const totalInventoryValue = valuation.totalPhysicalValue
    let deadStockValue = 0
    let deadStockCount = 0
    const categoryBreakdown: Record<string, { qty: number; value: number }> = {}

    for (const row of valuation.stockRows) {
      const cat = row.categoryName || 'Lainnya'
      if (!categoryBreakdown[cat]) categoryBreakdown[cat] = { qty: 0, value: 0 }
      categoryBreakdown[cat].qty += row.quantity
      categoryBreakdown[cat].value = roundCurrency(categoryBreakdown[cat].value + row.totalValue)

      if (row.quantity > 100 && row.totalValue > 500000) {
        deadStockValue = roundCurrency(deadStockValue + row.totalValue)
        deadStockCount++
      }
    }

    // Top 10 by value
    const top10Products = [...valuation.stockRows]
      .map((s) => ({
        name: s.name,
        code: s.productCode,
        qty: s.quantity,
        value: s.totalValue,
        branch: s.branchName,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10)

    // Expired stock value — InventoryBatch has purchasePrice directly
    const expiredBatches = await prisma.inventoryBatch.findMany({
      where: { expiryDate: { lte: today }, currentQty: { gt: 0 }, ...(clinicId && !isAdminView ? { branchId: clinicId } : {}) },
      select: { currentQty: true, purchasePrice: true },
    })
    const expiredValue = expiredBatches.reduce(
      (sum, b) => sum + b.currentQty * (b.purchasePrice || 0), 0
    )

    // ─────────────────────────────────────────────────────────────────────
    // 6. KPI BUSINESS METRICS
    // ─────────────────────────────────────────────────────────────────────
    const kpiYM = getWIBYearMonth(kpiRef)
    const kpiLastYM = shiftWIBMonth(kpiYM.year, kpiYM.month0, -1)
    const { start: kpiLastMonthStart, end: kpiLastMonthEnd } = getJakartaMonthRange(kpiLastYM.year, kpiLastYM.month0)

    const [thisMonthPatients, lastMonthPatients, totalPatients, returnPatients, thisMonthAppointments, missedAppointments] =
      await Promise.all([
        prisma.registration.count({
          where: { registrationDate: { gte: kpiStart, lte: kpiEnd }, ...(clinicId && !isAdminView ? { clinicId } : {}) },
        }),
        prisma.registration.count({
          where: { registrationDate: { gte: kpiLastMonthStart, lte: kpiLastMonthEnd }, ...(clinicId && !isAdminView ? { clinicId } : {}) },
        }),
        prisma.patient.count(),
        // Return patients: those with more than 1 visit this month
        prisma.registration.groupBy({
          by: ['patientId'],
          where: { registrationDate: { gte: kpiStart, lte: kpiEnd }, ...(clinicId && !isAdminView ? { clinicId } : {}) },
          having: { patientId: { _count: { gt: 1 } } },
        }),
        prisma.registration.count({
          where: {
            visitType: 'appointment',
            registrationDate: { gte: kpiStart, lte: kpiEnd },
            ...(clinicId && !isAdminView ? { clinicId } : {}),
          },
        }),
        prisma.registration.count({
          where: {
            visitType: 'appointment',
            status: 'cancelled',
            registrationDate: { gte: kpiStart, lte: kpiEnd },
            ...(clinicId && !isAdminView ? { clinicId } : {}),
          },
        }),
      ])

    const arpv = thisMonthPatients > 0 ? Math.round(rev_m / thisMonthPatients) : 0
    const costPerPatient = thisMonthPatients > 0 ? Math.round(exp_m / thisMonthPatients) : 0
    const retentionRate = thisMonthPatients > 0 ? Math.round((returnPatients.length / thisMonthPatients) * 100) : 0
    const noShowRate = thisMonthAppointments > 0 ? Math.round((missedAppointments / thisMonthAppointments) * 100) : 0
    const momPatients = lastMonthPatients > 0 ? ((thisMonthPatients - lastMonthPatients) / lastMonthPatients) * 100 : null

    // ─────────────────────────────────────────────────────────────────────
    // 7. MoM & YoY COMPARISON — 12-month trend (parallelized for speed)
    // ─────────────────────────────────────────────────────────────────────
    const monthlyTrend = await Promise.all(
      Array.from({ length: 12 }, (_, idx) => 11 - idx).map(async (i) => {
        const mYM = shiftWIBMonth(refYM.year, refYM.month0, -i)
        const { start: mStart, end: mEnd } = getJakartaMonthRange(mYM.year, mYM.month0)
        const [rAgg, eAgg, pCount] = await Promise.all([
          prisma.journalDetail.aggregate({
            _sum: { credit: true, debit: true },
            where: { coa: { category: 'REVENUE' }, journalEntry: { date: { gte: mStart, lte: mEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
          }),
          prisma.journalDetail.aggregate({
            _sum: { debit: true, credit: true },
            where: { coa: { category: 'EXPENSE' }, journalEntry: { date: { gte: mStart, lte: mEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
          }),
          prisma.registration.count({
            where: { registrationDate: { gte: mStart, lte: mEnd }, ...(clinicId && !isAdminView ? { clinicId } : {}) },
          }),
        ])
        const r = (rAgg._sum.credit || 0) - (rAgg._sum.debit || 0)
        const e = (eAgg._sum.debit || 0) - (eAgg._sum.credit || 0)
        return {
          label: new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(mStart),
          revenue: Math.round(r),
          expense: Math.round(e),
          profit: Math.round(r - e),
          patients: pCount,
          margin: r > 0 ? Math.round(((r - e) / r) * 100) : 0,
        }
      })
    )

    // ─────────────────────────────────────────────────────────────────────
    // 8. BRANCH PERFORMANCE RANKING
    // ─────────────────────────────────────────────────────────────────────
    const clinics = await prisma.clinic.findMany({
      select: { id: true, name: true, code: true, isMain: true },
    })

    const branchRanking = []
    for (const c of clinics) {
      const [brRev, brExp, brPatients, brStock] = await Promise.all([
        prisma.journalDetail.aggregate({
          _sum: { credit: true, debit: true },
          where: { coa: { category: 'REVENUE' }, journalEntry: { clinicId: c.id, date: { gte: branchStart, lte: branchEnd }, entryType: { not: 'CLOSING' } } },
        }),
        prisma.journalDetail.aggregate({
          _sum: { debit: true, credit: true },
          where: { coa: { category: 'EXPENSE' }, journalEntry: { clinicId: c.id, date: { gte: branchStart, lte: branchEnd }, entryType: { not: 'CLOSING' } } },
        }),
        prisma.registration.count({
          where: { clinicId: c.id, registrationDate: { gte: branchStart, lte: branchEnd } },
        }),
        prisma.inventoryStock.aggregate({
          _sum: { onHandQty: true },
          where: { branchId: c.id },
        }),
      ])
      const r = (brRev._sum.credit || 0) - (brRev._sum.debit || 0)
      const e = (brExp._sum.debit || 0) - (brExp._sum.credit || 0)
      const profit = r - e
      branchRanking.push({
        id: c.id,
        name: c.name,
        code: c.code,
        isMain: c.isMain,
        revenue: Math.round(r),
        expense: Math.round(e),
        profit: Math.round(profit),
        margin: r > 0 ? Math.round((profit / r) * 100) : 0,
        patients: brPatients,
        arpv: brPatients > 0 ? Math.round(r / brPatients) : 0,
        stock: Math.round(brStock._sum.onHandQty || 0),
        efficiency: brPatients > 0 ? Math.round(e / brPatients) : 0,
      })
    }
    branchRanking.sort((a, b) => b.revenue - a.revenue)

    // ─────────────────────────────────────────────────────────────────────
    // RESPONSE
    // ─────────────────────────────────────────────────────────────────────
    res.json({
      // 1. Profitability
      profitability: {
        thisMonth: { revenue: Math.round(rev_m), expense: Math.round(exp_m), profit: Math.round(profit_m), margin: Math.round(margin_m * 10) / 10 },
        lastMonth: { revenue: Math.round(rev_lm), expense: Math.round(exp_lm), profit: Math.round(profit_lm) },
        thisYear: { revenue: Math.round(rev_y), expense: Math.round(exp_y), profit: Math.round(profit_y), margin: Math.round(margin_y * 10) / 10 },
        lastYear: { revenue: Math.round(rev_ly), expense: Math.round(exp_ly), profit: Math.round(profit_ly) },
        mom: { revenue: mom_revenue !== null ? Math.round(mom_revenue * 10) / 10 : null, profit: mom_profit !== null ? Math.round(mom_profit * 10) / 10 : null },
        yoy: { revenue: yoy_revenue !== null ? Math.round(yoy_revenue * 10) / 10 : null, profit: yoy_profit !== null ? Math.round(yoy_profit * 10) / 10 : null },
      },

      // 2. Cash & Bank
      cashBank: {
        total: Math.round(totalCashBank),
        accounts: banksWithBalance.map((b) => ({
          bankName: b.bankName,
          accountNumber: b.accountNumber,
          accountName: b.accountHolder,
          balance: b.balance || 0,
          branch: b.clinic?.name || '-',
          branchCode: b.clinic?.code || '-',
        })),
        burnRate: exp_m > 0 ? Math.round(exp_m / 30) : 0, // daily burn rate
        runway: exp_m > 0 ? Math.round(totalCashBank / (exp_m / 30)) : 0, // days
      },

      // 3. Aging Receivable
      aging: {
        totalReceivable: Math.round(totalReceivable),
        unpaidRegular: Math.round(totalReceivableReg),
        unpaidRegularCount: totalReceivableRegCount,
        buckets: [
          { label: '0-30 hari', value: Math.round(agingBuckets['0-30']), count: agingCount['0-30'], pct: totalReceivable > 0 ? Math.round((agingBuckets['0-30'] / totalReceivable) * 100) : 0, color: 'emerald', details: agingDetails['0-30'] },
          { label: '31-60 hari', value: Math.round(agingBuckets['31-60']), count: agingCount['31-60'], pct: totalReceivable > 0 ? Math.round((agingBuckets['31-60'] / totalReceivable) * 100) : 0, color: 'amber', details: agingDetails['31-60'] },
          { label: '61-90 hari', value: Math.round(agingBuckets['61-90']), count: agingCount['61-90'], pct: totalReceivable > 0 ? Math.round((agingBuckets['61-90'] / totalReceivable) * 100) : 0, color: 'orange', details: agingDetails['61-90'] },
          { label: '>90 hari', value: Math.round(agingBuckets['>90']), count: agingCount['>90'], pct: totalReceivable > 0 ? Math.round((agingBuckets['>90'] / totalReceivable) * 100) : 0, color: 'rose', details: agingDetails['>90'] },
        ],
        topDebtors: unpaidCorporateInvoices.slice(0, 5).map((inv) => ({
          partner: inv.corporatePartner.name,
          type: 'Corporate',
          amount: Math.round((inv.total || 0) - (inv.amountPaid || 0)),
          days: Math.floor((now - new Date(inv.invoiceDate).getTime()) / (1000 * 60 * 60 * 24)),
          branch: inv.clinic?.code || '-',
        })),
      },

      // 4. Doctor Performance
      doctorPerformance: {
        data: doctorPerf,
        period: `${new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(doctorStart)}`,
      },

      // 5. Inventory Value
      inventoryFinancial: {
        totalValue: Math.round(totalInventoryValue),
        expiredValue: Math.round(expiredValue),
        deadStockValue: Math.round(deadStockValue),
        deadStockCount,
        categoryBreakdown: Object.entries(categoryBreakdown).map(([cat, d]) => ({
          category: cat, qty: d.qty, value: Math.round(d.value),
        })).sort((a, b) => b.value - a.value),
        top10: top10Products,
      },

      // 6. KPI Business
      kpi: {
        arpv,
        costPerPatient,
        grossMargin: Math.round(margin_m * 10) / 10,
        retentionRate,
        noShowRate,
        thisMonthPatients,
        lastMonthPatients,
        momPatients: momPatients !== null ? Math.round(momPatients * 10) / 10 : null,
        totalPatients,
      },

      // 7. Monthly Trend (MoM/YoY)
      monthlyTrend,
      comparison: {
        mom: { revenue: mom_revenue, profit: mom_profit },
        yoy: { revenue: yoy_revenue, profit: yoy_profit },
      },

      // 8. Branch Ranking
      branchRanking,

      // Meta
      generatedAt: new Date().toISOString(),
      period: {
        thisMonth: { start: thisMonthStart.toISOString(), end: thisMonthEnd.toISOString() },
        lastMonth: { start: lastMonthStart.toISOString(), end: lastMonthEnd.toISOString() },
      },
    })
  } catch (e) {
    console.error('[ExecutiveSummary] Error:', e)
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * GET /api/executive/annual-report?year=2026
 * Comprehensive Hospital-Grade Annual Financial & Operational Report
 */
export const getAnnualReport = async (req: Request, res: Response) => {
  try {
    const clinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const targetClinicId = req.query.clinicId
      ? String(req.query.clinicId)
      : (isAdminView ? undefined : clinicId)
    const activeClinicId = targetClinicId || clinicId

    const yearParam = Number(req.query.year)
    const year = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100
      ? yearParam
      : new Date().getFullYear() - 1

    const start = new Date(`${year}-01-01T00:00:00+07:00`)
    const end = new Date(`${year}-12-31T23:59:59.999+07:00`)
    const prevStart = new Date(`${year - 1}-01-01T00:00:00+07:00`)
    const prevEnd = new Date(`${year - 1}-12-31T23:59:59.999+07:00`)
    const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
    const clinicFilter = activeClinicId ? { clinicId: activeClinicId } : {}

    const [
      clinicInfo,
      siteSettings,
      closingJournal,
      allCoas,
      plAggsYear,
      plAggsPrev,
      bsAggsAsOf,
      registrationsYear,
      newPatientsCount,
      prescriptionsCount,
      labOrdersCount,
      commissionsYear,
    ] = await Promise.all([
      activeClinicId
        ? prisma.clinic.findUnique({
            where: { id: activeClinicId },
            select: { name: true, address: true, phone: true, email: true, code: true },
          })
        : Promise.resolve(null),
      prisma.siteSetting.findMany({
        where: {
          key: { in: ['clinic_name', 'clinic_address', 'clinic_phone', 'clinic_email', 'clinic_leader_name', 'clinic_city', 'clinic_code'] },
          OR: [...(activeClinicId ? [{ clinicId: activeClinicId }] : []), { clinicId: null }],
        },
      }),
      prisma.journalEntry.findFirst({
        where: { entryType: 'CLOSING', date: { gte: start, lte: end }, ...clinicFilter },
        select: { id: true, referenceNo: true, date: true },
      }),
      prisma.chartOfAccount.findMany({
        where: {
          accountType: 'DETAIL',
          ...(activeClinicId ? { OR: [{ clinicId: activeClinicId }, { clinicId: null }] } : {}),
        },
        orderBy: { code: 'asc' },
      }),
      prisma.journalDetail.groupBy({
        by: ['coaId'],
        where: { journalEntry: { date: { gte: start, lte: end }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        _sum: { debit: true, credit: true },
      }),
      prisma.journalDetail.groupBy({
        by: ['coaId'],
        where: { journalEntry: { date: { gte: prevStart, lte: prevEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
        _sum: { debit: true, credit: true },
      }),
      prisma.journalDetail.groupBy({
        by: ['coaId'],
        where: { journalEntry: { date: { lte: end }, ...clinicFilter } },
        _sum: { debit: true, credit: true },
      }),
      prisma.registration.findMany({
        where: { registrationDate: { gte: start, lte: end }, ...clinicFilter },
        select: { id: true, patientId: true, registrationDate: true },
      }),
      prisma.patient.count({
        where: {
          createdAt: { gte: start, lte: end },
          ...(activeClinicId ? { registrations: { some: { clinicId: activeClinicId } } } : {}),
        },
      }),
      prisma.prescription.count({
        where: {
          prescriptionDate: { gte: start, lte: end },
          ...(activeClinicId ? { medicalRecord: { clinicId: activeClinicId } } : {}),
        },
      }),
      prisma.labOrder.count({
        where: {
          orderDate: { gte: start, lte: end },
          ...(activeClinicId
            ? {
                OR: [
                  { registration: { clinicId: activeClinicId } },
                  { medicalRecord: { clinicId: activeClinicId } },
                ],
              }
            : {}),
        },
      }),
      (prisma as any).doctorCommission.findMany({
        where: { date: { gte: start, lte: end }, ...clinicFilter },
        select: {
          doctorId: true,
          amount: true,
          doctor: { select: { name: true, specialization: true } },
          invoice: { select: { total: true, patientId: true } },
        },
      }),
    ])

    const settingMap: Record<string, string> = {}
    siteSettings.forEach((s: any) => { settingMap[s.key] = s.value })

    // P&L line items
    const yearMap = new Map(plAggsYear.map(a => [a.coaId, a._sum]))
    const prevMap = new Map(plAggsPrev.map(a => [a.coaId, a._sum]))
    const bsMap = new Map(bsAggsAsOf.map(a => [a.coaId, a._sum]))

    const revenues: { code: string; name: string; amount: number; prevAmount: number }[] = []
    const expenses: { code: string; name: string; amount: number; prevAmount: number }[] = []
    const assets: { code: string; name: string; balance: number }[] = []
    const liabilities: { code: string; name: string; balance: number }[] = []
    const equity: { code: string; name: string; balance: number }[] = []

    let totalRevenue = 0
    let totalExpense = 0
    let prevTotalRevenue = 0
    let prevTotalExpense = 0
    let totalAssets = 0
    let currentAssets = 0
    let totalLiabilities = 0
    let equityBeforeEarnings = 0

    for (const c of allCoas) {
      const sy = yearMap.get(c.id) || { debit: 0, credit: 0 }
      const sp = prevMap.get(c.id) || { debit: 0, credit: 0 }
      const sb = bsMap.get(c.id) || { debit: 0, credit: 0 }

      if (c.category === 'REVENUE') {
        const amt = r2((sy.credit || 0) - (sy.debit || 0))
        const pAmt = r2((sp.credit || 0) - (sp.debit || 0))
        if (amt !== 0 || pAmt !== 0) revenues.push({ code: c.code, name: c.name, amount: amt, prevAmount: pAmt })
        totalRevenue = r2(totalRevenue + amt)
        prevTotalRevenue = r2(prevTotalRevenue + pAmt)
      } else if (c.category === 'EXPENSE') {
        const amt = r2((sy.debit || 0) - (sy.credit || 0))
        const pAmt = r2((sp.debit || 0) - (sp.credit || 0))
        if (amt !== 0 || pAmt !== 0) expenses.push({ code: c.code, name: c.name, amount: amt, prevAmount: pAmt })
        totalExpense = r2(totalExpense + amt)
        prevTotalExpense = r2(prevTotalExpense + pAmt)
      } else if (c.category === 'ASSET') {
        const bal = r2((c.openingBalance || 0) + (sb.debit || 0) - (sb.credit || 0))
        if (bal !== 0) assets.push({ code: c.code, name: c.name, balance: bal })
        totalAssets = r2(totalAssets + bal)
        if (c.code.startsWith('1-1')) currentAssets = r2(currentAssets + bal)
      } else if (c.category === 'LIABILITY') {
        const bal = r2((c.openingBalance || 0) + (sb.credit || 0) - (sb.debit || 0))
        if (bal !== 0) liabilities.push({ code: c.code, name: c.name, balance: bal })
        totalLiabilities = r2(totalLiabilities + bal)
      } else if (c.category === 'EQUITY') {
        const bal = r2((c.openingBalance || 0) + (sb.credit || 0) - (sb.debit || 0))
        if (bal !== 0) equity.push({ code: c.code, name: c.name, balance: bal })
        equityBeforeEarnings = r2(equityBeforeEarnings + bal)
      }
    }

    const netProfit = r2(totalRevenue - totalExpense)
    const prevNetProfit = r2(prevTotalRevenue - prevTotalExpense)
    const netMargin = totalRevenue > 0 ? r2((netProfit / totalRevenue) * 100) : 0
    const expenseRatio = totalRevenue > 0 ? r2((totalExpense / totalRevenue) * 100) : 0

    // If year is not closed yet, include Laba Tahun Berjalan in equity
    const isClosed = Boolean(closingJournal)
    const currentYearEarnings = isClosed ? 0 : netProfit
    const totalEquity = r2(equityBeforeEarnings + currentYearEarnings)
    const totalPasiva = r2(totalLiabilities + totalEquity)
    const bsDiff = r2(totalAssets - totalPasiva)

    // Monthly breakdown (Jan-Dec)
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
    const monthly = await Promise.all(
      Array.from({ length: 12 }, async (_, m) => {
        const mm = String(m + 1).padStart(2, '0')
        const lastDay = new Date(year, m + 1, 0).getDate()
        const mStart = new Date(`${year}-${mm}-01T00:00:00+07:00`)
        const mEnd = new Date(`${year}-${mm}-${String(lastDay).padStart(2, '0')}T23:59:59.999+07:00`)

        const [rAgg, eAgg] = await Promise.all([
          prisma.journalDetail.aggregate({
            _sum: { credit: true, debit: true },
            where: { coa: { category: 'REVENUE' }, journalEntry: { date: { gte: mStart, lte: mEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
          }),
          prisma.journalDetail.aggregate({
            _sum: { debit: true, credit: true },
            where: { coa: { category: 'EXPENSE' }, journalEntry: { date: { gte: mStart, lte: mEnd }, entryType: { not: 'CLOSING' }, ...clinicFilter } },
          }),
        ])
        const rev = r2((rAgg._sum.credit || 0) - (rAgg._sum.debit || 0))
        const exp = r2((eAgg._sum.debit || 0) - (eAgg._sum.credit || 0))
        const prof = r2(rev - exp)
        const visits = registrationsYear.filter(r => {
          const wib = new Date(new Date(r.registrationDate).getTime() + 7 * 3600 * 1000)
          return wib.getUTCMonth() === m
        }).length

        return {
          month: m + 1,
          label: MONTH_NAMES[m],
          revenue: rev,
          expense: exp,
          profit: prof,
          margin: rev > 0 ? r2((prof / rev) * 100) : 0,
          visits,
          arpv: visits > 0 ? r2(rev / visits) : 0,
        }
      })
    )

    // Top doctors for the year
    const docMap = new Map<string, { name: string; specialization: string; patients: Set<string>; commission: number; revenue: number; seenInv: Set<string> }>()
    for (const c of commissionsYear) {
      const k = c.doctorId
      const entry = docMap.get(k) || {
        name: c.doctor?.name || '-',
        specialization: c.doctor?.specialization || 'Dokter Umum',
        patients: new Set<string>(),
        commission: 0,
        revenue: 0,
        seenInv: new Set<string>(),
      }
      entry.commission = r2(entry.commission + Number(c.amount || 0))
      if (c.invoice?.patientId) entry.patients.add(c.invoice.patientId)
      if (c.invoice && !entry.seenInv.has(c.invoice.patientId + '_' + c.invoice.total)) {
        entry.seenInv.add(c.invoice.patientId + '_' + c.invoice.total)
        entry.revenue = r2(entry.revenue + Number(c.invoice.total || 0))
      }
      docMap.set(k, entry)
    }
    const topDoctors = Array.from(docMap.values())
      .map(d => ({
        name: d.name,
        specialization: d.specialization,
        patients: d.patients.size,
        revenue: d.revenue,
        commission: d.commission,
        commissionRatio: d.revenue > 0 ? r2((d.commission / d.revenue) * 100) : 0,
      }))
      .sort((a, b) => b.commission - a.commission)
      .slice(0, 10)

    const totalVisits = registrationsYear.length
    const uniquePatients = new Set(registrationsYear.map(r => r.patientId)).size
    const arpv = totalVisits > 0 ? r2(totalRevenue / totalVisits) : 0
    const costPerPatient = totalVisits > 0 ? r2(totalExpense / totalVisits) : 0

    const currentRatio = totalLiabilities > 0 ? r2(currentAssets / totalLiabilities) : null
    const debtToEquity = totalEquity > 0 ? r2((totalLiabilities / totalEquity) * 100) : 0
    const roe = totalEquity > 0 ? r2((netProfit / totalEquity) * 100) : 0
    const assetTurnover = totalAssets > 0 ? r2(totalRevenue / totalAssets) : 0

    res.json({
      year,
      isClosed,
      closingJournal,
      generatedAt: new Date().toISOString(),
      clinic: {
        name: settingMap['clinic_name'] || clinicInfo?.name || 'Klinik Pratama Yasfina',
        address: settingMap['clinic_address'] || clinicInfo?.address || '-',
        phone: settingMap['clinic_phone'] || clinicInfo?.phone || '-',
        email: settingMap['clinic_email'] || clinicInfo?.email || '-',
        leaderName: settingMap['clinic_leader_name'] || 'Direktur',
        city: settingMap['clinic_city'] || 'Bogor',
        code: settingMap['clinic_code'] || clinicInfo?.code || '-',
      },
      profitLoss: {
        revenues,
        expenses,
        totalRevenue,
        totalExpense,
        netProfit,
        netMargin,
        expenseRatio,
        prevTotalRevenue,
        prevTotalExpense,
        prevNetProfit,
      },
      balanceSheet: {
        asOf: `${year}-12-31`,
        assets,
        totalAssets,
        currentAssets,
        liabilities,
        totalLiabilities,
        equity,
        equityBeforeEarnings,
        currentYearEarnings,
        totalEquity,
        totalPasiva,
        diff: bsDiff,
      },
      ratios: {
        netMargin,
        expenseRatio,
        currentRatio,
        debtToEquity,
        roe,
        assetTurnover,
      },
      operations: {
        totalVisits,
        uniquePatients,
        newPatients: newPatientsCount,
        totalPrescriptions: prescriptionsCount,
        totalLabOrders: labOrdersCount,
        arpv,
        costPerPatient,
      },
      monthly,
      topDoctors,
    })
  } catch (e) {
    console.error('[AnnualReport] Error:', e)
    res.status(500).json({ message: (e as Error).message })
  }
}
