import * as XLSX from 'xlsx'
import { BASE_AGE_GROUPS, LbkData, fmtDateId, fmtDateTimeId } from './lbkTypes'

export function exportLbkExcel(data: LbkData, startDate: string, endDate: string): void {
  const wb = XLSX.utils.book_new()
  const periodLabel = startDate && endDate ? `${fmtDateId(startDate)} s/d ${fmtDateId(endDate)}` : '-'

  // ── Sheet 1: A. Data Umum & Ringkasan ──
  const sheetA = [
    ['LAPORAN BULANAN KLINIK (LBK) — DINAS KESEHATAN'],
    [],
    ['A. DATA UMUM KLINIK'],
    ['No', 'Keterangan', 'Nilai'],
    [1, 'Nama Klinik', data.clinic.name],
    [2, 'Kode Faskes', data.clinic.code || '-'],
    [3, 'Alamat Lengkap', data.clinic.address],
    [4, 'Nama Pimpinan Klinik', data.clinic.leaderName || '-'],
    [5, 'Telepon / Ponsel', data.clinic.phone || '-'],
    [6, 'Email Klinik', data.clinic.email || '-'],
    [7, 'Periode Laporan', periodLabel],
    [],
    ['RINGKASAN EKSEKUTIF'],
    ['Indikator', 'Jumlah'],
    ['Total Kunjungan', data.summary.totalVisits],
    ['Kunjungan Baru', data.summary.newVisits],
    ['Kunjungan Lama', data.summary.oldVisits],
    ['Pasien Unik (dengan Diagnosa)', data.summary.totalPatients],
    ['Jenis Penyakit (ICD-10)', data.summary.totalDiseases],
    ['Total Kasus Baru', data.summary.totalKasusBaru],
    ['Total Kasus Lama', data.summary.totalKasusLama],
    ['Total Kasus Laki-laki (L)', data.summary.totalL ?? 0],
    ['Total Kasus Perempuan (P)', data.summary.totalP ?? 0],
    ['Total Kelahiran', data.summary.totalBirths],
    ['Total Kematian', data.summary.totalDeaths],
    ['Total Rujukan (Terkirim/Selesai)', data.summary.totalReferrals],
  ]
  const wsA = XLSX.utils.aoa_to_sheet(sheetA)
  wsA['!cols'] = [{ wch: 6 }, { wch: 36 }, { wch: 52 }]
  XLSX.utils.book_append_sheet(wb, wsA, 'A_Data_Umum')

  // ── Sheet 2: B. Kelahiran ──
  const sheetB = [
    ['No', 'Nama Bayi', 'L/P', 'Nama Ibu', 'Alamat', 'Tgl & Jam Lahir', 'Usia Kehamilan (mgg)', 'BB (g)', 'TB (cm)', 'Status', 'IMD'],
    ...(data.births.length === 0
      ? [['', 'Nihil']]
      : data.births.map((b, i) => [
          i + 1,
          b.babyName || 'Belum Diberi Nama',
          b.gender || '-',
          b.patient?.name || '-',
          b.patient?.address || '-',
          fmtDateTimeId(b.birthDate),
          b.gestationalAge ?? '-',
          b.weight ?? '-',
          b.length ?? '-',
          b.isNormalBirth ? 'Normal' : 'Dirujuk',
          b.imd ? 'Ya' : 'Tidak',
        ])),
  ]
  const wsB = XLSX.utils.aoa_to_sheet(sheetB)
  wsB['!cols'] = [{ wch: 5 }, { wch: 22 }, { wch: 6 }, { wch: 22 }, { wch: 30 }, { wch: 18 }, { wch: 16 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 8 }]
  XLSX.utils.book_append_sheet(wb, wsB, 'B_Kelahiran')

  // ── Sheet 3: C. Kematian ──
  const sheetC = [
    ['No', 'NIK', 'Nama Pasien', 'Alamat', 'Umur', 'L/P', 'Tgl Meninggal', 'Tempat Meninggal', 'Sebab Dasar', 'ICD-10'],
    ...(data.deaths.length === 0
      ? [['', '', 'Nihil']]
      : data.deaths.map((d, i) => [
          i + 1,
          d.identityNumber || '-',
          d.name,
          d.address || '-',
          d.age || '-',
          d.gender || '-',
          d.dateOfDeath ? fmtDateId(d.dateOfDeath) : '-',
          d.deathPlace || '-',
          d.deathCause || '-',
          d.deathIcd10 ? `${d.deathIcd10.code} - ${d.deathIcd10.nameId || d.deathIcd10.nameEn || ''}` : '-',
        ])),
  ]
  const wsC = XLSX.utils.aoa_to_sheet(sheetC)
  wsC['!cols'] = [{ wch: 5 }, { wch: 20 }, { wch: 24 }, { wch: 30 }, { wch: 12 }, { wch: 6 }, { wch: 18 }, { wch: 18 }, { wch: 24 }, { wch: 32 }]
  XLSX.utils.book_append_sheet(wb, wsC, 'C_Kematian')

  // ── Sheet 4: D.1 Kesakitan per Kelompok Umur ──
  const hasUnknown = data.morbidity.some(
    (m) => (m.demografi['unknown']?.L || 0) > 0 || (m.demografi['unknown']?.P || 0) > 0
  )
  const ageGroups = hasUnknown ? [...BASE_AGE_GROUPS, 'unknown'] : [...BASE_AGE_GROUPS]

  const d1Header1 = ['No', 'Jenis Penyakit', 'ICD-10', ...ageGroups.flatMap((ag) => [ag === 'unknown' ? 'Tdk Dik' : ag, '']), 'Jml L', 'Jml P', 'Kasus Baru', 'Kasus Lama', 'Total']
  const d1Header2 = ['', '', '', ...ageGroups.flatMap(() => ['L', 'P']), '', '', '', '', '']
  const grandDem: Record<string, { L: number; P: number }> = {}
  ageGroups.forEach((ag) => (grandDem[ag] = { L: 0, P: 0 }))
  let gtL = 0, gtP = 0, gtBaru = 0, gtLama = 0, gtAll = 0

  const d1Rows = data.morbidity.map((item, idx) => {
    let rowL = 0, rowP = 0
    const cells: number[] = []
    ageGroups.forEach((ag) => {
      const L = item.demografi[ag]?.L || 0
      const P = item.demografi[ag]?.P || 0
      grandDem[ag].L += L
      grandDem[ag].P += P
      rowL += L
      rowP += P
      cells.push(L, P)
    })
    const rowTotal = rowL + rowP
    gtL += rowL; gtP += rowP; gtBaru += item.kasusBaru; gtLama += item.kasusLama; gtAll += rowTotal
    return [idx + 1, item.icdName, item.icdCode, ...cells, rowL, rowP, item.kasusBaru, item.kasusLama, rowTotal]
  })
  const d1Footer = ['', 'TOTAL', '', ...ageGroups.flatMap((ag) => [grandDem[ag].L, grandDem[ag].P]), gtL, gtP, gtBaru, gtLama, gtAll]

  const wsD1 = XLSX.utils.aoa_to_sheet([d1Header1, d1Header2, ...d1Rows, d1Footer])
  wsD1['!cols'] = [{ wch: 5 }, { wch: 38 }, { wch: 10 }, ...ageGroups.flatMap(() => [{ wch: 5 }, { wch: 5 }]), { wch: 7 }, { wch: 7 }, { wch: 11 }, { wch: 11 }, { wch: 8 }]
  XLSX.utils.book_append_sheet(wb, wsD1, 'D1_Kesakitan')

  // ── Sheet 5: D.2 Top 10 Penyakit ──
  const sheetD2 = [
    ['No', 'Jenis Penyakit', 'ICD-10', 'Laki-laki (L)', 'Perempuan (P)', 'Kasus Baru', 'Kasus Lama', 'Total', 'Persentase (%)'],
    ...data.topDiseases.map((item, idx) => [
      idx + 1,
      item.icdName,
      item.icdCode,
      item.totalL ?? 0,
      item.totalP ?? 0,
      item.kasusBaru,
      item.kasusLama,
      item.kasusBaru + item.kasusLama,
      item.percentage ?? 0,
    ]),
  ]
  const wsD2 = XLSX.utils.aoa_to_sheet(sheetD2)
  wsD2['!cols'] = [{ wch: 5 }, { wch: 40 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 14 }]
  XLSX.utils.book_append_sheet(wb, wsD2, 'D2_Top10_Penyakit')

  // ── Sheet 6: E. Pelayanan Kesehatan ──
  const sheetE: any[][] = [
    ['E.1 DATA KUNJUNGAN KLINIK'],
    ['Kegiatan', 'Baru (L)', 'Baru (P)', 'Lama (L)', 'Lama (P)', 'Total (L)', 'Total (P)', 'Total'],
    [
      'Jumlah Kunjungan Pasien',
      data.visits.baruL ?? 0,
      data.visits.baruP ?? 0,
      data.visits.lamaL ?? 0,
      data.visits.lamaP ?? 0,
      data.visits.totalL ?? 0,
      data.visits.totalP ?? 0,
      data.visits.total,
    ],
    [],
    ['RINCIAN KUNJUNGAN PER POLI / UNIT'],
    ['Nama Poli / Unit', 'Baru', 'Lama', 'L', 'P', 'Total'],
    ...(data.visits.byDepartment || []).map((d) => [d.name, d.baru, d.lama, d.L, d.P, d.total]),
    [],
    ['RINCIAN RUJUKAN'],
    ['Jenis Rujukan', 'Jumlah'],
    ['Rujukan Internal (Antar Poli/Cabang)', data.visits.rujukanInternal ?? 0],
    ['Rujukan Eksternal (FKRTL/Puskesmas)', data.visits.rujukanExternal ?? 0],
    ['Total Rujukan', data.visits.rujukan],
    [],
    ['E.2 PELAYANAN KESEHATAN GIGI'],
    ['Total Kunjungan Poli Gigi', data.dentalServices?.totalVisits ?? 0],
    ['Total Tindakan Gigi', data.dentalServices?.totalProcedures ?? 0],
    ['Tindakan Gigi Terbanyak', 'Jumlah'],
    ...(data.dentalServices?.topProcedures || []).map((p) => [p.name, p.count]),
    [],
    ['E.3 PELAYANAN LABORATORIUM'],
    ['Total Order Lab', data.labServices?.totalOrders ?? 0],
    ['Order Selesai / Terverifikasi', data.labServices?.completedOrders ?? 0],
    ['Order Belum Selesai', data.labServices?.pendingOrders ?? 0],
    ['Total Parameter Pemeriksaan', data.labServices?.totalTests ?? 0],
    ['Jenis Pemeriksaan Terbanyak', 'Kategori', 'Jumlah'],
    ...(data.labServices?.topTests || []).map((t) => [t.name, t.category, t.count]),
    [],
    ['E.4 PELAYANAN KEFARMASIAN'],
    ['Total Lembar Resep', data.pharmacyServices?.totalPrescriptions ?? 0],
    ['Resep Sudah Diserahkan (Dispensed)', data.pharmacyServices?.dispensed ?? 0],
    ['Resep Belum Diserahkan', data.pharmacyServices?.pending ?? 0],
    ['Total Item Obat', data.pharmacyServices?.totalItems ?? 0],
    ['Item Obat Non-Racikan', data.pharmacyServices?.nonRacikanItems ?? 0],
    ['Item Obat Racikan', data.pharmacyServices?.racikanItems ?? 0],
    ['Item Tebus Apotek Luar', data.pharmacyServices?.externalItems ?? 0],
  ]
  const wsE = XLSX.utils.aoa_to_sheet(sheetE)
  wsE['!cols'] = [{ wch: 36 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }]
  XLSX.utils.book_append_sheet(wb, wsE, 'E_Pelayanan')

  const periodStr =
    startDate && endDate
      ? `${startDate.replace(/-/g, '')}_${endDate.replace(/-/g, '')}`
      : new Date().toISOString().split('T')[0].replace(/-/g, '')
  XLSX.writeFile(wb, `LBK_${data.clinic.name.replace(/\s+/g, '_')}_${periodStr}.xlsx`)
}
