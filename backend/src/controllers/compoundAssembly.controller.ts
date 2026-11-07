import { Request, Response } from 'express'
import { prisma } from '../lib/prisma'
import { InventoryService } from '../services/inventory.service'
import { roundCurrency } from '../utils/currency'

/** Konversi ke tanggal WIB (UTC midnight) agar konsisten dengan semua jurnal */
function toWIBDate(utcDate: Date = new Date()): Date {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000
  const wibMs = utcDate.getTime() + WIB_OFFSET_MS
  const wib = new Date(wibMs)
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()))
}

// Helper function untuk format rupiah
const formatRupiah = (amount: number): string => {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(amount)
}

/**
 * POST /api/pharmacy/compound-formulas/:id/assemble
 * Rakit/produksi racikan dari bahan baku
 */
export const assembleCompoundFormula = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { quantity, clinicId, notes } = req.body
    const userId = (req as any).user?.id

    if (!quantity || quantity <= 0) {
      return res.status(400).json({ message: 'Quantity harus lebih dari 0' })
    }

    if (!clinicId) {
      return res.status(400).json({ message: 'Clinic ID wajib diisi' })
    }

    // 1. Ambil formula dengan komponen
    const formula = await prisma.compoundFormula.findFirst({
      where: { id, deletedAt: null, isActive: true },
      include: {
        productMaster: {
          include: {
            products: {
              where: { clinicId },
            },
          },
        },
        items: {
          include: {
            medicine: {
              include: {
                productMaster: {
                  include: {
                    products: {
                      where: { clinicId },
                    },
                  },
                },
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    })

    if (!formula) {
      return res.status(404).json({ message: 'Formula racikan tidak ditemukan atau tidak aktif' })
    }

    // Auto-create ProductMaster dan Product jika belum ada
    let targetProduct = formula.productMaster?.products[0]
    
    if (!formula.productMaster || !targetProduct) {
      // Hitung harga beli berdasarkan komponen
      let totalPurchasePrice = 0
      for (const item of formula.items) {
        const productMaster = await prisma.productMaster.findFirst({
          where: { medicineId: item.medicineId },
        })
        if (productMaster && productMaster.purchasePrice) {
          totalPurchasePrice += (productMaster.purchasePrice || 0) * item.quantity
        }
      }
      totalPurchasePrice += (formula.tuslahPrice || 0)
      const finalSellingPrice = totalPurchasePrice * 1.3

      const createResult = await prisma.$transaction(async (tx) => {
        let productMasterId: string
        let productMasterCode: string
        let productMasterSku: string
        
        if (!formula.productMaster) {
          const count = await tx.productMaster.count({
            where: { masterCode: { startsWith: 'RACIK-' } },
          })
          const masterCode = `RACIK-${String(count + 1).padStart(4, '0')}`
          const sku = `SKU-${masterCode}`

          const newProductMaster = await tx.productMaster.create({
            data: {
              masterCode,
              sku,
              masterName: formula.formulaName,
              description: `Formula Racikan: ${formula.formulaCode}\nKategori: ${formula.category || '-'}\nBentuk: ${formula.dosageForm || '-'}`,
              compoundFormulaId: formula.id,
              defaultUnit: formula.dosageForm || 'pcs',
              purchaseUnit: formula.dosageForm || 'pcs',
              storageUnit: formula.dosageForm || 'pcs',
              usedUnit: formula.dosageForm || 'pcs',
              purchasePrice: totalPurchasePrice,
              sellingPrice: finalSellingPrice,
              minStock: 0,
              reorderPoint: 0,
              isActive: true,
            },
          })
          
          productMasterId = newProductMaster.id
          productMasterCode = newProductMaster.masterCode
          productMasterSku = newProductMaster.sku || `SKU-${newProductMaster.masterCode}`
        } else {
          productMasterId = formula.productMaster.id
          productMasterCode = formula.productMaster.masterCode
          productMasterSku = formula.productMaster.sku || `SKU-${formula.productMaster.masterCode}`
        }

        const productCode = `${productMasterCode}-${clinicId.substring(0, 4).toUpperCase()}`
        return await tx.product.create({
          data: {
            masterProductId: productMasterId,
            productCode,
            sku: `${productMasterSku}-${clinicId.substring(0, 4).toUpperCase()}`,
            productName: formula.formulaName,
            description: `Formula Racikan: ${formula.formulaCode}`,
            unit: formula.dosageForm || 'pcs',
            purchaseUnit: formula.dosageForm || 'pcs',
            storageUnit: formula.dosageForm || 'pcs',
            usedUnit: formula.dosageForm || 'pcs',
            quantity: 0,
            minimumStock: 0,
            reorderQuantity: 0,
            purchasePrice: totalPurchasePrice,
            sellingPrice: finalSellingPrice,
            isActive: true,
            clinicId,
          },
        })
      })

      targetProduct = createResult
    }

    // 2. Validasi stok bahan baku
    const componentDetails: any[] = []
    const insufficientStock: any[] = []

    for (const item of formula.items) {
      const requiredQty = item.quantity * quantity
      const componentProduct = item.medicine.productMaster?.products[0]

      if (!componentProduct) {
        insufficientStock.push({
          medicineName: item.medicine.medicineName,
          required: requiredQty,
          available: 0,
          message: 'Produk tidak ditemukan di klinik ini',
        })
        continue
      }

      const stockAvailability = await InventoryService.getAvailableStock(componentProduct.id, clinicId)
      const availableStock = stockAvailability.totalAvailable
      componentDetails.push({
        productId: componentProduct.id,
        medicineName: item.medicine.medicineName,
        requiredQty,
        availableStock,
        unitQty: item.quantity,
      })

      if (availableStock < requiredQty) {
        insufficientStock.push({
          medicineName: item.medicine.medicineName,
          required: requiredQty,
          available: availableStock,
          shortage: requiredQty - availableStock,
        })
      }
    }

    if (insufficientStock.length > 0) {
      return res.status(400).json({
        message: 'Stok bahan baku tidak mencukupi',
        insufficientStock,
      })
    }

    // 3. Proses assembly dalam transaction
    const result = await prisma.$transaction(async (tx) => {
      const mutations: any[] = []
      let totalRawMaterialCost = 0

      // 3a. Kurangi stok bahan baku via InventoryService.deductStock (FIFO pada InventoryStock & InventoryBatch)
      for (const component of componentDetails) {
        const picks = await InventoryService.deductStock(tx, {
          productId: component.productId,
          branchId: clinicId,
          quantity: component.requiredQty,
          userId: userId || 'system',
          referenceType: 'ASSEMBLY',
          notes: `Digunakan untuk merakit ${quantity} unit ${formula.formulaName}${notes ? ` - ${notes}` : ''}`,
          skipSync: false,
          fromReserved: false,
        })

        for (const pick of picks) {
          totalRawMaterialCost = roundCurrency(totalRawMaterialCost + (pick.quantity * (pick.purchasePrice || 0)))
          mutations.push({
            type: 'OUT',
            productName: component.medicineName,
            quantity: pick.quantity,
            mutationId: (pick as any).mutationId,
          })
        }
      }

      // 3b. Hitung Cost & Harga Beli Produk Racikan
      const totalProductionCost = roundCurrency(totalRawMaterialCost + (formula.tuslahPrice || 0))
      const costPerUnit = roundCurrency(totalProductionCost / quantity)
      const sellingPrice = roundCurrency(targetProduct.sellingPrice || (costPerUnit * 1.3))

      // 3c. Buat Batch & InventoryStock untuk produk racikan agar muncul di Stok & Inventaris serta Rekonsiliasi GL
      const batchNumber = `RACIK-${Date.now()}`
      const expiryDate = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) // Default masa simpan racikan 90 hari

      const assembledBatch = await tx.inventoryBatch.create({
        data: {
          branchId: clinicId,
          productId: targetProduct.id,
          batchNumber,
          expiryDate,
          purchasePrice: costPerUnit,
          initialQty: quantity,
          currentQty: quantity,
        },
      })

      await tx.inventoryStock.create({
        data: {
          branchId: clinicId,
          productId: targetProduct.id,
          batchId: assembledBatch.id,
          onHandQty: quantity,
          unitCost: costPerUnit,
          sellingPrice,
        },
      })

      await tx.product.update({
        where: { id: targetProduct.id },
        data: {
          purchasePrice: costPerUnit,
          ...(targetProduct.sellingPrice ? {} : { sellingPrice }),
        },
      })

      const syncedTotalQty = await InventoryService.syncProductQuantity(tx, targetProduct.id, clinicId)
      const updatedProduct = { ...targetProduct, quantity: syncedTotalQty, purchasePrice: costPerUnit }

      // Update ProductMaster agar purchasePrice master sinkron dengan HPP aktual
      await tx.productMaster.update({
        where: { id: targetProduct.masterProductId },
        data: { purchasePrice: costPerUnit }
      })

      const inMutation = await tx.inventoryMutation.create({
        data: {
          productId: targetProduct.id,
          branchId: clinicId,
          batchId: assembledBatch.id,
          type: 'IN',
          quantity,
          unitCost: costPerUnit,
          sellingPrice,
          referenceType: 'ASSEMBLY',
          notes: `Hasil rakitan dari formula ${formula.formulaCode}${notes ? ` - ${notes}` : ''}`,
          userId: userId || 'system',
        },
      })

      mutations.push({
        type: 'IN',
        productName: formula.formulaName,
        quantity,
        mutationId: inMutation.id,
      })

      // --- RESOLVE COA (System Driven Mapping) ---
      
      // 1. Resolve Inventory Account (Debit & Credit)
      // Prioritas: System Account 'INVENTORY_ACCOUNT' -> Code '1-1301' -> Name match
      const invSysAcc = await tx.systemAccount.findFirst({
        where: { key: 'INVENTORY_ACCOUNT', clinicId },
        include: { coa: true }
      })

      const inventoryCOA = invSysAcc?.coa || await tx.chartOfAccount.findFirst({
        where: { 
          clinicId: clinicId,
          OR: [
            { code: { startsWith: '1-1301' } },
            { name: { equals: 'Persediaan Obat-obatan', mode: 'insensitive' } },
            { name: { contains: 'Persediaan', mode: 'insensitive' } }
          ],
          isActive: true,
        },
      })

      // 2. Resolve Tuslah Revenue Account (Credit)
      // Prioritas: System Account 'COMPOUND_SERVICE_REVENUE' -> Name match 'Jasa Racik' -> Fallback 4-1301
      const tuslahSysAcc = await tx.systemAccount.findFirst({
        where: { key: 'COMPOUND_SERVICE_REVENUE', clinicId },
        include: { coa: true }
      })

      const tuslahRevenueCOA = tuslahSysAcc?.coa || await tx.chartOfAccount.findFirst({
        where: { 
          clinicId: clinicId,
          OR: [
            { code: { startsWith: '4-1302' } }, // Prioritas: Akun Jasa Racik
            { name: { contains: 'Jasa Racik', mode: 'insensitive' } },
            { name: { contains: 'Tuslah', mode: 'insensitive' } },
            { code: { startsWith: '4-1301' } }, // Fallback terakhir: Penjualan Obat
          ],
          isActive: true,
        },
      })

      let journalEntry = null
      if (inventoryCOA) {
        const journalCount = await tx.journalEntry.count({ where: { clinicId } })
        const referenceNo = `ASSEMBLY-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(journalCount + 1).padStart(4, '0')}`

        const journalDetails: any[] = [
          {
            coaId: inventoryCOA.id,
            description: `Produksi ${quantity} unit ${formula.formulaName} (Persediaan Jadi)`,
            debit: totalProductionCost,
            credit: 0,
          },
          {
            coaId: inventoryCOA.id,
            description: `Penggunaan bahan baku untuk ${quantity} unit ${formula.formulaName}`,
            debit: 0,
            credit: totalRawMaterialCost,
          }
        ]

        if (formula.tuslahPrice > 0) {
          if (tuslahRevenueCOA) {
            journalDetails.push({
              coaId: tuslahRevenueCOA.id,
              description: `Pendapatan Jasa Racik/Tuslah produksi ${quantity} unit ${formula.formulaName}`,
              debit: 0,
              credit: formula.tuslahPrice,
            })
          } else {
            // Fallback balance
            journalDetails[1].credit += formula.tuslahPrice
            journalDetails[1].description += ` (termasuk tuslah ${formatRupiah(formula.tuslahPrice)})`
          }
        }

        journalEntry = await tx.journalEntry.create({
          data: {
            clinicId,
            date: toWIBDate(),
            description: `Assembly produk racikan: ${formula.formulaName} (${quantity} unit)`,
            referenceNo,
            entryType: 'ASSEMBLY',
            details: { create: journalDetails },
          },
          include: { details: { include: { coa: true } } },
        })
      }

      return { updatedProduct, mutations, journalEntry, totalProductionCost, totalRawMaterialCost }
    })

    res.json({
      message: `Berhasil merakit ${quantity} unit ${formula.formulaName}`,
      formula: { id: formula.id, formulaCode: formula.formulaCode, formulaName: formula.formulaName },
      production: {
        quantity,
        productId: targetProduct.id,
        productCode: targetProduct.productCode,
        newStock: result.updatedProduct.quantity,
        previousStock: targetProduct.quantity,
        autoCreated: targetProduct.quantity === 0 && result.updatedProduct.quantity === quantity,
      },
      componentsUsed: componentDetails.map((c) => ({
        medicineName: c.medicineName,
        quantityUsed: c.requiredQty,
        unitQuantity: c.unitQty,
      })),
      mutations: result.mutations,
      accounting: {
        journalEntry: result.journalEntry ? {
          referenceNo: result.journalEntry.referenceNo,
          totalAmount: result.totalProductionCost,
          rawMaterialCost: result.totalRawMaterialCost,
          tuslahCost: formula.tuslahPrice,
          entryType: result.journalEntry.entryType,
          details: result.journalEntry.details.map((d: any) => ({
            account: d.coa.accountName,
            accountCode: d.coa.code,
            debit: d.debit,
            credit: d.credit,
            description: d.description,
          })),
        } : null,
        message: result.journalEntry
          ? `Journal Entry ${result.journalEntry.referenceNo} telah dibuat`
          : 'Journal Entry tidak dibuat (COA tidak ditemukan)',
      },
    })
  } catch (error) {
    console.error('Error assembling compound formula:', error)
    res.status(500).json({ message: (error as Error).message })
  }
}

/**
 * POST /api/pharmacy/compound-formulas/:id/check-assembly
 */
export const checkAssemblyFeasibility = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { quantity, clinicId } = req.body

    if (!quantity || quantity <= 0) {
      return res.status(400).json({ message: 'Quantity harus lebih dari 0' })
    }

    if (!clinicId) {
      return res.status(400).json({ message: 'Clinic ID wajib diisi' })
    }

    const formula = await prisma.compoundFormula.findFirst({
      where: { id, deletedAt: null, isActive: true },
      include: {
        productMaster: {
          include: {
            products: { where: { clinicId } },
          },
        },
        items: {
          include: {
            medicine: {
              include: {
                productMaster: {
                  include: {
                    products: { where: { clinicId } },
                  },
                },
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    })

    if (!formula) {
      return res.status(404).json({ message: 'Formula racikan tidak ditemukan' })
    }

    if (!formula.productMaster) {
      return res.status(400).json({ message: 'Produk untuk formula ini belum dibuat', canAssemble: false })
    }

    const componentStatus: any[] = []
    let canAssemble = true

    for (const item of formula.items) {
      const requiredQty = item.quantity * quantity
      const componentProduct = item.medicine.productMaster?.products[0]
      const availableStock = componentProduct?.quantity || 0
      const isSufficient = availableStock >= requiredQty

      if (!isSufficient) canAssemble = false

      componentStatus.push({
        medicineName: item.medicine.medicineName,
        unitQuantity: item.quantity,
        requiredQty,
        availableStock,
        isSufficient,
        shortage: isSufficient ? 0 : requiredQty - availableStock,
      })
    }

    res.json({
      canAssemble,
      formula: { id: formula.id, formulaCode: formula.formulaCode, formulaName: formula.formulaName },
      requestedQuantity: quantity,
      currentStock: formula.productMaster.products[0]?.quantity || 0,
      componentStatus,
      summary: {
        totalComponents: componentStatus.length,
        sufficientComponents: componentStatus.filter((c) => c.isSufficient).length,
        insufficientComponents: componentStatus.filter((c) => !c.isSufficient).length,
      },
    })
  } catch (error) {
    console.error('Error checking assembly feasibility:', error)
    res.status(500).json({ message: (error as Error).message })
  }
}
