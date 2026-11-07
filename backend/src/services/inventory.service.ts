import { prisma } from '../lib/prisma';
import { Prisma } from '@prisma/client';
import { resolveStockUnitCost, resolveStockSellingPrice } from '../utils/inventoryValuation';
import { CacheService } from '../lib/cache';

function roundStockQty(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 10000) / 10000;
}

export class InventoryService {
  /**
   * Calculate available stock for a product in a specific branch.
   * Available = Sum(onHandQty) - Sum(reservedQty)
   */
  static async getAvailableStock(
    productId: string,
    branchId: string,
    tx?: Prisma.TransactionClient
  ) {
    const client = tx || prisma;
    const stocks = await client.inventoryStock.aggregate({
      where: { productId, branchId },
      _sum: {
        onHandQty: true,
        reservedQty: true,
      },
    });

    const totalOnHand = roundStockQty(stocks._sum.onHandQty || 0);
    const totalReserved = roundStockQty(stocks._sum.reservedQty || 0);

    return {
      totalOnHand,
      totalReserved,
      totalAvailable: Math.max(0, roundStockQty(totalOnHand - totalReserved)),
    };
  }

  /**
   * Pick batches for stock out using FEFO (First Expiry First Out) logic.
   *
   * Urutan pengambilan:
   *  0. Jika preferredBatchId disertakan dan stoknya tersedia, ambil dari batch tersebut dulu.
   *  1. inventoryStock batchId=NULL (stok lama tanpa batch — dianggap paling tua, habiskan dulu)
   *  2. inventoryBatch yang BELUM kedaluwarsa diurutkan expiryDate ASC (FEFO)
   *  3. inventoryBatch yang sudah lewat expiryDate (fallback terakhir jika stok hanya ada di batch tersebut)
   */
  static async pickBatchesFIFO(
    productId: string,
    branchId: string,
    quantityNeeded: number,
    tx?: Prisma.TransactionClient,
    productName?: string,
    defaultPurchasePrice: number = 0,
    preferredBatchId?: string | null
  ) {
    const client = tx || prisma;

    let remaining = roundStockQty(quantityNeeded);
    const picks: { batchId: string | null; quantity: number; purchasePrice: number }[] = [];
    const pickedStockIds = new Set<string>();

    // ── LANGKAH 0: Jika preferredBatchId diminta secara spesifik ──
    if (preferredBatchId && remaining > 0) {
      const prefStock = await client.inventoryStock.findFirst({
        where: { productId, branchId, batchId: preferredBatchId, onHandQty: { gt: 0 } },
        include: { batch: true },
      });
      if (prefStock) {
        const take = roundStockQty(Math.min(prefStock.onHandQty, remaining));
        const batchCost = prefStock.batch?.purchasePrice || 0;
        const cost =
          prefStock.unitCost > 0
            ? prefStock.unitCost
            : batchCost > 0
            ? batchCost
            : defaultPurchasePrice;
        picks.push({
          batchId: prefStock.batchId,
          quantity: take,
          purchasePrice: cost,
        });
        pickedStockIds.add(prefStock.id);
        remaining = roundStockQty(remaining - take);
      }
    }

    // ── LANGKAH 1: Ambil stok NULL-batch dulu (stok lama, paling prioritas) ──
    if (remaining > 0) {
      const nullStock = await client.inventoryStock.findFirst({
        where: { productId, branchId, batchId: null, onHandQty: { gt: 0 } },
      });

      if (nullStock && !pickedStockIds.has(nullStock.id)) {
        const take = roundStockQty(Math.min(nullStock.onHandQty, remaining));
        picks.push({
          batchId: null,
          quantity: take,
          purchasePrice: nullStock.unitCost > 0 ? nullStock.unitCost : defaultPurchasePrice,
        });
        pickedStockIds.add(nullStock.id);
        remaining = roundStockQty(remaining - take);
      }
    }

    // ── LANGKAH 2: Ambil dari batch (FEFO: non-expired expiryDate ASC, lalu expired) ──
    if (remaining > 0) {
      const batchStocks = await client.inventoryStock.findMany({
        where: {
          productId,
          branchId,
          batchId: { not: null },
          onHandQty: { gt: 0 },
        },
        include: { batch: true },
      });

      const nowMs = Date.now();
      batchStocks.sort((a, b) => {
        const ea = a.batch?.expiryDate ? new Date(a.batch.expiryDate).getTime() : 0;
        const eb = b.batch?.expiryDate ? new Date(b.batch.expiryDate).getTime() : 0;
        const aExpired = ea > 0 && ea < nowMs;
        const bExpired = eb > 0 && eb < nowMs;
        if (aExpired !== bExpired) {
          return aExpired ? 1 : -1; // Utamakan batch yang belum expired
        }
        return ea - eb;
      });

      for (const s of batchStocks) {
        if (remaining <= 0) break;
        if (pickedStockIds.has(s.id)) continue;
        const take = roundStockQty(Math.min(s.onHandQty, remaining));
        const batchCost = s.batch?.purchasePrice || 0;
        const cost =
          s.unitCost > 0 ? s.unitCost : batchCost > 0 ? batchCost : defaultPurchasePrice;
        picks.push({
          batchId: s.batchId,
          quantity: take,
          purchasePrice: cost,
        });
        pickedStockIds.add(s.id);
        remaining = roundStockQty(remaining - take);
      }
    }

    if (remaining > 0.0001) {
      const totalAvailable = roundStockQty(quantityNeeded - remaining);
      throw new Error(
        `Stok ${productName || 'Produk'} tidak mencukupi (Tersisa: ${totalAvailable}, Diminta: ${roundStockQty(quantityNeeded)}).`
      );
    }

    return picks;
  }

