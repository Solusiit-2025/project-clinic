import { Request, Response } from 'express'
import { PrismaClient, Prisma } from '@prisma/client'
import { OdontogramStateSchema } from '../types/odontogram.schema'

import { prisma } from '../lib/prisma'
import { InventoryService } from '../services/inventory.service'
import { isExternalPrescriptionItem, resolvePrescriptionItemStockTargets } from './pharmacy.controller'
import { resolveStockSellingPrice } from '../utils/inventoryValuation'

/** Konversi ke tanggal WIB (UTC midnight) agar konsisten */
function toWIBDate(utcDate: Date = new Date()): Date {
  const WIB_OFFSET_MS = 7 * 60 * 60 * 1000
  const wibMs = utcDate.getTime() + WIB_OFFSET_MS
  const wib = new Date(wibMs)
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()))
}

/**
 * Step 1: Nurse saves Vital Signs and Chief Complaint
 * Updates queue status to 'ready' (for doctor)
 */
export const saveNurseVitals = async (req: Request, res: Response) => {
  try {
    const { 
        queueId, 
        patientId, 
        clinicId, 
        registrationId,
        doctorId, 
        chiefComplaint, 
        vitals,
        allergies
    } = req.body

    if (!queueId || !patientId || !clinicId) {
      return res.status(400).json({ message: 'Data wajib (Queue, Patient, Clinic) tidak lengkap' })
    }

    const result = await prisma.$transaction(async (tx) => {
      // 0. Update Patient Allergies if provided
      if (allergies !== undefined) {
        await tx.patient.update({
          where: { id: patientId },
          data: { allergies }
        })
      }

      // 1. Generate Medical Record Number if doesn't exist for this registration
      let medicalRecord = await tx.medicalRecord.findFirst({
        where: { registrationId }
      })

      if (!medicalRecord) {
        const { getJakartaDateString } = require('../utils/date')
        const dateStr = getJakartaDateString().replace(/-/g, '')
        
        const jakartaTodayStr = getJakartaDateString()
        const today = new Date(`${jakartaTodayStr}T00:00:00+07:00`)
        const nextDay = new Date(today)
        nextDay.setDate(nextDay.getDate() + 1)

        const count = await tx.medicalRecord.count({
          where: { recordDate: { gte: today, lt: nextDay } }
        })

        let nextNum = count + 1
        let recordNo = ''
        let isUnique = false

        // Guaranteed Uniqueness Loop
        while (!isUnique) {
          recordNo = `MR-${dateStr}-${nextNum.toString().padStart(4, '0')}`
          const exists = await tx.medicalRecord.findUnique({
            where: { recordNo }
          })
          if (!exists) {
            isUnique = true
          } else {
            nextNum++
          }
        }

        medicalRecord = await tx.medicalRecord.create({
          data: {
            recordNo,
            patientId,
            clinicId,
            doctorId: doctorId || null,
            registrationId,
            chiefComplaint: chiefComplaint || '',
            recordDate: new Date(),
          }
        })
      } else {
        // Update existing draft
        medicalRecord = await tx.medicalRecord.update({
          where: { id: medicalRecord.id },
          data: { chiefComplaint }
        })
      }

      // 2. Save Vital Signs (Upsert the latest one)
      if (vitals) {
        const existingVital = await tx.vitalSign.findFirst({
          where: { medicalRecordId: medicalRecord.id },
          orderBy: { recordedAt: 'desc' }
        })

        const vitalData = {
          medicalRecordId: medicalRecord.id,
          temperature: vitals.temperature ? parseFloat(vitals.temperature) : null,
          bloodPressure: vitals.bloodPressure,
          heartRate: vitals.heartRate ? parseInt(vitals.heartRate) : null,
          respiratoryRate: vitals.respiratoryRate ? parseInt(vitals.respiratoryRate) : null,
          weight: vitals.weight ? parseFloat(vitals.weight) : null,
          height: vitals.height ? parseFloat(vitals.height) : null,
          bloodOxygen: vitals.bloodOxygen ? parseFloat(vitals.bloodOxygen) : null,
          notes: vitals.notes,
          recordedAt: new Date()
        }

        if (existingVital) {
          await tx.vitalSign.update({
            where: { id: existingVital.id },
            data: vitalData
          })
        } else {
          await tx.vitalSign.create({
            data: vitalData
          })
        }
      }

      // 3. Update Queue Status to 'ready' (Nurse check done)
      await tx.queueNumber.update({
        where: { id: queueId },
        data: { status: 'ready' }
      })

      return medicalRecord
    }, {
      maxWait: 10000,
      timeout: 30000,
    })

    res.status(200).json(result)
  } catch (e) {
    console.error('Save Nurse Vitals Error:', e)
    res.status(500).json({ message: (e as Error).message })
  }
}

/**
 * Helper to check if a date is Sunday or a public holiday (Tanggal Merah)
 * Now fetches values from SiteSettings for dynamic pricing
 */
const getConsultationPrice = async (tx: any, date: Date, visitType: string): Promise<number> => {
  const { getJakartaDayName } = require('../utils/date')
  const dayName = getJakartaDayName(date)
  const isSunday = dayName === 'Minggu';
  const isHoliday = isSunday; // Basic holiday check

  // Fetch settings from DB
  const settings = await tx.siteSetting.findMany({
    where: {
      key: { in: ['fee_doctor_regular', 'fee_doctor_holiday', 'fee_doctor_control'] }
    }
  })

  const getVal = (key: string, fallback: number) => {
    const s = settings.find((i: any) => i.key === key)
    return s ? parseFloat(s.value as string) : fallback
  }

  const priceRegular = getVal('fee_doctor_regular', 70000)
  const priceHoliday = getVal('fee_doctor_holiday', 80000)
  const priceControl = getVal('fee_doctor_control', 35000)

  if (visitType?.toUpperCase() === 'KONTROL') {
    return priceControl;
  }

  if (isHoliday) {
    return priceHoliday;
  }

  return priceRegular;
}

