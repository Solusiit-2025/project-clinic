import { Request, Response } from 'express'
import * as ExcelJS from 'exceljs'
import { getPaginationOptions } from '../../utils/pagination'
import { prisma } from '../../lib/prisma'
import { calculateAgeFromDob } from '../../utils/currency'

/**
 * Normalizes a patient record by dynamically computing `age` from `dateOfBirth`
 * when `dateOfBirth` is present, preventing stale age values over time.
 */
function enrichPatientWithAccurateAge<T extends { dateOfBirth?: Date | null; dateOfDeath?: Date | null; age?: number | null }>(
  patient: T
): T {
  if (!patient) return patient
  const computedAge = calculateAgeFromDob(patient.dateOfBirth, patient.dateOfDeath)
  if (computedAge !== null) {
    return { ...patient, age: computedAge }
  }
  return patient
}

// ==================== PATIENTS ====================
export const getPatientById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const currentUser = (req as any).user
    const isAdminView = (req as any).isAdminView
    const isDoctor = currentUser?.role === 'DOCTOR'
    const doctorProfileId = currentUser?.doctor?.id

    const patient = await prisma.patient.findUnique({
      where: { id },
    })

    if (!patient) return res.status(404).json({ message: 'Pasien tidak ditemukan' })

    if (isDoctor && !isAdminView) {
      if (!doctorProfileId) {
        return res.status(403).json({ message: 'Akses ditolak: Profil dokter tidak ditemukan' })
      }

      const hasAccess = await prisma.patient.findFirst({
        where: {
          id,
          OR: [
            { medicalRecords: { some: { doctorId: doctorProfileId } } },
            { queueNumbers: { some: { doctorId: doctorProfileId } } },
            { registrations: { some: { doctorId: doctorProfileId } } },
            { appointments: { some: { doctorId: doctorProfileId } } },
          ],
        },
      })

      if (!hasAccess) {
        return res
          .status(403)
          .json({ message: 'Akses ditolak: Anda tidak memiliki akses ke data pasien ini' })
      }
    }

    res.json(enrichPatientWithAccurateAge(patient))
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const getPatients = async (req: Request, res: Response) => {
  try {
    const { search, isActive, patientType } = req.query
    const currentUser = (req as any).user
    const currentClinicId = (req as any).clinicId
    const isAdminView =
      (req as any).isAdminView ||
      ['ADMIN', 'STAFF', 'RECEPTIONIST', 'FARMASI'].includes(currentUser?.role)

    const isDoctor = currentUser?.role === 'DOCTOR'
    const doctorProfileId = currentUser?.doctor?.id

    if (isDoctor && !isAdminView && !doctorProfileId) {
      return res.json([])
    }

    const page = req.query.page ? Number(req.query.page) : undefined
    const limit = req.query.limit ? Number(req.query.limit) : 10
    const skip = page ? (page - 1) * limit : undefined

    const where = {
      AND: [
        ...(!isAdminView
          ? [
              {
                OR: [
                  { registrations: { some: { clinicId: currentClinicId } } },
                  { medicalRecords: { some: { clinicId: currentClinicId } } },
                  { appointments: { some: { clinicId: currentClinicId } } },
                  { queueNumbers: { some: { clinicId: currentClinicId } } },
                ],
              },
            ]
          : []),
        ...(isDoctor && !isAdminView && doctorProfileId
          ? [
              {
                OR: [
                  { medicalRecords: { some: { doctorId: doctorProfileId } } },
                  { queueNumbers: { some: { doctorId: doctorProfileId } } },
                  { registrations: { some: { doctorId: doctorProfileId } } },
                  { appointments: { some: { doctorId: doctorProfileId } } },
                ],
              },
            ]
          : []),
        ...(isActive !== undefined ? [{ isActive: isActive === 'true' }] : []),
        ...(patientType ? [{ patientType: String(patientType) }] : []),
        ...(search
          ? [
              {
                OR: [
                  { name: { contains: String(search), mode: 'insensitive' as any } },
                  { medicalRecordNo: { contains: String(search), mode: 'insensitive' as any } },
                  { oldMedicalRecordNo: { contains: String(search), mode: 'insensitive' as any } },
                  { phone: { contains: String(search), mode: 'insensitive' as any } },
                  { identityNumber: { contains: String(search), mode: 'insensitive' as any } },
                  { address: { contains: String(search), mode: 'insensitive' as any } },
                  { familyHeadName: { contains: String(search), mode: 'insensitive' as any } },
                  { city: { contains: String(search), mode: 'insensitive' as any } },
                  { bpjsNumber: { contains: String(search), mode: 'insensitive' as any } },
                ],
              },
            ]
          : []),
      ],
    }

    const sort = req.query.sort as string
    let orderBy: any = { name: 'asc' }
    if (sort === 'recent') {
      orderBy = { updatedAt: 'desc' }
    } else if (sort === 'newest') {
      orderBy = { createdAt: 'desc' }
    }

    const includeClause = {
      corporatePartner: { select: { id: true, name: true } },
      medicalRecords: {
        orderBy: { recordDate: 'desc' as const },
        take: 1,
        select: { recordDate: true },
      },
      _count: { select: { labOrders: true } },
      labOrders: {
        orderBy: { orderDate: 'desc' as const },
        take: 20,
        select: {
          id: true,
          orderNo: true,
          orderDate: true,
          status: true,
          completedAt: true,
          results: { where: { isCritical: true }, select: { id: true } },
        },
      },
    }

    if (page) {
      const [total, patients] = await Promise.all([
        prisma.patient.count({ where }),
        prisma.patient.findMany({
          where,
          skip,
          take: limit,
          orderBy,
          include: includeClause,
        }),
      ])

      return res.json({
        data: patients.map(enrichPatientWithAccurateAge),
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      })
    }

    const patients = await prisma.patient.findMany({
      where,
      orderBy,
      include: includeClause,
    })

    res.json(patients.map(enrichPatientWithAccurateAge))
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const getNextMRNo = async (_req: Request, res: Response) => {
  try {
    const today = new Date()
    const prefix = `RM-${today.getFullYear()}${(today.getMonth() + 1)
      .toString()
      .padStart(2, '0')}${today.getDate().toString().padStart(2, '0')}`

    const latestPatient = await prisma.patient.findFirst({
      where: { medicalRecordNo: { startsWith: prefix } },
      orderBy: { medicalRecordNo: 'desc' },
    })

    let nextSeq = 1
    if (latestPatient && latestPatient.medicalRecordNo) {
      const parts = latestPatient.medicalRecordNo.split('-')
      if (parts.length === 3) {
        const lastSeq = parseInt(parts[2], 10)
        if (!isNaN(lastSeq)) {
          nextSeq = lastSeq + 1
        }
      }
    }

    const nextCode = `${prefix}-${nextSeq.toString().padStart(4, '0')}`
    res.json({ nextCode })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createPatient = async (req: Request, res: Response) => {
  try {
    const { dateOfBirth, dateOfDeath, corporatePartnerId, deathIcd10Id, ...rest } = req.body

    let dob: Date | null = null
    if (dateOfBirth && dateOfBirth !== '') {
      const parsedDate = new Date(dateOfBirth)
      if (!isNaN(parsedDate.getTime())) {
        dob = parsedDate
      }
    }
    let dod: Date | null = null
    if (dateOfDeath && dateOfDeath !== '') {
      const parsed = new Date(dateOfDeath)
      if (!isNaN(parsed.getTime())) {
        dod = parsed
      }
    }

    const {
      medicalRecordNo,
      name,
      email,
      phone,
      address,
      city,
      province,
      zipCode,
      gender,
      bloodType,
      identityType,
      identityNumber,
      emergencyContact,
      emergencyPhone,
      allergies,
      isActive,
      bpjsNumber,
      insuranceName,
      age,
      familyHeadName,
      oldMedicalRecordNo,
      patientType,
      deathCause,
      deathPlace,
      isDeceased,
    } = rest as any

    const computedAge = calculateAgeFromDob(dob, dod)
    const finalAge = computedAge !== null ? computedAge : age !== undefined ? Number(age) : undefined

    const dataPayload: any = {
      medicalRecordNo,
      name,
      email,
      phone,
      address,
      city,
      province,
      zipCode,
      gender,
      bloodType,
      identityType,
      identityNumber,
      emergencyContact,
      emergencyPhone,
      allergies,
      isActive,
      bpjsNumber,
      insuranceName,
      age: finalAge,
      familyHeadName,
      oldMedicalRecordNo,
      patientType,
      deathCause,
      deathPlace,
      isDeceased,
      dateOfBirth: dob,
      dateOfDeath: dod,
    }

    Object.keys(dataPayload).forEach((k) => {
      if (dataPayload[k] === undefined) delete dataPayload[k]
    })

    if (dataPayload.oldMedicalRecordNo === '') dataPayload.oldMedicalRecordNo = null
    if (dataPayload.deathCause === '') dataPayload.deathCause = null
    if (dataPayload.deathPlace === '') dataPayload.deathPlace = null
    if (corporatePartnerId && corporatePartnerId !== '') {
      dataPayload.corporatePartner = { connect: { id: corporatePartnerId } }
    }
    if (deathIcd10Id && deathIcd10Id !== '') {
      dataPayload.deathIcd10 = { connect: { id: deathIcd10Id } }
    }

    const patient = await prisma.patient.create({
      data: dataPayload,
    })
    res.status(201).json(enrichPatientWithAccurateAge(patient))
  } catch (e: any) {
    if (e.code === 'P2002') {
      return res
        .status(400)
        .json({ message: 'Nomor Rekam Medis atau nomor identitas sudah ada' })
    }
    res.status(500).json({ message: e.message })
  }
}

export const updatePatient = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { dateOfBirth, dateOfDeath, corporatePartnerId, deathIcd10Id, ...rest } = req.body

    let dob: Date | null = null
    if (dateOfBirth && dateOfBirth !== '') {
      const parsedDate = new Date(dateOfBirth)
      if (!isNaN(parsedDate.getTime())) {
        dob = parsedDate
      }
    }
    let dod: Date | null = null
    if (dateOfDeath && dateOfDeath !== '') {
      const parsed = new Date(dateOfDeath)
      if (!isNaN(parsed.getTime())) {
        dod = parsed
      }
    }

    const {
      medicalRecordNo,
      name,
      email,
      phone,
      address,
      city,
      province,
      zipCode,
      gender,
      bloodType,
      identityType,
      identityNumber,
      emergencyContact,
      emergencyPhone,
      allergies,
      isActive,
      bpjsNumber,
      insuranceName,
      age,
      familyHeadName,
      oldMedicalRecordNo,
      patientType,
      deathCause,
      deathPlace,
      isDeceased,
    } = rest as any

    const computedAge = calculateAgeFromDob(dob, dod)
    const finalAge = computedAge !== null ? computedAge : age !== undefined ? Number(age) : undefined

    const dataPayload: any = {
      medicalRecordNo,
      name,
      email,
      phone,
      address,
      city,
      province,
      zipCode,
      gender,
      bloodType,
      identityType,
      identityNumber,
      emergencyContact,
      emergencyPhone,
      allergies,
      isActive,
      bpjsNumber,
      insuranceName,
      age: finalAge,
      familyHeadName,
      oldMedicalRecordNo,
      patientType,
      deathCause,
      deathPlace,
      isDeceased,
      dateOfBirth: dob,
      dateOfDeath: dod,
    }

    Object.keys(dataPayload).forEach((k) => {
      if (dataPayload[k] === undefined) delete dataPayload[k]
    })

    if (dataPayload.oldMedicalRecordNo === '') dataPayload.oldMedicalRecordNo = null
    if (dataPayload.deathCause === '') dataPayload.deathCause = null
    if (dataPayload.deathPlace === '') dataPayload.deathPlace = null
    if (corporatePartnerId && corporatePartnerId !== '') {
      dataPayload.corporatePartner = { connect: { id: corporatePartnerId } }
    } else {
      dataPayload.corporatePartner = { disconnect: true }
    }
    if (deathIcd10Id && deathIcd10Id !== '') {
      dataPayload.deathIcd10 = { connect: { id: deathIcd10Id } }
    } else {
      dataPayload.deathIcd10 = { disconnect: true }
    }

    const patient = await prisma.patient.update({
      where: { id },
      data: dataPayload,
    })
    res.json(enrichPatientWithAccurateAge(patient))
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const deletePatient = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    await prisma.patient.delete({ where: { id } })
    res.json({ message: 'Data pasien berhasil dihapus' })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

function getCellValueAsString(value: any): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) {
      return value.richText.map((t: any) => t.text || '').join('')
    }
    if (value.result !== undefined && value.result !== null) {
      return getCellValueAsString(value.result)
    }
    if (value.text !== undefined) {
      return getCellValueAsString(value.text)
    }
  }
  return String(value)
}

export const importPatients = async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'File tidak ditemukan' })

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(req.file.buffer as any)

    let totalImported = 0
    let totalUpdated = 0
    const errors: string[] = []
    const currentYear = new Date().getFullYear()

    const patientsToProcess: any[] = []
    for (const worksheet of workbook.worksheets) {
      if (worksheet.rowCount === 0) continue

      let headerRowIndex = 1
      for (let rNum = 1; rNum <= 5; rNum++) {
        const row = worksheet.getRow(rNum)
        let matches = 0
        row.eachCell((cell) => {
          const val = getCellValueAsString(cell.value).toUpperCase().trim()
          if (
            val.includes('NAMA') ||
            val.includes('KELAMIN') ||
            val.includes('REGISTER') ||
            val.includes('REGISTRASI') ||
            val.includes('USIA') ||
            val.includes('ALAMAT')
          ) {
            matches++
          }
        })
        if (matches >= 2) {
          headerRowIndex = rNum
          break
        }
      }

      const headers: string[] = []
      const headerRow = worksheet.getRow(headerRowIndex)
      headerRow.eachCell((cell, colNumber) => {
        headers[colNumber] = getCellValueAsString(cell.value).trim()
      })

      const rowCount = worksheet.rowCount
      for (let i = headerRowIndex + 1; i <= rowCount; i++) {
        const row = worksheet.getRow(i)
        const rowData: any = {}
        row.eachCell((cell, colNumber) => {
          const header = headers[colNumber]
          if (header) {
            rowData[header] = getCellValueAsString(cell.value).trim()
          }
        })

        const oldNo =
          rowData['NO REGISTERSI'] ||
          rowData['No Registersi'] ||
          rowData['NO REGISTRASI'] ||
          rowData['No Registrasi'] ||
          rowData['NO_REGISTRASI']
        const name = rowData['NAMA PASIEN'] || rowData['Nama Pasien'] || rowData['NAMA']
        const genderRaw =
          rowData['JENIS KELAMIN'] ||
          rowData['Jenis Kelamin'] ||
          rowData['JENIS KELA'] ||
          rowData['JK']
        const age = rowData['USIA'] || rowData['Usia'] || rowData['Umur']
        const dobRaw =
          rowData['TANGGAL LAHIR'] ||
          rowData['Tanggal Lahir'] ||
          rowData['DOB'] ||
          rowData['TGL LAHIR']
        const headOfFamily = rowData['Nama KK'] || rowData['Kepala Keluarga']
        const address = rowData['ALAMAT'] || rowData['Alamat']
        const phone =
          rowData['NO TELP'] ||
          rowData['No Telp'] ||
          rowData['PHONE'] ||
          rowData['HP'] ||
          rowData['Telepon'] ||
          rowData['no Telp']

        if (!name) continue

        let gender = 'MALE'
        const gStr = String(genderRaw || '')
          .toUpperCase()
          .trim()
        if (
          gStr === 'P' ||
          gStr === 'PR' ||
          gStr.includes('PEREMPUAN') ||
          gStr.includes('WANITA') ||
          gStr.includes('FEMALE')
        ) {
          gender = 'FEMALE'
        } else if (
          gStr === 'L' ||
          gStr === 'LK' ||
          gStr.includes('LAKI') ||
          gStr.includes('PRIA') ||
          gStr.includes('MALE')
        ) {
          gender = 'MALE'
        }

        let parsedAge: number | null = null
        if (age) {
          const digits = String(age).replace(/\D/g, '')
          if (digits) {
            parsedAge = Number(digits)
          }
        }

        if (parsedAge !== null && (parsedAge <= 0 || parsedAge > 120)) {
          parsedAge = null
        }

        let dob: Date | null = null
        if (dobRaw) {
          const parsedDob = new Date(dobRaw)
          if (!isNaN(parsedDob.getTime())) {
            dob = parsedDob
          }
        }
        if (!dob && parsedAge !== null && !isNaN(parsedAge)) {
          const birthYear = currentYear - Math.floor(parsedAge)
          dob = new Date(birthYear, 0, 1)
        }

        const accurateAge = calculateAgeFromDob(dob) ?? parsedAge

        patientsToProcess.push({
          name: String(name),
          gender,
          age: accurateAge !== null && !isNaN(accurateAge) ? accurateAge : null,
          dateOfBirth: dob,
          address: address ? String(address) : null,
          familyHeadName: headOfFamily ? String(headOfFamily) : null,
          phone: phone ? String(phone) : '-',
          oldMedicalRecordNo: oldNo ? String(oldNo) : null,
        })
      }
    }

    const uniquePatients: any[] = []
    const seenOldRms = new Set<string>()
    for (const p of patientsToProcess) {
      if (p.oldMedicalRecordNo && p.oldMedicalRecordNo !== '-' && p.oldMedicalRecordNo.trim() !== '') {
        const normalized = p.oldMedicalRecordNo.toUpperCase().trim()
        if (seenOldRms.has(normalized)) {
          continue
        }
        seenOldRms.add(normalized)
      }
      uniquePatients.push(p)
    }

    const BATCH_SIZE = 500
    const prefix = `RM-${currentYear}`

    const existingPatients = await prisma.patient.findMany({
      where: {
        medicalRecordNo: {
          startsWith: prefix,
        },
      },
      select: {
        medicalRecordNo: true,
      },
    })

    let currentSequence = 0
    for (const p of existingPatients) {
      if (p.medicalRecordNo) {
        const parts = p.medicalRecordNo.split('-')
        const numPart = parts[parts.length - 1]
        const parsedNum = parseInt(numPart, 10)
        if (!isNaN(parsedNum) && parsedNum > currentSequence) {
          currentSequence = parsedNum
        }
      }
    }

    for (let i = 0; i < uniquePatients.length; i += BATCH_SIZE) {
      const chunk = uniquePatients.slice(i, i + BATCH_SIZE)

      const chunkWithMr = chunk.map((data) => {
        const mrNo = `${prefix}-${(++currentSequence).toString().padStart(6, '0')}`
        return {
          ...data,
          generatedMrNo: mrNo,
        }
      })

      await Promise.all(
        chunkWithMr.map(async (item) => {
          try {
            const { generatedMrNo, ...data } = item
            const existing = await prisma.patient.findFirst({
              where: {
                OR: [
                  ...(data.oldMedicalRecordNo
                    ? [{ oldMedicalRecordNo: data.oldMedicalRecordNo }]
                    : []),
                  {
                    name: data.name,
                    address: data.address
                      ? { contains: data.address.substring(0, 10) }
                      : undefined,
                  },
                ].filter(Boolean) as any,
              },
            })

            const patientType = (req.query.patientType as string) || 'Poli Umum'

            if (existing) {
              await (prisma.patient as any).update({
                where: { id: existing.id },
                data: {
                  address: data.address,
                  familyHeadName: data.familyHeadName,
                  age: data.age,
                  gender: data.gender,
                  dateOfBirth: data.dateOfBirth,
                  phone: data.phone,
                  patientType,
                },
              })
              totalUpdated++
            } else {
              await prisma.patient.create({
                data: {
                  ...data,
                  medicalRecordNo: generatedMrNo,
                  patientType,
                },
              })
              totalImported++
            }
          } catch (err: any) {
            errors.push(`Gagal memproses ${item.name}: ${err.message}`)
          }
        })
      )
    }

    res.json({
      message: 'Proses import selesai',
      summary: { totalImported, totalUpdated, totalErrors: errors.length },
      errors: errors.slice(0, 10),
    })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

