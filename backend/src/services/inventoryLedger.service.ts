/**
 * InventoryLedgerService
 * =====================
 * Menghubungkan transaksi stok fisik ke General Ledger (GL) menggunakan COA yang sudah ditentukan.
 *
 * Accounting Rules:
 *  - Stok Masuk (Procurement GRN):
 *      Debit  1-1301/1302/1303 (Persediaan sesuai kategori)
 *      Kredit 2-1101            (Hutang Dagang)
 *
 *  - Stok Keluar / Penjualan (Dispensing):
 *      Debit  5-1101            (HPP Obat-obatan)
 *      Kredit 1-1301/1302/1303  (Persediaan sesuai kategori)
 *
 *  - Penyesuaian Positif (ADJUSTMENT +):
 *      Debit  1-1301/1302/1303  (Persediaan)
 *      Kredit 3-2001            (Laba Ditahan / Equity)
 *
 *  - Penyesuaian Negatif (ADJUSTMENT -):
 *      Debit  5-1101            (HPP / Beban)
 *      Kredit 1-1301/1302/1303  (Persediaan)
 *
 *  - Transfer Keluar (TRANSFER OUT):
 *      Debit  1-1301/1302/1303 (Persediaan Cabang Tujuan — dicatat di cabang tujuan)
 *      Kredit 1-1301/1302/1303 (Persediaan Cabang Asal)
 *      → Dicatat sebagai dua jurnal terpisah per cabang.
 *
 *  - Saldo Awal Go-Live (Opening Balance):
 *      Debit  1-1301/1302/1303  (Persediaan)
 *      Kredit 3-1001            (Modal Disetor / Equity)
 *
 * Timezone: Semua tanggal jurnal dikompensasi UTC+7 (WIB).
 */

import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma'
import { CacheService } from '../lib/cache'
import { roundCurrency } from '../utils/currency'
import { classifyInventoryCategory, resolveStockUnitCost, resolveStockSellingPrice } from '../utils/inventoryValuation'
import { InventoryService } from './inventory.service'

// ─── Constants ────────────────────────────────────────────────────────────────

/** UTC offset untuk WIB (UTC+7) dalam milidetik */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000

/**
 * Konversi timestamp UTC ke tanggal WIB (jam 00:00:00 WIB).
 * Mencegah transaksi subuh (00:00–06:59 UTC) masuk ke tanggal sebelumnya di buku besar.
 */
function toWIBDate(utcDate: Date): Date {
  const wibMs = utcDate.getTime() + WIB_OFFSET_MS
  const wib = new Date(wibMs)
  // Kembalikan sebagai UTC midnight agar Prisma menyimpan dengan benar
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()))
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type MutationType = 'IN' | 'OUT' | 'ADJUSTMENT' | 'TRANSFER' | 'RETURN' | 'OPENING_BALANCE'

export interface SyncResult {
  journalEntryId: string
  referenceNo: string
  description: string
  totalDebit: number
  totalCredit: number
  skipped?: boolean
  skipReason?: string
}

// ─── COA Resolution Helpers ───────────────────────────────────────────────────

/**
 * Resolusi akun COA dari SystemAccount atau fallback ke kode COA langsung.
 * Urutan prioritas: SystemAccount (clinic-specific) → SystemAccount (global) → COA by code
 */
async function resolveAccount(
  tx: Prisma.TransactionClient,
  key: string,
  fallbackCode: string,
  clinicId: string
): Promise<{ id: string; code: string; name: string }> {
  // 1. Cari di SystemAccount (clinic-specific dulu, lalu global)
  const sysAccount = await tx.systemAccount.findFirst({
    where: {
      key,
      OR: [{ clinicId }, { clinicId: null }],
    },
    include: { coa: true },
    orderBy: { clinicId: 'desc' }, // clinic-specific lebih prioritas
  })

  if (sysAccount?.coa) {
    return { id: sysAccount.coa.id, code: sysAccount.coa.code, name: sysAccount.coa.name }
  }

  // 2. Fallback ke kode COA langsung (mendukung kode spesifik klinik seperti 2-1101-K001)
  const coa = await tx.chartOfAccount.findFirst({
    where: {
      code: { startsWith: fallbackCode },
      accountType: 'DETAIL',
      OR: [{ clinicId }, { clinicId: null }],
    },
    orderBy: [{ clinicId: 'desc' }, { code: 'asc' }],
  })

  if (!coa) {
    throw new Error(
      `Akun COA tidak ditemukan: key="${key}", fallback="${fallbackCode}". ` +
      `Pastikan System Accounts sudah dikonfigurasi atau COA dengan kode ${fallbackCode} tersedia.`
    )
  }

  return { id: coa.id, code: coa.code, name: coa.name }
}

