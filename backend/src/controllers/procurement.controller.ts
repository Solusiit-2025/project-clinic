import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { InventoryService } from '../services/inventory.service';
import { syncInventoryToLedger } from '../services/inventoryLedger.service';

export const createProcurement = async (req: Request, res: Response) => {
  try {
    const { branchId, type, items, vendorId, notes } = req.body;
    const userId = (req as any).user?.id || 'SYSTEM';

    if (!branchId || !items || !Array.isArray(items)) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    const procurementNo = `PR-${Date.now()}`;
    let totalAmount = 0;

    const result = await prisma.$transaction(async (tx) => {
      const procurement = await tx.procurement.create({
        data: {
          procurementNo,
          branchId,
          vendorId,
          type,
          status: 'PENDING_APPROVAL',
          createdBy: userId,
          notes,
          items: {
            create: items.map((item: any) => {
              const subtotal = item.requestedQty * item.unitPrice;
              totalAmount += subtotal;
              return {
                productId: item.productId,
                requestedQty: item.requestedQty,
                unitPrice: item.unitPrice,
                subtotal,
              };
            }),
          },
        },
      });

      // Update total amount
      await tx.procurement.update({
        where: { id: procurement.id },
        data: { totalAmount },
      });

      return procurement;
    });

    res.json(result);
  } catch (error) {
    console.error('Error creating procurement:', error);
    res.status(500).json({ message: (error as Error).message });
  }
};

export const approveProcurement = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = (req as any).user?.id || 'SYSTEM';
    const userRole = (req as any).user?.role;

    const procurement = await prisma.procurement.findUnique({
      where: { id },
      include: { branch: true },
    });

    if (!procurement) return res.status(404).json({ message: 'PR not found' });

    // Threshold check logic
    const thresholdSetting = await prisma.siteSetting.findFirst({
      where: { key: `procurement_threshold_${procurement.branchId}` },
    });
    const threshold = thresholdSetting ? (thresholdSetting.value as number) : 10000000;

    if (procurement.totalAmount > threshold && userRole !== 'SUPER_ADMIN') {
      return res.status(403).json({ message: 'Approval HQ diperlukan untuk transaksi di atas limit.' });
    }

    const updated = await prisma.procurement.update({
      where: { id },
      data: { status: 'APPROVED', approvedBy: userId },
    });

    res.json(updated);
  } catch (error) {
    console.error('Error approving procurement:', error);
    res.status(500).json({ message: (error as Error).message });
  }
};

