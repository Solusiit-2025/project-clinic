import { Prisma, PrismaClient } from '@prisma/client'
import { roundCurrency, toSafeNumber } from './currency'

type DbClient = PrismaClient | Prisma.TransactionClient

export type InventoryCategoryBucket = 'MEDICINE' | 'ALKES' | 'SKINCARE'

/**
 * Klasifikasi kategori produk ke bucket COA Persediaan:
 * - ALKES    -> 1-1302 (INVENTORY_ALKES)
 * - SKINCARE -> 1-1303 (INVENTORY_SKINCARE)
 * - MEDICINE -> 1-1301 (INVENTORY_MEDICINE, default untuk obat & item medis umum)
 */
export function classifyInventoryCategory(categoryName?: string | null): {
  bucket: InventoryCategoryBucket
  coaCode: string
  systemKey: string
  isMedicine: boolean
} {
  const raw = (categoryName || '').toLowerCase()

  if (
    raw.includes('alkes') ||
    raw.includes('medical') ||
    raw.includes('kesehatan') ||
    raw.includes('equipment') ||
    raw.includes('bmhp')
  ) {
    return {
      bucket: 'ALKES',
      coaCode: '1-1302',
      systemKey: 'INVENTORY_ALKES',
      isMedicine: false,
    }
  }

  if (
    raw.includes('skincare') ||
    raw.includes('skin') ||
    raw.includes('kosmetik') ||
    raw.includes('kecantikan')
  ) {
    return {
      bucket: 'SKINCARE',
      coaCode: '1-1303',
      systemKey: 'INVENTORY_SKINCARE',
      isMedicine: false,
    }
  }

  return {
    bucket: 'MEDICINE',
    coaCode: '1-1301',
    systemKey: 'INVENTORY_MEDICINE',
    isMedicine: true,
  }
}

/**
 * Resolusi Harga Beli (Unit Cost / HPP) terpadu dengan 5-tier fallback:
 * 1. stock.unitCost (> 0)
 * 2. stock.batch.purchasePrice (> 0)
 * 3. branchPrices[branchId].purchasePrice (> 0)
 * 4. stock.product.purchasePrice (> 0)
 * 5. stock.product.masterProduct.purchasePrice (> 0)
 * 6. 0
 *
 * Semua modul (Stok, Rekonsiliasi GL, Neraca, Executive Summary, Sync Ledger)
 * WAJIB menggunakan helper ini agar nilai persediaan 100% identik di seluruh sistem.
 */
export function resolveStockUnitCost(stock: {
  branchId?: string | null
  unitCost?: number | null
  batch?: { purchasePrice?: number | null } | null
  product?: {
    purchasePrice?: number | null
    branchPrices?: Array<{ branchId?: string; purchasePrice?: number | null }> | null
    masterProduct?: { purchasePrice?: number | null } | null
  } | null
}): number {
  const sUnitCost = toSafeNumber(stock.unitCost)
  if (sUnitCost > 0) return roundCurrency(sUnitCost)

  const batchCost = toSafeNumber(stock.batch?.purchasePrice)
  if (batchCost > 0) return roundCurrency(batchCost)

  const branchPrices = stock.product?.branchPrices || []
  const matchedBranchPrice = stock.branchId
    ? branchPrices.find((bp) => !bp.branchId || bp.branchId === stock.branchId)
    : branchPrices[0]
  const branchCost = toSafeNumber(matchedBranchPrice?.purchasePrice)
  if (branchCost > 0) return roundCurrency(branchCost)

  const productCost = toSafeNumber(stock.product?.purchasePrice)
  if (productCost > 0) return roundCurrency(productCost)

  const masterCost = toSafeNumber(stock.product?.masterProduct?.purchasePrice)
  if (masterCost > 0) return roundCurrency(masterCost)

  return 0
}

/**
 * Resolusi Harga Jual (Selling Price) terpadu dengan 4-tier fallback.
 */
export function resolveStockSellingPrice(stock: {
  branchId?: string | null
  sellingPrice?: number | null
  product?: {
    sellingPrice?: number | null
    branchPrices?: Array<{ branchId?: string; sellingPrice?: number | null }> | null
    masterProduct?: { sellingPrice?: number | null } | null
  } | null
}): number {
  const sSelling = toSafeNumber(stock.sellingPrice)
  if (sSelling > 0) return roundCurrency(sSelling)

  const branchPrices = stock.product?.branchPrices || []
  const matchedBranchPrice = stock.branchId
    ? branchPrices.find((bp) => !bp.branchId || bp.branchId === stock.branchId)
    : branchPrices[0]
  const branchSelling = toSafeNumber(matchedBranchPrice?.sellingPrice)
  if (branchSelling > 0) return roundCurrency(branchSelling)

  const productSelling = toSafeNumber(stock.product?.sellingPrice)
  if (productSelling > 0) return roundCurrency(productSelling)

  const masterSelling = toSafeNumber(stock.product?.masterProduct?.sellingPrice)
  if (masterSelling > 0) return roundCurrency(masterSelling)

  return 0
}

