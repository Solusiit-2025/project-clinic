import { Request, Response } from 'express'
import sharp from 'sharp'
import path from 'path'
import fs from 'fs/promises'
import { prisma } from '../../lib/prisma'
import { CacheService } from '../../lib/cache'

// ==================== DEPARTMENTS ====================
const flattenDepartments = (depts: any[], parentId: string | null = null): any[] => {
  let result: any[] = []
  const currentLevel = depts.filter((d) => d.parentId === parentId)

  currentLevel.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))

  for (const dept of currentLevel) {
    result.push(dept)
    const children = flattenDepartments(depts, dept.id)
    result = [...result, ...children]
  }
  return result
}

export const getDepartments = async (req: Request, res: Response) => {
  try {
    const { search, parentId, clinicId, minimal } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const targetClinicId = clinicId ? String(clinicId) : isAdminView ? undefined : currentClinicId
    const isMinimal = minimal === 'true' || minimal === '1'

    let departments = await prisma.department.findMany({
      where: {
        ...(targetClinicId
          ? {
              OR: [{ clinicId: targetClinicId }, { clinicId: null }],
            }
          : {}),
        ...(search ? { name: { contains: String(search), mode: 'insensitive' } } : {}),
        ...(parentId !== undefined && parentId !== 'all'
          ? { parentId: parentId === 'null' ? null : String(parentId) }
          : {}),
      },
      ...((isMinimal
        ? {
            select: {
              id: true,
              name: true,
              clinicId: true,
              parentId: true,
              level: true,
              sortOrder: true,
            },
          }
        : {
            include: {
              clinic: { select: { id: true, name: true, code: true } },
              parent: { select: { id: true, name: true } },
              head: { select: { id: true, name: true } },
              _count: { select: { children: true } },
            },
          }) as any),
    })

    if (!search && (parentId === undefined || parentId === 'all')) {
      departments = flattenDepartments(departments)
    } else {
      departments.sort(
        (a, b) => a.level - b.level || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
      )
    }

    res.json(departments)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createDepartment = async (req: Request, res: Response) => {
  try {
    const {
      name,
      description,
      isActive,
      parentId,
      sortOrder,
      code,
      location,
      phone,
      email,
      headId,
      color,
      icon,
      operatingHours,
    } = req.body

    let level = 0
    const parsedParentId = parentId === 'null' || parentId === '' ? null : parentId

    if (parsedParentId) {
      const parent = await prisma.department.findUnique({ where: { id: parsedParentId } })
      if (parent) level = parent.level + 1
    }

    const parsedHeadId = headId === 'null' || headId === '' ? null : headId

    const dept = await prisma.department.create({
      data: {
        name,
        description,
        isActive: isActive === 'true' || isActive === true,
        parentId: parsedParentId,
        level,
        sortOrder: sortOrder ? Number(sortOrder) : 0,
        code,
        location,
        phone,
        email,
        headId: parsedHeadId,
        color,
        icon,
        operatingHours,
        clinicId: req.body.clinicId === '' ? null : req.body.clinicId || (req as any).clinicId,
      },
    })
    CacheService.del('clinics:*')
    res.status(201).json(dept)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const updateDepartment = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const {
      name,
      description,
      isActive,
      parentId,
      sortOrder,
      code,
      location,
      phone,
      email,
      headId,
      color,
      icon,
      operatingHours,
    } = req.body

    let level = 0
    const parsedParentId = parentId === 'null' || parentId === '' ? null : parentId

    if (parsedParentId) {
      const parent = await prisma.department.findUnique({ where: { id: parsedParentId } })
      if (parent) level = parent.level + 1
    }

    const parsedHeadId = headId === 'null' || headId === '' ? null : headId

    const dept = await prisma.department.update({
      where: { id },
      data: {
        name,
        description,
        isActive: isActive === 'true' || isActive === true,
        parentId: parsedParentId,
        level,
        sortOrder: sortOrder ? Number(sortOrder) : 0,
        code,
        location,
        phone,
        email,
        headId: parsedHeadId,
        color,
        icon,
        operatingHours,
        clinicId: req.body.clinicId === '' ? null : req.body.clinicId || undefined,
      },
    })
    res.json(dept)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteDepartment = async (req: Request, res: Response) => {
  try {
    await prisma.department.delete({ where: { id: req.params.id } })
    CacheService.del('clinics:*')
    res.json({ message: 'Departemen berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

// ==================== DOCTORS ====================
export const getDoctors = async (req: Request, res: Response) => {
  try {
    const { search, specialization, isActive, departmentId, clinicId, minimal } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const targetClinicId = clinicId ? String(clinicId) : isAdminView ? undefined : currentClinicId
    const isMinimal = minimal === 'true' || minimal === '1'

    const doctors = await prisma.doctor.findMany({
      where: {
        ...(targetClinicId
          ? {
              OR: [
                { departments: { some: { clinicId: targetClinicId } } },
                { user: { clinics: { some: { clinicId: targetClinicId } } } },
              ],
            }
          : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: String(search), mode: 'insensitive' } },
                { specialization: { contains: String(search), mode: 'insensitive' } },
                { licenseNumber: { contains: String(search), mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(specialization
          ? { specialization: { contains: String(specialization), mode: 'insensitive' } }
          : {}),
        ...(departmentId ? { departments: { some: { id: String(departmentId) } } } : {}),
        ...(isActive !== undefined ? { isActive: isActive === 'true' } : {}),
      },
      ...((isMinimal
        ? {
            select: {
              id: true,
              name: true,
              specialization: true,
              departments: { select: { id: true, name: true } },
            },
          }
        : {
            include: {
              departments: { include: { clinic: true } },
              user: {
                select: {
                  id: true,
                  username: true,
                  email: true,
                  clinics: { select: { clinicId: true } },
                },
              },
            },
          }) as any),
      orderBy: { name: 'asc' },
    })

    let result: any[] = doctors
    if (targetClinicId) {
      const todayStr = new Date().toISOString().slice(0, 10)
      const today = new Date(`${todayStr}T00:00:00.000Z`)

      const guestAssignment = await prisma.guestDoctorAssignment.findFirst({
        where: {
          clinicId: targetClinicId,
          status: { in: ['SCHEDULED', 'ACTIVE'] },
          date: today,
        },
        include: { guestDoctor: true },
      })

      if (guestAssignment) {
        const gd = guestAssignment.guestDoctor
        const guestDoctorRecord = await prisma.doctor.findUnique({
          where: { licenseNumber: gd.licenseNumber },
          select: { id: true },
        })

        const existingIdx = result.findIndex((d: any) => d.name === gd.name)
        const guestEntry = {
          id: guestDoctorRecord?.id ?? guestAssignment.id,
          name: `${gd.name} (Tamu)`,
          specialization: gd.specialization,
          departments: [],
          isGuest: true,
          guestDoctorId: gd.id,
          userId: guestAssignment.userId,
        }

        if (existingIdx >= 0) {
          result = [...result.slice(0, existingIdx), guestEntry, ...result.slice(existingIdx + 1)]
        } else {
          result = [...result, guestEntry]
        }
      }
    }

    res.json(result)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

const processDoctorPhoto = async (file: Express.Multer.File): Promise<string> => {
  const fileName = `doctor-${Date.now()}.webp`
  const uploadDir = path.join(process.cwd(), 'public/uploads/doctors')
  await fs.mkdir(uploadDir, { recursive: true })
  const filePath = path.join(uploadDir, fileName)

  await sharp(file.buffer)
    .resize(500, 500, { fit: 'cover' })
    .webp({ quality: 80 })
    .toFile(filePath)

  return `/uploads/doctors/${fileName}`
}

export const createDoctor = async (req: Request, res: Response) => {
  try {
    const {
      userId,
      licenseNumber,
      name,
      email,
      phone,
      specialization,
      departmentIds,
      clinicIds,
      bio,
      yearsOfExperience,
      isActive,
      queueCode,
    } = req.body

    let profilePicture = null
    if (req.file) {
      profilePicture = await processDoctorPhoto(req.file)
    }

    const deptIds = Array.isArray(departmentIds)
      ? departmentIds
      : departmentIds
      ? JSON.parse(departmentIds)
      : []
    const cIds = Array.isArray(clinicIds) ? clinicIds : clinicIds ? JSON.parse(clinicIds) : []

    const doctor = await prisma.doctor.create({
      data: {
        userId,
        licenseNumber,
        name,
        email,
        phone,
        specialization,
        bio,
        profilePicture,
        yearsOfExperience: yearsOfExperience ? Number(yearsOfExperience) : undefined,
        isActive: isActive === 'true' || isActive === true,
        queueCode,
        departments: {
          connect: deptIds.map((id: string) => ({ id })),
        },
      },
    })

    if (cIds.length > 0) {
      await prisma.userClinic.deleteMany({ where: { userId } })
      await prisma.userClinic.createMany({
        data: cIds.map((cid: string) => ({ userId, clinicId: cid })),
        skipDuplicates: true,
      })
    }

    // Pastikan akun user dokter tetap tidak lagi berstatus guest account
    if (userId) {
      await prisma.user.update({
        where: { id: userId },
        data: {
          isGuestAccount: false,
          guestExpiryDate: null,
          ...(email ? { email } : {}),
        },
      })
    }

    CacheService.invalidateUser(userId)
    res.status(201).json(doctor)
  } catch (e: any) {
    if (e.code === 'P2002') {
      return res.status(400).json({ message: 'Nomor SIP atau email dokter sudah terdaftar' })
    }
    res.status(500).json({ message: e.message })
  }
}

export const updateDoctor = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const {
      licenseNumber,
      name,
      email,
      phone,
      specialization,
      departmentIds,
      clinicIds,
      bio,
      yearsOfExperience,
      isActive,
      queueCode,
    } = req.body

    const updateData: any = {
      licenseNumber,
      name,
      email,
      phone,
      specialization,
      bio,
      yearsOfExperience: yearsOfExperience ? Number(yearsOfExperience) : undefined,
      isActive: isActive === 'true' || isActive === true,
      queueCode,
    }

    if (req.file) {
      updateData.profilePicture = await processDoctorPhoto(req.file)
    }

    const deptIds = Array.isArray(departmentIds)
      ? departmentIds
      : departmentIds
      ? JSON.parse(departmentIds)
      : []
    const cIds = Array.isArray(clinicIds) ? clinicIds : clinicIds ? JSON.parse(clinicIds) : []

    if (deptIds.length > 0 || Array.isArray(departmentIds)) {
      updateData.departments = {
        set: deptIds.map((id: string) => ({ id })),
      }
    }

    const doctor = await prisma.doctor.update({
      where: { id },
      data: updateData,
    })

    if (cIds.length > 0 || Array.isArray(clinicIds)) {
      await prisma.userClinic.deleteMany({ where: { userId: doctor.userId } })
      await prisma.userClinic.createMany({
        data: cIds.map((cid: string) => ({ userId: doctor.userId, clinicId: cid })),
        skipDuplicates: true,
      })
    }

    // Pastikan akun user dokter tetap tidak lagi berstatus guest account dan sinkronkan email jika diisi
    if (doctor.userId) {
      await prisma.user.update({
        where: { id: doctor.userId },
        data: {
          isGuestAccount: false,
          guestExpiryDate: null,
          ...(email ? { email } : {}),
        },
      })
    }

    CacheService.invalidateUser(doctor.userId)
    res.json(doctor)
  } catch (e: any) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteDoctor = async (req: Request, res: Response) => {
  try {
    const existing = await prisma.doctor.findUnique({
      where: { id: req.params.id },
      select: { userId: true },
    })
    await prisma.doctor.delete({ where: { id: req.params.id } })
    if (existing?.userId) CacheService.invalidateUser(existing.userId)
    res.json({ message: 'Dokter berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

// ==================== DOCTOR SCHEDULES ====================
export const getSchedules = async (req: Request, res: Response) => {
  try {
    const { doctorId, clinicId } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const targetClinicId = clinicId ? String(clinicId) : isAdminView ? undefined : currentClinicId

    const schedules = await prisma.doctorSchedule.findMany({
      where: {
        ...(targetClinicId ? { clinicId: targetClinicId } : {}),
        ...(doctorId ? { doctorId: String(doctorId) } : {}),
      },
      include: {
        doctor: { select: { name: true, specialization: true, profilePicture: true } },
        clinic: { select: { name: true, code: true } },
      },
      orderBy: { dayOfWeek: 'asc' },
    })
    res.json(schedules)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createSchedule = async (req: Request, res: Response) => {
  try {
    const schedule = await prisma.doctorSchedule.create({
      data: {
        ...req.body,
        clinicId: (req as any).clinicId,
      },
      include: { doctor: { select: { name: true, specialization: true } } },
    })
    res.status(201).json(schedule)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const updateSchedule = async (req: Request, res: Response) => {
  try {
    const schedule = await prisma.doctorSchedule.update({
      where: { id: req.params.id },
      data: {
        ...req.body,
        clinicId: (req as any).clinicId,
      },
      include: { doctor: { select: { name: true, specialization: true } } },
    })
    res.json(schedule)
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deleteSchedule = async (req: Request, res: Response) => {
  try {
    await prisma.doctorSchedule.delete({ where: { id: req.params.id } })
    res.json({ message: 'Jadwal berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