/**
 * Tentukan akun Persediaan (1-1301/1302/1303) berdasarkan kategori produk.
 * Mapping: MEDICINE/OBAT → 1-1301, ALKES → 1-1302, SKINCARE → 1-1303
 *
 * Key priority (tiered fallback):
 *   INVENTORY_MEDICINE / INVENTORY_ALKES / INVENTORY_SKINCARE
 *   → COA spesifik kategori (1-1301 / 1-1302 / 1-1303)
 *   → INVENTORY_ACCOUNT (key lama yang sudah ada di DB)
 *   → COA fallback 1-1301
 */
export async function resolveInventoryAccount(
  tx: Prisma.TransactionClient,
  productId: string,
  clinicId: string
): Promise<{ id: string; code: string; name: string }> {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: {
      productName: true,
      masterProduct: {
        select: {
          productCategory: {
            select: { categoryName: true }
          }
        }
      }
    },
  })

  const categoryName = product?.masterProduct?.productCategory?.categoryName || ''
  const { coaCode, systemKey: specificKey } = classifyInventoryCategory(categoryName)

  // Tier 1: coba key spesifik per kategori (INVENTORY_MEDICINE, INVENTORY_ALKES, INVENTORY_SKINCARE)
  const specificSysAcc = await tx.systemAccount.findFirst({
    where: {
      key: specificKey,
      OR: [{ clinicId }, { clinicId: null }],
    },
    include: { coa: true },
    orderBy: { clinicId: 'desc' },
  })
  if (specificSysAcc?.coa) {
    return { id: specificSysAcc.coa.id, code: specificSysAcc.coa.code, name: specificSysAcc.coa.name }
  }

  // Tier 2: cari langsung COA spesifik kategori (1-1301 / 1-1302 / 1-1303, termasuk akhiran -K001)
  const categoryCoa = await tx.chartOfAccount.findFirst({
    where: {
      code: { startsWith: coaCode },
      accountType: 'DETAIL',
      OR: [{ clinicId }, { clinicId: null }],
    },
    orderBy: [{ clinicId: 'desc' }, { code: 'asc' }],
  })
  if (categoryCoa) {
    return { id: categoryCoa.id, code: categoryCoa.code, name: categoryCoa.name }
  }

  // Tier 3: fallback ke INVENTORY_ACCOUNT (key umum)
  const genericSysAcc = await tx.systemAccount.findFirst({
    where: {
      key: 'INVENTORY_ACCOUNT',
      OR: [{ clinicId }, { clinicId: null }],
    },
    include: { coa: true },
    orderBy: { clinicId: 'desc' },
  })
  if (genericSysAcc?.coa) {
    return { id: genericSysAcc.coa.id, code: genericSysAcc.coa.code, name: genericSysAcc.coa.name }
  }

  // Tier 4: fallback ke COA Persediaan 1-13xx mana pun yang tersedia
  const fallbackCoa = await tx.chartOfAccount.findFirst({
    where: {
      code: { startsWith: '1-13' },
      accountType: 'DETAIL',
      OR: [{ clinicId }, { clinicId: null }],
    },
    orderBy: [{ clinicId: 'desc' }, { code: 'asc' }],
  })
  if (!fallbackCoa) {
    throw new Error(
      `Akun Persediaan tidak ditemukan: key="${specificKey}", fallback="${coaCode}". ` +
      `Pastikan COA ${coaCode} tersedia atau petakan INVENTORY_ACCOUNT di System Accounts.`
    )
  }
  return { id: fallbackCoa.id, code: fallbackCoa.code, name: fallbackCoa.name }
}

// ─── Core Sync Function ───────────────────────────────────────────────────────

/**
 * syncInventoryToLedger
 * ─────────────────────
 * Fungsi utama yang menghubungkan satu transaksi stok ke General Ledger.
 * Berjalan dalam satu transaksi database (Atomicity via Prisma.$transaction).
 *
 * @param mutationId  - ID dari InventoryMutation yang akan disinkronkan
 * @param options     - Opsi tambahan (override tanggal untuk retroaktif, dll.)
 */