export interface StockRowValuation {
  id: string
  productId: string
  branchId: string
  branchName: string
  batchId: string | null
  batchNumber: string | null
  expiryDate: Date | null
  name: string
  productCode: string
  sku: string
  unit: string
  categoryName: string
  categoryBucket: InventoryCategoryBucket
  isMedicine: boolean
  quantity: number
  reservedQty: number
  minStockAlert: number
  purchasePrice: number
  sellingPrice: number
  totalValue: number
}

export interface ProductAggregatedValuation {
  id: string
  productId: string
  productName: string
  productCode: string
  sku: string
  category: string
  categoryBucket: InventoryCategoryBucket
  isMedicine: boolean
  unit: string
  onHandQty: number
  reservedQty: number
  branchId: string
  branchName: string
  minStockAlert: number
  batchCount: number
  unitCost: number
  purchasePrice: number
  sellingPrice: number
  totalValue: number
  product: {
    productName: string
    productCode: string
    isMedicine: boolean
    purchasePrice: number
    sellingPrice: number
  }
}

export interface ClinicInventoryValuationResult {
  totalPhysicalValue: number
  totalPotentialRevenue: number
  totalPotentialMargin: number
  byCategory: {
    MEDICINE: number
    ALKES: number
    SKINCARE: number
  }
  stockRows: StockRowValuation[]
  products: ProductAggregatedValuation[]
}

/**
 * Hitung valuasi persediaan fisik secara terpusat dari tabel `InventoryStock` (sumber kebenaran).
 * Menghasilkan rincian per-batch (`stockRows`), agregasi per-produk (`products`),
 * breakdown per kategori (`byCategory`), dan total nilai aset (`totalPhysicalValue`).
 */
