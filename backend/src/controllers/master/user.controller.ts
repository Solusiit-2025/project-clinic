import { Request, Response } from 'express'
import { Role } from '@prisma/client'
import bcrypt from 'bcrypt'
import { getPaginationOptions, PaginatedResult } from '../../utils/pagination'
import { CacheService } from '../../lib/cache'
import { prisma } from '../../lib/prisma'

// ==================== USERS ====================
export const getUsers = async (req: Request, res: Response) => {
  try {
    const { search, role, isActive } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const whereClause: any = {
      ...(search
        ? {
            OR: [
              { name: { contains: String(search), mode: 'insensitive' } },
              { email: { contains: String(search), mode: 'insensitive' } },
              { username: { contains: String(search), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(role ? { role: role as Role } : {}),
      ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
      ...(!isAdminView ? { clinics: { some: { clinicId: currentClinicId } } } : {}),
    }

    const [total, users] = await Promise.all([
      prisma.user.count({ where: whereClause }),
      prisma.user.findMany({
        where: whereClause,
        select: {
          id: true,
          email: true,
          username: true,
          name: true,
          phone: true,
          role: true,
          isActive: true,
          lastLogin: true,
          createdAt: true,
          updatedAt: true,
          clinics: {
            select: {
              clinic: {
                select: { id: true, name: true, code: true },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
    ])

    const result: PaginatedResult<any> = {
      data: users,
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

export const createUser = async (req: Request, res: Response) => {
  try {
    const { email, username, password, name, phone, role, clinicIds } = req.body
    const hashed = await bcrypt.hash(password, 10)

    const targetClinicIds =
      clinicIds && Array.isArray(clinicIds) && clinicIds.length > 0
        ? clinicIds
        : [(req as any).clinicId].filter(Boolean)

    const user = await prisma.user.create({
      data: {
        email,
        username,
        password: hashed,
        name,
        phone,
        role: role as Role,
        clinics: {
          create: targetClinicIds.map((id: string) => ({ clinicId: id })),
        },
      },
      include: {
        clinics: { include: { clinic: true } },
      },
    })

    CacheService.del('clinics:*')
    const { password: _, ...userNoPass } = user
    res.status(201).json(userNoPass)
  } catch (e: any) {
    if (e.code === 'P2002') {
      return res.status(400).json({ message: 'Email atau username sudah digunakan' })
    }
    res.status(500).json({ message: e.message })
  }
}

export const updateUser = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { email, username, password, name, phone, role, isActive, clinicIds } = req.body
    const data: any = {
      email,
      username,
      name,
      phone,
      role: role as Role,
      isActive,
      // Jika user dikelola melalui Master Users (diberi email / diaktifkan), pastikan bukan lagi akun guest sementara
      isGuestAccount: false,
      guestExpiryDate: null,
    }
    if (password) data.password = await bcrypt.hash(password, 10)

    if (clinicIds && Array.isArray(clinicIds)) {
      await prisma.userClinic.deleteMany({ where: { userId: id } })
      data.clinics = {
        create: clinicIds.map((cid: string) => ({ clinicId: cid })),
      }
    }

    const user = await prisma.user.update({
      where: { id },
      data,
      include: {
        clinics: { include: { clinic: true } },
      },
    })

    // Invalidate session cache for updated user & clinic counts
    CacheService.invalidateUser(id)
    CacheService.del('clinics:*')

    const { password: _, ...userNoPass } = user
    res.json(userNoPass)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const deleteUser = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    await prisma.user.delete({ where: { id } })
    CacheService.invalidateUser(id)
    CacheService.del('clinics:*')
    res.json({ message: 'User berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const getUnlinkedDoctorUsers = async (req: Request, res: Response) => {
  try {
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const users = await prisma.user.findMany({
      where: {
        role: 'DOCTOR',
        doctor: null,
        ...(!isAdminView ? { clinics: { some: { clinicId: currentClinicId } } } : {}),
      },
      select: { id: true, name: true, username: true },
    })
    res.json(users)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

// ==================== CLINICS (BRANCHES) ====================
export const getClinics = async (req: Request, res: Response) => {
  try {
    const { search, isActive } = req.query
    const cacheKey = `clinics:${JSON.stringify(req.query)}`

    const result = await CacheService.getOrSet(
      cacheKey,
      async () => {
        return await prisma.clinic.findMany({
          where: {
            ...(search
              ? {
                  OR: [
                    { name: { contains: String(search), mode: 'insensitive' } },
                    { code: { contains: String(search), mode: 'insensitive' } },
                    { address: { contains: String(search), mode: 'insensitive' } },
                  ],
                }
              : {}),
            ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
          },
          include: {
            _count: {
              select: {
                users: true,
                departments: true,
              },
            },
          },
          orderBy: { code: 'asc' },
        })
      },
      600
    )

    res.json(result)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const createClinic = async (req: Request, res: Response) => {
  try {
    const { code } = req.body
    const existing = await prisma.clinic.findUnique({ where: { code } })
    if (existing) {
      return res.status(400).json({ message: `Kode Cabang "${code}" sudah digunakan.` })
    }

    const clinic = await prisma.clinic.create({ data: req.body })

    // CLONE DEPARTMENTS: Use the first clinic as template
    try {
      const templateClinic = await prisma.clinic.findFirst({
        where: { id: { not: clinic.id } },
        orderBy: { createdAt: 'asc' },
      })

      if (templateClinic) {
        const templateDepts = await prisma.department.findMany({
          where: { clinicId: templateClinic.id },
          orderBy: { level: 'asc' },
        })

        const idMap = new Map<string, string>()

        for (const dept of templateDepts) {
          const newDept = await prisma.department.create({
            data: {
              name: dept.name,
              description: dept.description,
              isActive: dept.isActive,
              sortOrder: dept.sortOrder,
              level: dept.level,
              clinicId: clinic.id,
              parentId: dept.parentId ? idMap.get(dept.parentId) : null,
            },
          })
          idMap.set(dept.id, newDept.id)
        }
      }
    } catch (cloneError) {
      console.error('Failed to clone departments for new clinic:', cloneError)
    }

    CacheService.del('clinics:*')
    CacheService.invalidateUser()
    res.status(201).json(clinic)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const updateClinic = async (req: Request, res: Response) => {
  try {
    const { code, isMain } = req.body

    if (code) {
      const existing = await prisma.clinic.findFirst({
        where: { code, NOT: { id: req.params.id } },
      })
      if (existing) {
        return res
          .status(400)
          .json({ message: `Kode Cabang "${code}" sudah digunakan oleh cabang lain.` })
      }
    }

    if (isMain) {
      await prisma.clinic.updateMany({
        where: { NOT: { id: req.params.id } },
        data: { isMain: false },
      })
    }

    const clinic = await prisma.clinic.update({
      where: { id: req.params.id },
      data: req.body,
    })
    CacheService.del('clinics:*')
    CacheService.invalidateUser()
    res.json(clinic)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const deleteClinic = async (req: Request, res: Response) => {
  try {
    const deptCount = await prisma.department.count({ where: { clinicId: req.params.id } })
    if (deptCount > 0) {
      return res
        .status(400)
        .json({ message: 'Tidak dapat menghapus cabang yang masih memiliki departemen aktif.' })
    }

    await prisma.clinic.delete({ where: { id: req.params.id } })
    CacheService.del('clinics:*')
    CacheService.invalidateUser()
    res.json({ message: 'Cabang berhasil dihapus' })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const getClinicById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const clinic = await prisma.clinic.findUnique({
      where: { id },
    })
    if (!clinic) {
      return res.status(404).json({ message: 'Klinik tidak ditemukan' })
    }
    res.json(clinic)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

