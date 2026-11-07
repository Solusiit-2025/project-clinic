import { Request, Response } from 'express'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma'
import { InventoryService } from '../services/inventory.service'
import {
  syncInventoryToLedger,
  syncClinicInventoryValuationToGL,
} from '../services/inventoryLedger.service'
import { resolveStockSellingPrice } from '../utils/inventoryValuation'
import { roundCurrency } from '../utils/currency'

function roundQty(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 10000) / 10000
}

export function isExternalPrescriptionItem(item: any): boolean {
  return Boolean(
    item?.isExternal ||
      item?.instructions?.includes('(Apotek Luar)') ||
      item?.instructions?.includes('[Eksternal]') ||
      item?.instructions?.includes('Apotek Luar') ||
      item?.instructions?.includes('Eksternal')
  )
}

/**
 * Helper terpadu untuk menghitung kebutuhan produk & kuantitas stok dari sebuah PrescriptionItem
 * (mendukung Obat Tunggal, Racikan Pre-Assembled, maupun Komponen Bahan Baku Racikan).
 */
export async function resolvePrescriptionItemStockTargets(
  tx: Prisma.TransactionClient,
  item: any,
  clinicId: string,
  mode: 'RESERVE' | 'UNRESERVE' | 'DEDUCT'
): Promise<Array<{ product: any; quantity: number; medicineName: string }>> {
  if (isExternalPrescriptionItem(item)) return []

  const parentQty = Math.max(1, Number(item.quantity) || 1)

  if (!item.isRacikan) {
    const medicineId = item.medicineId || item.medicine?.id
    if (!medicineId) return []

    const product = await tx.product.findFirst({
      where: {
        masterProduct: { medicineId },
        clinicId,
      },
      include: { masterProduct: true },
    })

    const medName = item.medicine?.medicineName || product?.productName || 'Obat'
    return [{ product, quantity: roundQty(parentQty), medicineName: medName }]
  }

  // Untuk obat racikan:
  // 1. Cek apakah formula ini memiliki produk jadi (pre-assembled) di klinik ini
  if (item.formulaId) {
    const assembledProduct = await tx.product.findFirst({
      where: {
        clinicId,
        isActive: true,
        masterProduct: { compoundFormulaId: item.formulaId },
      },
      include: { masterProduct: true },
    })

    if (assembledProduct) {
      const stockInfo = await InventoryService.getAvailableStock(assembledProduct.id, clinicId, tx)
      const useAssembled =
        (mode === 'RESERVE' && stockInfo.totalAvailable >= parentQty) ||
        (mode === 'UNRESERVE' && stockInfo.totalReserved >= parentQty) ||
        (mode === 'DEDUCT' && stockInfo.totalOnHand >= parentQty)

      if (useAssembled) {
        return [
          {
            product: assembledProduct,
            quantity: roundQty(parentQty),
            medicineName: item.racikanName || assembledProduct.productName || 'Obat Racikan',
          },
        ]
      }
    }
  }

  // 2. Gunakan bahan baku komponen racikan (comp.quantity adalah takaran per 1 bungkus/unit racikan)
  const targets: Array<{ product: any; quantity: number; medicineName: string }> = []
  const components = item.components || []

  for (const comp of components) {
    const compMedId = comp.medicineId || comp.medicine?.id
    if (!compMedId) continue

    const product = await tx.product.findFirst({
      where: {
        masterProduct: { medicineId: compMedId },
        clinicId,
      },
      include: { masterProduct: true },
    })

    const totalCompQty = roundQty((Number(comp.quantity) || 0) * parentQty)
    if (totalCompQty <= 0) continue

    const medName = comp.medicine?.medicineName || product?.productName || 'Bahan Racikan'
    targets.push({
      product,
      quantity: totalCompQty,
      medicineName: medName,
    })
  }

  return targets
}

/**
 * Get active pharmacy queues / prescriptions
 */