export async function syncInventoryToLedger(
  mutationId: string,
  options: {
    /** Override tanggal jurnal (untuk retroaktif). Default: tanggal mutasi. */
    overrideDate?: Date
    /** Jika true, skip jika jurnal sudah ada (idempotent). Default: true. */
    idempotent?: boolean
    /** Gunakan transaksi Prisma yang sudah ada (untuk nested calls). */
    tx?: Prisma.TransactionClient
  } = {}
): Promise<SyncResult> {
  const { overrideDate, idempotent = true } = options

  const runner = async (tx: Prisma.TransactionClient): Promise<SyncResult> => {
    // ── 1. Fetch Mutation ──────────────────────────────────────────────────
    const mutation = await tx.inventoryMutation.findUnique({
      where: { id: mutationId },
      include: {
        product: {
          select: {
            productName: true,
            purchasePrice: true,
            branchPrices: {
              select: { branchId: true, purchasePrice: true },
            },
            masterProduct: {
              select: {
                purchasePrice: true,
                productCategory: {
                  select: { categoryName: true }
                }
              }
            },
          },
        },
        batch: {
          select: { purchasePrice: true, batchNumber: true },
        },
      },
    })

    if (!mutation) {
      throw new Error(`InventoryMutation tidak ditemukan: ${mutationId}`)
    }

    // Mutasi ASSEMBLY sudah memiliki jurnal khusus ASSEMBLY-... dari compoundAssembly.controller
    if (mutation.referenceType === 'ASSEMBLY') {
      return {
        journalEntryId: '',
        referenceNo: `INV-MUT-${mutationId}`,
        description: 'Mutasi ASSEMBLY sudah memiliki jurnal khusus ASSEMBLY',
        totalDebit: 0,
        totalCredit: 0,
        skipped: true,
        skipReason: 'Dilewati karena mutasi ASSEMBLY sudah dijurnal pada proses produksi racikan',
      }
    }

    // ── 2. Idempotency Check ───────────────────────────────────────────────
    const referenceNo = `INV-MUT-${mutationId}`
    if (idempotent) {
      const existing = await tx.journalEntry.findFirst({
        where: { referenceNo, entryType: 'SYSTEM' },
      })
      if (existing) {
        return {
          journalEntryId: existing.id,
          referenceNo,
          description: existing.description,
          totalDebit: 0,
          totalCredit: 0,
          skipped: true,
          skipReason: 'Jurnal sudah ada (idempotent skip)',
        }
      }
    }

    // Prioritas harga terpadu (5-tier): mutation.unitCost → batch → branchPrice → product → masterProduct
    const unitCost = resolveStockUnitCost(mutation)

    const totalValue = roundCurrency(Math.abs(mutation.quantity) * unitCost)

    if (totalValue <= 0) {
      return {
        journalEntryId: '',
        referenceNo,
        description: `Mutasi ${mutation.type} - nilai 0, dilewati`,
        totalDebit: 0,
        totalCredit: 0,
        skipped: true,
        skipReason: `Nilai transaksi = 0 (unitCost=${unitCost}, qty=${mutation.quantity})`,
      }
    }

    // ── 4. Tentukan Tanggal Jurnal (UTC+7 Correction) ─────────────────────
    const journalDate = toWIBDate(overrideDate ?? mutation.createdAt)

    // ── 5. Resolve COA Accounts ───────────────────────────────────────────
    const clinicId = mutation.branchId
    const inventoryAccount = await resolveInventoryAccount(tx, mutation.productId, clinicId)

    // ── 6. Buat Jurnal Berdasarkan Tipe Mutasi ────────────────────────────
    let debitCoaId: string
    let creditCoaId: string
    let description: string

    const mutType = (mutation.referenceType === 'INTER_BRANCH_TRANSFER' ? 'TRANSFER' : mutation.type) as MutationType
    const productName = mutation.product?.productName ?? 'Produk'
    const batchInfo = mutation.batch?.batchNumber ? ` [Batch: ${mutation.batch.batchNumber}]` : ''

    switch (mutType) {
      // ── Stok Masuk (Pembelian / GRN) ──────────────────────────────────
      case 'IN': {
        const apAccount = await resolveAccount(tx, 'ACCOUNTS_PAYABLE', '2-1101', clinicId)
        debitCoaId = inventoryAccount.id   // Debit: Persediaan
        creditCoaId = apAccount.id          // Kredit: Hutang Dagang
        description = `Stok Masuk: ${productName}${batchInfo} (${mutation.referenceType ?? 'IN'} #${mutation.referenceId ?? mutationId})`
        break
      }

      // ── Stok Keluar (Penjualan / Dispensing) ──────────────────────────
      case 'OUT': {
        const cogsAccount = await resolveAccount(tx, 'COGS', '5-1101', clinicId)
        debitCoaId = cogsAccount.id         // Debit: HPP Obat-obatan
        creditCoaId = inventoryAccount.id   // Kredit: Persediaan
        description = `HPP Stok Keluar: ${productName}${batchInfo} (${mutation.referenceType ?? 'OUT'} #${mutation.referenceId ?? mutationId})`
        break
      }

      // ── Penyesuaian Stok ──────────────────────────────────────────────
      case 'ADJUSTMENT': {
        if (mutation.quantity >= 0) {
          // Penyesuaian positif: stok bertambah → Debit Persediaan, Kredit Ekuitas
          const equityAccount = await resolveAccount(tx, 'RETAINED_EARNINGS', '3-2001', clinicId)
          debitCoaId = inventoryAccount.id   // Debit: Persediaan
          creditCoaId = equityAccount.id     // Kredit: Laba Ditahan
          description = `Penyesuaian Stok (+): ${productName}${batchInfo} qty=${mutation.quantity}`
        } else {
          // Penyesuaian negatif: stok berkurang → Debit HPP, Kredit Persediaan
          const cogsAccount = await resolveAccount(tx, 'COGS', '5-1101', clinicId)
          debitCoaId = cogsAccount.id        // Debit: HPP / Beban
          creditCoaId = inventoryAccount.id  // Kredit: Persediaan
          description = `Penyesuaian Stok (-): ${productName}${batchInfo} qty=${mutation.quantity}`
        }
        break
      }

      // ── Transfer Antar Cabang ─────────────────────────────────────────
      case 'TRANSFER': {
        const equityAccount = await resolveAccount(tx, 'RETAINED_EARNINGS', '3-2001', clinicId)
        const isTransferOut = mutation.type === 'OUT' || mutation.quantity < 0
        if (isTransferOut) {
          // Transfer keluar: Kredit Persediaan, Debit akun sementara (Ekuitas sebagai clearing)
          debitCoaId = equityAccount.id      // Debit: Clearing (Ekuitas)
          creditCoaId = inventoryAccount.id  // Kredit: Persediaan
          description = `Transfer Stok Keluar: ${productName}${batchInfo} ke cabang lain`
        } else {
          // Transfer masuk: Debit Persediaan, Kredit Clearing
          debitCoaId = inventoryAccount.id   // Debit: Persediaan
          creditCoaId = equityAccount.id     // Kredit: Clearing
          description = `Transfer Stok Masuk: ${productName}${batchInfo} dari cabang lain`
        }
        break
      }

      // ── Return ke Supplier ────────────────────────────────────────────
      case 'RETURN': {
        const apAccount = await resolveAccount(tx, 'ACCOUNTS_PAYABLE', '2-1101', clinicId)
        // Return: Kredit Persediaan, Debit Hutang Dagang (mengurangi hutang)
        debitCoaId = apAccount.id            // Debit: Hutang Dagang (berkurang)
        creditCoaId = inventoryAccount.id    // Kredit: Persediaan (berkurang)
        description = `Return Stok ke Supplier: ${productName}${batchInfo}`
        break
      }

      // ── Saldo Awal Go-Live ────────────────────────────────────────────
      case 'OPENING_BALANCE': {
        const capitalAccount = await resolveAccount(tx, 'OWNER_CAPITAL', '3-1001', clinicId)
        debitCoaId = inventoryAccount.id     // Debit: Persediaan
        creditCoaId = capitalAccount.id      // Kredit: Modal Disetor
        description = `Saldo Awal Persediaan (Go-Live): ${productName}${batchInfo}`
        break
      }

      default:
        return {
          journalEntryId: '',
          referenceNo,
          description: `Tipe mutasi tidak dikenali: ${mutation.type}`,
          totalDebit: 0,
          totalCredit: 0,
          skipped: true,
          skipReason: `Tipe mutasi "${mutation.type}" tidak memiliki aturan akuntansi`,
        }
    }

    // ── 7. Buat Journal Entry (Atomic) ────────────────────────────────────
    const journal = await tx.journalEntry.create({
      data: {
        date: journalDate,
        description,
        referenceNo,
        entryType: 'SYSTEM',
        clinicId,
        details: {
          create: [
            {
              coaId: debitCoaId,
              debit: totalValue,
              credit: 0,
              description: `${description} — Debit`,
            },
            {
              coaId: creditCoaId,
              debit: 0,
              credit: totalValue,
              description: `${description} — Kredit`,
            },
          ],
        },
      },
    })

    console.log(
      `[InventoryLedger] Jurnal dibuat: ${journal.id} | ${description} | Nilai: ${totalValue.toLocaleString('id-ID')}`
    )

    CacheService.delByPrefix('inv_sync_guard:')

    return {
      journalEntryId: journal.id,
      referenceNo,
      description,
      totalDebit: totalValue,
      totalCredit: totalValue,
    }
  }

  // Gunakan transaksi yang sudah ada atau buat baru
  if (options.tx) {
    return runner(options.tx)
  }
  return prisma.$transaction(runner)
}