export const receiveGoods = async (req: Request, res: Response) => {
  try {
    const { id } = req.params; // procurementId
    const { items, grnNo } = req.body; // Array of { itemId, receivedQty, batchNumber, expiryDate }
    const userId = (req as any).user?.id || 'SYSTEM';

    const procurement = await prisma.procurement.findUnique({
      where: { id },
      include: { 
        items: {
          include: { product: true }
        }
      },
    });

    if (!procurement) return res.status(404).json({ message: 'Procurement record not found' });

    // Validasi status — hanya bisa receive jika sudah APPROVED, ORDERED, atau PARTIAL_RECEIVED
    if (!['APPROVED', 'ORDERED', 'PARTIAL_RECEIVED'].includes(procurement.status)) {
      return res.status(400).json({
        message: `Tidak dapat menerima barang. Status procurement saat ini: ${procurement.status}. Harus APPROVED, ORDERED, atau PARTIAL_RECEIVED terlebih dahulu.`
      });
    }

    const result = await prisma.$transaction(async (tx) => {
      const modifiedProductIds = Array.from(new Set(items.map((i: any) => {
        const originalItem = procurement.items.find(oi => oi.id === i.itemId);
        return originalItem?.productId;
      }).filter(Boolean))) as string[];

      // 1. Pre-fetch all existing batches for these products to avoid in-loop queries
      const existingBatches = await tx.inventoryBatch.findMany({
        where: {
          branchId: procurement.branchId,
          productId: { in: modifiedProductIds },
        },
      });

      const duplicateBatchProductNames: string[] = [];

      for (const receiveItem of items) {
        const originalItem = procurement.items.find(i => i.id === receiveItem.itemId);
        if (!originalItem) continue;

        // 1. Update Procurement Item
        await tx.procurementItem.update({
          where: { id: receiveItem.itemId },
          data: {
            receivedQty: { increment: receiveItem.receivedQty },
            batchNumber: receiveItem.batchNumber,
            expiryDate: new Date(receiveItem.expiryDate),
          },
        });

        // 1.5 Check if batch already exists using the pre-fetched cache
        const existingBatch = existingBatches.find(b => 
          b.productId === originalItem.productId && 
          b.batchNumber === receiveItem.batchNumber
        );

        if (existingBatch) {
          duplicateBatchProductNames.push(originalItem.product.productName);
        }

        // Hitung Weighted Average Cost jika batch yang sama sudah memiliki sisa stok dengan harga berbeda
        let effectiveBatchCost = originalItem.unitPrice;
        if (existingBatch) {
          const existingStockRow = await tx.inventoryStock.findFirst({
            where: {
              branchId: procurement.branchId,
              productId: originalItem.productId,
              batchId: existingBatch.id,
            },
          });
          const oldQty = existingStockRow?.onHandQty || 0;
          const oldCost = existingStockRow?.unitCost || existingBatch.purchasePrice || originalItem.unitPrice;
          if (oldQty > 0 && oldCost > 0 && oldCost !== originalItem.unitPrice) {
            effectiveBatchCost = ((oldQty * oldCost) + (receiveItem.receivedQty * originalItem.unitPrice)) / (oldQty + receiveItem.receivedQty);
          }
        }

        // 2. Create/Update Inventory Batch
        const batch = await tx.inventoryBatch.upsert({
          where: {
            branchId_productId_batchNumber: {
              branchId: procurement.branchId,
              productId: originalItem.productId,
              batchNumber: receiveItem.batchNumber,
            },
          },
          update: {
            currentQty: { increment: receiveItem.receivedQty },
            purchasePrice: effectiveBatchCost,
          },
          create: {
            branchId: procurement.branchId,
            productId: originalItem.productId,
            batchNumber: receiveItem.batchNumber,
            expiryDate: new Date(receiveItem.expiryDate),
            purchasePrice: originalItem.unitPrice,
            initialQty: receiveItem.receivedQty,
            currentQty: receiveItem.receivedQty,
          },
        });

        // 2.5 Update purchasePrice di Product agar HPP selalu akurat (harga beli terbaru)
        await tx.product.update({
          where: { id: originalItem.productId },
          data: { purchasePrice: originalItem.unitPrice }
        });

        // 3. Update Global Stock per Batch
        await tx.inventoryStock.upsert({
          where: {
            branchId_productId_batchId: {
              branchId: procurement.branchId,
              productId: originalItem.productId,
              batchId: batch.id,
            },
          },
          update: { 
            onHandQty: { increment: receiveItem.receivedQty },
            unitCost: effectiveBatchCost,
            sellingPrice: originalItem.product.sellingPrice || 0
          },
          create: {
            branchId: procurement.branchId,
            productId: originalItem.productId,
            batchId: batch.id,
            onHandQty: receiveItem.receivedQty,
            unitCost: originalItem.unitPrice,
            sellingPrice: originalItem.product.sellingPrice || 0
          },
        });

        // 4. Record IN Mutation
        const newMutation = await tx.inventoryMutation.create({
          data: {
            branchId: procurement.branchId,
            productId: originalItem.productId,
            batchId: batch.id,
            type: 'IN',
            quantity: receiveItem.receivedQty,
            referenceType: 'PROCUREMENT_GRN',
            referenceId: id,
            notes: `Received via ${grnNo || procurement.procurementNo}`,
            userId,
            unitCost: originalItem.unitPrice,
            sellingPrice: originalItem.product.sellingPrice || 0
          },
        });

        // 5. Sync ke General Ledger (per mutasi, atomic, idempotent)
        // Menggunakan InventoryLedgerService: Debit 1-1301/1302/1303, Kredit 2-1101
        try {
          await syncInventoryToLedger(newMutation.id, { tx, idempotent: true });
        } catch (glErr) {
          // GL sync gagal tidak boleh membatalkan penerimaan barang
          // Error dicatat di log, admin bisa re-sync manual via /api/inventory-ledger/sync/:id
          console.error(`[GRN] GL sync gagal untuk mutasi ${newMutation.id}:`, (glErr as Error).message);
        }
      }

      // 6. Synchronize total quantities (Bulk sync)
      await InventoryService.syncMultipleProductsQuantity(tx, modifiedProductIds, procurement.branchId);

      // 7. Final status update - Cek apakah sudah terima semua
      const freshItems = await tx.procurementItem.findMany({
        where: { procurementId: id }
      });
      const isFullyReceived = freshItems.every((i: any) => i.receivedQty >= i.requestedQty);

      await tx.procurement.update({
        where: { id },
        data: { status: isFullyReceived ? 'RECEIVED' : 'PARTIAL_RECEIVED' },
      });

      return {
        warning: duplicateBatchProductNames.length > 0 
          ? `No. Batch sudah terdaftar untuk produk: ${[...new Set(duplicateBatchProductNames)].join(', ')}. Stok telah digabungkan.`
          : null
      };
    }, { timeout: 120000 }); // 2 minutes timeout for very large PRs

    res.json({ 
      message: 'Goods received and stock updated successfully',
      warning: result.warning 
    });
  } catch (error: any) {
    console.error('CRITICAL ERROR during Goods Receipt:', error);
    // Provide a more detailed message if it's a Prisma constraint error
    let message = error.message;
    if (error.code === 'P2002') message = 'Gagal menyimpan: Nomor Batch sudah ada di gudang ini.';
    
    res.status(500).json({ 
      message, 
      code: error.code,
      meta: error.meta 
    });
  }
};