export const getPharmacyQueues = async (req: Request, res: Response) => {
  try {
    const { clinicId, date } = req.query
    
    // Create query filters
    const whereClause: any = {}
    
    // If clinicId is provided, filter by patient's clinic via medical record or registration
    if (clinicId) {
       whereClause.medicalRecord = {
           clinicId: clinicId as string
       }
    }

    if (date) {
      const { parseLocalDate } = require('../utils/date')
      const targetDate = parseLocalDate(date as string)
      const nextDate = new Date(targetDate)
      nextDate.setDate(nextDate.getDate() + 1)
      
      whereClause.prescriptionDate = {
        gte: targetDate,
        lt: nextDate
      }
    } else {
      // Default behavior when no specific date is requested:
      // Show ALL items that are still in process (pending/preparing/ready) 
      // AND items that were already dispensed but occurred today.
      const { getJakartaDateString } = require('../utils/date')
      const jakartaTodayStr = getJakartaDateString()
      const today = new Date(`${jakartaTodayStr}T00:00:00+07:00`)
      
      whereClause.OR = [
        // Show everything that is NOT yet fully dispensed (regardless of date)
        { dispenseStatus: { in: ['pending', 'preparing', 'ready'] } },
        // Show anything created today (including dispensed items)
        { prescriptionDate: { gte: today } }
      ]
    }

    const prescriptions = await prisma.prescription.findMany({
      where: whereClause,
      include: {
        patient: { select: { id: true, name: true, medicalRecordNo: true, gender: true } },
        doctor: { select: { id: true, name: true } },
        items: { include: { medicine: true, components: { include: { medicine: true } }, formula: { select: { id: true, formulaName: true, formulaCode: true, tuslahPrice: true } } } },
        medicalRecord: {
          select: {
            registration: {
              include: {
                invoices: {
                  select: { status: true, total: true, amountPaid: true }
                }
              }
            }
          }
        }
      },
      orderBy: [
        { dispenseStatus: 'asc' }, // usually 'pending', 'preparing', 'ready', 'dispensed'
        { prescriptionDate: 'desc' }
      ]
    })
    
    res.json(prescriptions)
  } catch (error) {
    console.error('Error fetching pharmacy queues:', error)
    res.status(500).json({ message: (error as Error).message })
  }
}

/**
 * Get single prescription details
 */