// ─── Batch Sync (untuk retroaktif) ───────────────────────────────────────────

export interface RetroactiveSyncOptions {
  /** Filter berdasarkan cabang */
  branchId?: string
  /** Filter tipe mutasi (default: semua kecuali RESERVE/UNRESERVE) */
  types?: MutationType[]
  /** Tanggal mulai (WIB) */
  fromDate?: Date
  /** Tanggal akhir (WIB) */
  toDate?: Date
  /** Jumlah maksimal mutasi yang diproses per batch */
  batchSize?: number
  /** Callback progress */
  onProgress?: (processed: number, total: number, current: string) => void
}

export interface RetroactiveSyncResult {
  total: number
  synced: number
  skipped: number
  errors: Array<{ mutationId: string; error: string }>
}

/**
 * syncAllInventoryToLedger
 * ────────────────────────
 * Sinkronisasi retroaktif: menarik semua mutasi stok lama dan membuat jurnal GL.
 * Aman dijalankan berulang kali (idempotent).
 *
 * Gunakan untuk:
 * 1. Go-Live: sinkronisasi semua transaksi sebelum sistem akuntansi aktif
 * 2. Perbaikan: re-sync jika ada jurnal yang hilang
 */
export async function syncAllInventoryToLedger(
  options: RetroactiveSyncOptions = {}
): Promise<RetroactiveSyncResult> {
  const {
    branchId,
    types = ['IN', 'OUT', 'ADJUSTMENT', 'TRANSFER', 'RETURN'],
    fromDate,
    toDate,
    batchSize = 100,
    onProgress,
  } = options

  // Build where clause
  const where: Prisma.InventoryMutationWhereInput = {
    type: { in: types },
  }
  if (branchId) where.branchId = branchId
  if (fromDate || toDate) {
    where.createdAt = {}
    // Kompensasi UTC+7: konversi tanggal WIB ke UTC untuk query
    if (fromDate) {
      where.createdAt.gte = new Date(fromDate.getTime() - WIB_OFFSET_MS)
    }
    if (toDate) {
      // Akhir hari WIB = 23:59:59 WIB = 16:59:59 UTC hari yang sama
      const endOfDayWIB = new Date(toDate)
      endOfDayWIB.setHours(23, 59, 59, 999)
      where.createdAt.lte = new Date(endOfDayWIB.getTime() - WIB_OFFSET_MS)
    }
  }

  const total = await prisma.inventoryMutation.count({ where })
  const result: RetroactiveSyncResult = { total, synced: 0, skipped: 0, errors: [] }

  console.log(`[RetroactiveSync] Memulai sinkronisasi ${total} mutasi stok...`)

  let skip = 0
  while (skip < total) {
    const mutations = await prisma.inventoryMutation.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      take: batchSize,
      skip,
      select: { id: true, createdAt: true, type: true, productId: true },
    })

    for (const mut of mutations) {
      try {
        const syncResult = await syncInventoryToLedger(mut.id, { idempotent: true })

        if (syncResult.skipped) {
          result.skipped++
        } else {
          result.synced++
        }

        onProgress?.(result.synced + result.skipped + result.errors.length, total, mut.id)
      } catch (err) {
        const errorMsg = (err as Error).message
        result.errors.push({ mutationId: mut.id, error: errorMsg })
        console.error(`[RetroactiveSync] Error pada mutasi ${mut.id}: ${errorMsg}`)
      }
    }

    skip += batchSize
  }

  console.log(
    `[RetroactiveSync] Selesai. Synced: ${result.synced}, Skipped: ${result.skipped}, Errors: ${result.errors.length}`
  )

  return result
}