// ==================== ICD-10 ====================
export const getIcd10 = async (req: Request, res: Response) => {
  try {
    const { search } = req.query
    const { skip, page, limit } = getPaginationOptions(req.query)

    const where: any = search
      ? {
          OR: [
            { code: { contains: String(search), mode: 'insensitive' } },
            { nameEn: { contains: String(search), mode: 'insensitive' } },
            { nameId: { contains: String(search), mode: 'insensitive' } },
            { description: { contains: String(search), mode: 'insensitive' } },
          ],
        }
      : {}

    const [total, data] = await Promise.all([
      prisma.icd10.count({ where }),
      prisma.icd10.findMany({
        where,
        orderBy: { code: 'asc' },
        skip: skip || 0,
        take: limit || 50,
      }),
    ])

    res.json({
      data,
      meta: {
        total,
        page: page || 1,
        limit: limit || 50,
        totalPages: Math.ceil(total / (limit || 50)),
      },
    })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const createIcd10 = async (req: Request, res: Response) => {
  try {
    const { code, nameEn, nameId, description, version, isActive } = req.body
    const normalizedCode = String(code || '').trim().toUpperCase()
    if (!normalizedCode) {
      return res.status(400).json({ message: 'Kode ICD-10 wajib diisi' })
    }
    if (!String(nameEn || '').trim() && !String(nameId || '').trim()) {
      return res.status(400).json({ message: 'Minimal salah satu nama (Inggris atau Indonesia) wajib diisi' })
    }

    const exists = await prisma.icd10.findUnique({ where: { code: normalizedCode } })
    if (exists) {
      return res.status(400).json({ message: `Kode ICD-10 "${normalizedCode}" sudah terdaftar` })
    }

    const created = await prisma.icd10.create({
      data: {
        code: normalizedCode,
        nameEn: String(nameEn || nameId || '').trim(),
        nameId: String(nameId || nameEn || '').trim(),
        description: description ? String(description).trim() : null,
        version: version ? String(version).trim() : 'ICD10_2010',
        isActive: typeof isActive === 'boolean' ? isActive : true,
      },
    })

    res.status(201).json({ message: 'Data ICD-10 berhasil ditambahkan', data: created })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const updateIcd10 = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { code, nameEn, nameId, description, version, isActive } = req.body

    const existing = await prisma.icd10.findUnique({ where: { id } })
    if (!existing) {
      return res.status(404).json({ message: 'Data ICD-10 tidak ditemukan' })
    }

    const normalizedCode = code !== undefined ? String(code).trim().toUpperCase() : existing.code
    if (!normalizedCode) {
      return res.status(400).json({ message: 'Kode ICD-10 tidak boleh kosong' })
    }
    if (normalizedCode !== existing.code) {
      const dup = await prisma.icd10.findUnique({ where: { code: normalizedCode } })
      if (dup) {
        return res.status(400).json({ message: `Kode ICD-10 "${normalizedCode}" sudah digunakan` })
      }
    }

    const updated = await prisma.icd10.update({
      where: { id },
      data: {
        code: normalizedCode,
        nameEn: nameEn !== undefined ? String(nameEn).trim() : existing.nameEn,
        nameId: nameId !== undefined ? String(nameId).trim() : existing.nameId,
        description: description !== undefined ? (String(description).trim() || null) : existing.description,
        version: version !== undefined ? (String(version).trim() || existing.version) : existing.version,
        isActive: typeof isActive === 'boolean' ? isActive : existing.isActive,
      },
    })

    res.json({ message: 'Data ICD-10 berhasil diperbarui', data: updated })
  } catch (e) {
    res.status(500).json({ message: (e as Error).message })
  }
}

export const importIcd10 = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'File tidak ditemukan' })
    }

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(req.file.buffer as any)
    const worksheet = workbook.getWorksheet(1)

    if (!worksheet) {
      return res.status(400).json({ message: 'Sheet tidak ditemukan' })
    }

    const rows: any[] = []
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return

      const code = row.getCell(1).text?.trim()
      const display = row.getCell(2).text?.trim()
      const version = row.getCell(3).text?.trim()

      if (code && display) {
        rows.push({
          code,
          nameEn: display,
          nameId: display,
          version: version || 'ICD10_2010',
        })
      }
    })

    if (rows.length === 0) return res.status(400).json({ message: 'Tidak ada data valid di excel' })

    let created = 0
    let updated = 0

    const chunkSize = 20
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize)
      await Promise.all(
        chunk.map(async (item) => {
          try {
            const existing = await prisma.icd10.findUnique({ where: { code: item.code } })
            if (existing) {
              await prisma.icd10.update({
                where: { id: existing.id },
                data: {
                  nameEn: item.nameEn,
                  nameId: item.nameId,
                  version: item.version,
                  updatedAt: new Date(),
                },
              })
              updated++
            } else {
              await prisma.icd10.create({ data: item })
              created++
            }
          } catch (dbErr: any) {
            console.error(`[ImportICD10] Error processing item ${item.code}:`, dbErr.message)
          }
        })
      )
    }

    res.json({
      message: 'Import ICD-10 berhasil',
      created,
      updated,
      total: rows.length,
    })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

