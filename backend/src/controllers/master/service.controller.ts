import { Request, Response } from 'express'
import { prisma } from '../../lib/prisma'
import { CacheService } from '../../lib/cache'
import { roundCurrency } from '../../utils/currency'

// ==================== SERVICES ====================
export const getServices = async (req: Request, res: Response) => {
  try {
    const { search, categoryId, isActive, clinicId, allClinics } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView
    const targetClinicId = clinicId ? String(clinicId) : currentClinicId
    const shouldShowAllClinics = allClinics === 'true'

    // Optimized one-time check (cached for 10 mins) to backfill orphan services without departmentId
    const backfillKey = 'services:dept_backfill_checked'
    if (!CacheService.get(backfillKey)) {
      const orphanCount = await prisma.service.count({ where: { departmentId: null } })
      if (orphanCount > 0) {
        const defaultDept = await prisma.department.findFirst({
          where: {
            OR: [
              { name: { contains: 'UMUM', mode: 'insensitive' } },
              { name: { contains: 'General', mode: 'insensitive' } },
            ],
          },
          select: { id: true },
        })
        if (defaultDept) {
          await prisma.service.updateMany({
            where: { departmentId: null },
            data: { departmentId: defaultDept.id },
          })
        }
      }
      CacheService.set(backfillKey, true, 600)
    }

    const services = await prisma.service.findMany({
      where: {
        ...(!isAdminView && !shouldShowAllClinics
          ? {
              OR: [
                { clinicId: targetClinicId },
                { clinic: { isMain: true } },
                { clinicId: null },
              ],
            }
          : {}),
        ...(search
          ? {
              OR: [
                { serviceName: { contains: String(search), mode: 'insensitive' } },
                { serviceCode: { contains: String(search), mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(categoryId ? { categoryId: String(categoryId) } : {}),
        ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
      },
      include: { serviceCategory: true, coa: true, department: true },
      orderBy: { serviceName: 'asc' },
    })
    res.json(services)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createService = async (req: Request, res: Response) => {
  try {
    const { coaId, categoryId, departmentId, price, doctorFee, ...rest } = req.body

    let finalDeptId = departmentId || null
    if (!finalDeptId) {
      const defaultDept = await prisma.department.findFirst({
        where: {
          OR: [
            { name: { contains: 'UMUM', mode: 'insensitive' } },
            { name: { contains: 'General', mode: 'insensitive' } },
          ],
        },
      })
      if (defaultDept) {
        finalDeptId = defaultDept.id
      }
    }

    const service = await prisma.service.create({
      data: {
        ...rest,
        price: roundCurrency(price),
        doctorFee: doctorFee !== undefined ? roundCurrency(doctorFee) : 0,
        coaId: coaId || null,
        categoryId: categoryId || null,
        departmentId: finalDeptId,
        clinicId: (req as any).clinicId,
      },
    })
    res.status(201).json(service)
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ message: 'Kode layanan sudah ada' })
    res.status(500).json({ message: e.message })
  }
}

export const updateService = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { coaId, categoryId, departmentId, clinicId, price, doctorFee, ...rest } = req.body
    const service = await prisma.service.update({
      where: { id },
      data: {
        ...rest,
        ...(price !== undefined ? { price: roundCurrency(price) } : {}),
        ...(doctorFee !== undefined ? { doctorFee: roundCurrency(doctorFee) } : {}),
        clinicId: clinicId === '' ? null : clinicId,
        coaId: coaId || null,
        categoryId: categoryId || null,
        departmentId: departmentId || null,
      },
    })
    res.json(service)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteService = async (req: Request, res: Response) => {
  try {
    await prisma.service.delete({ where: { id: req.params.id } })
    res.json({ message: 'Layanan berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const getNextServiceCode = async (req: Request, res: Response) => {
  try {
    const lastService = await prisma.service.findFirst({
      where: { clinicId: (req as any).clinicId },
      orderBy: { serviceCode: 'desc' },
    })

    let nextNumber = 1
    if (lastService && lastService.serviceCode) {
      const match = lastService.serviceCode.match(/(\d+)$/)
      if (match) {
        nextNumber = parseInt(match[1], 10) + 1
      }
    }

    const nextCode = `SVC-${nextNumber.toString().padStart(4, '0')}`
    res.json({ nextCode })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

// ==================== SERVICE CATEGORIES ====================
export const getServiceCategories = async (req: Request, res: Response) => {
  try {
    const { search } = req.query
    const cats = await prisma.serviceCategory.findMany({
      where: search ? { categoryName: { contains: String(search), mode: 'insensitive' } } : {},
      include: {
        _count: {
          select: { services: { where: { clinicId: (req as any).clinicId } } },
        },
      },
      orderBy: { categoryName: 'asc' },
    })
    res.json(cats)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createServiceCategory = async (req: Request, res: Response) => {
  try {
    const cat = await prisma.serviceCategory.create({ data: req.body })
    res.status(201).json(cat)
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ message: 'Nama kategori sudah ada' })
    res.status(500).json({ message: e.message })
  }
}

export const updateServiceCategory = async (req: Request, res: Response) => {
  try {
    const cat = await prisma.serviceCategory.update({ where: { id: req.params.id }, data: req.body })
    res.json(cat)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteServiceCategory = async (req: Request, res: Response) => {
  try {
    await prisma.serviceCategory.delete({ where: { id: req.params.id } })
    res.json({ message: 'Kategori berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

// ==================== EXPENSE CATEGORIES ====================
export const getExpenseCategories = async (req: Request, res: Response) => {
  try {
    const { search } = req.query
    const cats = await prisma.expenseCategory.findMany({
      where: search ? { categoryName: { contains: String(search), mode: 'insensitive' } } : {},
      include: {
        coa: true,
        _count: {
          select: { expenses: { where: { clinicId: (req as any).clinicId } } },
        },
      },
      orderBy: { categoryName: 'asc' },
    })
    res.json(cats)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createExpenseCategory = async (req: Request, res: Response) => {
  try {
    const { categoryName, description, coaId } = req.body
    if (!categoryName) return res.status(400).json({ message: 'Nama kategori wajib diisi' })
    if (!coaId) {
      return res
        .status(400)
        .json({ message: 'Akun COA wajib dipilih agar pengeluaran bisa masuk ke Buku Besar' })
    }

    const cat = await prisma.expenseCategory.create({
      data: { categoryName, description, coaId, isActive: true },
      include: { coa: { select: { code: true, name: true } } },
    })
    res.status(201).json(cat)
  } catch (e: any) {
    if (e.code === 'P2002') return res.status(400).json({ message: 'Nama kategori sudah ada' })
    res.status(500).json({ message: e.message })
  }
}

export const updateExpenseCategory = async (req: Request, res: Response) => {
  try {
    const cat = await prisma.expenseCategory.update({ where: { id: req.params.id }, data: req.body })
    res.json(cat)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteExpenseCategory = async (req: Request, res: Response) => {
  try {
    await prisma.expenseCategory.delete({ where: { id: req.params.id } })
    res.json({ message: 'Kategori berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