/**
 * syncOpeningBalances
 * ───────────────────
 * Hitung nilai persediaan saat ini (berdasarkan harga beli rata-rata per batch)
 * dan buat jurnal saldo awal Go-Live.
 *
 * Selisih saldo awal diarahkan ke akun Ekuitas (3-1001 Modal Disetor).
 *
 * @param clinicId    - ID klinik
 * @param goLiveDate  - Tanggal Go-Live (WIB)
 */
export async function syncOpeningBalances(
  clinicId: string,
  goLiveDate: Date
): Promise<{ journalsCreated: number; totalValue: number }> {
  const journalDate = toWIBDate(goLiveDate)

  // Ambil semua stok aktif dengan harga beli terpadu (5-tier fallback)
  const stocks = await prisma.inventoryStock.findMany({
    where: { branchId: clinicId, onHandQty: { gt: 0 } },
    include: {
      product: {
        select: {
          id: true,
          productName: true,
          purchasePrice: true,
          branchPrices: {
            where: { branchId: clinicId },
            select: { branchId: true, purchasePrice: true },
          },
          masterProduct: {
            select: {
              purchasePrice: true,
              productCategory: {
                select: { categoryName: true }
              }
            }
          },
        },
      },
      batch: {
        select: { purchasePrice: true, batchNumber: true },
      },
    },
  })

  if (stocks.length === 0) {
    console.log(`[OpeningBalance] Tidak ada stok aktif di klinik ${clinicId}`)
    return { journalsCreated: 0, totalValue: 0 }
  }

  let journalsCreated = 0
  let totalValue = 0

  // Kelompokkan per produk untuk membuat satu jurnal per produk
  const productMap = new Map<
    string,
    { productId: string; productName: string; categoryName: string; totalValue: number }
  >()

  for (const stock of stocks) {
    const unitCost = resolveStockUnitCost(stock)
    const value = roundCurrency(stock.onHandQty * unitCost)

    if (value <= 0) continue

    const existing = productMap.get(stock.productId)
    if (existing) {
      existing.totalValue = roundCurrency(existing.totalValue + value)
    } else {
      productMap.set(stock.productId, {
        productId: stock.productId,
        productName: stock.product?.productName ?? 'Produk',
        categoryName: stock.product?.masterProduct?.productCategory?.categoryName || '',
        totalValue: value,
      })
    }
  }

  // Buat jurnal saldo awal per produk
  for (const [productId, data] of productMap) {
    const referenceNo = `OPENING-${clinicId}-${productId}`

    // Idempotency check
    const existing = await prisma.journalEntry.findFirst({
      where: { referenceNo, entryType: 'SYSTEM' },
    })
    if (existing) {
      journalsCreated++ // Hitung sebagai sudah ada
      totalValue += data.totalValue
      continue
    }

    await prisma.$transaction(async (tx) => {
      const inventoryAccount = await resolveInventoryAccount(tx, productId, clinicId)
      const capitalAccount = await resolveAccount(tx, 'OWNER_CAPITAL', '3-1001', clinicId)

      await tx.journalEntry.create({
        data: {
          date: journalDate,
          description: `Saldo Awal Persediaan Go-Live: ${data.productName}`,
          referenceNo,
          entryType: 'SYSTEM',
          clinicId,
          details: {
            create: [
              {
                coaId: inventoryAccount.id,
                debit: data.totalValue,
                credit: 0,
                description: `Saldo Awal: ${data.productName} (${inventoryAccount.code})`,
              },
              {
                coaId: capitalAccount.id,
                debit: 0,
                credit: data.totalValue,
                description: `Modal Awal Persediaan Go-Live`,
              },
            ],
          },
        },
      })
    })

    journalsCreated++
    totalValue += data.totalValue
    console.log(
      `[OpeningBalance] Jurnal dibuat: ${data.productName} = Rp ${data.totalValue.toLocaleString('id-ID')}`
    )
  }

  console.log(
    `[OpeningBalance] Selesai. ${journalsCreated} jurnal, Total: Rp ${totalValue.toLocaleString('id-ID')}`
  )

  return { journalsCreated, totalValue }
}