export const getPrescriptionById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const prescription = await prisma.prescription.findUnique({
      where: { id },
      include: {
        patient: true,
        doctor: true,
        medicalRecord: {
           include: {
              clinic: true,
              registration: {
                include: {
                  invoices: {
                    select: { status: true, total: true, amountPaid: true }
                  },
                  queueNumbers: {
                    select: { id: true, status: true }
                  }
                }
              }
           }
        },
        items: { include: { medicine: true, components: { include: { medicine: true } }, formula: { select: { id: true, formulaName: true, formulaCode: true, tuslahPrice: true } } } }
      }
    })
    
    if (!prescription) {
      return res.status(404).json({ message: 'Resep tidak ditemukan' })
    }

    // Enrich items with current stock data
    const clinicId = (prescription as any).medicalRecord?.clinicId;

    if (prescription.pharmacistId) {
      const pharmacistUser = await prisma.user.findUnique({
        where: { id: prescription.pharmacistId },
        select: { id: true, name: true, email: true },
      });
      (prescription as any).pharmacistName = pharmacistUser?.name || pharmacistUser?.email || null;
    }
    
    if (clinicId) {
      const enrichedItems = await Promise.all(prescription.items.map(async (item) => {
        const parentQty = Math.max(1, Number(item.quantity) || 1);

        // Handle Standard Medicine
        if (item.medicineId && !item.isRacikan) {
          const product = await prisma.product.findFirst({
            where: {
              masterProduct: { medicineId: item.medicineId },
              clinicId: clinicId
            },
            include: {
              branchPrices: { where: { branchId: clinicId } },
              masterProduct: true,
            }
          });

          if (product) {
            const stock = await InventoryService.getAvailableStock(product.id, clinicId);
            // Jika resep sedang dalam status preparing/ready, stok miliknya sudah masuk ke reservedQty,
            // sehingga untuk tampilan kecukupan resep ini kita tambahkan kembali porsinya.
            const isCurrentlyReserved = ['preparing', 'ready'].includes(prescription.dispenseStatus);
            const effectiveAvailable = isCurrentlyReserved
              ? stock.totalAvailable + parentQty
              : stock.totalAvailable;
            (item as any).availableStock = roundQty(effectiveAvailable);
            (item as any).onHandStock = stock.totalOnHand;
            (item as any).usedUnit = product.usedUnit;
            (item as any).storageUnit = product.storageUnit;
            (item as any).sellingPrice = resolveStockSellingPrice({ branchId: clinicId, product });
          } else {
            (item as any).availableStock = 0;
            (item as any).onHandStock = 0;
          }
        }

        // Handle Racikan Components
        if (item.components && item.components.length > 0) {
          let compPricePerRacik = 0;
          let anyComponentShort = false;
          const isCurrentlyReserved = ['preparing', 'ready'].includes(prescription.dispenseStatus);

          await Promise.all(item.components.map(async (comp) => {
            const product = await prisma.product.findFirst({
              where: {
                masterProduct: { medicineId: comp.medicineId },
                clinicId: clinicId
              },
              include: {
                branchPrices: { where: { branchId: clinicId } },
                masterProduct: true,
              }
            });

            const requiredTotalQty = roundQty((Number(comp.quantity) || 0) * parentQty);
            (comp as any).requiredQty = requiredTotalQty;

            if (product) {
              const stock = await InventoryService.getAvailableStock(product.id, clinicId);
              const effectiveAvailable = isCurrentlyReserved
                ? stock.totalAvailable + requiredTotalQty
                : stock.totalAvailable;
              const sellPrice = resolveStockSellingPrice({ branchId: clinicId, product });
              (comp as any).availableStock = roundQty(effectiveAvailable);
              (comp as any).onHandStock = stock.totalOnHand;
              (comp as any).usedUnit = product.usedUnit;
              (comp as any).storageUnit = product.storageUnit;
              (comp as any).sellingPrice = sellPrice;
              (comp as any).isShort = roundQty(effectiveAvailable) < requiredTotalQty;
              if ((comp as any).isShort) anyComponentShort = true;
              compPricePerRacik += sellPrice * (Number(comp.quantity) || 0);
            } else {
              (comp as any).availableStock = 0;
              (comp as any).onHandStock = 0;
              (comp as any).isShort = true;
              anyComponentShort = true;
            }
          }));

          if (item.isRacikan) {
            let formulaTuslah = item.tuslahPrice || 0;
            if (formulaTuslah === 0 && item.formulaId) {
              const formula = await prisma.compoundFormula.findUnique({
                where: { id: item.formulaId },
                select: { tuslahPrice: true }
              });
              if (formula) formulaTuslah = formula.tuslahPrice || 0;
            }
            const totalRacikanPrice = roundCurrency((compPricePerRacik * parentQty) + formulaTuslah);
            (item as any).sellingPrice = parentQty > 0 ? roundCurrency(totalRacikanPrice / parentQty) : 0;
            (item as any).totalRacikanPrice = totalRacikanPrice;
            (item as any).tuslahPrice = formulaTuslah;
            (item as any).usedUnit = (item as any).unit || 'Racik';
            (item as any).storageUnit = (item as any).unit || 'Racik';
            (item as any).isShort = anyComponentShort;
          }
        }

        return item;
      }));

      (prescription as any).items = enrichedItems;
    }
    
    res.json(prescription)
  } catch (error) {
    console.error('Error fetching prescription details:', error)
    res.status(500).json({ message: (error as Error).message })
  }
}

/**
 * Update Dispense Status and handle inventory deduction when "dispensed"
 */