/**
 * Step 2: Doctor saves Diagnosis, Treatments, and Prescriptions
 */
export const saveDoctorConsultation = async (req: Request, res: Response) => {
  try {
        const { 
        queueId,
        medicalRecordId,
        subjective,
        objective,
        diagnosis,
        icd10Id,
        secondaryIcd10Ids,
        treatmentPlan,
        labNotes,
        labResults,
        notes,
        hasInformedConsent,
        services, // [{ serviceId, price, quantity }]
        prescriptions, // [{ medicineId, quantity, dosage, frequency, duration, instructions }]
        isFinal = true, // Default to true for backward compatibility
        odontogramBefore,
        odontogramAfter,
        odontogramVersion
    } = req.body

    const result = await prisma.$transaction(async (tx) => {
      let previousServiceIds: string[] = [];

      // 1. Update Medical Record with Doctor's findings
      const mr = await tx.medicalRecord.update({
        where: { id: medicalRecordId },
        data: {
          subjective,
          objective,
          diagnosis,
          icd10Id,
          ...(secondaryIcd10Ids && Array.isArray(secondaryIcd10Ids) ? { secondaryIcd10s: { set: secondaryIcd10Ids.map((id: string) => ({ id })) } } : {}),
          treatmentPlan,
          labNotes,
          labResults,
          notes,
          hasInformedConsent: !!hasInformedConsent,
          odontogramBefore: odontogramBefore ? odontogramBefore : Prisma.DbNull,
          odontogramAfter: odontogramAfter ? odontogramAfter : Prisma.DbNull,
          consultationDraft: !isFinal ? { subjective, objective, diagnosis, icd10Id, secondaryIcd10Ids, treatmentPlan, services, prescriptions, odontogramBefore, odontogramAfter } : Prisma.DbNull,
          // Only update doctorId if we have a valid doctor account
          ...( (req as any).user.doctor?.id ? { doctorId: (req as any).user.doctor.id } : {} )
        },
        include: { patient: true, services: true,                 icd10: true,
                secondaryIcd10s: true,
                labOrders: {
                  orderBy: { orderDate: 'desc' },
                  include: {
                    doctor: { select: { id: true, name: true } },
                    results: { include: { testMaster: true } },
                    attachments: true,
                  },
                }, }
      })

      // 1.0.1 Update Odontogram latest state if provided
      if (odontogramAfter) {
        const parsedState = OdontogramStateSchema.safeParse(odontogramAfter)
        if (!parsedState.success) {
          throw new Error('Format state odontogram tidak valid')
        }

        const existingOdontogram = await tx.odontogram.findUnique({ where: { patientId: mr.patientId } }) as any

        if (existingOdontogram && odontogramVersion !== undefined && existingOdontogram.version !== odontogramVersion) {
          throw new Error('Terjadi konflik versi Odontogram. Data telah diubah oleh sesi lain. Harap muat ulang halaman.')
        }

        const newVersion = existingOdontogram ? existingOdontogram.version + 1 : 1

        await tx.odontogram.upsert({
          where: { patientId: mr.patientId },
          update: { 
            state: odontogramAfter, 
            version: newVersion, 
            lastUpdatedByRecordId: medicalRecordId 
          },
          create: { 
            patientId: mr.patientId, 
            state: odontogramAfter, 
            version: newVersion, 
            lastUpdatedByRecordId: medicalRecordId 
          }
        })
      }

      // Update Patient's updatedAt to reflect the recent visit so it surfaces correctly in sorting
      if (isFinal) {
        await tx.patient.update({
          where: { id: mr.patientId },
          data: { updatedAt: new Date() }
        })
      }

      // 1.1 Handle Clinical Services (Tindakan)
      if (services && Array.isArray(services)) {
        // Record them to MedicalRecord only if FINAL (for billing/history)
        if (isFinal) {
          // Track existing services before deletion so we can clean them up from invoice later
          const previousServices = await tx.medicalRecordService.findMany({
            where: { medicalRecordId: mr.id },
            select: { serviceId: true }
          })
          previousServiceIds = previousServices.map(s => s.serviceId)

          await tx.medicalRecordService.deleteMany({ where: { medicalRecordId: mr.id } })
          for (const s of services) {
            // Lab items are also recorded here now so they can be reloaded on reopen
            // but we still trigger LabOrder separately below

            const serviceExists = await tx.service.findUnique({ where: { id: s.serviceId } })
            if (serviceExists) {
              await tx.medicalRecordService.create({
                data: {
                  medicalRecordId: mr.id,
                  serviceId: s.serviceId,
                  quantity: s.quantity || 1,
                  price: s.price,
                  notes: s.notes || ''
                }
              })
            }
          }
        }

        // 1.2 Always check for Lab Services to trigger LabOrder (even for DRAFTS)
        // Check both isLab flag and service name as fallback
        const hasLab = services.some((s: any) => 
          s.isLab || 
          (s.name && s.name.toUpperCase().includes('LAB')) ||
          (s.serviceName && s.serviceName.toUpperCase().includes('LAB'))
        )

        if (hasLab) {
          const existingOrder = await tx.labOrder.findFirst({
            where: { medicalRecordId: mr.id }
          })
          
          let labOrderId = existingOrder?.id;

          if (!existingOrder) {
            const lCount = await tx.labOrder.count()
            const orderNo = `LAB-${Date.now().toString().slice(-6)}-${(lCount + 1).toString().padStart(3, '0')}`
            
            // Get doctorId from user profile, existing MR, or queue
            let finalDoctorId = (req as any).user.doctor?.id || mr.doctorId
            if (!finalDoctorId) {
                const q = await tx.queueNumber.findUnique({ where: { id: queueId } })
                finalDoctorId = q?.doctorId
            }

            if (finalDoctorId) {
              const newOrder = await tx.labOrder.create({
                data: {
                  orderNo,
                  medicalRecordId: mr.id,
                  patientId: mr.patientId,
                  doctorId: finalDoctorId,
                  status: 'pending',
                  orderDate: new Date()
                }
              })
              labOrderId = newOrder.id;
            }
          }

          // Insert requested tests into LabResultDetail if they don't already exist
          if (labOrderId) {
            const labServices = services.filter((s: any) => 
              s.isLab || 
              (s.name && s.name.toUpperCase().includes('LAB')) ||
              (s.serviceName && s.serviceName.toUpperCase().includes('LAB'))
            );
            
            for (const lab of labServices) {
              const testMasterId = lab.serviceId;
              const testMaster = await tx.labTestMaster.findUnique({ where: { id: testMasterId } });
              
              if (testMaster) {
                const existingDetail = await tx.labResultDetail.findFirst({
                  where: { labOrderId, testMasterId }
                });
                
                if (!existingDetail) {
                  await tx.labResultDetail.create({
                    data: {
                      labOrderId,
                      testMasterId,
                      resultValue: ''
                    }
                  });
                }
              }
            }
          }
        }
      }

      // If it's just a draft, we stop here. We don't close queue, don't bill, don't RX.
      if (!isFinal) {
        return mr
      }

      // 2. Handle Prescriptions (Only if Final)
      if (prescriptions && Array.isArray(prescriptions) && prescriptions.length > 0) {
        const validPrescriptions = prescriptions.filter((item: any) => item.medicineId || item.isRacikan)

        if (validPrescriptions.length > 0) {
          const medicineIds = [
            ...new Set(
              validPrescriptions
                .map((item: any) => {
                  if (item.isRacikan && Array.isArray(item.components)) {
                    return item.components.map((c: any) => c.medicineId)
                  }
                  return [item.medicineId]
                })
                .flat()
                .filter(Boolean)
            )
          ]
          const existingMedicines = await tx.medicine.findMany({
            where: { id: { in: medicineIds } },
            select: { id: true }
          })
          const validMedicineIds = new Set(existingMedicines.map((m: any) => m.id))
          const safePrescriptions = validPrescriptions.filter((item: any) => {
            if (item.isRacikan) {
              // If it has a formulaId, it's a valid master formula racikan even without components
              if (item.formulaId) return true;
              // If it's a custom racikan, it must have components
              if (!Array.isArray(item.components) || item.components.length === 0) return false;
              // Accept components (stock validation will further verify them)
              return true;
            }
            return validMedicineIds.has(item.medicineId)
          })

          // Check existing prescription first (handle reopen & reservation cleanup)
          const existingPrescription = await tx.prescription.findFirst({
            where: { medicalRecordId: mr.id },
            include: { items: { include: { components: true } } }
          })

          // If existing prescription was reserved ('preparing' or 'ready') and not yet dispensed, release old reservation first
          if (
            existingPrescription &&
            ['preparing', 'ready'].includes(existingPrescription.dispenseStatus) &&
            mr.clinicId
          ) {
            for (const oldItem of existingPrescription.items) {
              if (isExternalPrescriptionItem(oldItem)) continue
              const targets = await resolvePrescriptionItemStockTargets(tx, oldItem, mr.clinicId, 'UNRESERVE')
              for (const t of targets) {
                if (t.product) {
                  await InventoryService.unreserveStock(
                    tx,
                    t.product.id,
                    mr.clinicId,
                    t.quantity,
                    (req as any).user?.id || 'SYSTEM',
                    existingPrescription.prescriptionNo,
                    `Pelepasan reservasi karena pembaruan resep oleh Dokter (${existingPrescription.prescriptionNo})`
                  )
                }
              }
            }
          }

          // SERVER-SIDE STOCK VALIDATION: Read real-time available stock from InventoryStock (onHandQty - reservedQty)
          if (mr.clinicId && existingPrescription?.dispenseStatus !== 'dispensed') {
            for (const item of safePrescriptions) {
              if (isExternalPrescriptionItem(item)) continue
              const targets = await resolvePrescriptionItemStockTargets(tx, item, mr.clinicId, 'RESERVE')
              for (const target of targets) {
                if (target.product) {
                  const avail = await InventoryService.getAvailableStock(target.product.id, mr.clinicId, tx)
                  if (target.quantity > avail.totalAvailable) {
                    throw new Error(
                      `Stok tidak mencukupi untuk ${target.product.productName}: dibutuhkan ${target.quantity}, tersedia ${avail.totalAvailable}`
                    )
                  }
                }
              }
            }
          }

          if (!existingPrescription && safePrescriptions.length > 0) {
            const pCount = await tx.prescription.count()
            const pNo = `RX-${Date.now().toString().slice(-6)}-${(pCount + 1).toString().padStart(3, '0')}`

            await tx.prescription.create({
              data: {
                prescriptionNo: pNo,
                medicalRecordId: mr.id,
                patientId: mr.patientId,
                doctorId: mr.doctorId || (req as any).user.doctor?.id,
                prescriptionDate: toWIBDate(),
                items: {
                  create: safePrescriptions.map((item: any) => ({
                    isRacikan: !!item.isRacikan,
                    racikanName: item.racikanName || null,
                    formulaId: item.formulaId || null,
                    medicineId: item.medicineId || null,
                    quantity: parseInt(item.quantity) || 0,
                    dosage: item.dosage,
                    frequency: item.frequency,
                    duration: item.duration,
                    instructions: item.instructions,
                    isExternal: isExternalPrescriptionItem(item),
                    tuslahPrice: parseFloat(item.tuslahPrice) || 0,
                    components: item.isRacikan && Array.isArray(item.components) ? {
                      create: item.components
                        .filter((comp: any) => validMedicineIds.has(comp.medicineId))
                        .map((comp: any) => ({
                          medicineId: comp.medicineId,
                          quantity: parseFloat(comp.quantity) || 0,
                          unit: comp.unit || null
                        }))
                    } : undefined
                  }))
                }
              }
            })
          } else if (existingPrescription && existingPrescription.dispenseStatus !== 'dispensed') {
            // Update existing prescription items (reopen case, only if not yet dispensed)
            await tx.prescriptionItem.deleteMany({ where: { prescriptionId: existingPrescription.id } })
            for (const item of safePrescriptions) {
              await tx.prescriptionItem.create({
                data: {
                  prescriptionId: existingPrescription.id,
                  isRacikan: !!item.isRacikan,
                  racikanName: item.racikanName || null,
                  formulaId: item.formulaId || null,
                  medicineId: item.medicineId || null,
                  quantity: parseInt(item.quantity) || 0,
                  dosage: item.dosage,
                  frequency: item.frequency,
                  duration: item.duration,
                  instructions: item.instructions,
                  isExternal: isExternalPrescriptionItem(item),
                  tuslahPrice: parseFloat(item.tuslahPrice) || 0,
                  components: item.isRacikan && Array.isArray(item.components) ? {
                    create: item.components
                      .filter((comp: any) => validMedicineIds.has(comp.medicineId))
                      .map((comp: any) => ({
                        medicineId: comp.medicineId,
                        quantity: parseFloat(comp.quantity) || 0,
                        unit: comp.unit || null
                      }))
                  } : undefined
                }
              })
            }

            if (existingPrescription.dispenseStatus !== 'pending') {
              await tx.prescription.update({
                where: { id: existingPrescription.id },
                data: {
                  dispenseStatus: 'pending',
                  pharmacistId: null,
                  dispenseDate: null,
                  counselingGiven: false,
                },
              })
            }
          }
        }
      }

      // 3. Update Invoice with Services, Medicines & Lab (Only if Final)
      const invoice = await tx.invoice.findFirst({
        where: { patientId: mr.patientId, clinicId: mr.clinicId, status: { in: ['unpaid', 'draft'] } },
        orderBy: { createdAt: 'desc' }
      })

      if (invoice) {
        // Fetch Registration to check visitType for pricing
        const registration = await tx.registration.findUnique({
          where: { id: mr.registrationId || undefined }
        })
        const visitType = registration?.visitType || 'BARU'
        let consultPrice = await getConsultationPrice(tx, new Date(), visitType)

        // Jika ada rangkaian perawatan aktif, harga jasa pemeriksaan menjadi 0
        const activeTreatmentPlan = await tx.treatmentPlan.findFirst({
          where: {
            patientId: mr.patientId,
            status: 'ACTIVE'
          }
        })
        if (activeTreatmentPlan) {
          consultPrice = 0;
        }

        // PREVENT DUPLICATE ITEMS ON REOPEN: Remove existing items added by this medical record
        // We do this by checking if invoice items already exist for this mr's services
        // Strategy: delete all existing items from this invoice that were generated from doctor consultation
        // then re-insert fresh. This handles the reopen case cleanly.
        const existingMrItems = await tx.invoiceItem.findFirst({
          where: { invoiceId: invoice.id }
        })
        
        // Only clear & re-add if invoice already has items (reopen scenario)
        // For fresh saves, items will be empty
        if (existingMrItems) {
          // Remove items that were previously added from doctor consultation
          // Use the previousServiceIds we collected at the start of the transaction
          // (They are available here because we are still in the same transaction)
          const serviceIdsToRemove = [
            ...(previousServiceIds || []),
            ...(services?.map((s: any) => s.serviceId) || []),
          ]
          
          if (serviceIdsToRemove.length > 0) {
            await tx.invoiceItem.deleteMany({
              where: {
                invoiceId: invoice.id,
                serviceId: { in: [...new Set(serviceIdsToRemove)] }
              }
            })
          }
          // Also remove medicine items (grouped under obat/medicine services)
          // We search by both code and name to be thorough
          const medicineServices = await tx.service.findMany({
            where: {
              OR: [
                { serviceCode: 'MED-GEN' },
                { serviceName: { contains: 'Obat', mode: 'insensitive' } }
              ],
              AND: {
                OR: [{ clinicId: mr.clinicId }, { clinic: { isMain: true } }]
              }
            }
          })
          if (medicineServices.length > 0) {
            await tx.invoiceItem.deleteMany({
              where: { 
                invoiceId: invoice.id, 
                serviceId: { in: medicineServices.map(s => s.id) } 
              }
            })
          }

          // Also remove lab service items
          const labServicesToClean = await tx.service.findMany({
            where: {
              OR: [
                { serviceCode: 'LAB-GEN' },
                { serviceName: { contains: 'Laboratorium', mode: 'insensitive' } },
                { serviceName: { contains: 'Pemeriksaan', mode: 'insensitive' } }
              ],
              AND: {
                OR: [{ clinicId: mr.clinicId }, { clinic: { isMain: true } }]
              }
            }
          })
          if (labServicesToClean.length > 0) {
            await tx.invoiceItem.deleteMany({
              where: { 
                invoiceId: invoice.id, 
                serviceId: { in: labServicesToClean.map(s => s.id) } 
              }
            })
          }
          // Also remove existing Doctor Consultation fee to recalculate
          const consultService = await tx.service.findFirst({
            where: {
              OR: [
                { serviceCode: 'CONS-DOC' },
                { serviceName: { contains: 'Konsultasi Dokter', mode: 'insensitive' } },
                { serviceName: { contains: 'Jasa Pemeriksaan', mode: 'insensitive' } }
              ],
              AND: {
                OR: [{ clinicId: mr.clinicId }, { clinic: { isMain: true } }]
              }
            }
          })
          if (consultService) {
            await tx.invoiceItem.deleteMany({
              where: { invoiceId: invoice.id, serviceId: consultService.id }
            })
          }
        }

        let additionalTotal = 0

        // 3.0 Resolve doctorId and clinicId safely to prevent Prisma validation or constraint errors
        let commissionDoctorId = mr.doctorId || (req as any).user?.doctor?.id
        if (!commissionDoctorId && queueId) {
          const q = await tx.queueNumber.findUnique({ where: { id: queueId } })
          commissionDoctorId = q?.doctorId || null
        }

        let finalClinicId = mr.clinicId || (req as any).clinicId
        if (!finalClinicId && queueId) {
          const q = await tx.queueNumber.findUnique({ where: { id: queueId } })
          finalClinicId = q?.clinicId || null
        }

        // 3.1 [OPSI B - FULL PENDAPATAN KLINIK]
        // Fee Jasa Pemeriksaan (CONS-DOC) seluruhnya menjadi pendapatan klinik.
        // DoctorCommission AUTO_CONSULTATION tidak dibuat — dokter dibayar terpisah via honor/payroll manual.
        // Jika sebelumnya ada commission AUTO_CONSULTATION yang belum lunas, hapus agar tidak duplikat.
        if (commissionDoctorId) {
          await tx.doctorCommission.deleteMany({
            where: { sourceId: mr.id, type: 'AUTO_CONSULTATION', status: 'unpaid' }
          })
        }
        console.log(`[Info] OPSI B: Fee Jasa Pemeriksaan Rp ${consultPrice} dialihkan ke Pendapatan Klinik (tidak dibuat DoctorCommission AUTO_CONSULTATION).`)

        // 3.2 Add to Invoice as "Jasa Pemeriksaan"
        let consultService = await tx.service.findFirst({
          where: {
            OR: [
              { serviceCode: 'CONS-DOC' },
              { serviceName: { contains: 'Konsultasi Dokter', mode: 'insensitive' } },
              { serviceName: { contains: 'Jasa Pemeriksaan', mode: 'insensitive' } }
            ],
            AND: {
              OR: [{ clinicId: mr.clinicId }, { clinic: { isMain: true } }]
            }
          }
        })

        if (!consultService) {
          // [OPSI B] doctorFee = 0 → tidak ada beban jasa dokter saat posting GL
          consultService = await tx.service.create({
            data: {
              serviceCode: 'CONS-DOC',
              serviceName: 'Jasa Pemeriksaan',
              price: 70000,
              doctorFee: 0,
              isActive: true,
              clinicId: mr.clinicId
            }
          })
        } else if (consultService.doctorFee && consultService.doctorFee > 0) {
          // Update existing CONS-DOC service agar doctorFee = 0 (migrasi ke Opsi B)
          await tx.service.update({
            where: { id: consultService.id },
            data: { doctorFee: 0 }
          })
          consultService = { ...consultService, doctorFee: 0 }
        }

        await tx.invoiceItem.create({
          data: {
            invoiceId: invoice.id,
            serviceId: consultService.id,
            description: `Jasa Pemeriksaan (${visitType})`,
            quantity: 1,
            price: consultPrice,
            subtotal: consultPrice
          }
        })
        additionalTotal += consultPrice

        // 3.3 [VOLUME BONUS] Fee dokter berbasis jumlah pasien — PASIEN KE 4 (TND-002)
        // Setiap pasien ke-4 dan seterusnya dalam 1 hari per dokter per klinik,
        // dokter mendapat bonus Rp 8.750 (atau sesuai doctorFee di TND-002).
        // Dana berasal dari pendapatan klinik (mengurangi net pendapatan konsultasi).
        //
        // 🔒 IDEMPOTENCY GUARANTEE:
        // - Posisi pasien dihitung berdasarkan createdAt antrian (STABIL, tidak berubah saat reopen)
        // - Jika VOLUME_BONUS sudah pernah dibuat untuk rekam medis ini (status apapun),
        //   SKIP seluruhnya — tidak dihapus, tidak dibuat ulang.
        //   Ini mencegah double-counting saat dokter buka kunci dan simpan ulang.
        if (commissionDoctorId && finalClinicId && isFinal) {
          // Cek apakah dokter adalah dokter gigi / poli gigi
          const doctorData = await tx.doctor.findUnique({
            where: { id: commissionDoctorId },
            select: { specialization: true }
          })
          const isDentist = doctorData?.specialization?.toLowerCase().includes('gigi')

          if (isDentist) {
            console.log(`[VolumeBonus] Dokter ${commissionDoctorId} adalah Dokter Gigi. Fitur Volume Bonus 8750 tidak berlaku.`)
          } else {
            // GUARD: Cek apakah VOLUME_BONUS sudah pernah dibuat untuk rekam medis ini
            const existingVolumeBonus = await tx.doctorCommission.findFirst({
            where: { sourceId: mr.id, type: 'VOLUME_BONUS' }
          })

          if (existingVolumeBonus) {
            // Sudah dihitung saat Selesai Pemeriksaan PERTAMA — jangan hitung ulang
            console.log(`[VolumeBonus] ⏭️ Sudah ada commission (${existingVolumeBonus.status}, Rp ${existingVolumeBonus.amount}) untuk MR ${mr.id} — dilewati (reopen scenario).`)
          } else {
            // Ambil pengaturan dinamis
            const volumeSettings = await tx.siteSetting.findMany({
              where: { key: { in: ['volume_bonus_threshold', 'volume_bonus_fee'] } }
            })
            const thresholdSetting = volumeSettings.find((s: any) => s.key === 'volume_bonus_threshold')
            const feeSetting = volumeSettings.find((s: any) => s.key === 'volume_bonus_fee')
            
            const volumeBonusThreshold = thresholdSetting ? parseInt(String(thresholdSetting.value)) : 4
            const volumeBonusFee = feeSetting ? parseFloat(String(feeSetting.value)) : 8750

            // Pertama kali selesai — hitung posisi pasien hari ini
            const todayStart = new Date()
            todayStart.setHours(0, 0, 0, 0)
            const todayEnd = new Date()
            todayEnd.setHours(23, 59, 59, 999)

            // Ambil createdAt antrian saat ini untuk penentuan posisi yang STABIL
            // (posisi dihitung dari urutan antrian dibuat, bukan status completed,
            //  sehingga tidak berubah meskipun antrian pernah di-reopen)
            let currentQueueCreatedAt: Date | null = null
            if (queueId) {
              const currentQ = await tx.queueNumber.findUnique({
                where: { id: queueId },
                select: { createdAt: true }
              })
              currentQueueCreatedAt = currentQ?.createdAt || null
            }

            // Hitung posisi: jumlah antrian dokter hari ini yang dibuat SEBELUM/SAMA DENGAN antrian ini
            const patientPositionToday = await tx.queueNumber.count({
              where: {
                doctorId: commissionDoctorId,
                clinicId: finalClinicId,
                queueDate: { gte: todayStart, lte: todayEnd },
                // Filter berdasarkan waktu dibuat (stabil) bukan status (berubah saat reopen)
                ...(currentQueueCreatedAt
                  ? { createdAt: { lte: currentQueueCreatedAt } }
                  : {}
                )
              }
            })

            console.log(`[VolumeBonus] Dokter ${commissionDoctorId} — Posisi pasien ke-${patientPositionToday} hari ini di klinik ${finalClinicId}`)

            if (patientPositionToday >= volumeBonusThreshold) {
              if (volumeBonusFee > 0) {
                await tx.doctorCommission.create({
                  data: {
                    doctorId: commissionDoctorId,
                    clinicId: finalClinicId,
                    date: toWIBDate(),
                    description: `Jasa Dokter Pasien ke-${patientPositionToday} - ${mr.patient.name}`,
                    amount: volumeBonusFee,
                    type: 'VOLUME_BONUS',
                    status: 'unpaid',
                    invoiceId: invoice.id,
                    sourceId: mr.id
                  }
                })
                console.log(`[VolumeBonus] ✅ Commission VOLUME_BONUS Rp ${volumeBonusFee} dibuat untuk pasien ke-${patientPositionToday}`)
              } else {
                console.warn(`[VolumeBonus] ⚠️ volumeBonusFee diset 0. Volume bonus dilewati.`)
              }
            } else {
              console.log(`[VolumeBonus] Pasien ke-${patientPositionToday} — belum mencapai threshold (min. ke-${volumeBonusThreshold}). Tidak ada bonus.`)
            }
            }
          }
        }
        
        // Add Services (non-lab)
        if (services && Array.isArray(services)) {
          for (const s of services) {
            if (s.isLab) continue // Lab handled separately below
            const serviceData = await tx.service.findUnique({ where: { id: s.serviceId } })
            if (serviceData) {
              const itemPrice = parseFloat(s.price) || serviceData.price
              const quantity = parseInt(s.quantity) || 1
              const subtotal = itemPrice * quantity
              await tx.invoiceItem.create({
                data: {
                  invoiceId: invoice.id,
                  serviceId: s.serviceId,
                  description: serviceData.serviceName,
                  quantity: quantity,
                  price: itemPrice,
                  subtotal
                }
              })
              additionalTotal += subtotal
            }
          }
        }

        // 3.1 Pre-fetch/Create generic Lab Service for invoice line item
        const labServices = (services || []).filter((s: any) => s.isLab)
        if (labServices.length > 0) {
          let labService = await tx.service.findFirst({
            where: {
              OR: [
                { serviceCode: 'LAB-GEN' },
                { serviceName: { contains: 'Pemeriksaan Laboratorium', mode: 'insensitive' } }
              ],
              AND: {
                OR: [{ clinicId: mr.clinicId }, { clinic: { isMain: true } }]
              }
            }
          })
          if (!labService) {
            labService = await tx.service.create({
              data: {
                serviceCode: 'LAB-GEN',
                serviceName: 'Pemeriksaan Laboratorium',
                price: 0,
                isActive: true,
                clinicId: mr.clinicId
              }
            })
          }
          // Add each lab test as a separate invoice line
          for (const lab of labServices) {
            const labPrice = parseFloat(lab.price) || 0
            const subtotal = labPrice * 1
            await tx.invoiceItem.create({
              data: {
                invoiceId: invoice.id,
                serviceId: labService.id,
                description: lab.name || lab.serviceName || 'Pemeriksaan Laboratorium',
                quantity: 1,
                price: labPrice,
                subtotal
              }
            })
            additionalTotal += subtotal
          }
        }

        // 3.2 Pre-fetch Service for Medicine (One time only)
        // Consistent lookup: Code first, then Name fallback
        let obatService = await tx.service.findFirst({
          where: { 
            OR: [
              { serviceCode: 'MED-GEN' },
              { serviceName: { contains: 'Obat', mode: 'insensitive' } }
            ],
            AND: {
              OR: [ { clinicId: mr.clinicId }, { clinic: { isMain: true } } ]
            }
          }
        })
        
        if (!obatService) {
          obatService = await tx.service.create({
            data: {
              serviceCode: 'MED-GEN',
              serviceName: 'Obat-obatan',
              price: 0,
              isActive: true,
              clinicId: mr.clinicId
            }
          })
        }

        // Add Medicines
        if (prescriptions && Array.isArray(prescriptions)) {
          for (const p of prescriptions) {
            const isExternal = p.isExternal || 
                               p.instructions?.includes('(Apotek Luar)') || 
                               p.instructions?.includes('[Eksternal]') ||
                               p.instructions?.includes('Apotek Luar') ||
                               p.instructions?.includes('Eksternal');
            if (isExternal) continue;

            if (p.isRacikan) {
              let itemPrice = 0
              if (Array.isArray(p.components)) {
                for (const comp of p.components) {
                  const compProd = await tx.product.findFirst({
                    where: {
                      clinicId: mr.clinicId,
                      masterProduct: { medicineId: comp.medicineId }
                    }
                  })
                  if (compProd) {
                    itemPrice += (compProd.sellingPrice || 0) * (parseFloat(comp.quantity) || 0)
                  }
                }
              }
              
              let tuslah = parseFloat(p.tuslahPrice) || 0
              if (tuslah === 0 && p.formulaId) {
                const formula = await tx.compoundFormula.findUnique({
                  where: { id: p.formulaId },
                  select: { tuslahPrice: true }
                })
                if (formula) {
                  tuslah = formula.tuslahPrice || 0
                }
              }

              const quantity = parseInt(p.quantity) || 0
              const medicineSubtotal = itemPrice * quantity
              
              // 1. Create Invoice Item for the Puyer itself (ONLY raw price, NO tuslah!)
              await tx.invoiceItem.create({
                data: {
                  invoiceId: invoice.id,
                  serviceId: obatService.id,
                  description: `${p.racikanName || 'Obat Racikan'} (${p.dosageForm || 'Racikan'})`,
                  quantity: quantity,
                  price: itemPrice,
                  subtotal: medicineSubtotal
                }
              })
              additionalTotal += medicineSubtotal

              // 2. Create Invoice Item for the Tuslah Fee separately!
              if (tuslah > 0) {
                let tuslahService = await tx.service.findFirst({
                  where: {
                    OR: [
                      { serviceCode: 'TUSLAH-GEN' },
                      { serviceName: { contains: 'Tuslah', mode: 'insensitive' } },
                      { serviceName: { contains: 'Jasa Racik', mode: 'insensitive' } }
                    ],
                    AND: {
                      OR: [ { clinicId: mr.clinicId }, { clinic: { isMain: true } } ]
                    }
                  }
                })

                if (!tuslahService) {
                  tuslahService = await tx.service.create({
                    data: {
                      serviceCode: 'TUSLAH-GEN',
                      serviceName: 'Biaya Racik Obat (Tuslah)',
                      price: 0,
                      isActive: true,
                      clinicId: mr.clinicId
                    }
                  })
                }

                await tx.invoiceItem.create({
                  data: {
                    invoiceId: invoice.id,
                    serviceId: tuslahService.id,
                    description: `Biaya Racik Obat (Tuslah) - ${p.racikanName || 'Obat Racikan'}`,
                    quantity: 1,
                    price: tuslah,
                    subtotal: tuslah
                  }
                })
                additionalTotal += tuslah
              }
            } else {
              const product = await tx.product.findFirst({
                where: {
                  clinicId: mr.clinicId,
                  masterProduct: {
                    medicineId: p.medicineId
                  }
                }
              })

              if (product) {
                const itemPrice = product.sellingPrice || 0
                const quantity = parseInt(p.quantity) || 0
                const subtotal = itemPrice * quantity
                
                await tx.invoiceItem.create({
                  data: {
                    invoiceId: invoice.id,
                    serviceId: obatService.id,
                    description: `${product.productName} (${p.dosage})`,
                    quantity: quantity,
                    price: itemPrice,
                    subtotal
                  }
                })
                additionalTotal += subtotal
              }
            }
          }
        }

        // Recalculate full invoice total from all items (more accurate than increment)
        const allItems = await tx.invoiceItem.findMany({ where: { invoiceId: invoice.id } })
        const newSubtotal = allItems.reduce((sum, item) => sum + (item.subtotal || 0), 0)
        
        await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            subtotal: newSubtotal,
            total: newSubtotal
          }
        })
      }

      // 4. Update Queue Status to 'completed' (Only if Final)
      if (isFinal) {
        await tx.queueNumber.update({
          where: { id: queueId },
          data: { status: 'completed' }
        })
      }

      return mr
    }, {
      maxWait: 10000,
      timeout: 30000,
    })

    // REAL-TIME: Notify clinic listeners of queue changes (saves draft or finalizes)
    const io = req.app.get('io')
    if (io && result.clinicId) {
      io.to(`clinic:${result.clinicId}`).emit('queue-updated', {
        type: 'STATUS_CHANGED',
        queueId: queueId,
        status: isFinal ? 'completed' : 'ongoing'
      })
      console.log(`[Socket] Emit queue-updated (draft/save) to clinic:${result.clinicId}`)
    }

    if (isFinal) {
      const patientName = (result as any).patient?.name || 'Pasien'

      // Notify FARMASI if there are prescriptions
      if (prescriptions && Array.isArray(prescriptions) && prescriptions.length > 0) {
        const notif = await prisma.notification.create({
          data: {
            clinicId: result.clinicId!,
            targetRole: 'FARMASI',
            title: 'Resep Baru Masuk',
            message: `Terdapat resep baru untuk pasien ${patientName}. Segera siapkan obat.`,
            type: 'NEW_PRESCRIPTION',
            referenceId: result.id
          }
        })
        if (io) io.to(`clinic:${result.clinicId}`).emit('new-notification', notif)
      }

      // Notify LAB if there are lab services
      const hasLab = services && Array.isArray(services) && services.some((s: any) => 
        s.isLab || 
        (s.name && s.name.toUpperCase().includes('LAB')) ||
        (s.serviceName && s.serviceName.toUpperCase().includes('LAB'))
      )
      if (hasLab) {
        const notif = await prisma.notification.create({
          data: {
            clinicId: result.clinicId!,
            targetRole: 'LAB',
            title: 'Permintaan Lab Baru',
            message: `Terdapat pesanan laboratorium baru untuk pasien ${patientName}. Silakan proses segera.`,
            type: 'NEW_LAB_ORDER',
            referenceId: result.id
          }
        })
        if (io) io.to(`clinic:${result.clinicId}`).emit('new-notification', notif)
      }

      // Notify Finance/Kasir — single broadcast notification (targetRole: null = visible to all admin roles)
      const financeNotif = await prisma.notification.create({
        data: {
          clinicId: result.clinicId!,
          targetRole: null, // broadcast — SUPER_ADMIN, ADMIN, ACCOUNTING, RECEPTIONIST all see this
          title: 'Pemeriksaan Selesai',
          message: `Pemeriksaan pasien ${patientName} telah selesai. Invoice siap untuk pembayaran.`,
          type: 'NEW_INVOICE',
          referenceId: result.id
        }
      })
      if (io) io.to(`clinic:${result.clinicId}`).emit('new-notification', financeNotif)

    }

    res.status(200).json(result)
  } catch (e) {
    const error = e as Error
    console.error('Save Doctor Consultation Error:', error)
    res.status(500).json({ message: error.message })
  }
}