// ==================== PATIENT MERGE & HISTORY ====================
export const mergePreview = async (req: Request, res: Response) => {
  try {
    const { sourceId, targetId } = req.query
    if (!sourceId || !targetId) {
      return res.status(400).json({ message: 'sourceId dan targetId wajib diisi' })
    }
    if (sourceId === targetId) {
      return res.status(400).json({ message: 'Tidak dapat menggabungkan pasien yang sama' })
    }

    const source = await prisma.patient.findUnique({ where: { id: String(sourceId) } })
    const target = await prisma.patient.findUnique({ where: { id: String(targetId) } })

    if (!source || !target) return res.status(404).json({ message: 'Pasien tidak ditemukan' })

    const [
      registrations,
      queueNumbers,
      medicalRecords,
      invoices,
      prescriptions,
      labOrders,
      paidInvoices,
    ] = await Promise.all([
      prisma.registration.count({ where: { patientId: String(sourceId) } }),
      prisma.queueNumber.count({ where: { patientId: String(sourceId) } }),
      prisma.medicalRecord.count({ where: { patientId: String(sourceId) } }),
      prisma.invoice.count({ where: { patientId: String(sourceId) } }),
      prisma.prescription.count({ where: { patientId: String(sourceId) } }),
      prisma.labOrder.count({ where: { patientId: String(sourceId) } }),
      prisma.invoice.count({ where: { patientId: String(sourceId), status: 'paid' } }),
    ])

    res.json({
      sourceName: source.name,
      targetName: target.name,
      counts: {
        registrations,
        queueNumbers,
        medicalRecords,
        invoices,
        prescriptions,
        labOrders,
      },
      paidInvoices,
    })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const mergePatients = async (req: Request, res: Response) => {
  try {
    const { sourceId, targetId } = req.body

    const user = (req as any).user
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user?.role)) {
      return res.status(403).json({ message: 'Hanya Admin yang dapat menggabungkan data pasien' })
    }

    if (!sourceId || !targetId) {
      return res.status(400).json({ message: 'sourceId dan targetId wajib diisi' })
    }
    if (sourceId === targetId) {
      return res.status(400).json({ message: 'Tidak dapat menggabungkan pasien yang sama' })
    }

    await prisma.$transaction(async (tx) => {
      const source = await tx.patient.findUnique({ where: { id: sourceId } })
      const target = await tx.patient.findUnique({ where: { id: targetId } })

      if (!source || !target) throw new Error('Pasien tidak ditemukan')

      await tx.registration.updateMany({ where: { patientId: sourceId }, data: { patientId: targetId } })
      await tx.queueNumber.updateMany({ where: { patientId: sourceId }, data: { patientId: targetId } })
      await tx.medicalRecord.updateMany({
        where: { patientId: sourceId },
        data: { patientId: targetId },
      })
      await tx.invoice.updateMany({ where: { patientId: sourceId }, data: { patientId: targetId } })
      await tx.prescription.updateMany({
        where: { patientId: sourceId },
        data: { patientId: targetId },
      })
      await tx.labOrder.updateMany({ where: { patientId: sourceId }, data: { patientId: targetId } })

      try {
        await (tx as any).radiologyOrder.updateMany({
          where: { patientId: sourceId },
          data: { patientId: targetId },
        })
      } catch (_e) {}
      try {
        await (tx as any).appointment.updateMany({
          where: { patientId: sourceId },
          data: { patientId: targetId },
        })
      } catch (_e) {}
      try {
        await (tx as any).treatmentPlan.updateMany({
          where: { patientId: sourceId },
          data: { patientId: targetId },
        })
      } catch (_e) {}
      try {
        await (tx as any).birthRecord.updateMany({
          where: { patientId: sourceId },
          data: { patientId: targetId },
        })
      } catch (_e) {}

      if (!target.oldMedicalRecordNo) {
        await tx.patient.update({
          where: { id: targetId },
          data: { oldMedicalRecordNo: source.medicalRecordNo },
        })
      }

      await tx.patient.update({
        where: { id: sourceId },
        data: {
          isActive: false,
          name: `[MERGED] ${source.name} → ${target.name}`,
        },
      })
    })

    res.json({ message: 'Pasien berhasil digabungkan' })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

export const getPatientHistory = async (req: Request, res: Response) => {
  try {
    const { id } = req.params

    const patient = await prisma.patient.findUnique({ where: { id } })
    if (!patient) return res.status(404).json({ message: 'Pasien tidak ditemukan' })

    const [registrations, medicalRecords, invoices, prescriptions, labOrders] = await Promise.all([
      prisma.registration.findMany({
        where: { patientId: id },
        orderBy: { registrationDate: 'desc' },
        include: {
          doctor: { select: { name: true } },
          clinic: { select: { name: true } },
          department: { select: { name: true } },
        },
      }),
      prisma.medicalRecord.findMany({
        where: { patientId: id },
        orderBy: { recordDate: 'desc' },
        include: {
          doctor: { select: { name: true } },
          guestDoctor: { select: { name: true } },
          clinic: { select: { name: true } },
          icd10: { select: { code: true, nameId: true, nameEn: true } },
          services: { include: { service: { select: { serviceName: true } } } },
        },
      }),
      prisma.invoice.findMany({
        where: { patientId: id },
        orderBy: { invoiceDate: 'desc' },
        include: {
          clinic: { select: { name: true } },
          items: { select: { description: true, quantity: true, subtotal: true } },
        },
      }),
      prisma.prescription.findMany({
        where: { patientId: id },
        orderBy: { createdAt: 'desc' },
        include: {
          doctor: { select: { name: true } },
          items: { include: { medicine: { select: { medicineName: true } } } },
        },
      }),
      prisma.labOrder.findMany({
        where: { patientId: id },
        orderBy: { orderDate: 'desc' },
        include: {
          doctor: { select: { name: true } },
          results: { include: { testMaster: true } },
          attachments: true,
        },
      }),
    ])

    const enrichedPatient = enrichPatientWithAccurateAge(patient)

    res.json({
      patient: {
        id: enrichedPatient.id,
        name: enrichedPatient.name,
        medicalRecordNo: enrichedPatient.medicalRecordNo,
        allergies: enrichedPatient.allergies,
        age: enrichedPatient.age,
      },
      registrations,
      medicalRecords,
      invoices,
      prescriptions,
      labOrders,
    })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