export const updateDispenseStatus = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { status, counselingGiven } = req.body
    const pharmacistId = (req as any).user?.id // Assuming pharmacist handles this

    if (!['pending', 'preparing', 'ready', 'dispensed'].includes(status)) {
       return res.status(400).json({ message: 'Status tidak valid' })
    }

    const prescription = await prisma.prescription.findUnique({
      where: { id },
      include: { 
         items: { 
           include: { 
             medicine: true,
             components: {
               include: {
                 medicine: true
               }
             }
           } 
         },
         medicalRecord: {
           include: {
             registration: {
               include: {
                 invoices: true
               }
             }
           }
         }
      }
    })

    if (!prescription) {
      return res.status(404).json({ message: 'Resep tidak ditemukan' })
    }

    // DISABLED: Block dispensing if invoice is not paid
    // if (status === 'dispensed') {
    //   const invoices = prescription.medicalRecord?.registration?.invoices || []
    //   const isPaid = invoices.some(inv => inv.status === 'paid')
    //   if (!isPaid) {
    //     return res.status(400).json({ message: 'Obat tidak dapat diserahkan karena pembayaran invoice belum lunas.' })
    //   }
    // }

    // Attempting to finish dispensing
    if (status === 'dispensed' && prescription.dispenseStatus !== 'dispensed') {
      const clinicId = prescription.medicalRecord?.clinicId
      if (!clinicId) {
        return res.status(400).json({ message: 'Klinik asal resep tidak ditemukan.' })
      }

      await prisma.$transaction(async (tx) => {
         const deductedProductIds: string[] = [];
         const createdMutationIds: string[] = []; // Kumpulkan mutation IDs untuk GL sync
         const wasReserved = ['preparing', 'ready'].includes(prescription.dispenseStatus);

         // Deduct Stock using unified target resolver (supports standard meds, pre-assembled racikan, and racikan components * parentQty)
         for (const item of prescription.items) {
             if (isExternalPrescriptionItem(item)) continue;

             const targets = await resolvePrescriptionItemStockTargets(tx, item, clinicId, 'DEDUCT');
             for (const target of targets) {
                if (!target.product) {
                   throw new Error(`Produk untuk obat ${target.medicineName} tidak ditemukan di inventaris klinik ini.`);
                }

                const picks = await InventoryService.deductStock(tx, {
                    productId: target.product.id,
                    branchId: clinicId,
                    quantity: target.quantity,
                    userId: pharmacistId || 'SYSTEM',
                    referenceType: 'PHARMACY_DISPENSING',
                    referenceId: id,
                    notes: `Dispensing Resep ${prescription.prescriptionNo}${item.isRacikan ? ` (${item.racikanName || 'Racikan'})` : ''}`,
                    skipSync: true,
                    fromReserved: wasReserved
                });

                deductedProductIds.push(target.product.id);

                for (const pick of picks) {
                   if ((pick as any).mutationId) {
                     createdMutationIds.push((pick as any).mutationId);
                   }
                }
             }
         }

         // BULK SYNC ALL DEDUCTED PRODUCTS
         if (deductedProductIds.length > 0) {
             const uniqueProductIds = [...new Set(deductedProductIds)];
             await InventoryService.syncMultipleProductsQuantity(tx, uniqueProductIds, clinicId);
         }

         // --- GL SYNC: Buat jurnal HPP per mutasi (Debit 5-1101, Kredit 1-1301/1302/1303) ---
         // Idempotent — tidak akan dobel meski dipanggil ulang
         for (const mutationId of createdMutationIds) {
            try {
               await syncInventoryToLedger(mutationId, { tx, idempotent: true });
            } catch (glErr) {
               console.error(`[Pharmacy] GL sync gagal untuk mutasi ${mutationId}:`, (glErr as Error).message);
            }
         }

         // Pastikan valuasi Buku Besar Persediaan 100% sinkron dengan fisik setelah dispensing
         await syncClinicInventoryValuationToGL(clinicId, {
            tx,
            reason: `Penyerahan Obat Resep ${prescription.prescriptionNo}`,
         });

         // Mark prescription as dispensed
         await tx.prescription.update({
            where: { id },
            data: {
              dispenseStatus: 'dispensed',
              pharmacistId: pharmacistId,
              counselingGiven: !!counselingGiven,
              dispenseDate: new Date()
            }
         })
      }, { maxWait: 60000, timeout: 60000 })
      return res.json({ message: 'Resep berhasil di-dispense, stok obat telah dikurangi, dan jurnal HPP tercatat.' })
    }

    // --- RESERVATION LOGIC FOR STATUS TRANSITIONS ---
    const clinicId = prescription.medicalRecord?.clinicId;
    if (clinicId) {
      // 1. Transition FROM 'pending' TO 'preparing' or 'ready' -> Reserve Stock
      if (['preparing', 'ready'].includes(status) && prescription.dispenseStatus === 'pending') {
         await prisma.$transaction(async (tx) => {
            for (const item of prescription.items) {
               if (isExternalPrescriptionItem(item)) continue;
               const targets = await resolvePrescriptionItemStockTargets(tx, item, clinicId, 'RESERVE');
               for (const target of targets) {
                  if (!target.product) {
                     throw new Error(`Produk untuk obat ${target.medicineName} tidak ditemukan di inventaris klinik ini.`);
                  }
                  await InventoryService.reserveStock(
                     tx,
                     target.product.id,
                     clinicId,
                     target.quantity,
                     pharmacistId || 'SYSTEM',
                     prescription.prescriptionNo,
                     `Reservasi stok Resep ${prescription.prescriptionNo}`
                  );
               }
            }
         });
      }
      
      // 2. Transition FROM 'preparing' or 'ready' back to 'pending' -> Release Reservation
      if (status === 'pending' && ['preparing', 'ready'].includes(prescription.dispenseStatus)) {
          await prisma.$transaction(async (tx) => {
            for (const item of prescription.items) {
               if (isExternalPrescriptionItem(item)) continue;
               const targets = await resolvePrescriptionItemStockTargets(tx, item, clinicId, 'UNRESERVE');
               for (const target of targets) {
                  if (target.product) {
                     await InventoryService.unreserveStock(
                        tx,
                        target.product.id,
                        clinicId,
                        target.quantity,
                        pharmacistId || 'SYSTEM',
                        prescription.prescriptionNo,
                        `Pelepasan reservasi Resep ${prescription.prescriptionNo}`
                     );
                  }
               }
            }
         });
      }
    }

    // Just update status (e.g. pending -> preparing -> ready)
    const updated = await prisma.prescription.update({
      where: { id },
      data: { dispenseStatus: status }
    })

    res.json({ message: `Status resep berhasil diperbarui ke ${status}.`, prescription: updated })
  } catch (error: any) {
    console.error('Error updating dispense status:', error)
    const status = error.message.includes('Stok') ? 400 : 500;
    res.status(status).json({ message: error.message || 'Gagal memperbarui status dispense.' })
  }
}