/**
 * Get Medical Record by Registration ID (to load draft for Nurse/Doctor)
 */
export const getMedicalRecordByRegistration = async (req: Request, res: Response) => {
    const startedAt = Date.now()
    try {
        const { id } = req.params
        const isAdminView = (req as any).isAdminView
        const user = (req as any).user
        
        console.log(`[DEBUG] Fetching Medical Record for Registration: ${id}`)
        
        const mr = await prisma.medicalRecord.findUnique({
            where: { registrationId: id },
            include: {
                vitals: { orderBy: { recordedAt: 'desc' }, take: 1 },
                prescriptions: { include: { items: { include: { medicine: true, components: { include: { medicine: true } } } } } },
                services: { include: { service: true } },
                referrals: { include: { toClinic: true, toDepartment: true } },
                labOrders: { 
                    include: { 
                        results: { 
                            include: { testMaster: true } 
                        } 
                    },
                    orderBy: { orderDate: 'desc' }
                },
                attachments: true,
                patient: true,
                doctor: true,
                icd10: true,
                secondaryIcd10s: true
            }
        })
        
        if (!mr) {
            console.warn(`[DEBUG] No Medical Record found for Registration ID: ${id}`)
            return res.json(null)
        }

        // Populate clinic-specific medicine stock for prescription items and components
        if (mr.prescriptions && mr.prescriptions.length > 0 && mr.clinicId) {
            for (const rx of mr.prescriptions) {
                if (rx.items && rx.items.length > 0) {
                    for (const item of rx.items) {
                        if (item.medicineId) {
                            const product = await prisma.product.findFirst({
                                where: {
                                    clinicId: mr.clinicId,
                                    masterProduct: { medicineId: item.medicineId }
                                },
                                include: {
                                    branchPrices: { where: { branchId: mr.clinicId } },
                                    masterProduct: true,
                                }
                            })
                            if (item.medicine) {
                                const med: any = item.medicine;
                                const avail = product ? await InventoryService.getAvailableStock(product.id, mr.clinicId) : { totalAvailable: 0 };
                                med.stock = avail.totalAvailable;
                                med.sellingPrice = product ? resolveStockSellingPrice({ branchId: mr.clinicId, product }) : 0;
                            }
                        }

                        if (item.isRacikan && item.components && item.components.length > 0) {
                            for (const comp of item.components) {
                                if (comp.medicineId) {
                                    const product = await prisma.product.findFirst({
                                        where: {
                                            clinicId: mr.clinicId,
                                            masterProduct: { medicineId: comp.medicineId }
                                        },
                                        include: {
                                            branchPrices: { where: { branchId: mr.clinicId } },
                                            masterProduct: true,
                                        }
                                    })
                                    if (comp.medicine) {
                                        const med: any = comp.medicine;
                                        const avail = product ? await InventoryService.getAvailableStock(product.id, mr.clinicId) : { totalAvailable: 0 };
                                        med.stock = avail.totalAvailable;
                                        med.sellingPrice = product ? resolveStockSellingPrice({ branchId: mr.clinicId, product }) : 0;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Access Control: If user is a DOCTOR and NOT in admin view, check if they are the assigned doctor
        if (user.role === 'DOCTOR' && !isAdminView) {
            if (mr.doctorId && mr.doctorId !== user.doctor?.id) {
                return res.status(403).json({ message: 'Akses ditolak: Anda bukan dokter yang ditugaskan untuk rekam medis ini' })
            }
        }
        
        console.log(`[DEBUG] Medical Record found: ${mr.id}, Vitals count: ${mr.vitals?.length || 0}`)
        console.log(`[Perf] getMedicalRecordByRegistration took ${Date.now() - startedAt}ms`)
        res.json(mr)
    } catch (e) {
        res.status(500).json({ message: (e as Error).message })
    }
}
/**
 * Get all Medical Records for a specific patient (Medical History)
 */
export const getMedicalRecordsByPatient = async (req: Request, res: Response) => {
    const startedAt = Date.now()
    try {
        const { id } = req.params // patientId
        
        const history = await prisma.medicalRecord.findMany({
            where: { patientId: id },
            include: {
                vitals: { orderBy: { recordedAt: 'desc' }, take: 1 },
                prescriptions: { 
                  include: { 
                    items: { 
                      include: { medicine: true, components: { include: { medicine: true } } } 
                    } 
                  } 
                },
                services: { 
                  include: { service: true } 
                },
                labOrders: {
                    include: {
                        results: {
                            include: { testMaster: true }
                        }
                    },
                    orderBy: { orderDate: 'desc' }
                },
                doctor: {
                  select: {
                    id: true,
                    name: true
                  }
                },
                icd10: true,
                secondaryIcd10s: true
            },
            orderBy: { recordDate: 'desc' }
        })
        
        res.json(history)
        console.log(`[Perf] getMedicalRecordsByPatient took ${Date.now() - startedAt}ms`)
    } catch (e) {
        res.status(500).json({ message: (e as Error).message })
    }
}
