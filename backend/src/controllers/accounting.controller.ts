import { Request, Response } from 'express'
import { prisma } from '../lib/prisma'
import { AccountCategory } from '@prisma/client'
import { parseLocalDate, toWIBDate, getJakartaDateRef } from '../utils/date'
import { roundCurrency, isJournalBalanced } from '../utils/currency'
import { assertSufficientCashBalance, InsufficientBalanceError } from '../utils/cashBalanceGuard'
import { calculateClinicInventoryValuation } from '../utils/inventoryValuation'
import { ensureClinicInventorySynced } from '../services/inventoryLedger.service'

/**
 * Get Trial Balance (Real-time)
 */
export const getTrialBalance = async (req: Request, res: Response) => {
  try {
    const { date, clinicId } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    
    // If admin and no clinicId provided, show consolidated (null targetClinicId)
    // Otherwise, force currentClinicId or provided clinicId
    const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)
    
    let targetDate = parseLocalDate(String(date || ''), true)

    const whereAccount: any = {
      accountType: 'DETAIL',
    }
    if (targetClinicId) {
       whereAccount.OR = [{ clinicId: targetClinicId }, { clinicId: null }]
    }

    // 1. Get all detail accounts (to get opening balances)
    const accounts = await prisma.chartOfAccount.findMany({
      where: whereAccount,
      orderBy: { code: 'asc' }
    })

    // 2. Aggregate Journal Details in ONE query using groupBy
    const aggregates = await prisma.journalDetail.groupBy({
      by: ['coaId'],
      where: {
        journalEntry: {
          date: { lte: targetDate },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      _sum: {
        debit: true,
        credit: true
      }
    })

    // Create a map for quick lookup
    const aggregateMap = new Map(aggregates.map(a => [a.coaId, a._sum]))

    // 3. Combine results
    const trialBalance = accounts.map((acc) => {
      const sums = aggregateMap.get(acc.id) || { debit: 0, credit: 0 }
      const totalDebit = sums.debit || 0
      const totalCredit = sums.credit || 0
      
      let debitBalance = 0
      let creditBalance = 0

      const net = roundCurrency(totalDebit - totalCredit)
      if (acc.category === 'ASSET' || acc.category === 'EXPENSE') {
        const bal = roundCurrency(acc.openingBalance + net)
        if (bal >= 0) debitBalance = bal
        else creditBalance = roundCurrency(Math.abs(bal))
      } else {
        const bal = roundCurrency(acc.openingBalance + (totalCredit - totalDebit))
        if (bal >= 0) creditBalance = bal
        else debitBalance = roundCurrency(Math.abs(bal))
      }

      return {
        id: acc.id,
        code: acc.code,
        name: acc.name,
        category: acc.category,
        debit: debitBalance,
        credit: creditBalance
      }
    })

    // Filter: hanya tampilkan akun yang punya saldo atau opening balance
    // Akun dengan saldo 0 dan tidak ada transaksi tidak perlu ditampilkan
    // Filter: Tampilkan akun jika punya saldo (tidak nol) 
    // ATAU jika ada pergerakan transaksi (debit/credit movement > 0)
    const activeTrialBalance = trialBalance.filter(
      item => (item.debit > 0 || item.credit > 0) || (aggregateMap.has(item.id))
    )

    res.json(activeTrialBalance)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Get Profit & Loss Report
 * 
 * Implementasi Opsi C: Contra-Revenue untuk Sharing Profit Dokter
 * 
 * Struktur Laporan:
 *   Pendapatan Bruto               ← akun REVENUE dengan balance POSITIF
 *   (-) Pengurang Pendapatan       ← akun 4-0xxx (contra-revenue) + legacy 6-1102*
 *   = Pendapatan Neto Klinik
 *   (-) Beban Operasional          ← akun EXPENSE (bukan 6-1102*)
 *   = Laba Bersih
 */
export const getProfitLoss = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, clinicId } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)

    const start = parseLocalDate(String(startDate || ''), false)
    const end = parseLocalDate(String(endDate || ''), true)

    console.log('[ProfitLoss] WIB-corrected UTC Range:', { start: start.toISOString(), end: end.toISOString(), targetClinicId })

    // 1. Get all REVENUE and EXPENSE accounts
    const accounts = await prisma.chartOfAccount.findMany({
      where: {
        accountType: 'DETAIL',
        category: { in: ['REVENUE', 'EXPENSE'] },
        ...(targetClinicId ? {
          OR: [
            { clinicId: targetClinicId },
            { clinicId: null }
          ]
        } : {})
      }
    })

    console.log(`[ProfitLoss] Found ${accounts.length} accounts to check.`)

    // 2. Aggregate GL in ONE query using groupBy (kecualikan jurnal CLOSING agar laporan historis tetap muncul)
    const aggregates = await prisma.journalDetail.groupBy({
      by: ['coaId'],
      where: {
        journalEntry: {
          date: { gte: start, lte: end },
          entryType: { not: 'CLOSING' },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      _sum: { debit: true, credit: true }
    })

    const aggregateMap = new Map(aggregates.map(a => [a.coaId, a._sum]))

    // 3. Compute balances for all accounts
    const reportData = accounts.map((acc) => {
      const sums = aggregateMap.get(acc.id) || { debit: 0, credit: 0 }
      const totalDebit = sums.debit || 0
      const totalCredit = sums.credit || 0

      // P&L ignores opening balance (periodic basis)
      // REVENUE: normal balance = Credit → positive means revenue
      // EXPENSE: normal balance = Debit  → positive means cost
      const balance = roundCurrency(
        acc.category === 'REVENUE'
          ? (totalCredit - totalDebit)
          : (totalDebit - totalCredit)
      )

      return {
        code: acc.code,
        name: acc.name,
        category: acc.category,
        balance
      }
    })

    // 4. ── CONTRA-REVENUE CLASSIFICATION ──────────────────────────────────────
    //    Akun Pengurang Pendapatan diklasifikasikan sebagai:
    //    a) Akun REVENUE dengan kode prefix '4-0' (Opsi C: 4-0101, 4-0101-K001, dst)
    //    b) Akun REVENUE dengan balance NEGATIF (model debit contra)
    //    c) Legacy: Akun EXPENSE dengan kode prefix '6-1102' (Beban Jasa Medik lama)
    //       → dipindahkan ke section pengurang agar tidak merusak laporan
    // ─────────────────────────────────────────────────────────────────────────

    // Helper: apakah akun ini merupakan pengurang pendapatan (doctor share)?
    const isContraRevenue = (item: { code: string; category: string; balance: number }): boolean => {
      // Opsi C: akun 4-0xxx (contra-revenue group)
      if (item.category === 'REVENUE' && item.code.startsWith('4-0')) return true
      // Opsi C: akun revenue dengan saldo negatif (contra posting)
      if (item.category === 'REVENUE' && item.balance < 0) return true
      // Legacy: akun 6-1102 (Beban Jasa Medik) diperlakukan sebagai pengurang
      if (item.category === 'EXPENSE' && item.code.startsWith('6-1102')) return true
      return false
    }

    // 5. Separate into buckets
    const revenueItems: typeof reportData = []
    const doctorShareItems: typeof reportData = []
    const expenseItems: typeof reportData = []

    for (const item of reportData) {
      if (item.balance === 0) continue // Skip zero-balance accounts

      if (isContraRevenue(item)) {
        // Convert to absolute positive value for display purposes
        // 4-0101 gets DEBIT → balance will be negative for REVENUE → show as positive deduction
        // 6-1102 (legacy) gets DEBIT → balance positive for EXPENSE → already positive
        doctorShareItems.push({
          ...item,
          balance: roundCurrency(Math.abs(item.balance))
        })
      } else if (item.category === 'REVENUE' && item.balance > 0) {
        revenueItems.push(item)
      } else if (item.category === 'EXPENSE' && item.balance !== 0) {
        expenseItems.push(item)
      }
    }

    // 6. Calculate totals
    const totalGrossRevenue = roundCurrency(revenueItems.reduce((sum, i) => sum + i.balance, 0))
    const totalDoctorShare = roundCurrency(doctorShareItems.reduce((sum, i) => sum + i.balance, 0))
    const netClinicRevenue = roundCurrency(totalGrossRevenue - totalDoctorShare)
    const totalExpense = roundCurrency(expenseItems.reduce((sum, i) => sum + i.balance, 0))
    const netProfit = roundCurrency(netClinicRevenue - totalExpense)

    console.log('[ProfitLoss] Summary:', {
      totalGrossRevenue,
      totalDoctorShare,
      netClinicRevenue,
      totalExpense,
      netProfit,
      contraRevenueAccounts: doctorShareItems.map(i => i.code)
    })

    res.json({
      period: { start, end },
      // Pendapatan Bruto (sebelum pengurang dokter)
      revenue: revenueItems,
      totalRevenue: totalGrossRevenue,
      // Pengurang Pendapatan: Bagian Dokter (Profit Sharing)
      doctorShareDeductions: doctorShareItems,
      totalDoctorShare,
      // Pendapatan Neto Klinik (setelah dikurangi bagian dokter)
      netClinicRevenue,
      // Beban Operasional (murni, tanpa doctor fee)
      expenses: expenseItems,
      totalExpense,
      // Laba Bersih = Pendapatan Neto - Beban Operasional
      netProfit
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Get Balance Sheet (Neraca)
 */
export const getBalanceSheet = async (req: Request, res: Response) => {
  try {
    const { date, clinicId } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)
    
    let targetDate = parseLocalDate(String(date || ''), true)

    // 1. Calculate Profit/Loss up to targetDate (for "Laba Tahun Berjalan")
    const plAccounts = await prisma.chartOfAccount.findMany({
      where: {
        accountType: 'DETAIL',
        category: { in: ['REVENUE', 'EXPENSE'] },
        ...(targetClinicId ? {
          OR: [
            { clinicId: targetClinicId },
            { clinicId: null }
          ]
        } : {})
      }
    })

    const aggregatesPL = await prisma.journalDetail.groupBy({
      by: ['coaId'],
      where: {
        journalEntry: { 
          date: { lte: targetDate }, 
          ...(targetClinicId ? { clinicId: targetClinicId } : {}) 
        }
      },
      _sum: { debit: true, credit: true }
    })

    const aggregatePLMap = new Map(aggregatesPL.map(a => [a.coaId, a._sum]))

    const plResult = plAccounts.map((acc) => {
      const sums = aggregatePLMap.get(acc.id) || { debit: 0, credit: 0 }
      const totalDebit = sums.debit || 0
      const totalCredit = sums.credit || 0

      // Revenue: kredit normal → positif menambah laba
      // Expense: debit normal  → negatif mengurangi laba
      if (acc.category === 'REVENUE') {
        return (totalCredit - totalDebit)   // positif = pendapatan
      } else {
        return -(totalDebit - totalCredit)  // negatif = beban (mengurangi laba)
      }
    })

    const currentYearEarnings = plResult.reduce((sum, val) => sum + val, 0)

    // 2. Get Balance Sheet Accounts (Asset, Liability, Equity)
    const bsAccounts = await prisma.chartOfAccount.findMany({
      where: {
        accountType: 'DETAIL',
        category: { in: ['ASSET', 'LIABILITY', 'EQUITY'] },
        ...(targetClinicId ? { OR: [{ clinicId: targetClinicId }, { clinicId: null }] } : {})
      },
      orderBy: { code: 'asc' }
    })

    const aggregatesBS = await prisma.journalDetail.groupBy({
      by: ['coaId'],
      where: {
        journalEntry: {
          date: { lte: targetDate },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      _sum: { debit: true, credit: true }
    })

    const aggregateBSMap = new Map(aggregatesBS.map(a => [a.coaId, a._sum]))

    const balances = bsAccounts.map((acc) => {
      const sums = aggregateBSMap.get(acc.id) || { debit: 0, credit: 0 }
      const totalDebit = sums.debit || 0
      const totalCredit = sums.credit || 0
      const net = totalDebit - totalCredit
      
      let balance = 0
      if (acc.category === 'ASSET') {
        balance = roundCurrency(acc.openingBalance + net)
      } else {
        // Liability & Equity normal balance is Credit
        balance = roundCurrency(acc.openingBalance + (totalCredit - totalDebit))
      }

      return { code: acc.code, name: acc.name, category: acc.category, balance }
    })

    const assets = balances.filter(b => b.category === 'ASSET')
    const liabilities = balances.filter(b => b.category === 'LIABILITY')
    const equities = balances.filter(b => b.category === 'EQUITY')

    const totalAssets = roundCurrency(assets.reduce((sum, i) => sum + i.balance, 0))
    const totalLiabilities = roundCurrency(liabilities.reduce((sum, i) => sum + i.balance, 0))
    const totalEquityOnly = roundCurrency(equities.reduce((sum, i) => sum + i.balance, 0))
    const roundedCurrentYearEarnings = roundCurrency(currentYearEarnings)

    res.json({
      date: targetDate,
      assets,
      totalAssets,
      liabilities,
      totalLiabilities,
      equity: [
        ...equities,
        { code: '3-9999', name: 'Laba Tahun Berjalan', category: 'EQUITY', balance: roundedCurrentYearEarnings }
      ],
      currentYearEarnings: roundedCurrentYearEarnings,
      totalEquity: roundCurrency(totalEquityOnly + roundedCurrentYearEarnings),
      totalLiabilitiesAndEquity: roundCurrency(totalLiabilities + totalEquityOnly + roundedCurrentYearEarnings)
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Get General Ledger (Rincian per Akun)
 */
export const getGeneralLedger = async (req: Request, res: Response) => {
  try {
    const { coaId, startDate, endDate, clinicId, page, limit } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)

    const start = parseLocalDate(String(startDate || ''), false)
    const end = parseLocalDate(String(endDate || ''), true)

    const l = Number(limit) || 50
    const skip = (Number(page || 1) - 1) * l
    const p = Number(page) || 1

    // --- Mode A: Global Ledger (No specific COA) ---
    // Tampilkan per JournalEntry (bukan per JournalDetail) agar lebih mudah dibaca
    if (!coaId || coaId === '' || coaId === 'all') {
      const totalJournals = await prisma.journalEntry.count({
        where: {
          date: { gte: start, lte: end },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      })

      const journals = await prisma.journalEntry.findMany({
        where: {
          date: { gte: start, lte: end },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        },
        include: {
          details: {
            include: { coa: { select: { code: true, name: true, category: true } } },
            orderBy: { debit: 'desc' } // Debit entries first within each journal
          }
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], // Terbaru di atas
        skip,
        take: l
      })

      const transactions = journals.map(j => ({
        id: j.id,
        date: j.date,
        description: j.description,
        referenceNo: j.referenceNo,
        entryType: j.entryType,
        totalDebit: roundCurrency(j.details.reduce((s, d) => s + d.debit, 0)),
        totalCredit: roundCurrency(j.details.reduce((s, d) => s + d.credit, 0)),
        details: j.details.map(d => ({
          id: d.id,
          coaCode: d.coa.code,
          coaName: d.coa.name,
          coaCategory: d.coa.category,
          debit: roundCurrency(d.debit),
          credit: roundCurrency(d.credit),
          description: d.description
        }))
      }))

      return res.json({
        account: { code: 'ALL', name: 'Semua Akun', category: 'ALL' },
        period: { start, end },
        initialBalance: 0,
        openingBalance: 0,
        transactions,
        finalBalance: 0,
        meta: {
          total: totalJournals,
          page: p,
          limit: l,
          totalPages: Math.ceil(totalJournals / l)
        }
      })
    }

    // --- Mode B: Specific Account Ledger ---
    const account = await prisma.chartOfAccount.findUnique({ where: { id: coaId as string } })
    if (!account) return res.status(404).json({ message: 'Account not found' })

    // 1. Saldo awal absolut (sebelum periode dimulai)
    const beforeStartAgg = await prisma.journalDetail.aggregate({
      where: {
        coaId: account.id,
        journalEntry: {
          date: { lt: start },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      _sum: { debit: true, credit: true }
    })
    const prevDebit = beforeStartAgg._sum.debit || 0
    const prevCredit = beforeStartAgg._sum.credit || 0
    let openingBalance = account.openingBalance
    if (account.category === 'ASSET' || account.category === 'EXPENSE') {
      openingBalance = roundCurrency(openingBalance + (prevDebit - prevCredit))
    } else {
      openingBalance = roundCurrency(openingBalance + (prevCredit - prevDebit))
    }

    // 2. Saldo Akhir Periode (untuk menghitung running balance mundur dari atas)
    const periodAgg = await prisma.journalDetail.aggregate({
      where: {
        coaId: account.id,
        journalEntry: {
          date: { gte: start, lte: end },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      _sum: { debit: true, credit: true }
    })
    const periodDebit = periodAgg._sum.debit || 0
    const periodCredit = periodAgg._sum.credit || 0
    let finalBalance = openingBalance
    if (account.category === 'ASSET' || account.category === 'EXPENSE') {
      finalBalance = roundCurrency(finalBalance + (periodDebit - periodCredit))
    } else {
      finalBalance = roundCurrency(finalBalance + (periodCredit - periodDebit))
    }

    // 3. Total transaksi dalam periode (untuk pagination)
    const totalTransactions = await prisma.journalDetail.count({
      where: {
        coaId: account.id,
        journalEntry: {
          date: { gte: start, lte: end },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      }
    })

    // 4. Saldo di baris paling atas halaman ini
    // Kita cari total mutasi dari transaksi yang "lebih baru" dari halaman ini
    const newerTransactions = await prisma.journalDetail.findMany({
      where: {
        coaId: account.id,
        journalEntry: {
          date: { gte: start, lte: end },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      orderBy: [
        { journalEntry: { date: 'desc' } },
        { journalEntry: { createdAt: 'desc' } }
      ],
      take: skip,
      select: { debit: true, credit: true }
    })
    const newerDebit = newerTransactions.reduce((sum, d) => sum + d.debit, 0)
    const newerCredit = newerTransactions.reduce((sum, d) => sum + d.credit, 0)

    let pageStartBalance = finalBalance
    if (account.category === 'ASSET' || account.category === 'EXPENSE') {
      pageStartBalance = roundCurrency(pageStartBalance - (newerDebit - newerCredit))
    } else {
      pageStartBalance = roundCurrency(pageStartBalance - (newerCredit - newerDebit))
    }

    // 5. Ambil transaksi halaman ini (Urutan DESC: Terbaru di atas)
    const details = await prisma.journalDetail.findMany({
      where: {
        coaId: account.id,
        journalEntry: {
          date: { gte: start, lte: end },
          ...(targetClinicId ? { clinicId: targetClinicId } : {})
        }
      },
      include: { journalEntry: true },
      orderBy: [
        { journalEntry: { date: 'desc' } },
        { journalEntry: { createdAt: 'desc' } }
      ],
      skip,
      take: l
    })

    // 6. Hitung running balance dari atas ke bawah (Mundur)
    let currentBalance = pageStartBalance
    const transactions = details.map(d => {
      const rowBalance = roundCurrency(currentBalance)
      // Kurangi efek transaksi ini untuk mendapatkan saldo baris berikutnya (yang lebih lama)
      if (account.category === 'ASSET' || account.category === 'EXPENSE') {
        currentBalance = roundCurrency(currentBalance - (d.debit - d.credit))
      } else {
        currentBalance = roundCurrency(currentBalance - (d.credit - d.debit))
      }
      return {
        id: d.id,
        date: d.journalEntry.date,
        description: d.description || d.journalEntry.description,
        referenceNo: d.journalEntry.referenceNo,
        entryType: d.journalEntry.entryType,
        debit: roundCurrency(d.debit),
        credit: roundCurrency(d.credit),
        balance: rowBalance
      }
    })

    res.json({
      account: { code: account.code, name: account.name, category: account.category },
      period: { start, end },
      initialBalance: openingBalance, // Saldo awal periode
      openingBalance: openingBalance, // Kompatibilitas untuk Print Preview
      finalBalance: finalBalance,     // Saldo akhir periode
      transactions,
      meta: {
        total: totalTransactions,
        page: p,
        limit: l,
        totalPages: Math.ceil(totalTransactions / l)
      }
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Create Journal Entry (Manual)
 */
export const createJournalEntry = async (req: Request, res: Response) => {
  try {
    const { date, description, referenceNo, details, clinicId } = req.body
    const targetClinicId = clinicId || (req as any).clinicId

    if (!details || !Array.isArray(details) || details.length < 2) {
      return res.status(400).json({ message: 'Jurnal minimal terdiri dari 2 baris (Debet & Kredit)' })
    }

    // Validate balance with monetary rounding
    const rawDebit = details.reduce((sum, d) => sum + (Number(d.debit) || 0), 0)
    const rawCredit = details.reduce((sum, d) => sum + (Number(d.credit) || 0), 0)
    const balanceCheck = isJournalBalanced(rawDebit, rawCredit)

    if (!balanceCheck.balanced) {
      return res.status(400).json({ message: `Jurnal tidak seimbang (D: ${balanceCheck.debit}, K: ${balanceCheck.credit}). Selisih: ${balanceCheck.diff}` })
    }

    // Validasi saldo Kas/Bank untuk setiap pengurangan (Kredit) pada jurnal manual
    const creditByCoa = new Map<string, number>()
    for (const d of details) {
      const creditVal = roundCurrency(Number(d.credit) || 0) - roundCurrency(Number(d.debit) || 0)
      if (creditVal > 0 && d.coaId) {
        creditByCoa.set(d.coaId, roundCurrency((creditByCoa.get(d.coaId) || 0) + creditVal))
      }
    }
    for (const [coaId, netOut] of creditByCoa.entries()) {
      await assertSufficientCashBalance(prisma, coaId, netOut, targetClinicId)
    }

    const journal = await prisma.journalEntry.create({
      data: {
        date: parseLocalDate(String(date)),
        description,
        referenceNo,
        clinicId: targetClinicId,
        details: {
          create: details.map(d => ({
            coaId: d.coaId,
            debit: roundCurrency(d.debit),
            credit: roundCurrency(d.credit),
            description: d.description
          }))
        }
      },
      include: { details: { include: { coa: true } } }
    })

    res.status(201).json(journal)
  } catch (e: any) {
    res.status(e instanceof InsufficientBalanceError ? 400 : 500).json({ message: e.message })
  }
}

/**
 * Get Year-End Closing Readiness Status (Pre-Flight Audit)
 */
export const getYearEndClosingStatus = async (req: Request, res: Response) => {
    try {
        const yearParam = Number(req.query.year)
        const year = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100
            ? yearParam
            : new Date().getFullYear() - 1
        const currentClinicId = (req as any).clinicId
        const isAdminView = (req as any).isAdminView
        const targetClinicId = req.query.clinicId
            ? String(req.query.clinicId)
            : (isAdminView ? undefined : currentClinicId)
        const closingClinicId = targetClinicId || currentClinicId

        const start = parseLocalDate(`${year}-01-01`, false)
        const end = parseLocalDate(`${year}-12-31`, true)

        const [
            existingClosing,
            plAccounts,
            plAggs,
            sysRE,
            unpostedInvoices,
            unpostedCorporate,
            allJournals,
            cashCoas,
            cashAggs,
        ] = await Promise.all([
            prisma.journalEntry.findFirst({
                where: {
                    entryType: 'CLOSING',
                    date: { gte: start, lte: end },
                    ...(closingClinicId ? { clinicId: closingClinicId } : {}),
                },
                select: { id: true, referenceNo: true, date: true, description: true },
            }),
            prisma.chartOfAccount.findMany({
                where: {
                    accountType: 'DETAIL',
                    category: { in: ['REVENUE', 'EXPENSE'] },
                    ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {}),
                },
                select: { id: true, code: true, name: true, category: true },
            }),
            prisma.journalDetail.groupBy({
                by: ['coaId'],
                where: {
                    journalEntry: {
                        date: { gte: start, lte: end },
                        entryType: { not: 'CLOSING' },
                        ...(closingClinicId ? { clinicId: closingClinicId } : {}),
                    },
                },
                _sum: { debit: true, credit: true },
            }),
            prisma.systemAccount.findFirst({
                where: {
                    key: 'RETAINED_EARNINGS',
                    ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {}),
                },
                include: { coa: { select: { id: true, code: true, name: true } } },
                orderBy: { clinicId: 'desc' },
            }),
            prisma.invoice.findMany({
                where: {
                    invoiceDate: { gte: start, lte: end },
                    status: 'paid',
                    isPosted: false,
                    ...(closingClinicId ? { clinicId: closingClinicId } : {}),
                },
                select: { id: true, invoiceNo: true, total: true },
            }),
            (prisma as any).corporateInvoice.findMany({
                where: {
                    invoiceDate: { gte: start, lte: end },
                    status: 'paid',
                    isPosted: false,
                    ...(closingClinicId ? { clinicId: closingClinicId } : {}),
                },
                select: { id: true, invoiceNo: true, total: true },
            }),
            prisma.journalEntry.findMany({
                where: {
                    date: { gte: start, lte: end },
                    ...(closingClinicId ? { clinicId: closingClinicId } : {}),
                },
                select: {
                    id: true,
                    referenceNo: true,
                    details: { select: { debit: true, credit: true } },
                },
            }),
            prisma.chartOfAccount.findMany({
                where: {
                    accountType: 'DETAIL',
                    code: { startsWith: '1-11' },
                    ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {}),
                },
                select: { id: true, code: true, name: true, openingBalance: true },
                orderBy: { code: 'asc' },
            }),
            prisma.journalDetail.groupBy({
                by: ['coaId'],
                where: {
                    journalEntry: {
                        date: { lte: end },
                        ...(closingClinicId ? { clinicId: closingClinicId } : {}),
                    },
                },
                _sum: { debit: true, credit: true },
            }),
        ])

        const fallbackRE = !sysRE?.coa
            ? await prisma.chartOfAccount.findFirst({
                where: {
                    code: { startsWith: '3-2001' },
                    ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {}),
                },
                select: { id: true, code: true, name: true },
                orderBy: { clinicId: 'desc' },
              })
            : null
        const retainedEarningsAccount = sysRE?.coa || fallbackRE || null

        const aggMap = new Map(plAggs.map(a => [a.coaId, a._sum]))
        let totalRevenue = 0
        let totalExpense = 0
        let activeAccountsCount = 0
        for (const acc of plAccounts) {
            const sums = aggMap.get(acc.id) || { debit: 0, credit: 0 }
            const bal = roundCurrency(
                acc.category === 'REVENUE'
                    ? (sums.credit || 0) - (sums.debit || 0)
                    : (sums.debit || 0) - (sums.credit || 0)
            )
            if (bal !== 0) {
                activeAccountsCount++
                if (acc.category === 'REVENUE') totalRevenue = roundCurrency(totalRevenue + bal)
                else totalExpense = roundCurrency(totalExpense + bal)
            }
        }
        const netProfit = roundCurrency(totalRevenue - totalExpense)

        let unbalancedCount = 0
        const unbalancedRefs: string[] = []
        for (const j of allJournals) {
            const d = j.details.reduce((s, x) => s + Number(x.debit || 0), 0)
            const cr = j.details.reduce((s, x) => s + Number(x.credit || 0), 0)
            if (Math.abs(d - cr) > 0.05) {
                unbalancedCount++
                if (unbalancedRefs.length < 5) unbalancedRefs.push(j.referenceNo || j.id)
            }
        }

        const cashAggMap = new Map(cashAggs.map(a => [a.coaId, a._sum]))
        const negativeCashAccounts = cashCoas
            .map((acc) => {
                const sums = cashAggMap.get(acc.id) || { debit: 0, credit: 0 }
                const balance = roundCurrency((acc.openingBalance || 0) + (sums.debit || 0) - (sums.credit || 0))
                return { code: acc.code, name: acc.name, balance }
            })
            .filter(a => a.balance < -0.01)

        const unpostedInvoicesTotal = roundCurrency(
            unpostedInvoices.reduce((s, i) => s + Number(i.total || 0), 0)
        )
        const unpostedCorporateTotal = roundCurrency(
            unpostedCorporate.reduce((s: number, i: any) => s + Number(i.total || 0), 0)
        )

        const isClosed = Boolean(existingClosing)
        const canClose = !isClosed && unbalancedCount === 0 && Boolean(retainedEarningsAccount) && activeAccountsCount > 0

        res.json({
            year,
            isClosed,
            closingJournal: existingClosing,
            retainedEarningsAccount,
            summary: {
                totalRevenue,
                totalExpense,
                netProfit,
                activeAccountsCount,
                totalPLAccounts: plAccounts.length,
            },
            checks: {
                totalJournals: allJournals.length,
                unbalancedCount,
                unbalancedRefs,
                unpostedInvoicesCount: unpostedInvoices.length,
                unpostedInvoicesTotal,
                unpostedCorporateCount: unpostedCorporate.length,
                unpostedCorporateTotal,
                unpostedCorporateRefs: unpostedCorporate.map((c: any) => c.invoiceNo),
                negativeCashAccounts,
            },
            canClose,
        })
    } catch (e) {
        res.status(500).json({ message: (e as Error).message })
    }
}

/**
 * Process Year-End Closing (Tutup Buku)
 */
export const postYearEndClosing = async (req: Request, res: Response) => {
    try {
        const { year, clinicId } = req.body
        const currentClinicId = (req as any).clinicId
        const isAdminView = (req as any).isAdminView
        const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)

        if (!year) return res.status(400).json({ message: 'Tahun (Year) wajib diisi' })

        const start = parseLocalDate(`${year}-01-01`, false)
        const end = parseLocalDate(`${year}-12-31`, true)
        const closingClinicId = targetClinicId || currentClinicId

        // 1. Check if already closed
        const existingClosing = await prisma.journalEntry.findFirst({
            where: {
                entryType: 'CLOSING',
                date: { gte: start, lte: end },
                ...(closingClinicId ? { clinicId: closingClinicId } : {})
            }
        })

        if (existingClosing) {
            return res.status(400).json({ message: `Tutup Buku untuk tahun ${year} sudah dilakukan.` })
        }

        // 1b. Safety check: ensure zero unbalanced journals in target year
        const journalsCheck = await prisma.journalEntry.findMany({
            where: {
                date: { gte: start, lte: end },
                ...(closingClinicId ? { clinicId: closingClinicId } : {})
            },
            select: { referenceNo: true, details: { select: { debit: true, credit: true } } }
        })
        const unbalanced = journalsCheck.find(j => {
            const d = j.details.reduce((s, x) => s + Number(x.debit || 0), 0)
            const c = j.details.reduce((s, x) => s + Number(x.credit || 0), 0)
            return Math.abs(d - c) > 0.05
        })
        if (unbalanced) {
            return res.status(400).json({
                message: `Tidak dapat menutup buku: ditemukan jurnal tidak seimbang (${unbalanced.referenceNo || 'tanpa ref'}). Perbaiki terlebih dahulu.`
            })
        }

        // 2. Fetch all Rev/Exp Detail accounts
        const accounts = await prisma.chartOfAccount.findMany({
            where: {
                accountType: 'DETAIL',
                category: { in: ['REVENUE', 'EXPENSE'] },
                ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {})
            }
        })

        // 3. Find Retained Earnings account
        const sysAccount = await prisma.systemAccount.findFirst({
            where: {
                key: 'RETAINED_EARNINGS',
                ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {})
            },
            orderBy: { clinicId: 'desc' }
        })

        // Fallback to searching by code if not mapped — gunakan 3-2001 (Laba Ditahan)
        const reCoa = sysAccount
            ? await prisma.chartOfAccount.findUnique({ where: { id: sysAccount.coaId } })
            : await prisma.chartOfAccount.findFirst({
                where: {
                    code: { startsWith: '3-2001' },
                    ...(closingClinicId ? { OR: [{ clinicId: closingClinicId }, { clinicId: null }] } : {})
                },
                orderBy: { clinicId: 'desc' }
              })

        if (!reCoa) {
            throw new Error('Akun Laba Ditahan (Retained Earnings) tidak ditemukan atau belum dipetakan di System Accounts.')
        }

        // 4. Calculate Net Balances in ONE single groupBy query (avoids remote DB transaction timeout)
        const result = await prisma.$transaction(async (tx) => {
            const groupedAggs = await tx.journalDetail.groupBy({
                by: ['coaId'],
                where: {
                    coaId: { in: accounts.map(a => a.id) },
                    journalEntry: {
                        date: { gte: start, lte: end },
                        entryType: { not: 'CLOSING' },
                        ...(closingClinicId ? { clinicId: closingClinicId } : {})
                    }
                },
                _sum: { debit: true, credit: true }
            })
            const aggMap = new Map(groupedAggs.map(a => [a.coaId, a._sum]))

            const closingDetails: { coaId: string; debit: number; credit: number; description: string }[] = []
            let totalProfitLoss = 0

            for (const acc of accounts) {
                const sums = aggMap.get(acc.id) || { debit: 0, credit: 0 }
                const debit = sums.debit || 0
                const credit = sums.credit || 0
                const balance = roundCurrency(acc.category === 'REVENUE' ? (credit - debit) : (debit - credit))

                if (balance !== 0) {
                    if (acc.category === 'REVENUE') {
                        closingDetails.push({
                            coaId: acc.id,
                            debit: balance > 0 ? balance : 0,
                            credit: balance < 0 ? Math.abs(balance) : 0,
                            description: `Penutupan Akun ${acc.name} - Tahun ${year}`
                        })
                        totalProfitLoss = roundCurrency(totalProfitLoss + balance)
                    } else {
                        closingDetails.push({
                            coaId: acc.id,
                            debit: balance < 0 ? Math.abs(balance) : 0,
                            credit: balance > 0 ? balance : 0,
                            description: `Penutupan Akun ${acc.name} - Tahun ${year}`
                        })
                        totalProfitLoss = roundCurrency(totalProfitLoss - balance)
                    }
                }
            }

            if (closingDetails.length === 0) {
                throw new Error('Tidak ada transaksi untuk ditutup pada tahun ini.')
            }

            // 5. Add Retained Earnings entry
            if (totalProfitLoss > 0) {
                closingDetails.push({
                    coaId: reCoa.id,
                    debit: 0,
                    credit: roundCurrency(totalProfitLoss),
                    description: `Pemindahan Laba Bersih Tahun ${year} ke Laba Ditahan`
                })
            } else if (totalProfitLoss < 0) {
                closingDetails.push({
                    coaId: reCoa.id,
                    debit: roundCurrency(Math.abs(totalProfitLoss)),
                    credit: 0,
                    description: `Pemindahan Rugi Bersih Tahun ${year} ke Laba Ditahan`
                })
            }

            // 6. Create Closing Journal (pada 31 Desember WIB)
            const journal = await tx.journalEntry.create({
                data: {
                    date: new Date(`${year}-12-31T12:00:00.000+07:00`),
                    description: `Tutup Buku Tahunan - Periode ${year}`,
                    referenceNo: `CLOSE-${year}`,
                    entryType: 'CLOSING',
                    clinicId: closingClinicId,
                    details: {
                        create: closingDetails
                    }
                }
            })

            return journal
        }, { maxWait: 10000, timeout: 60000 })

        res.status(201).json({ message: 'Tutup Buku berhasil diproses.', data: result })
    } catch (e) {
        res.status(500).json({ message: (e as Error).message })
    }
}

/**
 * Resolve all inventory COA accounts (Obat 1-1301, Alkes 1-1302, Skincare 1-1303, etc.)
 * and the primary inventory account for reconciliation.
 */
async function resolveReconciliationInventoryAccounts(targetClinicId: string) {
  const sysAccounts = await prisma.systemAccount.findMany({
    where: {
      key: { in: ['INVENTORY_ACCOUNT', 'INVENTORY_MEDICINE', 'INVENTORY_ALKES', 'INVENTORY_SKINCARE'] },
      OR: [{ clinicId: targetClinicId }, { clinicId: null }]
    },
    include: { coa: true },
    orderBy: { clinicId: 'desc' }
  })

  const categoryCoas = await prisma.chartOfAccount.findMany({
    where: {
      accountType: 'DETAIL',
      category: 'ASSET',
      code: { startsWith: '1-13' },
      OR: [{ clinicId: targetClinicId }, { clinicId: null }]
    },
    orderBy: [{ clinicId: 'desc' }, { code: 'asc' }]
  })

  const uniqueCoaMap = new Map<string, typeof categoryCoas[0]>()
  for (const sa of sysAccounts) {
    if (sa.coa && sa.coa.category === 'ASSET' && sa.coa.accountType === 'DETAIL') {
      uniqueCoaMap.set(sa.coa.id, sa.coa)
    }
  }
  for (const coa of categoryCoas) {
    uniqueCoaMap.set(coa.id, coa)
  }

  const allInventoryCoas = Array.from(uniqueCoaMap.values())
  if (allInventoryCoas.length === 0) {
    throw new Error('Akun Persediaan tidak ditemukan untuk klinik ini. Pastikan COA 1-1301/1-1302/1-1303 tersedia atau Inventory Account telah dipetakan.')
  }

  // Primary account for display/default adjustment
  const primaryCoa =
    allInventoryCoas.find(c => c.code.startsWith('1-1301') && c.clinicId === targetClinicId) ||
    allInventoryCoas.find(c => c.code.startsWith('1-1301')) ||
    allInventoryCoas[0]

  return { primaryCoa, allInventoryCoas }
}

/**
 * Get Reconciliation Data (GL Balance vs Physical Inventory Value)
 */
export const getReconciliationData = async (req: Request, res: Response) => {
  try {
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const { clinicId } = req.query
    const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)

    if (!targetClinicId) {
      return res.status(400).json({ message: 'Clinic ID wajib disertakan.' })
    }

    await ensureClinicInventorySynced(targetClinicId)

    // 1. Dapatkan seluruh akun Persediaan yang aktif untuk rekonsiliasi (Obat, Alkes, Skincare)
    const { primaryCoa: coaPersediaan, allInventoryCoas } = await resolveReconciliationInventoryAccounts(targetClinicId)
    const inventoryCoaIds = allInventoryCoas.map(c => c.id)

    // 2. Dapatkan akun Penyesuaian/Tuslah (4-1302-K001 / 5-1101 / 3-2001)
    let coaTuslah = await prisma.chartOfAccount.findFirst({
      where: { code: { startsWith: '4-1302' }, OR: [{ clinicId: targetClinicId }, { clinicId: null }] },
      orderBy: { clinicId: 'desc' }
    })
    if (!coaTuslah) {
      coaTuslah = await prisma.chartOfAccount.findFirst({
        where: { code: { startsWith: '5-1101' }, OR: [{ clinicId: targetClinicId }, { clinicId: null }] },
        orderBy: { clinicId: 'desc' }
      })
    }
    if (!coaTuslah) {
      coaTuslah = await prisma.chartOfAccount.findFirst({
        where: { code: { startsWith: '4-' }, OR: [{ clinicId: targetClinicId }, { clinicId: null }] },
        orderBy: { clinicId: 'desc' }
      })
    }

    // 3. Hitung Saldo GL Persediaan (Gabungan seluruh COA Persediaan 1-13xx cabang ini)
    const aggregate = await prisma.journalDetail.aggregate({
      where: {
        coaId: { in: inventoryCoaIds },
        journalEntry: { clinicId: targetClinicId }
      },
      _sum: { debit: true, credit: true }
    })
    const totalDebit = aggregate._sum.debit || 0
    const totalCredit = aggregate._sum.credit || 0
    const totalOpening = allInventoryCoas
      .filter(c => c.clinicId === targetClinicId || c.clinicId === null)
      .reduce((sum, c) => sum + (c.openingBalance || 0), 0)
    const glBalance = roundCurrency(totalOpening + (totalDebit - totalCredit))

    // 4. Hitung Nilai Fisik Persediaan menggunakan kalkulasi terpadu (100% identik dengan Modul Stok & Executive Summary)
    const valuation = await calculateClinicInventoryValuation(prisma, {
      branchId: targetClinicId,
    })

    const physicalValue = valuation.totalPhysicalValue
    const stockDetails = valuation.stockRows.map((row) => ({
      id: row.id,
      name: row.name,
      sku: row.sku,
      quantity: row.quantity,
      purchasePrice: row.purchasePrice,
      totalValue: row.totalValue,
    }))

    const discrepancy = roundCurrency(glBalance - physicalValue)

    // 5. Ambil Jurnal Penyesuaian Terakhir (History)
    const recentAdjustments = await prisma.journalEntry.findMany({
      where: {
        clinicId: targetClinicId,
        referenceNo: { startsWith: 'ADJ-' }
      },
      include: {
        details: {
          include: {
            coa: { select: { code: true, name: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 10
    })

    res.json({
      glBalance,
      physicalValue,
      discrepancy,
      inventoryAccount: {
        id: coaPersediaan.id,
        code: coaPersediaan.code,
        name: allInventoryCoas.length > 1 ? `${coaPersediaan.name} (+${allInventoryCoas.length - 1} akun persediaan)` : coaPersediaan.name
      },
      adjustmentAccount: coaTuslah ? {
        id: coaTuslah.id,
        code: coaTuslah.code,
        name: coaTuslah.name
      } : null,
      stockDetails: stockDetails.sort((a, b) => b.totalValue - a.totalValue).slice(0, 15),
      recentAdjustments: recentAdjustments.map(j => ({
        id: j.id,
        date: j.date,
        referenceNo: j.referenceNo,
        description: j.description,
        totalAmount: roundCurrency(j.details.reduce((sum, d) => sum + d.debit, 0)),
        details: j.details.map(d => ({
          coaCode: d.coa.code,
          coaName: d.coa.name,
          debit: roundCurrency(d.debit),
          credit: roundCurrency(d.credit),
          description: d.description
        }))
      }))
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Create Reconciliation Journal Adjustment
 */
export const postReconciliation = async (req: Request, res: Response) => {
  try {
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const { clinicId, amount, description, debitCoaId, creditCoaId } = req.body
    const targetClinicId = clinicId ? String(clinicId) : (isAdminView ? undefined : currentClinicId)

    if (!targetClinicId) {
      return res.status(400).json({ message: 'Clinic ID wajib disertakan.' })
    }

    const valueAmount = roundCurrency(Number(amount))
    if (!valueAmount || valueAmount <= 0) {
      return res.status(400).json({ message: 'Jumlah nominal rekonsiliasi harus lebih besar dari 0.' })
    }

    if (!debitCoaId || !creditCoaId) {
      return res.status(400).json({ message: 'Akun Debet & Kredit harus ditentukan.' })
    }

    // Generate dynamic referenceNo based on current WIB YYYYMM
    const count = await prisma.journalEntry.count({
      where: { clinicId: targetClinicId, referenceNo: { startsWith: 'ADJ-' } }
    })
    const yyyymm = getJakartaDateRef().slice(0, 6)
    const referenceNo = `ADJ-${yyyymm}-${String(count + 1).padStart(4, '0')}`

    const journal = await prisma.journalEntry.create({
      data: {
        clinicId: targetClinicId,
        date: toWIBDate(),
        description: description || 'Jurnal Penyesuaian Rekonsiliasi Persediaan',
        referenceNo,
        entryType: 'MANUAL',
        details: {
          create: [
            {
              coaId: debitCoaId,
              debit: valueAmount,
              credit: 0,
              description: 'Penyesuaian Debet Rekonsiliasi'
            },
            {
              coaId: creditCoaId,
              debit: 0,
              credit: valueAmount,
              description: 'Penyesuaian Kredit Rekonsiliasi'
            }
          ]
        }
      },
      include: {
        details: {
          include: { coa: true }
        }
      }
    })

    res.status(201).json({
      message: 'Jurnal Penyesuaian Rekonsiliasi berhasil dibuat.',
      data: journal
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}
