import { Request, Response } from 'express'
import sharp from 'sharp'
import path from 'path'
import fs from 'fs/promises'
import { prisma } from '../../lib/prisma'
import { roundCurrency } from '../../utils/currency'

// ==================== ASSETS ====================
async function resolveAssetCOA(assetType: string, clinicId: string) {
  let key = 'ASSET_INVENTORY'
  if (assetType === 'equipment' || assetType === 'clinical-device') key = 'ASSET_EQUIPMENT'
  if (assetType === 'land' || assetType === 'building') key = 'ASSET_LAND_BUILDING'

  const mapping = await prisma.systemAccount.findFirst({
    where: { key, OR: [{ clinicId }, { clinicId: null }] },
    include: { coa: true },
    orderBy: { clinicId: 'desc' },
  })
  const coa = mapping?.coa || null

  const depMapping = await prisma.systemAccount.findFirst({
    where: { key: 'ACCUM_DEP_GENERAL', OR: [{ clinicId }, { clinicId: null }] },
    include: { coa: true },
    orderBy: { clinicId: 'desc' },
  })
  const accumDep = depMapping?.coa || null

  return { coa, accumDep }
}

const processAssetPhoto = async (file: Express.Multer.File): Promise<string> => {
  const fileName = `asset-${Date.now()}.webp`
  const uploadDir = path.join(process.cwd(), 'public/uploads/assets')
  await fs.mkdir(uploadDir, { recursive: true })
  const filePath = path.join(uploadDir, fileName)

  await sharp(file.buffer)
    .resize(500, 500, { fit: 'cover' })
    .webp({ quality: 80 })
    .toFile(filePath)

  return `/uploads/assets/${fileName}`
}

