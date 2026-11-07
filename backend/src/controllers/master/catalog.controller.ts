import { Request, Response } from 'express'
import sharp from 'sharp'
import path from 'path'
import fs from 'fs/promises'
import { getPaginationOptions, PaginatedResult } from '../../utils/pagination'
import { prisma } from '../../lib/prisma'
import { roundCurrency } from '../../utils/currency'

// ==================== MEDICINES ====================
const processMedicinePhoto = async (file: Express.Multer.File): Promise<string> => {
  const fileName = `medicine-${Date.now()}.webp`
  const uploadDir = path.join(process.cwd(), 'public/uploads/medicines')
  await fs.mkdir(uploadDir, { recursive: true })
  const filePath = path.join(uploadDir, fileName)

  await sharp(file.buffer)
    .resize(500, 500, { fit: 'cover' })
    .webp({ quality: 80 })
    .toFile(filePath)

  return `/uploads/medicines/${fileName}`
}

export const getMedicines = async (req: Request, res: Response) => {
  try {
    const { search, isActive, clinicId } = req.query
    const { page, limit, skip } = getPaginationOptions(req.query)
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const targetClinicId = isAdminView
      ? clinicId === 'all'
        ? undefined
        : clinicId
        ? String(clinicId)
        : undefined
      : currentClinicId

    const where: any = {
      AND: [
        ...(targetClinicId
          ? [
              {
                OR: [{ clinicId: targetClinicId }, { clinicId: null }],
              },
            ]
          : []),
        ...(search
          ? [
              {
                OR: [
                  { medicineName: { contains: String(search), mode: 'insensitive' as const } },
                  { genericName: { contains: String(search), mode: 'insensitive' as const } },
                  { description: { contains: String(search), mode: 'insensitive' as const } },
                  {
                    productMaster: {
                      masterCode: { contains: String(search), mode: 'insensitive' as const },
                    },
                  },
                ],
              },
            ]
          : []),
        ...(isActive !== undefined ? [{ isActive: isActive === 'true' }] : []),
      ],
    }

    const [total, medicines] = await Promise.all([
      prisma.medicine.count({ where }),
      prisma.medicine.findMany({
        where,
        include: {
          clinic: true,
          productMaster: {
            include: {
              products: {
                where: targetClinicId ? { clinicId: targetClinicId } : {},
                include: { clinic: true },
              },
            },
          },
        },
        orderBy: { medicineName: 'asc' },
        skip,
        take: limit,
      }),
    ])

    const allProdIds = medicines.flatMap((m) => m.productMaster?.products?.map((p) => p.id) || [])
    const stockRecs = await prisma.inventoryStock.findMany({
      where: {
        productId: { in: allProdIds },
        branchId: targetClinicId || undefined,
      },
    })
    const reservedByProduct = stockRecs.reduce((acc, s) => {
      acc[s.productId] = (acc[s.productId] || 0) + (s.reservedQty || 0)
      return acc
    }, {} as Record<string, number>)

    const data = medicines.map((m) => {
      const pm = m.productMaster
      const products = pm?.products || []
      const physicalStock = products.reduce((sum, p) => sum + (p.quantity || 0), 0)
      const reservedStock = products.reduce((sum, p) => sum + (reservedByProduct[p.id] || 0), 0)
      const totalAvailable = Math.max(0, physicalStock - reservedStock)
      const primaryProduct = products[0]
      const primaryReserved = primaryProduct ? reservedByProduct[primaryProduct.id] || 0 : 0

      return {
        ...m,
        totalStock: physicalStock,
        stock:
          targetClinicId && primaryProduct
            ? Math.max(0, primaryProduct.quantity - primaryReserved)
            : totalAvailable,
        availableStock: totalAvailable,
        unit: primaryProduct?.usedUnit || primaryProduct?.unit || 'Unit',
      }
    })

    res.json({
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createMedicine = async (req: Request, res: Response) => {
  try {
    const { isActive, masterProductId, ...rest } = req.body

    let image = null
    if (req.file) {
      image = await processMedicinePhoto(req.file)
    }

    const med = await prisma.medicine.create({
      data: {
        ...rest,
        image,
        isActive: isActive === 'true' || isActive === true,
        clinicId: req.body.clinicId || (req as any).clinicId,
      },
    })

    try {
      if (masterProductId && masterProductId !== '') {
        await prisma.productMaster.update({
          where: { id: masterProductId },
          data: { medicineId: med.id },
        })
      } else {
        let category = await prisma.productCategory.findFirst({
          where: {
            OR: [{ categoryName: 'Obat-obatan' }, { categoryName: 'Medicine' }],
          },
        })

        if (!category) {
          category = await prisma.productCategory.create({
            data: {
              categoryName: 'Obat-obatan',
              description: 'Kategori otomatis untuk obat-obatan klinis',
            },
          })
        }

        await prisma.productMaster.create({
          data: {
            masterCode: med.medicineCode || `MED-${Date.now().toString().slice(-6)}`,
            masterName: med.medicineName,
            description: med.description,
            image: med.image,
            categoryId: category.id,
            medicineId: med.id,
            isActive: med.isActive,
            manufacturer: med.manufacturer,
          },
        })
      }
    } catch (syncError) {
      console.error('Failed to link/sync medicine to product master:', syncError)
    }

    res.status(201).json(med)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const updateMedicine = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const {
      isActive,
      masterProductId,
      medicineCode,
      clinic,
      productMaster,
      createdAt,
      updatedAt,
      clinicId,
      ...rest
    } = req.body

    let image: string | null | undefined =
      typeof req.body.image === 'string' ? req.body.image : undefined
    if (req.body.image === 'null' || req.body.image === '') image = null
    if (req.file) {
      image = await processMedicinePhoto(req.file)
    }

    const med = await prisma.medicine.update({
      where: { id },
      data: {
        ...rest,
        clinicId: clinicId === '' ? null : clinicId,
        image,
        isActive: isActive === 'true' || isActive === true,
      },
    })

    try {
      const pm = await prisma.productMaster.findFirst({ where: { medicineId: id } })
      if (pm) {
        await prisma.productMaster.update({
          where: { id: pm.id },
          data: {
            masterName: med.medicineName,
            description: med.description,
            image: med.image,
            isActive: med.isActive,
          },
        })

        await prisma.product.updateMany({
          where: { masterProductId: pm.id },
          data: {
            productName: med.medicineName,
            description: med.description,
            isActive: med.isActive,
          },
        })
      } else {
        let category = await prisma.productCategory.findFirst({
          where: {
            OR: [{ categoryName: 'Obat-obatan' }, { categoryName: 'Medicine' }],
          },
        })

        if (!category) {
          category = await prisma.productCategory.create({
            data: {
              categoryName: 'Obat-obatan',
              description: 'Kategori otomatis untuk obat-obatan klinis',
            },
          })
        }

        await prisma.productMaster.create({
          data: {
            masterCode: med.medicineCode || `MED-${Date.now().toString().slice(-6)}`,
            masterName: med.medicineName,
            description: med.description,
            image: med.image,
            categoryId: category.id,
            medicineId: med.id,
            isActive: med.isActive,
            manufacturer: med.manufacturer,
          },
        })
      }
    } catch (syncError) {
      console.error('Failed to sync medicine update:', syncError)
    }

    res.json(med)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const syncMasterToMedicines = async (_req: Request, res: Response) => {
  try {
    const categories = [
      'de1cf644-3b0c-453e-8982-ffdf28af8860', // Obat-obatan
      'f83bc6a9-62ee-4d16-b1eb-daba37de3faa', // Alkes
      'd43ab4ce-82fa-47d6-b36c-ecb23d7b1897', // BHP
    ]

    const products = await prisma.productMaster.findMany({
      where: {
        categoryId: { in: categories },
        medicineId: null,
      },
    })

    let count = 0
    for (const p of products) {
      const medicine = await prisma.medicine.create({
        data: {
          medicineName: p.masterName,
          medicineCode: p.masterCode,
          description: p.description,
          manufacturer: p.manufacturer,
          image: p.image,
          isActive: p.isActive,
        },
      })

      await prisma.productMaster.update({
        where: { id: p.id },
        data: { medicineId: medicine.id },
      })
      count++
    }

    res.json({ message: `Successfully synced ${count} products to medicine catalog`, count })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const deleteMedicine = async (req: Request, res: Response) => {
  try {
    await prisma.medicine.delete({ where: { id: req.params.id } })
    res.json({ message: 'Obat berhasil dihapus' })
  } catch (e: any) {
    if (
      e?.code === 'P2003' ||
      (e?.message && e.message.includes('Foreign key constraint violated'))
    ) {
      return res.status(400).json({
        message:
          'Tidak dapat menghapus obat karena sudah memiliki data transaksi atau master terkait. Silakan nonaktifkan (set tidak aktif) obat ini sebagai gantinya.',
      })
    }
    res.status(500).json({ message: e?.message || 'Terjadi kesalahan' })
  }
}

// ==================== PRODUCT MASTER & INVENTORY PRODUCTS ====================
const processProductPhoto = async (file: Express.Multer.File): Promise<string> => {
  const fileName = `product-${Date.now()}.webp`
  const uploadDir = path.join(process.cwd(), 'public/uploads/products')
  await fs.mkdir(uploadDir, { recursive: true })
  const filePath = path.join(uploadDir, fileName)
  await sharp(file.buffer).resize(500, 500, { fit: 'cover' }).webp({ quality: 80 }).toFile(filePath)
  return `/uploads/products/${fileName}`
}

export const getProductMasters = async (req: Request, res: Response) => {
  try {
    const { search, categoryId, isActive, clinicId } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const targetClinicId = isAdminView
      ? clinicId === 'all'
        ? undefined
        : clinicId
        ? String(clinicId)
        : undefined
      : currentClinicId

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const where: any = {
      ...(search
        ? {
            OR: [
              { masterName: { contains: String(search), mode: 'insensitive' } },
              { masterCode: { contains: String(search), mode: 'insensitive' } },
              { sku: { contains: String(search), mode: 'insensitive' } },
              { productType: { contains: String(search), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(categoryId ? { categoryId: String(categoryId) } : {}),
      ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
    }

    const [total, results] = await Promise.all([
      prisma.productMaster.count({ where }),
      prisma.productMaster.findMany({
        where,
        include: {
          productCategory: true,
          medicine: true,
          compoundFormula: true,
          products: {
            where: targetClinicId ? { clinicId: targetClinicId } : {},
            include: { clinic: true },
          },
        },
        orderBy: { masterName: 'asc' },
        skip,
        take,
      }),
    ])

    const allProdIds = results.flatMap((p) => p.products?.map((bp) => bp.id) || [])
    const stockRecs = await prisma.inventoryStock.findMany({
      where: {
        productId: { in: allProdIds },
        branchId: targetClinicId || undefined,
      },
    })
    const reservedByProduct = stockRecs.reduce((acc, s) => {
      acc[s.productId] = (acc[s.productId] || 0) + (s.reservedQty || 0)
      return acc
    }, {} as Record<string, number>)

    const data = results.map((p) => {
      const branchProducts = p.products || []
      const physicalStock = branchProducts.reduce((sum, bp) => sum + (bp.quantity || 0), 0)
      const reservedStock = branchProducts.reduce(
        (sum, bp) => sum + (reservedByProduct[bp.id] || 0),
        0
      )
      const totalAvailable = Math.max(0, physicalStock - reservedStock)
      const primaryProduct = branchProducts[0]
      const primaryReserved = primaryProduct ? reservedByProduct[primaryProduct.id] || 0 : 0
      const stock =
        targetClinicId && primaryProduct
          ? Math.max(0, primaryProduct.quantity - primaryReserved)
          : totalAvailable

      return {
        ...p,
        compoundFormulaId: p.compoundFormulaId || null,
        totalStock: physicalStock,
        stock,
        availableStock: stock,
        unit:
          primaryProduct?.usedUnit ||
          primaryProduct?.unit ||
          p.usedUnit ||
          p.defaultUnit ||
          'Unit',
        sellingPrice: roundCurrency(primaryProduct?.sellingPrice || p.sellingPrice || 0),
      }
    })

    const result: PaginatedResult<any> = {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    }
    res.json(result)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createProductMaster = async (req: Request, res: Response) => {
  try {
    const data = { ...req.body }

    if (req.file) {
      data.image = await processProductPhoto(req.file)
    } else if (
      data.image === 'undefined' ||
      data.image === 'null' ||
      data.image === '/uploads/undefined'
    ) {
      delete data.image
    }

    if (data.purchasePrice) data.purchasePrice = roundCurrency(data.purchasePrice)
    if (data.sellingPrice) data.sellingPrice = roundCurrency(data.sellingPrice)
    if (data.minStock) data.minStock = parseInt(data.minStock, 10)
    if (data.reorderPoint) data.reorderPoint = parseInt(data.reorderPoint, 10)
    if (data.qtyPerPurchaseUnit) data.qtyPerPurchaseUnit = parseFloat(data.qtyPerPurchaseUnit)
    if (data.qtyPerStorageUnit) data.qtyPerStorageUnit = parseFloat(data.qtyPerStorageUnit)

    if (data.isActive !== undefined) {
      data.isActive = data.isActive === 'true' || data.isActive === true
    }

    if (!data.masterCode || data.masterCode.trim() === '' || data.masterCode === 'AUTO-GEN') {
      const timestamp = Date.now().toString().slice(-6)
      const random = Math.floor(Math.random() * 1000)
        .toString()
        .padStart(3, '0')
      data.masterCode = `PM-${timestamp}${random}`
    }

    if (data.categoryId === '') data.categoryId = null
    if (data.medicineId === '') data.medicineId = null
    if (data.compoundFormulaId === '') data.compoundFormulaId = null

    const product = await prisma.productMaster.create({
      data,
      include: { productCategory: true },
    })

    try {
      if (product.categoryId) {
        const category = product.productCategory
        if (
          category &&
          (category.categoryName.toLowerCase().includes('obat') ||
            category.categoryName.toLowerCase().includes('medicine') ||
            category.categoryName.toLowerCase().includes('alkes') ||
            category.categoryName.toLowerCase().includes('bhp'))
        ) {
          const med = await prisma.medicine.create({
            data: {
              medicineName: product.masterName,
              medicineCode: product.masterCode,
              description: product.description,
              manufacturer: product.manufacturer,
              image: product.image,
              isActive: product.isActive,
            },
          })
          await prisma.productMaster.update({
            where: { id: product.id },
            data: { medicineId: med.id },
          })
        }
      }
    } catch (syncError) {
      console.error('Failed to sync new ProductMaster to Medicine:', syncError)
    }

    res.status(201).json(product)
  } catch (e: any) {
    if (e.code === 'P2002') {
      return res.status(400).json({ message: 'Kode master atau SKU sudah ada' })
    }
    res.status(500).json({ message: e.message })
  }
}

export const updateProductMaster = async (req: Request, res: Response) => {
  try {
    const data = { ...req.body }

    if (req.file) {
      data.image = await processProductPhoto(req.file)
    } else if (data.image === 'null' || data.image === '' || data.image === 'undefined') {
      data.image = null
    } else {
      delete data.image
    }

    if (data.purchasePrice) data.purchasePrice = roundCurrency(data.purchasePrice)
    if (data.sellingPrice) data.sellingPrice = roundCurrency(data.sellingPrice)
    if (data.minStock) data.minStock = parseInt(data.minStock, 10)
    if (data.reorderPoint) data.reorderPoint = parseInt(data.reorderPoint, 10)
    if (data.qtyPerPurchaseUnit) data.qtyPerPurchaseUnit = parseFloat(data.qtyPerPurchaseUnit)
    if (data.qtyPerStorageUnit) data.qtyPerStorageUnit = parseFloat(data.qtyPerStorageUnit)

    if (data.isActive !== undefined) {
      data.isActive = data.isActive === 'true' || data.isActive === true
    }

    if (data.categoryId === '') data.categoryId = null
    if (data.medicineId === '') data.medicineId = null
    if (data.compoundFormulaId === '') data.compoundFormulaId = null

    const product = await prisma.productMaster.update({
      where: { id: req.params.id },
      data,
      include: { productCategory: true },
    })

    try {
      const syncData: any = {}
      if (data.purchasePrice !== undefined) syncData.purchasePrice = data.purchasePrice
      if (data.sellingPrice !== undefined) syncData.sellingPrice = data.sellingPrice
      if (data.masterName !== undefined) syncData.productName = data.masterName
      if (data.description !== undefined) syncData.description = data.description
      if (data.isActive !== undefined) syncData.isActive = data.isActive
      if (data.productType !== undefined) syncData.productType = data.productType
      if (data.qtyPerPurchaseUnit !== undefined)
        syncData.qtyPerPurchaseUnit = data.qtyPerPurchaseUnit
      if (data.qtyPerStorageUnit !== undefined) syncData.qtyPerStorageUnit = data.qtyPerStorageUnit

      if (Object.keys(syncData).length > 0) {
        await prisma.product.updateMany({
          where: { masterProductId: product.id },
          data: syncData,
        })
      }

      if (product.medicineId) {
        await prisma.medicine.update({
          where: { id: product.medicineId },
          data: {
            medicineName: product.masterName,
            description: product.description,
            image: product.image,
            isActive: product.isActive,
            manufacturer: product.manufacturer,
          },
        })
      }
    } catch (syncError) {
      console.error('Failed to sync ProductMaster changes to branch products/medicine:', syncError)
    }

    res.json(product)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const deleteProductMaster = async (req: Request, res: Response) => {
  try {
    await prisma.productMaster.delete({ where: { id: req.params.id } })
    res.json({ message: 'Master produk berhasil dihapus' })
  } catch (e: any) {
    if (
      e?.code === 'P2003' ||
      (e?.message && e.message.includes('Foreign key constraint violated'))
    ) {
      return res.status(400).json({
        message:
          'Tidak dapat menghapus master produk karena sudah memiliki transaksi, stok, atau data terkait. Silakan nonaktifkan (set tidak aktif) produk ini sebagai gantinya.',
      })
    }
    res.status(500).json({ message: e?.message || 'Terjadi kesalahan' })
  }
}

// ==================== PRODUCT CATEGORIES ====================
export const getProductCategories = async (req: Request, res: Response) => {
  try {
    const { search } = req.query
    const cats = await prisma.productCategory.findMany({
      where: search ? { categoryName: { contains: String(search), mode: 'insensitive' } } : {},
      include: {
        _count: {
          select: { productMasters: true },
        },
      },
      orderBy: { categoryName: 'asc' },
    })
    res.json(cats)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createProductCategory = async (req: Request, res: Response) => {
  try {
    const cat = await prisma.productCategory.create({ data: req.body })
    res.status(201).json(cat)
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ message: 'Nama kategori sudah ada' })
    res.status(500).json({ message: e.message })
  }
}

export const updateProductCategory = async (req: Request, res: Response) => {
  try {
    const cat = await prisma.productCategory.update({ where: { id: req.params.id }, data: req.body })
    res.json(cat)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteProductCategory = async (req: Request, res: Response) => {
  try {
    const { id } = req.params

    const productCount = await prisma.productMaster.count({
      where: { categoryId: id },
    })

    if (productCount > 0) {
      return res.status(400).json({
        message: `Kategori tidak dapat dihapus karena masih digunakan oleh ${productCount} produk. Silakan pindahkan atau hapus produk terlebih dahulu.`,
      })
    }

    await prisma.productCategory.delete({ where: { id } })
    res.json({ message: 'Kategori berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

// ==================== INVENTORY (PRODUCTS) ====================
export const getInventoryProducts = async (req: Request, res: Response) => {
  try {
    const { search, categoryId, isActive } = req.query

    const masters = await prisma.productMaster.findMany({
      where: {
        ...(categoryId ? { categoryId: String(categoryId) } : {}),
        ...(search
          ? {
              OR: [
                { masterName: { contains: String(search), mode: 'insensitive' } },
                { masterCode: { contains: String(search), mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
      },
      include: {
        productCategory: true,
        medicine: true,
      },
      orderBy: { masterName: 'asc' },
    })
    res.json(masters)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createInventoryProduct = async (req: Request, res: Response) => {
  try {
    const { clinicIds, sku, productCode, ...rest } = req.body

    let masterName = rest.productName
    if (rest.masterProductId) {
      const pm = await prisma.productMaster.findUnique({ where: { id: rest.masterProductId } })
      if (pm) masterName = pm.masterName
    }

    let imagePath = null
    if (req.file) {
      imagePath = await processProductPhoto(req.file)

      if (rest.masterProductId) {
        const pm = await prisma.productMaster.update({
          where: { id: rest.masterProductId },
          data: { image: imagePath },
          include: { medicine: true },
        })

        if (pm.medicineId) {
          await prisma.medicine.update({
            where: { id: pm.medicineId },
            data: { image: imagePath },
          })
        }
      }
    }

    const prepareData = async (cid: string) => {
      const clinic = await prisma.clinic.findUnique({ where: { id: cid }, select: { code: true } })
      const suffix = clinic?.code || ''
      return {
        ...rest,
        ...(rest.purchasePrice !== undefined
          ? { purchasePrice: roundCurrency(rest.purchasePrice) }
          : {}),
        ...(rest.sellingPrice !== undefined
          ? { sellingPrice: roundCurrency(rest.sellingPrice) }
          : {}),
        productName: masterName,
        clinicId: cid,
        sku: sku.includes(`-${suffix}`) ? sku : `${sku}-${suffix}`,
        productCode: productCode.includes(`-${suffix}`) ? productCode : `${productCode}-${suffix}`,
      }
    }

    if (Array.isArray(clinicIds) && clinicIds.length > 0) {
      const products = await Promise.all(
        clinicIds.map(async (cid) => {
          const data = await prepareData(cid)
          return prisma.product.create({
            data,
            include: { masterProduct: true, clinic: true },
          })
        })
      )
      return res.status(201).json(products[0])
    }

    const cid = req.body.clinicId || (req as any).clinicId
    const data = await prepareData(cid)
    const product = await prisma.product.create({
      data,
      include: {
        masterProduct: true,
        clinic: true,
      },
    })
    res.status(201).json(product)
  } catch (e: any) {
    if (e.code === 'P2002') {
      return res.status(400).json({ message: 'Kode produk atau SKU sudah ada di cabang ini' })
    }
    res.status(500).json({ message: e.message })
  }
}

export const updateInventoryProduct = async (req: Request, res: Response) => {
  try {
    const { clinicIds, masterProduct, clinic, ...rest } = req.body

    if (rest.masterProductId) {
      const pm = await prisma.productMaster.findUnique({ where: { id: rest.masterProductId } })
      if (pm) rest.productName = pm.masterName
    }
    if (rest.purchasePrice !== undefined) rest.purchasePrice = roundCurrency(rest.purchasePrice)
    if (rest.sellingPrice !== undefined) rest.sellingPrice = roundCurrency(rest.sellingPrice)

    let imagePath: string | null | undefined = undefined
    if (req.body.image === 'null' || req.body.image === '') {
      imagePath = null
    } else if (req.file) {
      imagePath = await processProductPhoto(req.file)
    }

    if (imagePath !== undefined) {
      const currentProduct = await prisma.product.findUnique({
        where: { id: req.params.id },
        select: { masterProductId: true },
      })

      if (currentProduct?.masterProductId) {
        const pm = await prisma.productMaster.update({
          where: { id: currentProduct.masterProductId },
          data: { image: imagePath },
          include: { medicine: true },
        })

        if (pm.medicineId) {
          await prisma.medicine.update({
            where: { id: pm.medicineId },
            data: { image: imagePath },
          })
        }
      }
    }

    const product = await prisma.product.update({
      where: { id: req.params.id },
      data: rest,
      include: {
        masterProduct: true,
        clinic: true,
      },
    })
    res.json(product)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteInventoryProduct = async (req: Request, res: Response) => {
  try {
    const { id } = req.params

    const mutationCount = await prisma.inventoryMutation.count({ where: { productId: id } })
    if (mutationCount > 0) {
      return res.status(400).json({
        message:
          'Produk tidak dapat dihapus karena sudah memiliki riwayat mutasi atau transaksi stok. Silakan edit dan set status menjadi Tidak Aktif.',
      })
    }

    await prisma.product.delete({ where: { id } })
    res.json({ message: 'Item inventaris berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