  /**
   * Perform stock deduction across multiple batches (FIFO).
   * Should be called within a transaction.
   */
  static async deductStock(
    tx: Prisma.TransactionClient,
    data: {
      productId: string;
      branchId: string;
      quantity: number;
      userId: string;
      referenceType: string;
      referenceId?: string;
      notes?: string;
      skipSync?: boolean;
      fromReserved?: boolean;
      preferredBatchId?: string | null;
    }
  ) {
    const cleanQuantity = roundStockQty(data.quantity);
    if (cleanQuantity <= 0) return [];

    // 0. Fetch product with full pricing fallback (branchPrices & masterProduct) to ensure accurate COGS
    const product = await tx.product.findUnique({
      where: { id: data.productId },
      select: {
        productName: true,
        purchasePrice: true,
        sellingPrice: true,
        branchPrices: {
          where: { branchId: data.branchId },
          select: { branchId: true, purchasePrice: true, sellingPrice: true },
        },
        masterProduct: {
          select: { purchasePrice: true, sellingPrice: true },
        },
      },
    });

    const fallbackPurchasePrice = resolveStockUnitCost({ branchId: data.branchId, product });
    const fallbackSellingPrice = resolveStockSellingPrice({ branchId: data.branchId, product });

    const picks = await this.pickBatchesFIFO(
      data.productId,
      data.branchId,
      cleanQuantity,
      tx,
      product?.productName,
      fallbackPurchasePrice,
      data.preferredBatchId
    );

    for (const pick of picks) {
      // 1. Update Batch currentQty (Skip if global stock)
      if (pick.batchId) {
        const batch = await tx.inventoryBatch.findUnique({ where: { id: pick.batchId } });
        if (!batch) {
          throw new Error(`Kritikal: Batch ${pick.batchId} tidak ditemukan.`);
        }

        await tx.inventoryBatch.update({
          where: { id: pick.batchId },
          data: { currentQty: Math.max(0, roundStockQty(batch.currentQty - pick.quantity)) },
        });
      }

      // 2. Update InventoryStock (per batch if exists, or global)
      const stock = await tx.inventoryStock.findFirst({
        where: { branchId: data.branchId, productId: data.productId, batchId: pick.batchId },
      });

      if (!stock || roundStockQty(stock.onHandQty) < pick.quantity) {
        throw new Error(
          `Kritikal: Record Stok obat ${product?.productName || 'Tidak diketahui'} (Batch ${
            pick.batchId || 'Tanpa Batch'
          }) tidak cukup. Stok tersedia: ${stock?.onHandQty || 0}.`
        );
      }

      await tx.inventoryStock.update({
        where: { id: stock.id },
        data: { onHandQty: Math.max(0, roundStockQty(stock.onHandQty - pick.quantity)) },
      });

      // 3. Record Mutation
      const newMutation = await tx.inventoryMutation.create({
        data: {
          branchId: data.branchId,
          productId: data.productId,
          batchId: pick.batchId,
          type: 'OUT',
          quantity: pick.quantity,
          referenceType: data.referenceType,
          referenceId: data.referenceId,
          notes: data.notes,
          userId: data.userId,
          unitCost: pick.purchasePrice,
          sellingPrice: fallbackSellingPrice,
        },
      });
      // Simpan mutation ID di pick agar caller bisa sync ke GL
      (pick as any).mutationId = newMutation.id;
    }

    // 4. Update Reserved Quantity if needed (reduce across all stock rows with reservedQty > 0)
    if (data.fromReserved) {
      let remReserved = cleanQuantity;
      const reservedStocks = await tx.inventoryStock.findMany({
        where: { productId: data.productId, branchId: data.branchId, reservedQty: { gt: 0 } },
        orderBy: { batchId: 'asc' }, // null batch first
      });
      for (const rs of reservedStocks) {
        if (remReserved <= 0) break;
        const deductRes = roundStockQty(Math.min(rs.reservedQty, remReserved));
        await tx.inventoryStock.update({
          where: { id: rs.id },
          data: { reservedQty: Math.max(0, roundStockQty(rs.reservedQty - deductRes)) },
        });
        remReserved = roundStockQty(remReserved - deductRes);
      }
    }

    // 5. Synchronize total quantity back to Product table (if not skipped)
    if (!data.skipSync) {
      await this.syncProductQuantity(tx, data.productId, data.branchId);
    }

    CacheService.delByPrefix('inv_sync_guard:');

    return picks;
  }