/**
 * syncClinicInventoryValuationToGL
 * ────────────────────────────────
 * Menyelaraskan saldo Buku Besar (GL) akun Persediaan (1-1301/1-1302/1-1303)
 * agar 100% sama persis dengan Nilai Aset Fisik Gudang (`sum(onHandQty * unitCost)`)
 * per kategori COA di klinik tersebut.
 *
 * Mengatasi selisih valuasi akibat perubahan harga beli pada stok berjalan
 * (misal saat Stock Opname merubah harga beli batch lama, atau histori mutasi sebelum harga diisi).
 */
export async function syncClinicInventoryValuationToGL(
  clinicId: string,
  options: {
    tx?: Prisma.TransactionClient
    reason?: string
  } = {}
): Promise<{
  adjustedCoas: number
  totalAdjustedAmount: number
  physicalValue: number
  glBalanceAfter: number
}> {
  const runner = async (tx: Prisma.TransactionClient) => {
    // 1. Kumpulkan semua akun COA Persediaan milik klinik ini (1-13xx + SystemAccount INVENTORY_*)
    const sysAccounts = await tx.systemAccount.findMany({
      where: {
        key: { in: ['INVENTORY_ACCOUNT', 'INVENTORY_MEDICINE', 'INVENTORY_ALKES', 'INVENTORY_SKINCARE'] },
        OR: [{ clinicId }, { clinicId: null }],
      },
      include: { coa: true },
      orderBy: { clinicId: 'desc' },
    })

    const categoryCoas = await tx.chartOfAccount.findMany({
      where: {
        accountType: 'DETAIL',
        category: 'ASSET',
        code: { startsWith: '1-13' },
        OR: [{ clinicId }, { clinicId: null }],
      },
      orderBy: [{ clinicId: 'desc' }, { code: 'asc' }],
    })

    const coaMap = new Map<string, { id: string; code: string; name: string; openingBalance: number }>()
    for (const sa of sysAccounts) {
      if (sa.coa && sa.coa.category === 'ASSET' && sa.coa.accountType === 'DETAIL') {
        coaMap.set(sa.coa.id, {
          id: sa.coa.id,
          code: sa.coa.code,
          name: sa.coa.name,
          openingBalance: sa.coa.clinicId === clinicId || sa.coa.clinicId === null ? (sa.coa.openingBalance || 0) : 0,
        })
      }
    }
    for (const c of categoryCoas) {
      coaMap.set(c.id, {
        id: c.id,
        code: c.code,
        name: c.name,
        openingBalance: c.clinicId === clinicId || c.clinicId === null ? (c.openingBalance || 0) : 0,
      })
    }

    // 2. Hitung Nilai Fisik Persediaan per akun COA Persediaan
    const stocks = await tx.inventoryStock.findMany({
      where: { branchId: clinicId, onHandQty: { gt: 0 } },
      include: {
        batch: { select: { purchasePrice: true } },
        product: {
          select: {
            id: true,
            purchasePrice: true,
            branchPrices: {
              where: { branchId: clinicId },
              select: { branchId: true, purchasePrice: true },
            },
            masterProduct: {
              select: {
                purchasePrice: true,
                productCategory: { select: { categoryName: true } },
              },
            },
          },
        },
      },
    })

    const physicalByCoaId = new Map<string, number>()
    let totalPhysicalValue = 0

    for (const s of stocks) {
      const unitCost = resolveStockUnitCost(s)
      const rowVal = roundCurrency(s.onHandQty * unitCost)
      if (rowVal <= 0) continue

      const invCoa = await resolveInventoryAccount(tx, s.productId, clinicId)
      if (!coaMap.has(invCoa.id)) {
        coaMap.set(invCoa.id, { id: invCoa.id, code: invCoa.code, name: invCoa.name, openingBalance: 0 })
      }
      physicalByCoaId.set(invCoa.id, roundCurrency((physicalByCoaId.get(invCoa.id) || 0) + rowVal))
      totalPhysicalValue = roundCurrency(totalPhysicalValue + rowVal)
    }

    // 3. Hitung Saldo GL saat ini untuk setiap COA Persediaan
    const allCoaIds = Array.from(coaMap.keys())
    if (allCoaIds.length === 0) {
      return { adjustedCoas: 0, totalAdjustedAmount: 0, physicalValue: totalPhysicalValue, glBalanceAfter: 0 }
    }

    const glAggregates = await tx.journalDetail.groupBy({
      by: ['coaId'],
      where: {
        coaId: { in: allCoaIds },
        journalEntry: { clinicId },
      },
      _sum: { debit: true, credit: true },
    })

    const glMap = new Map(glAggregates.map((g) => [g.coaId, g._sum]))

    const equityAccount = await resolveAccount(tx, 'RETAINED_EARNINGS', '3-2001', clinicId)
    const cogsAccount = await resolveAccount(tx, 'COGS', '5-1101', clinicId)
    const journalDate = toWIBDate(new Date())

    let adjustedCoas = 0
    let totalAdjustedAmount = 0
    let glBalanceAfter = 0

    for (const [coaId, coaInfo] of coaMap.entries()) {
      const sums = glMap.get(coaId) || { debit: 0, credit: 0 }
      const glBalance = roundCurrency(coaInfo.openingBalance + ((sums.debit || 0) - (sums.credit || 0)))
      const targetPhysical = roundCurrency(physicalByCoaId.get(coaId) || 0)
      const diff = roundCurrency(targetPhysical - glBalance)

      if (Math.abs(diff) >= 1) {
        const absDiff = roundCurrency(Math.abs(diff))
        const isPositive = diff > 0
        const debitCoaId = isPositive ? coaId : cogsAccount.id
        const creditCoaId = isPositive ? equityAccount.id : coaId
        const desc =
          options.reason ||
          `Penyelarasan Valuasi Persediaan (${coaInfo.code} - ${coaInfo.name}) dengan Nilai Fisik Gudang`

        await tx.journalEntry.create({
          data: {
            clinicId,
            date: journalDate,
            description: desc,
            referenceNo: `ADJ-VAL-${Date.now()}-${coaInfo.code}`,
            entryType: 'SYSTEM',
            details: {
              create: [
                {
                  coaId: debitCoaId,
                  debit: absDiff,
                  credit: 0,
                  description: `${desc} — Debet`,
                },
                {
                  coaId: creditCoaId,
                  debit: 0,
                  credit: absDiff,
                  description: `${desc} — Kredit`,
                },
              ],
            },
          },
        })

        adjustedCoas++
        totalAdjustedAmount = roundCurrency(totalAdjustedAmount + absDiff)
        glBalanceAfter = roundCurrency(glBalanceAfter + targetPhysical)
      } else {
        glBalanceAfter = roundCurrency(glBalanceAfter + glBalance)
      }
    }

    return {
      adjustedCoas,
      totalAdjustedAmount,
      physicalValue: totalPhysicalValue,
      glBalanceAfter,
    }
  }

  if (options.tx) {
    return runner(options.tx)
  }
  return prisma.$transaction(runner)
}