/**
 * Update prescription items (Adjustment/Substitution by Pharmacist)
 */
export const updatePrescriptionItems = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { items } = req.body;
  const userId = (req as any).user?.id || 'system';

  try {
    const prescription = await prisma.prescription.findUnique({
      where: { id },
      include: { 
        items: { include: { components: true } }, 
        medicalRecord: true 
      }
    });

    if (!prescription) return res.status(404).json({ message: 'Resep tidak ditemukan' });
    
    // 1. Fetch Related Invoice (MUST BE UNPAID & UNPOSTED)
    const invoice = await prisma.invoice.findFirst({
        where: { 
            patientId: prescription.patientId, 
            clinicId: prescription.medicalRecord?.clinicId,
            status: 'unpaid',
            isPosted: false
        },
        orderBy: { createdAt: 'desc' }
    });

    if (prescription.dispenseStatus === 'dispensed') {
      return res.status(400).json({ message: 'Resep sudah ter-dispense dan tidak dapat diubah lagi.' });
    }

    if (invoice && invoice.isPosted) {
        return res.status(400).json({ message: 'Invoice sudah terposting ke Buku Besar. Perubahan resep tidak diizinkan.' });
    }

    const clinicId = prescription.medicalRecord?.clinicId;

    await prisma.$transaction(async (tx) => {
      // 1. If currently reserved (preparing/ready), unreserve OLD items first
      if (['preparing', 'ready'].includes(prescription.dispenseStatus) && clinicId) {
        for (const item of prescription.items) {
           if (isExternalPrescriptionItem(item)) continue;
           const targets = await resolvePrescriptionItemStockTargets(tx, item, clinicId, 'UNRESERVE');
           for (const target of targets) {
              if (target.product) {
                 await InventoryService.unreserveStock(tx, target.product.id, clinicId, target.quantity, userId, prescription.prescriptionNo);
              }
           }
        }
      }

      // 2. Delete all existing items
      await tx.prescriptionItem.deleteMany({ where: { prescriptionId: id } });

      // 3. Create NEW items & validate stock
      for (const newItem of items) {
        const createdItem = await tx.prescriptionItem.create({
          data: {
            prescriptionId: id,
            isRacikan: !!newItem.isRacikan,
            racikanName: newItem.racikanName || null,
            formulaId: newItem.formulaId || null,
            medicineId: newItem.medicineId || null,
            quantity: Number(newItem.quantity) || 1,
            dosage: newItem.dosage || '-',
            frequency: newItem.frequency || '-',
            duration: newItem.duration || '-',
            instructions: newItem.instructions || null,
            isExternal: isExternalPrescriptionItem(newItem),
            tuslahPrice: Number(newItem.tuslahPrice) || 0,
            components: newItem.isRacikan && Array.isArray(newItem.components) ? {
              create: newItem.components.map((c: any) => ({
                medicineId: c.medicineId,
                quantity: Number(c.quantity) || 0,
                unit: c.unit || null,
              }))
            } : undefined
          },
          include: { components: true }
        });

        // 4. Validate available stock & reserve if currently in preparing/ready
        if (clinicId && !isExternalPrescriptionItem(createdItem)) {
           const targets = await resolvePrescriptionItemStockTargets(tx, createdItem, clinicId, 'RESERVE');
           for (const target of targets) {
              if (!target.product) {
                 throw new Error(`Produk untuk obat ${target.medicineName} tidak ditemukan di inventaris klinik ini.`);
              }
              if (['preparing', 'ready'].includes(prescription.dispenseStatus)) {
                 await InventoryService.reserveStock(tx, target.product.id, clinicId, target.quantity, userId, prescription.prescriptionNo);
              } else {
                 const avail = await InventoryService.getAvailableStock(target.product.id, clinicId, tx);
                 if (avail.totalAvailable < target.quantity) {
                    throw new Error(`Stok ${target.product.productName} tidak mencukupi (Tersedia: ${avail.totalAvailable}, Dibutuhkan: ${target.quantity}).`);
                 }
              }
           }
        }
      }

      // 5. SYNC WITH INVOICE (If exists and unpaid)
      if (invoice) {
        // 5.1 Resolve "Obat-obatan" Service
        let obatService = await tx.service.findFirst({
          where: { 
            OR: [
              { serviceCode: 'MED-GEN' },
              { serviceName: { contains: 'Obat', mode: 'insensitive' } }
            ],
            AND: {
              OR: [ { clinicId: clinicId }, { clinic: { isMain: true } } ]
            }
          }
        });
        
        if (!obatService && clinicId) {
          obatService = await tx.service.create({
            data: {
              serviceCode: 'MED-GEN',
              serviceName: 'Obat-obatan',
              price: 0,
              isActive: true,
              clinicId: clinicId
            }
          });
        }

        // Remove old medicine & tuslah items from invoice
        const medAndTuslahServices = await tx.service.findMany({
          where: {
            OR: [
              { serviceCode: { in: ['MED-GEN', 'TUSLAH-GEN'] } },
              { serviceName: { contains: 'Obat', mode: 'insensitive' } },
              { serviceName: { contains: 'Tuslah', mode: 'insensitive' } },
              { serviceName: { contains: 'Jasa Racik', mode: 'insensitive' } }
            ],
            AND: {
              OR: [{ clinicId: clinicId }, { clinic: { isMain: true } }]
            }
          }
        });

        if (medAndTuslahServices.length > 0) {
          await tx.invoiceItem.deleteMany({
            where: {
              invoiceId: invoice.id,
              serviceId: { in: medAndTuslahServices.map(s => s.id) }
            }
          });
        }

        if (obatService) {
            for (const newItem of items) {
                if (isExternalPrescriptionItem(newItem)) continue;

                const parentQty = Math.max(1, Number(newItem.quantity) || 1);

                if (!newItem.isRacikan && newItem.medicineId && clinicId) {
                    const product = await tx.product.findFirst({
                        where: { clinicId, masterProduct: { medicineId: newItem.medicineId } },
                        include: {
                          branchPrices: { where: { branchId: clinicId } },
                          masterProduct: true,
                        }
                    });
                    if (product) {
                        const itemName = `${product.productName} (${newItem.dosage || '-'})`;
                        const itemPrice = resolveStockSellingPrice({ branchId: clinicId, product });
                        const subtotal = roundCurrency(itemPrice * parentQty);
                        await tx.invoiceItem.create({
                            data: {
                                invoiceId: invoice.id,
                                serviceId: obatService.id,
                                description: itemName,
                                quantity: parentQty,
                                price: itemPrice,
                                subtotal
                            }
                        });
                    }
                } else if (newItem.isRacikan && clinicId) {
                    let pricePerRacik = 0;
                    for (const comp of (newItem.components || [])) {
                        const compProd = await tx.product.findFirst({
                            where: { clinicId, masterProduct: { medicineId: comp.medicineId } },
                            include: {
                              branchPrices: { where: { branchId: clinicId } },
                              masterProduct: true,
                            }
                        });
                        if (compProd) {
                            const sellPrice = resolveStockSellingPrice({ branchId: clinicId, product: compProd });
                            pricePerRacik += sellPrice * (Number(comp.quantity) || 0);
                        }
                    }

                    const medicineSubtotal = roundCurrency(pricePerRacik * parentQty);
                    await tx.invoiceItem.create({
                        data: {
                            invoiceId: invoice.id,
                            serviceId: obatService.id,
                            description: `${newItem.racikanName || 'Obat Racikan'} (Racikan)`,
                            quantity: parentQty,
                            price: roundCurrency(pricePerRacik),
                            subtotal: medicineSubtotal
                        }
                    });

                    let tuslah = Number(newItem.tuslahPrice) || 0;
                    if (tuslah === 0 && newItem.formulaId) {
                        const formula = await tx.compoundFormula.findUnique({
                            where: { id: newItem.formulaId },
                            select: { tuslahPrice: true }
                        });
                        if (formula) tuslah = formula.tuslahPrice || 0;
                    }

                    if (tuslah > 0) {
                        let tuslahService = await tx.service.findFirst({
                            where: {
                                OR: [
                                    { serviceCode: 'TUSLAH-GEN' },
                                    { serviceName: { contains: 'Tuslah', mode: 'insensitive' } },
                                    { serviceName: { contains: 'Jasa Racik', mode: 'insensitive' } }
                                ],
                                AND: {
                                    OR: [{ clinicId }, { clinic: { isMain: true } }]
                                }
                            }
                        });
                        if (!tuslahService) {
                            tuslahService = await tx.service.create({
                                data: {
                                    serviceCode: 'TUSLAH-GEN',
                                    serviceName: 'Biaya Racik Obat (Tuslah)',
                                    price: 0,
                                    isActive: true,
                                    clinicId
                                }
                            });
                        }
                        await tx.invoiceItem.create({
                            data: {
                                invoiceId: invoice.id,
                                serviceId: tuslahService.id,
                                description: `Biaya Racik Obat (Tuslah) - ${newItem.racikanName || 'Obat Racikan'}`,
                                quantity: 1,
                                price: roundCurrency(tuslah),
                                subtotal: roundCurrency(tuslah)
                            }
                        });
                    }
                }
            }

            // 5.4 Recalculate Invoice Totals
            const allItems = await tx.invoiceItem.findMany({ where: { invoiceId: invoice.id } });
            const newSubtotal = roundCurrency(allItems.reduce((sum, item) => sum + item.subtotal, 0));
            
            await tx.invoice.update({
                where: { id: invoice.id },
                data: {
                    subtotal: newSubtotal,
                    total: Math.max(0, roundCurrency(newSubtotal - (invoice.discount || 0) + (invoice.tax || 0)))
                }
            });
        }
      }
    }, { maxWait: 30000, timeout: 30000 });

    res.json({ message: 'Daftar obat dalam resep berhasil disesuaikan oleh Apoteker.' });
  } catch (error: any) {
    console.error('Error updating prescription items:', error);
    const status = error.message.includes('Stok') ? 400 : 500;
    res.status(status).json({ message: error.message || 'Gagal memperbarui item resep.' });
  }
}

