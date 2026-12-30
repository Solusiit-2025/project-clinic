import { Request, Response } from 'express'
import { prisma } from '../lib/prisma'
import { getPaginationOptions, PaginatedResult } from '../utils/pagination'
import { parseLocalDate } from '../utils/date'
import { assertSufficientCashBalance, InsufficientBalanceError } from '../utils/cashBalanceGuard'

/**
 * Get Doctor Commission / Fee Report
 * Unified report from automated invoice splitting and manual entries
 */
export const getDoctorFeeReport = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, doctorId, clinicId, page: pageParam, status } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const dateWhere: any = {}
    if (startDate) {
      dateWhere.gte = parseLocalDate(String(startDate))
    }
    if (endDate) {
      dateWhere.lte = parseLocalDate(String(endDate), true)
    }

    const where: any = {
      ...(doctorId ? { doctorId: String(doctorId) } : {}),
      ...(status ? { status: String(status) } : {}),
      ...(clinicId ? { clinicId: String(clinicId) } : (!isAdminView ? { clinicId: currentClinicId } : {})),
      ...(Object.keys(dateWhere).length > 0 ? { date: dateWhere } : {})
    }

    const [total, results] = await Promise.all([
      (prisma as any).doctorCommission.count({ where }),
      (prisma as any).doctorCommission.findMany({
        where,
        include: {
          doctor: { select: { name: true } },
          invoice: { 
            include: { 
              patient: { select: { name: true, medicalRecordNo: true } }
            } 
          }
        },
        orderBy: { date: 'desc' },
        skip: pageParam ? skip : undefined,
        take: pageParam ? take : undefined,
      })
    ])

    const reportData = results.map((item: any) => ({
      id: item.id,
      date: item.date,
      invoiceNo: item.invoice?.invoiceNo || 'MANUAL',
      invoiceDate: item.invoice?.invoiceDate,
      patientName: item.invoice?.patient?.name || 'N/A',
      patientMRN: item.invoice?.patient?.medicalRecordNo || 'N/A',
      doctorName: item.doctor.name,
      serviceName: item.description,
      totalPrice: item.type === 'INVOICE' ? (item.amount > 0 ? 'See Invoice' : 0) : '-', 
      doctorFee: item.amount,
      type: item.type,
      status: item.status,
      paidAt: item.paidAt
    }))

    if (pageParam) {
      const result: PaginatedResult<any> = {
        data: reportData,
        meta: { total, page, limit, totalPages: Math.ceil(total / limit) }
      }
      return res.json(result)
    }

    res.json(reportData)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

/**
 * Create Manual Commission (e.g. Uang Duduk)
 * Also creates a Journal Entry
 */