/**
 * ensureClinicInventorySynced
 * ───────────────────────────
 * Memastikan data stok fisik (`InventoryStock`), batch (`InventoryBatch`),
 * kuantitas produk (`Product.quantity`), dan saldo Buku Besar Persediaan (`1-1301/1302/1303`)
 * selalu 100% sinkron dan memiliki nilai valuasi yang sama persis di Modul Stok maupun Laporan Keuangan.
 */
export async function ensureClinicInventorySynced(clinicId?: string, force = false): Promise<void> {
  try {
    const targetClinics = clinicId
      ? [{ id: clinicId }]
      : await prisma.clinic.findMany({ select: { id: true } })

    for (const clinic of targetClinics) {
      const cId = clinic.id
      const guardKey = `inv_sync_guard:${cId}`
      if (!force && CacheService.get<boolean>(guardKey)) {
        continue
      }

      // Mark guard FIRST so concurrent requests never pile up heavy sync transactions
      CacheService.set(guardKey, true, 300)

      await prisma.$transaction(
        async (tx) => {
          const stocks = await tx.inventoryStock.findMany({
            where: { branchId: cId },
            include: {
              batch: true,
              product: {
                include: {
                  branchPrices: { where: { branchId: cId } },
                  masterProduct: true,
                },
              },
            },
          })

          const dirtyProductIds = new Set<string>()
          for (const s of stocks) {
            const cost = resolveStockUnitCost(s)
            const sell = resolveStockSellingPrice(s)

            if ((s.unitCost === 0 && cost > 0) || (s.sellingPrice === 0 && sell > 0)) {
              dirtyProductIds.add(s.productId)
              await tx.inventoryStock.update({
                where: { id: s.id },
                data: {
                  unitCost: s.unitCost > 0 ? s.unitCost : cost,
                  sellingPrice: s.sellingPrice > 0 ? s.sellingPrice : sell,
                },
              })
            }

            if (
              s.batch &&
              (s.batch.currentQty !== s.onHandQty || (s.batch.purchasePrice === 0 && cost > 0))
            ) {
              dirtyProductIds.add(s.productId)
              await tx.inventoryBatch.update({
                where: { id: s.batch.id },
                data: {
                  currentQty: s.onHandQty,
                  ...(s.batch.purchasePrice === 0 && cost > 0 ? { purchasePrice: cost } : {}),
                },
              })
            }
          }

          // Only sync Product.quantity for products that actually had fixes
          if (dirtyProductIds.size > 0) {
            await InventoryService.syncMultipleProductsQuantity(tx, Array.from(dirtyProductIds), cId)
          }

          await syncClinicInventoryValuationToGL(cId, {
            tx,
            reason: 'Sinkronisasi Otomatis Valuasi Persediaan Modul Stok & Laporan Keuangan',
          })
        },
        { timeout: 30000 }
      )
    }
  } catch (err) {
    console.error('[ensureClinicInventorySynced] Warning:', (err as Error).message)
  }
}