  /**
   * Synchronize Product.quantity with sum of onHandQty from InventoryStock.
   * Ensures data consistency for "Low Stock" reports.
   */
  static async syncProductQuantity(tx: Prisma.TransactionClient, productId: string, clinicId: string) {
    const aggregate = await tx.inventoryStock.aggregate({
      where: { productId, branchId: clinicId },
      _sum: {
        onHandQty: true,
      },
    });

    const totalQty = aggregate._sum.onHandQty || 0;

    await tx.product.update({
      where: { id: productId },
      data: { quantity: totalQty },
    });

    console.log(`[InventoryService] Synced Product ${productId} in Branch ${clinicId}. New total: ${totalQty}`);
    return totalQty;
  }

  /**
   * Synchronize multiple Products' quantity with sum of onHandQty from InventoryStock in bulk.
   * Drastically reduces DB round-trips for large Stock Opnames or Goods Receipts.
   */
  static async syncMultipleProductsQuantity(tx: Prisma.TransactionClient, productIds: string[], clinicId: string) {
    if (productIds.length === 0) return;

    // 1. Fetch all stock records for these products in one go
    const stocks = await tx.inventoryStock.findMany({
      where: {
        branchId: clinicId,
        productId: { in: productIds },
      },
      select: {
        productId: true,
        onHandQty: true,
      },
    });

    // 2. Aggregate quantities in memory
    const totalsMap: Record<string, number> = {};
    productIds.forEach(id => totalsMap[id] = 0); // Initialize

    stocks.forEach(s => {
      totalsMap[s.productId] = (totalsMap[s.productId] || 0) + s.onHandQty;
    });

    // 3. Update each product (Parallel updates within the transaction)
    await Promise.all(
      Object.entries(totalsMap).map(([productId, totalQty]) =>
        tx.product.update({
          where: { id: productId },
          data: { quantity: totalQty },
        })
      )
    );

    console.log(`[InventoryService] Bulk-synced ${productIds.length} products in Branch ${clinicId}.`);
  }