export const getProcurements = async (req: Request, res: Response) => {
  try {
    const { branchId, status } = req.query;
    const where: any = {};
    if (branchId) where.branchId = branchId as string;
    if (status) where.status = status as string;

    const procurements = await prisma.procurement.findMany({
      where,
      include: {
        _count: { select: { items: true } },
        items: {
          include: {
            product: { select: { productName: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(procurements);
  } catch (error) {
    console.error('Error fetching procurements:', error);
    res.status(500).json({ message: (error as Error).message });
  }
};

export const getProcurementById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const procurement = await prisma.procurement.findUnique({
      where: { id },
      include: {
        branch: true,
        items: {
          include: {
            product: { select: { productName: true, productCode: true, masterProduct: { select: { medicineId: true } } } }
          }
        }
      }
    });

    if (!procurement) {
      return res.status(404).json({ message: 'Procurement not found' });
    }

    res.json(procurement);
  } catch (error) {
    console.error('Error fetching procurement details:', error);
    res.status(500).json({ message: (error as Error).message });
  }
};

export const deleteProcurement = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const procurement = await prisma.procurement.findUnique({
      where: { id },
    });

    if (!procurement) {
      return res.status(404).json({ message: 'Procurement not found' });
    }

    if (procurement.status !== 'PENDING_APPROVAL') {
      return res.status(400).json({ message: 'Only pending procurements can be deleted' });
    }

    await prisma.$transaction([
      prisma.procurementItem.deleteMany({
        where: { procurementId: id },
      }),
      prisma.procurement.delete({
        where: { id },
      }),
    ]);

    res.json({ message: 'Procurement deleted successfully' });
  } catch (error) {
    console.error('Error deleting procurement:', error);
    res.status(500).json({ message: (error as Error).message });
  }
};

export const updateProcurement = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { type, notes, items, vendorId } = req.body;

    if (!items || !Array.isArray(items)) {
      return res.status(400).json({ message: 'Missing required fields: items' });
    }

    const procurement = await prisma.procurement.findUnique({
      where: { id },
    });

    if (!procurement) {
      return res.status(404).json({ message: 'Procurement not found' });
    }

    if (procurement.status !== 'PENDING_APPROVAL') {
      return res.status(400).json({ message: 'Only pending procurements can be edited' });
    }

    let totalAmount = 0;

    const result = await prisma.$transaction(async (tx) => {
      // Delete existing items
      await tx.procurementItem.deleteMany({
        where: { procurementId: id },
      });

      // Update procurement and create new items
      const updatedProcurement = await tx.procurement.update({
        where: { id },
        data: {
          type,
          notes,
          vendorId,
          items: {
            create: items.map((item: any) => {
              const subtotal = item.requestedQty * item.unitPrice;
              totalAmount += subtotal;
              return {
                productId: item.productId,
                requestedQty: item.requestedQty,
                unitPrice: item.unitPrice,
                subtotal,
              };
            }),
          },
        },
      });

      // Update total amount
      await tx.procurement.update({
        where: { id },
        data: { totalAmount },
      });

      return updatedProcurement;
    });

    res.json(result);
  } catch (error) {
    console.error('Error updating procurement:', error);
    res.status(500).json({ message: (error as Error).message });
  }
};