export const createManualCommission = async (req: Request, res: Response) => {
  try {
    const { doctorId, amount, description, date } = req.body
    const clinicId = (req as any).clinicId

    if (!doctorId || !amount) {
      return res.status(400).json({ message: 'Dokter dan Nominal wajib diisi' })
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Create Commission Record
      const commission = await (tx as any).doctorCommission.create({
        data: {
          doctorId,
          clinicId,
          amount: parseFloat(amount),
          description,
          date: date ? parseLocalDate(String(date)) : new Date(),
          type: 'MANUAL',
          status: 'unpaid'
        },
        include: { doctor: true }
      })

      // 2. Create Journal Entry (Manual Adjustment)
      const sysAccountKeys = ['DOCTOR_FEE_PAYABLE', 'DOCTOR_FEE_EXPENSE']
      const sysAccounts = await tx.systemAccount.findMany({
        where: { key: { in: sysAccountKeys }, OR: [{ clinicId }, { clinicId: null }] },
        include: { coa: true }
      })

      const getSysAcc = (key: string) => sysAccounts.find(a => a.key === key)
      
      const payableAcc = getSysAcc('DOCTOR_FEE_PAYABLE')?.coa || await tx.chartOfAccount.findFirst({ where: { code: '2-1102' } })
      const expenseAcc = getSysAcc('DOCTOR_FEE_EXPENSE')?.coa || await tx.chartOfAccount.findFirst({ where: { code: '6-1102' } })

      if (!payableAcc || !expenseAcc) {
        throw new Error('Konfigurasi Akun Sistem (Hutang/Beban Jasa Medik) belum lengkap.')
      }

      await tx.journalEntry.create({
        data: {
          date: commission.date,
          description: `Penyesuaian Jasa Medik Manual: ${description} - ${commission.doctor.name}`,
          referenceNo: `ADJ-${commission.id.slice(0,8).toUpperCase()}`,
          entryType: 'SYSTEM',
          clinicId,
          details: {
            create: [
              { coaId: expenseAcc.id, debit: commission.amount, credit: 0, description: `Beban Jasa Manual: ${description}` },
              { coaId: payableAcc.id, debit: 0, credit: commission.amount, description: `Hutang Jasa Manual: ${commission.doctor.name}` }
            ]
          }
        }
      })

      return commission
    })

    res.status(201).json(result)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

/**
 * Pay Commissions (Settlement)
 * Mark as paid and create Journal Entry
 */
export const payCommissions = async (req: Request, res: Response) => {
  try {
    const { commissionIds, coaId, date, notes } = req.body
    const clinicId = (req as any).clinicId

    if (!commissionIds || !commissionIds.length || !coaId) {
      return res.status(400).json({ message: 'Data komisi dan Akun Pembayaran wajib diisi' })
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Fetch Commissions
      const commissions = await (tx as any).doctorCommission.findMany({
        where: { id: { in: commissionIds }, status: 'unpaid' },
        include: { doctor: true }
      })

      if (commissions.length === 0) throw new Error('Tidak ada komisi yang valid untuk dibayar.')

      const totalAmount = commissions.reduce((sum: number, c: any) => sum + c.amount, 0)
      const doctorName = commissions[0].doctor.name
      const displayDesc = commissions.length === 1 ? commissions[0].description : `${commissions.length} Layanan`

      // 2. Mark as Paid
      await (tx as any).doctorCommission.updateMany({
        where: { id: { in: commissionIds } },
        data: { status: 'paid', paidAt: date ? parseLocalDate(String(date)) : new Date() }
      })

      // 3. Create Journal Entry
      const payableSys = await tx.systemAccount.findFirst({
        where: { key: 'DOCTOR_FEE_PAYABLE', OR: [{ clinicId }, { clinicId: null }] },
        include: { coa: true }
      })
      const payableAcc = payableSys?.coa || await tx.chartOfAccount.findFirst({ where: { code: '2-1102' } })
      
      if (!payableAcc) throw new Error('Akun Hutang Jasa Medik tidak ditemukan.')

      // Validasi saldo Kas/Bank mencukupi sebelum pembayaran jasa medik
      await assertSufficientCashBalance(tx, coaId, totalAmount, clinicId, { forceCheck: true })

      const dateRef = (date ? String(date) : new Date().toISOString().slice(0, 10)).replace(/-/g, '')
      const uniqueSuffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`

      await tx.journalEntry.create({
        data: {
          date: date ? parseLocalDate(String(date)) : new Date(),
          description: `Pembayaran Jasa Medik: ${doctorName} (${displayDesc})`,
          referenceNo: `PAY-${dateRef}-${uniqueSuffix}`,
          entryType: 'SYSTEM',
          clinicId,
          details: {
            create: [
              { coaId: payableAcc.id, debit: totalAmount, credit: 0, description: `Pelunasan Jasa Medik: ${doctorName}` },
              { coaId: coaId, debit: 0, credit: totalAmount, description: `Pembayaran via Kas/Bank - ${notes || ''}` }
            ]
          }
        }
      })

      return { totalAmount, count: commissions.length }
    })

    res.json({ message: 'Pembayaran jasa medik berhasil diproses', data: result })
  } catch (e: any) {
    res.status(e instanceof InsufficientBalanceError ? 400 : 500).json({ message: e.message })
  }
}

/**
 * Update Doctor Commission / Fee
 */
export const updateDoctorCommission = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const { doctorId, amount, description, date } = req.body
    const clinicId = (req as any).clinicId

    const commission = await (prisma as any).doctorCommission.findUnique({
      where: { id },
      include: { doctor: true }
    })

    if (!commission) {
      return res.status(404).json({ message: 'Komisi dokter tidak ditemukan' })
    }

    if (commission.status === 'paid') {
      return res.status(400).json({ message: 'Komisi yang sudah dibayar tidak dapat diubah' })
    }

    const updatedAmount = amount !== undefined ? parseFloat(amount) : commission.amount
    const updatedDesc = description !== undefined ? description : commission.description
    const updatedDate = date ? parseLocalDate(String(date)) : commission.date
    const updatedDoctorId = doctorId || commission.doctorId

    const result = await prisma.$transaction(async (tx) => {
      // 1. Update Commission Record
      const updated = await (tx as any).doctorCommission.update({
        where: { id },
        data: {
          doctorId: updatedDoctorId,
          amount: updatedAmount,
          description: updatedDesc,
          date: updatedDate
        },
        include: { doctor: true }
      })

      // 2. If MANUAL, also update the Journal Entry
      if (commission.type === 'MANUAL') {
        const refNo = `ADJ-${commission.id.slice(0, 8).toUpperCase()}`
        const journal = await tx.journalEntry.findFirst({
          where: { referenceNo: refNo, clinicId }
        })

        if (journal) {
          const sysAccountKeys = ['DOCTOR_FEE_PAYABLE', 'DOCTOR_FEE_EXPENSE']
          const sysAccounts = await tx.systemAccount.findMany({
            where: { key: { in: sysAccountKeys }, OR: [{ clinicId }, { clinicId: null }] },
            include: { coa: true }
          })

          const getSysAcc = (key: string) => sysAccounts.find(a => a.key === key)
          const payableAcc = getSysAcc('DOCTOR_FEE_PAYABLE')?.coa || await tx.chartOfAccount.findFirst({ where: { code: '2-1102' } })
          const expenseAcc = getSysAcc('DOCTOR_FEE_EXPENSE')?.coa || await tx.chartOfAccount.findFirst({ where: { code: '6-1102' } })

          if (payableAcc && expenseAcc) {
            await tx.journalDetail.deleteMany({
              where: { journalEntryId: journal.id }
            })

            await tx.journalEntry.update({
              where: { id: journal.id },
              data: {
                date: updatedDate,
                description: `Penyesuaian Jasa Medik Manual: ${updatedDesc} - ${updated.doctor.name}`,
                details: {
                  create: [
                    { coaId: expenseAcc.id, debit: updatedAmount, credit: 0, description: `Beban Jasa Manual: ${updatedDesc}` },
                    { coaId: payableAcc.id, debit: 0, credit: updatedAmount, description: `Hutang Jasa Manual: ${updated.doctor.name}` }
                  ]
                }
              }
            })
          }
        }
      }

      return updated
    })

    res.json({ message: 'Komisi dokter berhasil diperbarui', data: result })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

/**
 * Delete Doctor Commission / Fee
 */
export const deleteDoctorCommission = async (req: Request, res: Response) => {
  try {
    const { id } = req.params
    const clinicId = (req as any).clinicId

    const commission = await (prisma as any).doctorCommission.findUnique({
      where: { id }
    })

    if (!commission) {
      return res.status(404).json({ message: 'Komisi dokter tidak ditemukan' })
    }

    if (commission.status === 'paid') {
      return res.status(400).json({ message: 'Komisi yang sudah dibayar tidak dapat dihapus' })
    }

    await prisma.$transaction(async (tx) => {
      // 1. If MANUAL, also delete the Journal Entry
      if (commission.type === 'MANUAL') {
        const refNo = `ADJ-${commission.id.slice(0, 8).toUpperCase()}`
        const journal = await tx.journalEntry.findFirst({
          where: { referenceNo: refNo, clinicId }
        })

        if (journal) {
          await tx.journalDetail.deleteMany({
            where: { journalEntryId: journal.id }
          })
          await tx.journalEntry.delete({
            where: { id: journal.id }
          })
        }
      }

      // 2. Delete the commission
      await (tx as any).doctorCommission.delete({
        where: { id }
      })
    })

    res.json({ message: 'Komisi dokter berhasil dihapus' })
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

/**
 * Get Patient Diagnosis Report
 */
export const getDiagnosisReport = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, clinicId, page: pageParam, search } = req.query
    const currentClinicId = (req as any).clinicId
    const isAdminView = (req as any).isAdminView

    const { skip, take, page, limit } = getPaginationOptions(req.query)

    const dateWhere: any = {}
    if (startDate) {
      dateWhere.gte = parseLocalDate(String(startDate))
    }
    if (endDate) {
      dateWhere.lte = parseLocalDate(String(endDate), true)
    }

    const finalClinicId = isAdminView 
      ? (clinicId ? String(clinicId) : undefined)
      : (currentClinicId || (clinicId ? String(clinicId) : undefined))

    const andConditions: any[] = [
      {
        OR: [
          { diagnosis: { not: null } },
          { icd10Id: { not: null } },
          { secondaryIcd10s: { some: {} } }
        ]
      }
    ]

    if (search) {
      const q = String(search).trim()
      if (q) {
        andConditions.push({
          OR: [
            { patient: { name: { contains: q, mode: 'insensitive' } } },
            { patient: { medicalRecordNo: { contains: q, mode: 'insensitive' } } },
            { diagnosis: { contains: q, mode: 'insensitive' } },
            { icd10: { code: { contains: q, mode: 'insensitive' } } },
            { icd10: { nameId: { contains: q, mode: 'insensitive' } } },
            { secondaryIcd10s: { some: { code: { contains: q, mode: 'insensitive' } } } },
            { secondaryIcd10s: { some: { nameId: { contains: q, mode: 'insensitive' } } } }
          ]
        })
      }
    }

    const where: any = {
      ...(finalClinicId ? { clinicId: finalClinicId } : {}),
      ...(Object.keys(dateWhere).length > 0 ? { recordDate: dateWhere } : {}),
      AND: andConditions
    }

    const [total, results, clinicInfo] = await Promise.all([
      prisma.medicalRecord.count({ where }),
      prisma.medicalRecord.findMany({
        where,
        include: {
          patient: { select: { name: true, medicalRecordNo: true, gender: true, dateOfBirth: true } },
          doctor: { select: { name: true } },
          icd10: { select: { code: true, nameId: true } },
          secondaryIcd10s: { select: { code: true, nameId: true } }
        },
        orderBy: { recordDate: 'desc' },
        skip: pageParam ? skip : undefined,
        take: pageParam ? take : undefined,
      }),
      finalClinicId
        ? prisma.clinic.findUnique({ where: { id: finalClinicId }, select: { name: true, code: true } })
        : Promise.resolve(null)
    ])

    const reportData = results.map((item: any) => {
      const primaryCode = item.icd10?.code ? [item.icd10.code] : []
      const secondaryCodes = (item.secondaryIcd10s || []).map((s: any) => s.code)
      const allCodes = [...primaryCode, ...secondaryCodes].join(', ') || null

      const primaryName = item.icd10?.nameId ? [item.icd10.nameId] : []
      const secondaryNames = (item.secondaryIcd10s || []).map((s: any) => s.nameId)
      const allNames = [...primaryName, ...secondaryNames].join('; ') || null

      const normGender = normalizeGenderToLP(item.patient?.gender)
      const refDate = new Date(item.recordDate)
      const patientAge = item.patient?.dateOfBirth
        ? Math.max(0, Math.floor((refDate.getTime() - new Date(item.patient.dateOfBirth).getTime()) / 31557600000))
        : null

      return {
        id: item.id,
        recordNo: item.recordNo,
        recordDate: item.recordDate,
        patientName: item.patient?.name || 'N/A',
        patientMRN: item.patient?.medicalRecordNo || 'N/A',
        patientGender: normGender || item.patient?.gender || '-',
        patientAge,
        doctorName: item.doctor?.name || '-',
        diagnosis: item.diagnosis || '-',
        icd10Code: allCodes,
        icd10Name: allNames,
        clinicName: clinicInfo?.name || 'Semua Cabang',
      }
    })

    if (pageParam) {
      const result: PaginatedResult<any> = {
        data: reportData,
        meta: { total, page, limit, totalPages: Math.ceil(total / limit) }
      }
      return res.json(result)
    }

    res.json(reportData)
  } catch (e: any) {
    res.status(500).json({ message: e.message })
  }
}

/**
 * Helper: Normalisasi berbagai format gender di database menjadi 'L' | 'P' | null
 */
function normalizeGenderToLP(raw?: string | null): 'L' | 'P' | null {
  if (!raw) return null
  const g = String(raw).trim().toUpperCase()
  if (['L', 'LAKI-LAKI', 'LAKI', 'LAKI LAKI', 'M', 'MALE', 'PRIA'].includes(g)) return 'L'
  if (['P', 'PEREMPUAN', 'F', 'FEMALE', 'WANITA'].includes(g)) return 'P'
  return null
}

/**
 * Get Laporan Bulanan Klinik (LBK)
 */
export const getLbkReport = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, clinicId, lang } = req.query;
    const preferId = String(lang || '').toLowerCase() === 'id';
    const currentClinicId = (req as any).clinicId;
    const isAdminView = (req as any).isAdminView;

    const dateWhere: any = {};
    if (startDate) {
      dateWhere.gte = parseLocalDate(String(startDate));
    }
    if (endDate) {
      dateWhere.lte = parseLocalDate(String(endDate), true);
    }

    const finalClinicId = isAdminView 
      ? (clinicId ? String(clinicId) : undefined)
      : (currentClinicId || (clinicId ? String(clinicId) : undefined));

    const where: any = {
      ...(finalClinicId ? { clinicId: finalClinicId } : {}),
      ...(Object.keys(dateWhere).length > 0 ? { recordDate: dateWhere } : {}),
      OR: [
        { icd10Id: { not: null } },
        { secondaryIcd10s: { some: {} } }
      ]
    };

    const records = await prisma.medicalRecord.findMany({
      where,
      include: {
        patient: { select: { id: true, medicalRecordNo: true, name: true, gender: true, dateOfBirth: true } },
        icd10: { select: { id: true, code: true, nameId: true, nameEn: true } },
        secondaryIcd10s: { select: { id: true, code: true, nameId: true, nameEn: true } }
      }
    });

    // Referral: pisahkan internal vs eksternal (bukan pending)
    const referralsList = await prisma.referral.findMany({
      where: {
        status: { notIn: ['pending'] },
        medicalRecord: {
          ...(finalClinicId ? { clinicId: finalClinicId } : {}),
          ...(Object.keys(dateWhere).length > 0 ? { recordDate: dateWhere } : {})
        }
      },
      select: { id: true, type: true, toHospitalName: true, status: true }
    });
    const referralsCount = referralsList.length;
    const rujukanExternal = referralsList.filter(
      (r) => String(r.type || '').toLowerCase() === 'external' || Boolean(r.toHospitalName)
    ).length;
    const rujukanInternal = referralsCount - rujukanExternal;

    // BirthRecord di-filter by clinicId melalui relasi medicalRecord
    const birthsRaw = await prisma.birthRecord.findMany({
      where: {
        ...(Object.keys(dateWhere).length > 0 ? { birthDate: dateWhere } : {}),
        ...(finalClinicId ? { medicalRecord: { clinicId: finalClinicId } } : {})
      },
      include: {
        patient: { select: { name: true, address: true } }
      }
    });
    const births = birthsRaw.map((b: any) => ({
      ...b,
      gender: normalizeGenderToLP(b.gender) || b.gender || '-'
    }));

    // Deaths di-filter clinicId via medicalRecords, ambil dateOfBirth untuk hitung umur
    const deathsRaw = await prisma.patient.findMany({
      where: {
        isDeceased: true,
        ...(Object.keys(dateWhere).length > 0 ? { dateOfDeath: dateWhere } : {}),
        ...(finalClinicId ? { medicalRecords: { some: { clinicId: finalClinicId } } } : {})
      },
      select: {
        id: true,
        name: true,
        identityNumber: true,
        address: true,
        gender: true,
        dateOfBirth: true,
        dateOfDeath: true,
        deathPlace: true,
        deathCause: true,
        deathIcd10: { select: { code: true, nameId: true, nameEn: true } }
      }
    });

    // Hitung umur saat meninggal dari dateOfBirth & normalisasi gender
    const deaths = deathsRaw.map((p: any) => {
      let age: string | null = null;
      if (p.dateOfBirth && p.dateOfDeath) {
        const ageYears = Math.max(0, Math.floor(
          (new Date(p.dateOfDeath).getTime() - new Date(p.dateOfBirth).getTime()) / 31557600000
        ));
        age = `${ageYears} tahun`;
      } else if (p.dateOfBirth) {
        const ageYears = Math.max(0, Math.floor(
          (new Date().getTime() - new Date(p.dateOfBirth).getTime()) / 31557600000
        ));
        age = `${ageYears} tahun`;
      }
      return {
        ...p,
        gender: normalizeGenderToLP(p.gender) || p.gender || '-',
        age
      };
    });

    const registrations = await prisma.registration.findMany({
      where: {
        ...(finalClinicId ? { clinicId: finalClinicId } : {}),
        ...(Object.keys(dateWhere).length > 0 ? { registrationDate: dateWhere } : {})
      },
      select: {
        id: true,
        patientId: true,
        registrationDate: true,
        isDirectLab: true,
        patient: { select: { gender: true } },
        department: { select: { id: true, name: true } },
        doctor: { select: { id: true, specialization: true } }
      },
      orderBy: { registrationDate: 'asc' }
    });

    const totalVisits = registrations.length;
    let newVisits = 0;
    let oldVisits = 0;
    let baruL = 0;
    let baruP = 0;
    let lamaL = 0;
    let lamaP = 0;
    let dentalVisits = 0;
    const deptMap = new Map<string, { name: string; baru: number; lama: number; L: number; P: number; total: number }>();

    if (totalVisits > 0) {
      const visitPatientIds = Array.from(new Set(registrations.map((r: any) => r.patientId)));

      // Kunjungan BARU = registrasi pertama pasien sepanjang riwayat klinik yang jatuh di dalam periode ini
      const firstVisitData = await (prisma as any).registration.groupBy({
        by: ['patientId'],
        _min: { registrationDate: true },
        where: {
          patientId: { in: visitPatientIds },
          ...(finalClinicId ? { clinicId: finalClinicId } : {})
        }
      });
      const firstVisitMap = new Map(
        firstVisitData.map((r: any) => [r.patientId, r._min.registrationDate])
      );
      const countedNewPatientIds = new Set<string>();
      const startBoundary = startDate ? parseLocalDate(String(startDate)) : null;

      registrations.forEach((r: any) => {
        const g: 'L' | 'P' = normalizeGenderToLP(r.patient?.gender) || 'P';
        const firstDate = firstVisitMap.get(r.patientId) as Date | undefined;
        let isBaruVisit = false;
        if (startBoundary && firstDate) {
          const firstVisitInPeriod = new Date(firstDate) >= startBoundary;
          const isThisTheFirstVisit =
            !countedNewPatientIds.has(r.patientId) &&
            new Date(firstDate as any).getTime() === new Date(r.registrationDate).getTime();
          if (firstVisitInPeriod && isThisTheFirstVisit) {
            countedNewPatientIds.add(r.patientId);
            isBaruVisit = true;
          }
        }

        if (isBaruVisit) {
          newVisits++;
          if (g === 'L') baruL++; else baruP++;
        } else {
          oldVisits++;
          if (g === 'L') lamaL++; else lamaP++;
        }

        // Nama poli / unit
        let deptName = r.department?.name || '';
        if (!deptName) {
          if (r.isDirectLab) deptName = 'Laboratorium (Langsung)';
          else if (r.doctor?.specialization) deptName = `Poli ${r.doctor.specialization}`;
          else deptName = 'Poli Umum';
        }
        if (deptName.toLowerCase().includes('gigi') || deptName.toLowerCase().includes('dental')) {
          dentalVisits++;
        }
        if (!deptMap.has(deptName)) {
          deptMap.set(deptName, { name: deptName, baru: 0, lama: 0, L: 0, P: 0, total: 0 });
        }
        const dEntry = deptMap.get(deptName)!;
        if (isBaruVisit) dEntry.baru++; else dEntry.lama++;
        if (g === 'L') dEntry.L++; else dEntry.P++;
        dEntry.total++;
      });
    }

    const visitsByDepartment = Array.from(deptMap.values()).sort((a, b) => b.total - a.total);

    // ── E.2 Pelayanan Gigi (Tindakan Poli Gigi) ──
    const mrServices = await prisma.medicalRecordService.findMany({
      where: {
        medicalRecord: {
          ...(finalClinicId ? { clinicId: finalClinicId } : {}),
          ...(Object.keys(dateWhere).length > 0 ? { recordDate: dateWhere } : {})
        }
      },
      include: {
        service: { select: { serviceName: true, category: true } },
        medicalRecord: {
          select: {
            doctor: { select: { specialization: true } },
            registration: { select: { department: { select: { name: true } } } }
          }
        }
      }
    });

    const dentalProcMap = new Map<string, number>();
    let totalDentalProcedures = 0;
    mrServices.forEach((ms: any) => {
      const cat = String(ms.service?.category || '').toLowerCase();
      const sName = String(ms.service?.serviceName || '');
      const docSpec = String(ms.medicalRecord?.doctor?.specialization || '').toLowerCase();
      const deptName = String(ms.medicalRecord?.registration?.department?.name || '').toLowerCase();
      const isDental =
        cat.includes('gigi') ||
        cat.includes('dental') ||
        sName.toLowerCase().includes('gigi') ||
        sName.toLowerCase().includes('scaling') ||
        sName.toLowerCase().includes('tambal') ||
        sName.toLowerCase().includes('cabut') ||
        docSpec.includes('gigi') ||
        deptName.includes('gigi') ||
        deptName.includes('dental');
      if (isDental && sName) {
        const qty = Number(ms.quantity) || 1;
        totalDentalProcedures += qty;
        dentalProcMap.set(sName, (dentalProcMap.get(sName) || 0) + qty);
      }
    });
    const topDentalProcedures = Array.from(dentalProcMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // ── E.3 Pelayanan Laboratorium ──
    const labOrders = await prisma.labOrder.findMany({
      where: {
        ...(Object.keys(dateWhere).length > 0 ? { orderDate: dateWhere } : {}),
        ...(finalClinicId
          ? {
              OR: [
                { medicalRecord: { clinicId: finalClinicId } },
                { registration: { clinicId: finalClinicId } }
              ]
            }
          : {})
      },
      include: {
        results: {
          include: {
            testMaster: { select: { name: true, category: true } }
          }
        }
      }
    });
    const labTestMap = new Map<string, { name: string; category: string; count: number }>();
    let totalLabTests = 0;
    let completedLabOrders = 0;
    labOrders.forEach((lo: any) => {
      if (lo.status === 'completed' || lo.status === 'verified') completedLabOrders++;
      (lo.results || []).forEach((resItem: any) => {
        const name = resItem.testMaster?.name || 'Pemeriksaan Lab';
        const category = resItem.testMaster?.category || 'Umum';
        totalLabTests++;
        const prev = labTestMap.get(name);
        if (prev) prev.count++;
        else labTestMap.set(name, { name, category, count: 1 });
      });
    });
    const topLabTests = Array.from(labTestMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // ── E.4 Pelayanan Kefarmasian ──
    const prescriptions = await prisma.prescription.findMany({
      where: {
        ...(Object.keys(dateWhere).length > 0 ? { prescriptionDate: dateWhere } : {}),
        ...(finalClinicId ? { medicalRecord: { clinicId: finalClinicId } } : {})
      },
      select: {
        id: true,
        dispenseStatus: true,
        items: {
          select: { isRacikan: true, isExternal: true, instructions: true }
        }
      }
    });
    let dispensedRx = 0;
    let totalRxItems = 0;
    let racikanItems = 0;
    let nonRacikanItems = 0;
    let externalRxItems = 0;
    prescriptions.forEach((rx: any) => {
      if (rx.dispenseStatus === 'dispensed') dispensedRx++;
      (rx.items || []).forEach((it: any) => {
        totalRxItems++;
        const isExt = Boolean(
          it.isExternal ||
            it.instructions?.includes('(Apotek Luar)') ||
            it.instructions?.includes('[Eksternal]') ||
            it.instructions?.includes('Apotek Luar') ||
            it.instructions?.includes('Eksternal')
        );
        if (isExt) externalRxItems++;
        if (it.isRacikan) racikanItems++;
        else nonRacikanItems++;
      });
    });

    // Hitung Umur dalam hari/bulan/tahun (tanpa celah 336-365 hari)
    const getAgeGroup = (dob: Date | null | undefined, recordDate: Date) => {
      if (!dob) return 'unknown';
      const diffTime = recordDate.getTime() - new Date(dob).getTime();
      if (diffTime < 0) return 'unknown';
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      
      if (diffDays <= 7) return '0-7h';
      if (diffDays <= 28) return '8-28h';
      
      const ageYrs = Math.floor(diffDays / 365.25);
      if (ageYrs < 1) return '1-11b';
      if (ageYrs >= 1 && ageYrs <= 4) return '1-4t';
      if (ageYrs >= 5 && ageYrs <= 9) return '5-9t';
      if (ageYrs >= 10 && ageYrs <= 14) return '10-14t';
      if (ageYrs >= 15 && ageYrs <= 19) return '15-19t';
      if (ageYrs >= 20 && ageYrs <= 44) return '20-44t';
      if (ageYrs >= 45 && ageYrs <= 59) return '45-59t';
      if (ageYrs > 59) return '>59t';
      return 'unknown';
    };

    // Cari kasus lama vs baru per penyakit per pasien
    // Ambil record pertama pasien untuk tiap icd10 (termasuk sekunder) sebelum endDate
    const patientIds = Array.from(new Set(records.map(r => r.patientId)));
    const allPatientRecords = await prisma.medicalRecord.findMany({
      where: { 
        patientId: { in: patientIds }, 
        ...(finalClinicId ? { clinicId: finalClinicId } : {}),
        ...(dateWhere.lte ? { recordDate: { lte: dateWhere.lte } } : {})
      },
      select: { patientId: true, recordDate: true, icd10Id: true, secondaryIcd10s: { select: { id: true } } }
    });

    const firstRecordMap = new Map();
    allPatientRecords.forEach(r => {
      if (r.icd10Id) {
        const pKey = `${r.patientId}_${r.icd10Id}`;
        const existing = firstRecordMap.get(pKey);
        if (!existing || r.recordDate < existing) firstRecordMap.set(pKey, r.recordDate);
      }
      if (r.secondaryIcd10s) {
        r.secondaryIcd10s.forEach(sec => {
          const pKey = `${r.patientId}_${sec.id}`;
          const existing = firstRecordMap.get(pKey);
          if (!existing || r.recordDate < existing) firstRecordMap.set(pKey, r.recordDate);
        });
      }
    });

    const morbidityMap = new Map<string, any>();
    const unknownDobPatientMap = new Map<string, { medicalRecordNo: string; name: string; gender: string }>();
    let totalCasesL = 0;
    let totalCasesP = 0;

    const processIcdForRecord = (r: any, icd: any) => {
      const icdCode = icd.code || 'Unknown';
      const icdName = preferId
        ? (icd.nameId || icd.nameEn || 'Unknown')
        : (icd.nameEn || icd.nameId || 'Unknown');
      const normalizedGender = normalizeGenderToLP(r.patient?.gender);
      const gender: 'L' | 'P' = normalizedGender || 'P';
      const ageGroup = getAgeGroup(r.patient?.dateOfBirth, r.recordDate);

      if (ageGroup === 'unknown' && r.patient?.id && !unknownDobPatientMap.has(r.patient.id)) {
        unknownDobPatientMap.set(r.patient.id, {
          medicalRecordNo: r.patient.medicalRecordNo || '-',
          name: r.patient.name || '-',
          gender
        });
      }
      
      const pKey = `${r.patientId}_${icd.id}`;
      const firstDate = firstRecordMap.get(pKey);
      
      let isBaru = true;
      if (firstDate && startDate) {
        isBaru = new Date(firstDate) >= parseLocalDate(String(startDate));
      }

      if (!morbidityMap.has(icdCode)) {
        morbidityMap.set(icdCode, {
          icdCode,
          icdName,
          icdNameEn: icd.nameEn || '',
          icdNameId: icd.nameId || '',
          kasusBaru: 0,
          kasusLama: 0,
          totalL: 0,
          totalP: 0,
          total: 0,
          demografi: {
            '0-7h': { L: 0, P: 0 }, '8-28h': { L: 0, P: 0 }, '1-11b': { L: 0, P: 0 },
            '1-4t': { L: 0, P: 0 }, '5-9t': { L: 0, P: 0 }, '10-14t': { L: 0, P: 0 },
            '15-19t': { L: 0, P: 0 }, '20-44t': { L: 0, P: 0 }, '45-59t': { L: 0, P: 0 },
            '>59t': { L: 0, P: 0 }, 'unknown': { L: 0, P: 0 }
          }
        });
      }

      const item = morbidityMap.get(icdCode);
      if (isBaru) item.kasusBaru++; else item.kasusLama++;
      if (gender === 'L') { item.totalL++; totalCasesL++; }
      else { item.totalP++; totalCasesP++; }
      item.total++;
      if (item.demografi[ageGroup]) {
        item.demografi[ageGroup][gender]++;
      }
    };

    records.forEach((r: any) => {
      if (r.icd10) processIcdForRecord(r, r.icd10);
      if (r.secondaryIcd10s) {
        r.secondaryIcd10s.forEach((secIcd: any) => processIcdForRecord(r, secIcd));
      }
    });

    const totalAllCases = totalCasesL + totalCasesP;
    const morbidityList = Array.from(morbidityMap.values())
      .sort((a, b) => b.total - a.total);
    const topDiseases = morbidityList.slice(0, 10).map((m) => ({
      ...m,
      percentage: totalAllCases > 0 ? Number(((m.total / totalAllCases) * 100).toFixed(1)) : 0
    }));

    // Statistik ringkasan
    const totalPatients = patientIds.length;
    const totalDiseases = morbidityList.length;
    const totalKasusBaru = morbidityList.reduce((s: number, m: any) => s + m.kasusBaru, 0);
    const totalKasusLama = morbidityList.reduce((s: number, m: any) => s + m.kasusLama, 0);
    const unknownDobPatients = Array.from(unknownDobPatientMap.values());

    // Ambil info klinik dari database
    const clinicInfo = finalClinicId
      ? await prisma.clinic.findUnique({
          where: { id: finalClinicId },
          select: { name: true, address: true, phone: true, email: true, code: true }
        })
      : null;

    // Ambil site settings untuk nama/kode/kontak klinik
    const siteSettings = await prisma.siteSetting.findMany({
      where: {
        key: { in: ['clinic_name', 'clinic_address', 'clinic_code', 'clinic_phone', 'clinic_email', 'clinic_leader_name', 'clinic_city'] },
        OR: [
          ...(finalClinicId ? [{ clinicId: finalClinicId }] : []),
          { clinicId: null }
        ]
      }
    });
    const settingMap: Record<string, any> = {};
    siteSettings.forEach((s: any) => { settingMap[s.key] = s.value; });

    res.json({
      clinic: {
        name: settingMap['clinic_name'] || clinicInfo?.name || 'Klinik Pratama Yasfina',
        address: settingMap['clinic_address'] || clinicInfo?.address || 'VBI BLOK BB2 NO 1',
        phone: settingMap['clinic_phone'] || clinicInfo?.phone || '-',
        email: settingMap['clinic_email'] || clinicInfo?.email || 'kliniksunat.yasfina@gmail.com',
        leaderName: settingMap['clinic_leader_name'] || 'Mursid Zaenal',
        city: settingMap['clinic_city'] || 'Bogor',
        code: settingMap['clinic_code'] || clinicInfo?.code || '-'
      },
      summary: {
        totalVisits,
        newVisits,
        oldVisits,
        totalPatients,
        totalDiseases,
        totalKasusBaru,
        totalKasusLama,
        totalL: totalCasesL,
        totalP: totalCasesP,
        unknownDobCount: unknownDobPatients.length,
        totalBirths: births.length,
        totalDeaths: deaths.length,
        totalReferrals: referralsCount
      },
      visits: {
        total: totalVisits,
        baru: newVisits,
        lama: oldVisits,
        baruL,
        baruP,
        lamaL,
        lamaP,
        totalL: baruL + lamaL,
        totalP: baruP + lamaP,
        rujukan: referralsCount,
        rujukanInternal,
        rujukanExternal,
        byDepartment: visitsByDepartment
      },
      dentalServices: {
        totalVisits: dentalVisits,
        totalProcedures: totalDentalProcedures,
        topProcedures: topDentalProcedures
      },
      labServices: {
        totalOrders: labOrders.length,
        completedOrders: completedLabOrders,
        pendingOrders: labOrders.length - completedLabOrders,
        totalTests: totalLabTests,
        topTests: topLabTests
      },
      pharmacyServices: {
        totalPrescriptions: prescriptions.length,
        dispensed: dispensedRx,
        pending: prescriptions.length - dispensedRx,
        totalItems: totalRxItems,
        racikanItems,
        nonRacikanItems,
        externalItems: externalRxItems
      },
      unknownDobPatients,
      morbidity: morbidityList,
      topDiseases,
      births,
      deaths
    });
  } catch (e: any) {
    res.status(500).json({ message: e.message });
  }
}