  /**
   * Reserve stock (e.g., when prescription is changed to 'preparing')
   */
  static async reserveStock(
    tx: Prisma.TransactionClient,
    productId: string,
    branchId: string,
    quantity: number,
    userId: string,
    referenceId?: string,
    notes?: string
  ) {
    const cleanQty = roundStockQty(quantity);
    if (cleanQty <= 0) return;

    const availability = await this.getAvailableStock(productId, branchId, tx);

    const product = await tx.product.findUnique({
      where: { id: productId },
      select: {
        productName: true,
        purchasePrice: true,
        sellingPrice: true,
        branchPrices: {
          where: { branchId },
          select: { branchId: true, purchasePrice: true, sellingPrice: true },
        },
        masterProduct: {
          select: { purchasePrice: true, sellingPrice: true },
        },
      },
    });

    if (availability.totalAvailable < cleanQty) {
      throw new Error(
        `Gagal reservasi ${product?.productName || 'Obat'}: Stok tersedia (${availability.totalAvailable}) tidak cukup (dibutuhkan: ${cleanQty}).`
      );
    }

    const unitCost = resolveStockUnitCost({ branchId, product });
    const sellingPrice = resolveStockSellingPrice({ branchId, product });

    // Ensure a global stock record (batchId: null) exists to track reservations
    const existingGlobal = await tx.inventoryStock.findFirst({
      where: { productId, branchId, batchId: null },
    });

    if (!existingGlobal) {
      await tx.inventoryStock.create({
        data: {
          productId,
          branchId,
          batchId: null,
          onHandQty: 0,
          reservedQty: cleanQty,
          unitCost,
          sellingPrice,
        },
      });
    } else {
      await tx.inventoryStock.update({
        where: { id: existingGlobal.id },
        data: { reservedQty: roundStockQty(existingGlobal.reservedQty + cleanQty) },
      });
    }

    // 1. Log Mutation for History
    await tx.inventoryMutation.create({
      data: {
        branchId,
        productId,
        type: 'RESERVE',
        quantity: cleanQty,
        referenceType: 'DISPENSING',
        referenceId,
        notes: notes || 'Reservasi stok untuk penyiapan obat',
        userId: userId || 'SYSTEM',
        unitCost,
        sellingPrice,
      },
    });

    console.log(`[InventoryService] Reserved ${cleanQty} units for Product ${productId} in Branch ${branchId}`);
  }

  /**
   * Release reserved stock (e.g., when preparation is cancelled)
   */
  static async unreserveStock(
    tx: Prisma.TransactionClient,
    productId: string,
    branchId: string,
    quantity: number,
    userId: string,
    referenceId?: string,
    notes?: string
  ) {
    const cleanQty = roundStockQty(quantity);
    if (cleanQty <= 0) return;

    let remRelease = cleanQty;
    const reservedStocks = await tx.inventoryStock.findMany({
      where: { productId, branchId, reservedQty: { gt: 0 } },
      orderBy: { batchId: 'asc' },
    });

    for (const rs of reservedStocks) {
      if (remRelease <= 0) break;
      const releaseAmt = roundStockQty(Math.min(rs.reservedQty, remRelease));
      await tx.inventoryStock.update({
        where: { id: rs.id },
        data: { reservedQty: Math.max(0, roundStockQty(rs.reservedQty - releaseAmt)) },
      });
      remRelease = roundStockQty(remRelease - releaseAmt);
    }

    const product = await tx.product.findUnique({
      where: { id: productId },
      select: {
        purchasePrice: true,
        sellingPrice: true,
        branchPrices: {
          where: { branchId },
          select: { branchId: true, purchasePrice: true, sellingPrice: true },
        },
        masterProduct: {
          select: { purchasePrice: true, sellingPrice: true },
        },
      },
    });

    const unitCost = resolveStockUnitCost({ branchId, product });
    const sellingPrice = resolveStockSellingPrice({ branchId, product });

    // 1. Log Mutation for History
    await tx.inventoryMutation.create({
      data: {
        branchId,
        productId,
        type: 'UNRESERVE',
        quantity: cleanQty,
        referenceType: 'DISPENSING',
        referenceId,
        notes: notes || 'Pelepasan reservasi (pembatalan/perubahan)',
        userId: userId || 'SYSTEM',
        unitCost,
        sellingPrice,
      },
    });

    console.log(`[InventoryService] Released reservation of ${cleanQty} units for Product ${productId}`);
  }
}