export async function calculateClinicInventoryValuation(
  db: DbClient,
  options: {
    branchId?: string
    search?: string
    filterType?: 'all' | 'medicine' | 'asset' | string
  } = {}
): Promise<ClinicInventoryValuationResult> {
  const { branchId, search, filterType } = options

  const whereClause: Prisma.InventoryStockWhereInput = {
    onHandQty: { gt: 0 },
    ...(branchId ? { branchId } : {}),
    ...(search
      ? {
          product: {
            OR: [
              { productName: { contains: search, mode: 'insensitive' } },
              { productCode: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
            ],
          },
        }
      : {}),
  }

  const stocks = await db.inventoryStock.findMany({
    where: whereClause,
    include: {
      branch: { select: { name: true } },
      batch: {
        select: {
          id: true,
          batchNumber: true,
          expiryDate: true,
          purchasePrice: true,
        },
      },
      product: {
        select: {
          id: true,
          productName: true,
          productCode: true,
          sku: true,
          unit: true,
          minimumStock: true,
          purchasePrice: true,
          sellingPrice: true,
          clinicId: true,
          clinic: { select: { name: true } },
          branchPrices: branchId
            ? {
                where: { branchId },
                select: { branchId: true, purchasePrice: true, sellingPrice: true },
              }
            : {
                select: { branchId: true, purchasePrice: true, sellingPrice: true },
              },
          masterProduct: {
            select: {
              masterName: true,
              masterCode: true,
              sku: true,
              purchasePrice: true,
              sellingPrice: true,
              productCategory: {
                select: { categoryName: true },
              },
            },
          },
        },
      },
    },
    orderBy: [{ product: { productName: 'asc' } }],
  })

  // Ambil juga reservedQty dari record InventoryStock yang onHandQty == 0 tapi reservedQty > 0
  const reservedOnlyStocks = await db.inventoryStock.findMany({
    where: {
      onHandQty: { lte: 0 },
      reservedQty: { gt: 0 },
      ...(branchId ? { branchId } : {}),
    },
    select: {
      productId: true,
      branchId: true,
      reservedQty: true,
    },
  })

  const extraReservedMap = new Map<string, number>()
  for (const r of reservedOnlyStocks) {
    const key = `${r.branchId}_${r.productId}`
    extraReservedMap.set(key, (extraReservedMap.get(key) || 0) + toSafeNumber(r.reservedQty))
  }

  let totalPhysicalValue = 0
  let totalPotentialRevenue = 0
  const byCategory = {
    MEDICINE: 0,
    ALKES: 0,
    SKINCARE: 0,
  }

  const stockRows: StockRowValuation[] = []
  const productMap = new Map<string, ProductAggregatedValuation>()

  for (const s of stocks) {
    const qty = toSafeNumber(s.onHandQty)
    if (qty <= 0) continue

    const categoryName = s.product?.masterProduct?.productCategory?.categoryName || 'Obat-obatan'
    const classification = classifyInventoryCategory(categoryName)

    // Filter kategori jika diminta (all | medicine | asset)
    if (filterType === 'medicine' && !classification.isMedicine) continue
    if (filterType === 'asset' && classification.isMedicine) continue

    const unitCost = resolveStockUnitCost(s)
    const sellingPrice = resolveStockSellingPrice(s)
    const rowValue = roundCurrency(qty * unitCost)
    const rowRevenue = roundCurrency(qty * sellingPrice)

    totalPhysicalValue = roundCurrency(totalPhysicalValue + rowValue)
    totalPotentialRevenue = roundCurrency(totalPotentialRevenue + rowRevenue)
    byCategory[classification.bucket] = roundCurrency(byCategory[classification.bucket] + rowValue)

    const productName =
      s.product?.productName || s.product?.masterProduct?.masterName || 'Produk Tanpa Nama'
    const productCode =
      s.product?.productCode || s.product?.masterProduct?.masterCode || '-'
    const sku = s.product?.sku || s.product?.masterProduct?.sku || productCode
    const branchName = s.branch?.name || s.product?.clinic?.name || 'N/A'
    const minStockAlert = toSafeNumber(s.product?.minimumStock) || toSafeNumber(s.minStockAlert)

    stockRows.push({
      id: s.id,
      productId: s.productId,
      branchId: s.branchId,
      branchName,
      batchId: s.batchId,
      batchNumber: s.batch?.batchNumber || null,
      expiryDate: s.batch?.expiryDate || null,
      name: productName,
      productCode,
      sku,
      unit: s.product?.unit || 'pcs',
      categoryName,
      categoryBucket: classification.bucket,
      isMedicine: classification.isMedicine,
      quantity: qty,
      reservedQty: toSafeNumber(s.reservedQty),
      minStockAlert,
      purchasePrice: unitCost,
      sellingPrice,
      totalValue: rowValue,
    })

    const prodKey = `${s.branchId}_${s.productId}`
    const existingProd = productMap.get(prodKey)
    if (existingProd) {
      existingProd.onHandQty = Number((existingProd.onHandQty + qty).toFixed(4))
      existingProd.reservedQty = Number(
        (existingProd.reservedQty + toSafeNumber(s.reservedQty)).toFixed(4)
      )
      existingProd.batchCount += 1
      existingProd.totalValue = roundCurrency(existingProd.totalValue + rowValue)
      const weightedCost =
        existingProd.onHandQty > 0
          ? roundCurrency(existingProd.totalValue / existingProd.onHandQty)
          : unitCost
      existingProd.unitCost = weightedCost
      existingProd.purchasePrice = weightedCost
      existingProd.product.purchasePrice = weightedCost
      if (sellingPrice > existingProd.sellingPrice) {
        existingProd.sellingPrice = sellingPrice
        existingProd.product.sellingPrice = sellingPrice
      }
    } else {
      const extraReserved = extraReservedMap.get(prodKey) || 0
      productMap.set(prodKey, {
        id: s.productId,
        productId: s.productId,
        productName,
        productCode,
        sku,
        category: categoryName,
        categoryBucket: classification.bucket,
        isMedicine: classification.isMedicine,
        unit: s.product?.unit || 'pcs',
        onHandQty: qty,
        reservedQty: Number((toSafeNumber(s.reservedQty) + extraReserved).toFixed(4)),
        branchId: s.branchId,
        branchName,
        minStockAlert,
        batchCount: 1,
        unitCost,
        purchasePrice: unitCost,
        sellingPrice,
        totalValue: rowValue,
        product: {
          productName,
          productCode,
          isMedicine: classification.isMedicine,
          purchasePrice: unitCost,
          sellingPrice,
        },
      })
    }
  }

  const products = Array.from(productMap.values()).sort((a, b) =>
    a.productName.localeCompare(b.productName, 'id-ID')
  )

  return {
    totalPhysicalValue,
    totalPotentialRevenue,
    totalPotentialMargin: roundCurrency(totalPotentialRevenue - totalPhysicalValue),
    byCategory,
    stockRows,
    products,
  }
}