export const getAssets = async (req: Request, res: Response) => {
  try {
    const { search, category, status, clinicId } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const targetClinicId = isAdminView
      ? clinicId === 'all'
        ? undefined
        : clinicId
        ? String(clinicId)
        : currentClinicId
      : currentClinicId

    const assets = await prisma.asset.findMany({
      where: {
        ...(targetClinicId ? { clinicId: targetClinicId } : {}),
        ...(search
          ? {
              OR: [
                { assetName: { contains: String(search), mode: 'insensitive' } },
                { assetCode: { contains: String(search), mode: 'insensitive' } },
                { manufacturer: { contains: String(search), mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(category ? { category: String(category) } : {}),
        ...(status ? { status: String(status) } : {}),
      },
      include: {
        clinic: {
          select: { name: true, code: true },
        },
        masterProduct: {
          select: { id: true, masterName: true, masterCode: true, categoryId: true, image: true },
        },
        insurance: true,
      },
      orderBy: { assetCode: 'asc' },
    })
    res.json(assets)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createAsset = async (req: Request, res: Response) => {
  try {
    const {
      purchasePrice,
      purchaseDate,
      currentValue,
      salvageValue,
      usefulLifeYears,
      depreciationMethod,
      clinic,
      masterProduct,
      id,
      createdAt,
      updatedAt,
      skipJournal: reqSkipJournal,
      paymentCoaId,
      ...otherData
    } = req.body
    const clinicId = req.body.clinicId || (req as any).clinicId
    const skipJournal = reqSkipJournal === 'true' || reqSkipJournal === true

    let image = null
    if (req.file) {
      image = await processAssetPhoto(req.file)
    }

    const price = purchasePrice ? roundCurrency(purchasePrice) : 0
    const salvage = salvageValue ? roundCurrency(salvageValue) : 0
    const lifeYears = usefulLifeYears ? Number(usefulLifeYears) : 5

    const { coa: assetCoa, accumDep: accumDepCoa } = await resolveAssetCOA(
      otherData.assetType || 'equipment',
      clinicId
    )

    let finalMasterProductId = req.body.masterProductId || undefined
    if (
      finalMasterProductId === 'null' ||
      finalMasterProductId === 'undefined' ||
      finalMasterProductId === ''
    ) {
      finalMasterProductId = undefined
    }

    if (!finalMasterProductId && otherData.assetName) {
      const typeMap: Record<string, string> = {
        computer: 'Elektronik',
        'clinical-device': 'Alat Medis',
        furniture: 'Furniture',
        vehicle: 'Kendaraan',
      }
      const pType = typeMap[otherData.assetType] || 'Aset Lainnya'

      const newMaster = await prisma.productMaster.create({
        data: {
          masterName: otherData.assetName,
          masterCode: `AST-${Math.floor(Math.random() * 900000) + 100000}`,
          description: otherData.description || null,
          brand: otherData.manufacturer || null,
          productType: pType,
          purchasePrice: price,
          isActive: true,
        },
      })
      finalMasterProductId = newMaster.id
    }

    const result = await prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({
        data: {
          ...otherData,
          image,
          purchasePrice: price,
          salvageValue: salvage,
          usefulLifeYears: lifeYears,
          depreciationMethod: depreciationMethod || 'STRAIGHT_LINE',
          currentValue: req.body.currentValue ? roundCurrency(req.body.currentValue) : price,
          totalDepreciated: req.body.totalDepreciated
            ? roundCurrency(req.body.totalDepreciated)
            : 0,
          coaAssetId: assetCoa?.id || null,
          coaAccumDepId: accumDepCoa?.id || null,
          purchaseDate: (() => {
            if (!purchaseDate) return new Date()
            const d = new Date(purchaseDate)
            return isNaN(d.getTime()) ? new Date() : d
          })(),
          clinicId,
          masterProductId: finalMasterProductId || undefined,
        } as any,
        include: { masterProduct: true, clinic: true },
      })

      if (assetCoa && price > 0) {
        const openingBalance = await tx.openingBalance.findFirst({
          where: { clinicId },
          orderBy: { date: 'asc' },
        })

        const purchaseD = asset.purchaseDate || new Date()
        const cutoffDate = openingBalance ? openingBalance.date : null

        if (!cutoffDate || purchaseD >= cutoffDate) {
          const cashCoa = await tx.systemAccount.findFirst({
            where: { key: 'CASH_ACCOUNT', OR: [{ clinicId }, { clinicId: null }] },
            include: { coa: true },
            orderBy: { clinicId: 'desc' },
          })

          let creditCoa = null
          if (paymentCoaId && paymentCoaId !== 'null' && paymentCoaId !== 'undefined') {
            creditCoa = await tx.chartOfAccount.findUnique({
              where: { id: paymentCoaId },
            })
          }
          if (!creditCoa) {
            creditCoa =
              cashCoa?.coa ||
              (await tx.chartOfAccount.findFirst({
                where: { code: '1-1101', OR: [{ clinicId }, { clinicId: null }] },
              }))
          }

          if (!skipJournal && creditCoa) {
            await tx.journalEntry.create({
              data: {
                date: asset.purchaseDate || new Date(),
                description: `Pembelian Aset: ${otherData.assetName} (${asset.assetCode})`,
                referenceNo: `ASSET-${asset.assetCode}`,
                entryType: 'SYSTEM',
                clinicId,
                details: {
                  create: [
                    {
                      coaId: assetCoa.id,
                      debit: price,
                      credit: 0,
                      description: `Aset Tetap: ${otherData.assetName}`,
                    },
                    {
                      coaId: creditCoa.id,
                      debit: 0,
                      credit: price,
                      description: `Pembayaran Aset: ${asset.assetCode}`,
                    },
                  ],
                },
              },
            })
          }
        }
      }

      return asset
    })

    res.status(201).json(result)
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ message: 'Kode aset sudah ada' })
    res.status(500).json({ message: e.message })
  }
}

export const updateAsset = async (req: Request, res: Response) => {
  try {
    const {
      purchasePrice,
      purchaseDate,
      currentValue,
      salvageValue,
      usefulLifeYears,
      totalDepreciated,
      clinic,
      masterProduct,
      id,
      createdAt,
      updatedAt,
      clinicId,
      masterProductId,
      ...otherData
    } = req.body

    let image: string | null | undefined =
      typeof req.body.image === 'string' ? req.body.image : undefined
    if (req.body.image === 'null' || req.body.image === '') image = null
    if (req.file) {
      image = await processAssetPhoto(req.file)
    }

    let finalMasterProductId = masterProductId
    if (
      finalMasterProductId === 'null' ||
      finalMasterProductId === 'undefined' ||
      finalMasterProductId === ''
    ) {
      finalMasterProductId = null
    }

    if (!finalMasterProductId && otherData.assetName) {
      const typeMap: Record<string, string> = {
        computer: 'Elektronik',
        'clinical-device': 'Alat Medis',
        furniture: 'Furniture',
        vehicle: 'Kendaraan',
      }
      const pType = typeMap[otherData.assetType] || 'Aset Lainnya'

      const newMaster = await prisma.productMaster.create({
        data: {
          masterName: otherData.assetName,
          masterCode: `AST-${Math.floor(Math.random() * 900000) + 100000}`,
          description: otherData.description || null,
          brand: otherData.manufacturer || null,
          productType: pType,
          purchasePrice: purchasePrice ? roundCurrency(purchasePrice) : 0,
          isActive: true,
        },
      })
      finalMasterProductId = newMaster.id
    }

    const asset = await prisma.asset.update({
      where: { id: req.params.id },
      data: {
        ...otherData,
        masterProductId: finalMasterProductId || null,
        image,
        clinicId: clinicId || undefined,
        purchasePrice: purchasePrice ? roundCurrency(purchasePrice) : undefined,
        currentValue: currentValue ? roundCurrency(currentValue) : undefined,
        salvageValue: salvageValue ? roundCurrency(salvageValue) : undefined,
        usefulLifeYears: usefulLifeYears ? Number(usefulLifeYears) : undefined,
        totalDepreciated: totalDepreciated ? roundCurrency(totalDepreciated) : undefined,
        purchaseDate: purchaseDate ? new Date(purchaseDate) : undefined,
      },
      include: { masterProduct: true, clinic: true },
    })
    res.json(asset)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteAsset = async (req: Request, res: Response) => {
  try {
    await prisma.asset.delete({ where: { id: req.params.id } })
    res.json({ message: 'Aset berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

