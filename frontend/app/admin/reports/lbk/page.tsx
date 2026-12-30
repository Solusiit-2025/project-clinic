'use client'

import { useState, useEffect, useMemo, Fragment, useCallback } from 'react'
import { Card } from '@/components/ui/Card'
import { toast } from 'react-hot-toast'
import api from '@/lib/api'
import {
  FiPrinter, FiSearch, FiUsers, FiActivity,
  FiAlertTriangle, FiCalendar, FiInfo,
  FiTrendingUp, FiRefreshCw, FiDownload, FiFileText,
  FiChevronDown, FiChevronUp
} from 'react-icons/fi'
import { FaBaby, FaTooth, FaFlask, FaPills } from 'react-icons/fa'
import { generateLbkPdf, previewLbkPdf } from './generateLbkPdf'
import { exportLbkExcel } from './exportLbkExcel'
import { BASE_AGE_GROUPS, LbkData, fmtDateId, fmtDateTimeId } from './lbkTypes'

function StatCard({
  icon, label, value, sub, color
}: {
  icon: React.ReactNode
  label: string
  value: number | string
  sub?: string
  color: string
}) {
  return (
    <div className={`rounded-xl border p-4 flex items-start gap-3 ${color}`}>
      <div className="mt-0.5 text-xl">{icon}</div>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider opacity-70">{label}</p>
        <p className="text-2xl font-extrabold leading-tight">{value}</p>
        {sub && <p className="text-[11px] mt-0.5 opacity-70">{sub}</p>}
      </div>
    </div>
  )
}

const formatLocalDateInput = (d: Date) => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export default function LbkReportPage() {
  const [loading, setLoading] = useState(false)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [printLoading, setPrintLoading] = useState(false)
  const [showMissingDob, setShowMissingDob] = useState(false)
  const [rawData, setRawData] = useState<LbkData | null>(null)
  const [icdLang, setIcdLang] = useState<'en' | 'id'>('en')

  const data = useMemo<LbkData | null>(() => {
    if (!rawData) return null
    const mapItem = (item: any) => ({
      ...item,
      icdName:
        icdLang === 'en'
          ? item.icdNameEn || item.icdName || item.icdNameId || 'Unknown'
          : item.icdNameId || item.icdName || item.icdNameEn || 'Unknown',
    })
    return {
      ...rawData,
      morbidity: (rawData.morbidity || []).map(mapItem),
      topDiseases: (rawData.topDiseases || []).map(mapItem),
    }
  }, [rawData, icdLang])

  const today = new Date()
  const firstDay = formatLocalDateInput(new Date(today.getFullYear(), today.getMonth(), 1))
  const lastDay = formatLocalDateInput(new Date(today.getFullYear(), today.getMonth() + 1, 0))

  const [startDate, setStartDate] = useState(firstDay)
  const [endDate, setEndDate] = useState(lastDay)

  const fetchReport = useCallback(async (overrideLang?: 'en' | 'id') => {
    try {
      setLoading(true)
      const langParam = overrideLang || icdLang
      const res = await api.get('/reports/lbk', { params: { startDate, endDate, lang: langParam } })
      setRawData(res.data)
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Gagal memuat laporan')
    } finally {
      setLoading(false)
    }
  }, [startDate, endDate, icdLang])

  const handleToggleLang = (nextLang: 'en' | 'id') => {
    setIcdLang(nextLang)
    const firstItem = rawData?.morbidity?.[0]
    if (firstItem && !firstItem.icdNameEn && !firstItem.icdNameId) {
      fetchReport(nextLang)
    }
  }

  useEffect(() => { fetchReport() }, [])

  const handlePrint = async () => {
    if (!data) return
    try {
      setPrintLoading(true)
      await previewLbkPdf(data, startDate, endDate)
    } catch (err: any) {
      toast.error('Gagal membuka preview: ' + (err.message || 'Unknown error'))
    } finally {
      setPrintLoading(false)
    }
  }

  const handleDownloadPdf = async () => {
    if (!data) return
    try {
      setPdfLoading(true)
      await generateLbkPdf(data, startDate, endDate)
      toast.success('PDF resmi LBK berhasil diunduh!')
    } catch (err: any) {
      toast.error('Gagal membuat PDF: ' + (err.message || 'Unknown error'))
    } finally {
      setPdfLoading(false)
    }
  }

  const handleExportExcel = () => {
    if (!data) return
    try {
      exportLbkExcel(data, startDate, endDate)
      toast.success('File Excel (.xlsx) LBK berhasil diunduh!')
    } catch (err: any) {
      toast.error('Gagal membuat Excel: ' + (err.message || 'Unknown error'))
    }
  }

  const periodLabel = startDate && endDate
    ? `${fmtDateId(startDate)} s/d ${fmtDateId(endDate)}`
    : '-'

  const hasUnknownAge = Boolean(
    data?.morbidity?.some(item => (item.demografi['unknown']?.L || 0) > 0 || (item.demografi['unknown']?.P || 0) > 0)
  )
  const ageGroups = hasUnknownAge ? [...BASE_AGE_GROUPS, 'unknown'] : [...BASE_AGE_GROUPS]
  const ageGroupLabel = (ag: string) => (ag === 'unknown' ? 'Tdk Dik' : ag)

  const grandTotalDemografi: Record<string, { L: number; P: number }> = {}
  ageGroups.forEach(ag => { grandTotalDemografi[ag] = { L: 0, P: 0 } })
  let grandTotalL = 0
  let grandTotalP = 0
  let grandTotalCases = 0
  if (data?.morbidity) {
    data.morbidity.forEach(item => {
      ageGroups.forEach(ag => {
        const l = item.demografi[ag]?.L || 0
        const p = item.demografi[ag]?.P || 0
        grandTotalDemografi[ag].L += l
        grandTotalDemografi[ag].P += p
        grandTotalL += l
        grandTotalP += p
        grandTotalCases += l + p
      })
    })
  }

  return (
    <div className="space-y-6 pb-20 print:pb-0">

      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Laporan Bulanan Klinik (LBK)</h1>
          <p className="text-sm text-gray-500 mt-1">Laporan agregasi resmi kesakitan &amp; pelayanan klinik untuk Dinas Kesehatan</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => fetchReport()} disabled={loading} className="px-3.5 py-2 bg-white border border-gray-200 text-gray-600 font-semibold rounded-xl hover:bg-gray-50 transition-colors flex items-center gap-2 text-sm shadow-sm disabled:opacity-50">
            <FiRefreshCw className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
          <button
            onClick={handleExportExcel}
            disabled={!data}
            className="px-3.5 py-2 bg-emerald-600 text-white font-semibold rounded-xl hover:bg-emerald-700 transition-colors flex items-center gap-2 text-sm shadow-sm disabled:opacity-50"
          >
            <FiFileText /> Export Excel
          </button>
          <button
            onClick={handlePrint}
            disabled={!data || printLoading}
            className="px-3.5 py-2 bg-white border border-gray-200 text-gray-700 font-semibold rounded-xl hover:bg-gray-50 transition-colors flex items-center gap-2 text-sm shadow-sm disabled:opacity-50"
          >
            {printLoading ? <><FiRefreshCw className="animate-spin" /> Memuat...</> : <><FiPrinter /> Cetak Preview</>}
          </button>
          <button
            onClick={handleDownloadPdf}
            disabled={!data || pdfLoading}
            className="px-4 py-2 bg-[#0F2942] text-white font-bold rounded-xl hover:bg-[#1E3A5F] transition-colors flex items-center gap-2 text-sm shadow-lg disabled:opacity-50"
          >
            {pdfLoading ? <><FiRefreshCw className="animate-spin" /> Membuat PDF...</> : <><FiDownload /> Download PDF</>}
          </button>
        </div>
      </div>

      {/* ── Filter ── */}
      <Card className="p-4 print:hidden">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5 flex-1 min-w-[180px]">
            <label className="text-xs font-semibold text-gray-500 uppercase flex items-center gap-1">
              <FiCalendar className="text-primary" /> Periode Mulai
            </label>
            <input type="date" className="w-full p-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all text-sm"
              value={startDate} onChange={e => setStartDate(e.target.value)} />
          </div>
          <div className="space-y-1.5 flex-1 min-w-[180px]">
            <label className="text-xs font-semibold text-gray-500 uppercase flex items-center gap-1">
              <FiCalendar className="text-primary" /> Periode Selesai
            </label>
            <input type="date" className="w-full p-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all text-sm"
              value={endDate} onChange={e => setEndDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-gray-500 uppercase block">
              Bahasa ICD-10
            </label>
            <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => handleToggleLang('en')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                  icdLang === 'en'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => handleToggleLang('id')}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                  icdLang === 'id'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                ID
              </button>
            </div>
          </div>
          <button onClick={() => fetchReport()} disabled={loading} className="px-5 py-2 bg-primary text-white font-bold rounded-xl hover:bg-primary/90 transition-colors flex items-center gap-2 text-sm shadow-lg shadow-primary/20 disabled:opacity-50">
            <FiSearch /> Tampilkan
          </button>
        </div>
      </Card>

      {loading && (
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary" />
        </div>
      )}

      {!loading && !data && (
        <div className="flex flex-col items-center justify-center h-64 text-gray-400 gap-2">
          <FiInfo className="text-4xl" />
          <p>Pilih periode dan klik Tampilkan untuk melihat laporan.</p>
        </div>
      )}

      {!loading && data && (
        <div className="space-y-6">

          {/* ── KPI Summary Cards ── */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 print:hidden">
            <StatCard icon={<FiUsers />} label="Total Kunjungan" value={data.summary.totalVisits}
              sub={`${data.summary.newVisits} baru · ${data.summary.oldVisits} lama`}
              color="bg-slate-50 text-slate-900 border-slate-200" />
            <StatCard icon={<FiTrendingUp />} label="Pasien Unik" value={data.summary.totalPatients}
              sub="terdiagnosa ICD-10"
              color="bg-teal-50 text-teal-900 border-teal-100" />
            <StatCard icon={<FiUsers />} label="Kasus (L / P)" value={`${data.summary.totalL ?? grandTotalL} / ${data.summary.totalP ?? grandTotalP}`}
              sub={`Total ${grandTotalCases} kasus`}
              color="bg-blue-50 text-blue-900 border-blue-100" />
            <StatCard icon={<FiActivity />} label="Jenis Penyakit" value={data.summary.totalDiseases}
              sub={`${data.summary.totalKasusBaru} baru · ${data.summary.totalKasusLama} lama`}
              color="bg-emerald-50 text-emerald-900 border-emerald-100" />
            <StatCard icon={<FaBaby />} label="Lahir / Wafat" value={`${data.summary.totalBirths} / ${data.summary.totalDeaths}`}
              color="bg-pink-50 text-pink-900 border-pink-100" />
            <StatCard icon={<FiAlertTriangle />} label="Rujukan" value={data.summary.totalReferrals}
              sub={`${data.visits.rujukanExternal ?? 0} ekst · ${data.visits.rujukanInternal ?? 0} int`}
              color="bg-amber-50 text-amber-900 border-amber-100" />
          </div>

          {/* ── Data Quality Banner for Missing DOB ── */}
          {(data.summary.unknownDobCount || 0) > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 print:hidden">
              <button
                type="button"
                onClick={() => setShowMissingDob(v => !v)}
                className="w-full flex items-center justify-between gap-2 font-bold"
              >
                <span className="flex items-center gap-2">
                  <FiAlertTriangle className="text-amber-600 flex-shrink-0 text-sm" />
                  Perhatian Kualitas Data: {data.summary.unknownDobCount} pasien belum memiliki tanggal lahir (masuk kolom &quot;Tdk Dik&quot; di D.1).
                </span>
                <span className="flex items-center gap-1 text-amber-700">
                  {showMissingDob ? 'Tutup' : 'Lihat Daftar'} {showMissingDob ? <FiChevronUp /> : <FiChevronDown />}
                </span>
              </button>
              {showMissingDob && data.unknownDobPatients && (
                <div className="mt-3 pt-3 border-t border-amber-200 flex flex-wrap gap-2">
                  {data.unknownDobPatients.map((p) => (
                    <span key={p.medicalRecordNo + p.name} className="bg-white border border-amber-200 rounded-lg px-2.5 py-1 text-[11px] font-medium">
                      <span className="font-mono font-bold text-amber-700">{p.medicalRecordNo}</span> — {p.name} ({p.gender})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── Formal Report Sheet ── */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden print:shadow-none print:border-none">

            {/* ── Kop Surat ── */}
            <div className="border-t-4 border-[#0F2942] px-6 sm:px-8 pt-6 pb-4">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b-2 border-[#0F2942] pb-4">
                <div className="flex items-center gap-4">
                  <img src="/logo-yasfina_web.png" alt="Logo" className="h-14 w-auto object-contain scale-[1.35] origin-left" />
                  <div>
                    <h2 className="text-xl font-extrabold uppercase tracking-tight text-[#0F2942]">{data.clinic.name}</h2>
                    <p className="text-xs text-gray-600 mt-0.5 max-w-xl">{data.clinic.address}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Telp: {data.clinic.phone || '-'} &nbsp;•&nbsp; Email: {data.clinic.email || '-'}
                    </p>
                  </div>
                </div>
                <div className="text-center sm:text-right bg-slate-50 border border-slate-200 rounded-lg px-4 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-teal-700">Dokumen Resmi Dinkes</p>
                  <p className="text-sm font-extrabold text-[#0F2942]">
                    LBK/{data.clinic.code !== '-' ? data.clinic.code : 'KLN'}/{(startDate || '').slice(0, 7).replace('-', '')}
                  </p>
                  <p className="text-[11px] text-gray-500">Kode Faskes: {data.clinic.code || '-'}</p>
                </div>
              </div>
              <div className="text-center mt-4">
                <h3 className="text-lg font-extrabold uppercase tracking-wide text-[#0F2942]">Laporan Bulanan Klinik (LBK)</h3>
                <p className="text-xs text-gray-600 mt-0.5">Periode Pelaporan: <span className="font-bold text-gray-900">{periodLabel}</span></p>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-10">

              {/* ── A. Data Umum ── */}
              <section>
                <SectionTitle letter="A" title="Data Umum Fasilitas Kesehatan" />
                <div className="grid grid-cols-1 md:grid-cols-2 border border-gray-300 text-sm">
                  <InfoPair label="Nama Klinik" value={data.clinic.name} />
                  <InfoPair label="Kode Faskes" value={data.clinic.code || '-'} />
                  <InfoPair label="Nama Pimpinan Klinik" value={data.clinic.leaderName || '-'} />
                  <InfoPair label="Telepon / Ponsel" value={data.clinic.phone || '-'} />
                  <InfoPair label="Alamat Lengkap" value={data.clinic.address} />
                  <InfoPair label="Email Resmi" value={data.clinic.email || '-'} />
                  <InfoPair label="Periode Laporan" value={periodLabel} />
                  <InfoPair label="Kota / Tanggal Cetak" value={`${data.clinic.city || 'Bogor'}, ${fmtDateId(new Date().toISOString())}`} />
                </div>
              </section>

              {/* ── B. Kelahiran ── */}
              <section>
                <SectionTitle letter="B" title="Data Kelahiran di Klinik" count={data.births.length} />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse border border-gray-300">
                    <thead className="bg-[#1E3A5F] text-white text-center">
                      <tr>
                        {['No', 'Nama Bayi', 'L/P', 'Nama Ibu', 'Alamat', 'Tgl & Jam Lahir', 'Usia Kehamilan', 'BB(g)/TB(cm)', 'Status', 'IMD'].map(h => (
                          <th key={h} className="border border-slate-500/40 p-2 whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.births.length === 0
                        ? <tr><td colSpan={10} className="p-4 text-center text-gray-400 italic">Nihil — Tidak terdapat catatan kelahiran pada periode ini.</td></tr>
                        : data.births.map((item, idx) => (
                          <tr key={`birth-${idx}`} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                            <td className="border border-gray-300 p-2 text-center">{idx + 1}</td>
                            <td className="border border-gray-300 p-2">{item.babyName || <span className="italic text-gray-400">Belum Diberi Nama</span>}</td>
                            <td className="border border-gray-300 p-2 text-center">
                              <span className={`font-bold ${item.gender === 'L' ? 'text-blue-700' : 'text-pink-700'}`}>{item.gender || '-'}</span>
                            </td>
                            <td className="border border-gray-300 p-2">{item.patient?.name || '-'}</td>
                            <td className="border border-gray-300 p-2">{item.patient?.address || '-'}</td>
                            <td className="border border-gray-300 p-2 text-center whitespace-nowrap">{fmtDateTimeId(item.birthDate)}</td>
                            <td className="border border-gray-300 p-2 text-center">{item.gestationalAge ? `${item.gestationalAge} mgg` : '-'}</td>
                            <td className="border border-gray-300 p-2 text-center">{item.weight ? `${item.weight}g` : '-'} / {item.length ? `${item.length}cm` : '-'}</td>
                            <td className="border border-gray-300 p-2 text-center">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${item.isNormalBirth ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                                {item.isNormalBirth ? 'Normal' : 'Dirujuk'}
                              </span>
                            </td>
                            <td className="border border-gray-300 p-2 text-center">{item.imd ? 'Ya' : 'Tidak'}</td>
                          </tr>
                        ))
                      }
                    </tbody>
                  </table>
                </div>
              </section>

              {/* ── C. Kematian ── */}
              <section>
                <SectionTitle letter="C" title="Data Kematian di Klinik" count={data.deaths.length} />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse border border-gray-300">
                    <thead className="bg-[#1E3A5F] text-white text-center">
                      <tr>
                        {['No', 'NIK', 'Nama Pasien', 'Alamat', 'Umur', 'L/P', 'Tgl Meninggal', 'Tempat', 'Sebab Dasar', 'Diagnosa & ICD-10'].map(h => (
                          <th key={h} className="border border-slate-500/40 p-2 whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.deaths.length === 0
                        ? <tr><td colSpan={10} className="p-4 text-center text-gray-400 italic">Nihil — Tidak terdapat catatan kematian pada periode ini.</td></tr>
                        : data.deaths.map((item, idx) => (
                          <tr key={`death-${idx}`} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                            <td className="border border-gray-300 p-2 text-center">{idx + 1}</td>
                            <td className="border border-gray-300 p-2 text-center">{item.identityNumber || '-'}</td>
                            <td className="border border-gray-300 p-2 font-medium">{item.name || '-'}</td>
                            <td className="border border-gray-300 p-2">{item.address || '-'}</td>
                            <td className="border border-gray-300 p-2 text-center">{item.age || '-'}</td>
                            <td className="border border-gray-300 p-2 text-center">
                              <span className={`font-bold ${item.gender === 'L' ? 'text-blue-700' : 'text-pink-700'}`}>{item.gender || '-'}</span>
                            </td>
                            <td className="border border-gray-300 p-2 text-center whitespace-nowrap">
                              {item.dateOfDeath ? fmtDateId(item.dateOfDeath) : '-'}
                            </td>
                            <td className="border border-gray-300 p-2 text-center">{item.deathPlace || '-'}</td>
                            <td className="border border-gray-300 p-2">{item.deathCause || '-'}</td>
                            <td className="border border-gray-300 p-2">
                              {item.deathIcd10
                                ? <><span className="font-bold text-[#0F2942]">{item.deathIcd10.code}</span> – {item.deathIcd10.nameId || item.deathIcd10.nameEn}</>
                                : '-'}
                            </td>
                          </tr>
                        ))
                      }
                    </tbody>
                  </table>
                </div>
              </section>

              {/* ── D.1 Data Kesakitan ── */}
              <section>
                <SectionTitle letter="D.1" title="Data Kesakitan Per Kelompok Umur & Jenis Kelamin" count={data.morbidity.length} />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse border border-gray-300 text-center">
                    <thead className="bg-[#1E3A5F] text-white">
                      <tr>
                        <th className="border border-slate-500/40 p-2" rowSpan={3}>No</th>
                        <th className="border border-slate-500/40 p-2 text-left" rowSpan={3}>Jenis Penyakit</th>
                        <th className="border border-slate-500/40 p-2" rowSpan={3}>ICD-10</th>
                        <th className="border border-slate-500/40 p-2" colSpan={ageGroups.length * 2}>Jumlah Kasus Per Kelompok Umur</th>
                        <th className="border border-slate-500/40 p-2 bg-blue-900" rowSpan={3}>Jml<br />L</th>
                        <th className="border border-slate-500/40 p-2 bg-pink-900" rowSpan={3}>Jml<br />P</th>
                        <th className="border border-slate-500/40 p-2 bg-emerald-900" rowSpan={3}>Baru</th>
                        <th className="border border-slate-500/40 p-2 bg-amber-900" rowSpan={3}>Lama</th>
                        <th className="border border-slate-500/40 p-2 bg-[#0F2942]" rowSpan={3}>Total</th>
                      </tr>
                      <tr>
                        {ageGroups.map(ag => (
                          <th key={ag} colSpan={2} className="border border-slate-500/40 p-1 font-normal whitespace-nowrap text-[11px]">{ageGroupLabel(ag)}</th>
                        ))}
                      </tr>
                      <tr className="bg-[#0F2942] text-[10px]">
                        {ageGroups.map(ag => (
                          <Fragment key={`lp-${ag}`}>
                            <th className="border border-slate-500/40 p-1 text-blue-300">L</th>
                            <th className="border border-slate-500/40 p-1 text-pink-300">P</th>
                          </Fragment>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.morbidity.length === 0
                        ? <tr><td colSpan={3 + ageGroups.length * 2 + 5} className="p-4 text-gray-400 italic">Nihil</td></tr>
                        : data.morbidity.map((item, idx) => {
                          let rowL = 0
                          let rowP = 0
                          return (
                            <tr key={item.icdCode} className={`hover:bg-teal-50/40 ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}`}>
                              <td className="border border-gray-300 p-1">{idx + 1}</td>
                              <td className="border border-gray-300 p-1 text-left">{item.icdName}</td>
                              <td className="border border-gray-300 p-1 font-mono font-semibold text-[#1E3A5F]">{item.icdCode}</td>
                              {ageGroups.map(ag => {
                                const valL = item.demografi[ag]?.L || 0
                                const valP = item.demografi[ag]?.P || 0
                                rowL += valL
                                rowP += valP
                                return (
                                  <Fragment key={`val-${item.icdCode}-${ag}`}>
                                    <td className={`border border-gray-300 p-1 ${valL ? 'text-blue-700 font-semibold' : 'text-gray-300'}`}>{valL || '-'}</td>
                                    <td className={`border border-gray-300 p-1 ${valP ? 'text-pink-700 font-semibold' : 'text-gray-300'}`}>{valP || '-'}</td>
                                  </Fragment>
                                )
                              })}
                              <td className="border border-gray-300 p-1 font-bold text-blue-700 bg-blue-50/50">{rowL || '-'}</td>
                              <td className="border border-gray-300 p-1 font-bold text-pink-700 bg-pink-50/50">{rowP || '-'}</td>
                              <td className="border border-gray-300 p-1 font-semibold text-emerald-700 bg-emerald-50/40">{item.kasusBaru || '-'}</td>
                              <td className="border border-gray-300 p-1 font-semibold text-amber-700 bg-amber-50/40">{item.kasusLama || '-'}</td>
                              <td className="border border-gray-300 p-1 font-extrabold text-[#0F2942]">{rowL + rowP}</td>
                            </tr>
                          )
                        })
                      }
                    </tbody>
                    {data.morbidity.length > 0 && (
                      <tfoot className="bg-slate-200 font-extrabold text-[11px] text-[#0F2942]">
                        <tr>
                          <td colSpan={3} className="border border-gray-300 p-2 text-left">TOTAL KESELURUHAN</td>
                          {ageGroups.map(ag => (
                            <Fragment key={`gt-${ag}`}>
                              <td className="border border-gray-300 p-1 text-blue-800">{grandTotalDemografi[ag].L || '-'}</td>
                              <td className="border border-gray-300 p-1 text-pink-800">{grandTotalDemografi[ag].P || '-'}</td>
                            </Fragment>
                          ))}
                          <td className="border border-gray-300 p-1 text-blue-800">{grandTotalL}</td>
                          <td className="border border-gray-300 p-1 text-pink-800">{grandTotalP}</td>
                          <td className="border border-gray-300 p-1 text-emerald-800">{data.summary.totalKasusBaru}</td>
                          <td className="border border-gray-300 p-1 text-amber-800">{data.summary.totalKasusLama}</td>
                          <td className="border border-gray-300 p-1">{grandTotalCases}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </section>

              {/* ── D.2 Top 10 Penyakit ── */}
              <section>
                <SectionTitle letter="D.2" title="10 Penyakit Terbanyak (Morbiditas Utama)" />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse border border-gray-300">
                    <thead className="bg-[#1E3A5F] text-white">
                      <tr>
                        <th className="border border-slate-500/40 p-2 w-10 text-center">No</th>
                        <th className="border border-slate-500/40 p-2 text-left">Jenis Penyakit</th>
                        <th className="border border-slate-500/40 p-2 text-center">ICD-10</th>
                        <th className="border border-slate-500/40 p-2 text-center text-blue-200">L</th>
                        <th className="border border-slate-500/40 p-2 text-center text-pink-200">P</th>
                        <th className="border border-slate-500/40 p-2 text-center text-emerald-200">Baru</th>
                        <th className="border border-slate-500/40 p-2 text-center text-amber-200">Lama</th>
                        <th className="border border-slate-500/40 p-2 text-center">Total</th>
                        <th className="border border-slate-500/40 p-2 text-center w-24">% Kasus</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topDiseases.length === 0
                        ? <tr><td colSpan={9} className="p-4 text-center text-gray-400 italic">Nihil</td></tr>
                        : data.topDiseases.map((item, idx) => {
                          const total = item.kasusBaru + item.kasusLama
                          const maxTotal = (data.topDiseases[0].kasusBaru + data.topDiseases[0].kasusLama) || 1
                          const barPct = Math.round((total / maxTotal) * 100)
                          return (
                            <tr key={`top-${item.icdCode}`} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                              <td className="border border-gray-300 p-2 text-center font-bold text-gray-500">{idx + 1}</td>
                              <td className="border border-gray-300 p-2">
                                <div className="font-medium text-gray-900">{item.icdName}</div>
                                <div className="mt-1 h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                                  <div className="h-full bg-teal-600 rounded-full" style={{ width: `${barPct}%` }} />
                                </div>
                              </td>
                              <td className="border border-gray-300 p-2 text-center font-mono font-bold text-[#1E3A5F]">{item.icdCode}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-blue-700">{item.totalL ?? 0}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-pink-700">{item.totalP ?? 0}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-emerald-700">{item.kasusBaru || '-'}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-amber-700">{item.kasusLama || '-'}</td>
                              <td className="border border-gray-300 p-2 text-center font-extrabold text-[#0F2942]">{total}</td>
                              <td className="border border-gray-300 p-2 text-center font-bold text-teal-700">{item.percentage ?? 0}%</td>
                            </tr>
                          )
                        })
                      }
                    </tbody>
                  </table>
                </div>
              </section>

              {/* ── E. Data Pelayanan Kesehatan (E.1 – E.4) ── */}
              <section className="space-y-6">
                <SectionTitle letter="E" title="Data Pelayanan Kesehatan Klinik (E.1 – E.4)" />

                {/* E.1 */}
                <div>
                  <h4 className="font-bold text-sm mb-2 text-[#0F2942]">E.1 Rekapitulasi Kunjungan Pasien &amp; Rujukan</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse border border-gray-300">
                      <thead className="bg-[#1E3A5F] text-white text-center">
                        <tr>
                          <th className="border border-slate-500/40 p-2 text-left">Kegiatan</th>
                          <th className="border border-slate-500/40 p-2 text-blue-200">Baru (L)</th>
                          <th className="border border-slate-500/40 p-2 text-pink-200">Baru (P)</th>
                          <th className="border border-slate-500/40 p-2 text-blue-200">Lama (L)</th>
                          <th className="border border-slate-500/40 p-2 text-pink-200">Lama (P)</th>
                          <th className="border border-slate-500/40 p-2 bg-blue-900">Total (L)</th>
                          <th className="border border-slate-500/40 p-2 bg-pink-900">Total (P)</th>
                          <th className="border border-slate-500/40 p-2 bg-[#0F2942]">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="border border-gray-300 p-2 font-semibold">Jumlah Kunjungan Pasien ke Klinik</td>
                          <td className="border border-gray-300 p-2 text-center text-blue-700">{data.visits.baruL ?? 0}</td>
                          <td className="border border-gray-300 p-2 text-center text-pink-700">{data.visits.baruP ?? 0}</td>
                          <td className="border border-gray-300 p-2 text-center text-blue-700">{data.visits.lamaL ?? 0}</td>
                          <td className="border border-gray-300 p-2 text-center text-pink-700">{data.visits.lamaP ?? 0}</td>
                          <td className="border border-gray-300 p-2 text-center font-bold text-blue-800 bg-blue-50">{data.visits.totalL ?? 0}</td>
                          <td className="border border-gray-300 p-2 text-center font-bold text-pink-800 bg-pink-50">{data.visits.totalP ?? 0}</td>
                          <td className="border border-gray-300 p-2 text-center font-extrabold text-[#0F2942] bg-slate-100">{data.visits.total}</td>
                        </tr>
                        <tr>
                          <td className="border border-gray-300 p-2">Rujukan Internal (Antar Poli / Cabang)</td>
                          <td colSpan={7} className="border border-gray-300 p-2 text-center font-bold">{data.visits.rujukanInternal ?? 0} rujukan</td>
                        </tr>
                        <tr>
                          <td className="border border-gray-300 p-2">Rujukan Eksternal (FKRTL / RS / Puskesmas)</td>
                          <td colSpan={7} className="border border-gray-300 p-2 text-center font-bold text-amber-700">
                            {data.visits.rujukanExternal ?? 0} rujukan (Total seluruh rujukan: {data.visits.rujukan})
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {data.visits.byDepartment && data.visits.byDepartment.length > 0 && (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-xs border-collapse border border-gray-300">
                        <thead className="bg-slate-700 text-white text-center">
                          <tr>
                            <th className="border border-slate-500/40 p-2 w-10">No</th>
                            <th className="border border-slate-500/40 p-2 text-left">Kunjungan per Poli / Unit Layanan</th>
                            <th className="border border-slate-500/40 p-2">Baru</th>
                            <th className="border border-slate-500/40 p-2">Lama</th>
                            <th className="border border-slate-500/40 p-2">L</th>
                            <th className="border border-slate-500/40 p-2">P</th>
                            <th className="border border-slate-500/40 p-2">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.visits.byDepartment.map((d, i) => (
                            <tr key={d.name} className={i % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                              <td className="border border-gray-300 p-2 text-center">{i + 1}</td>
                              <td className="border border-gray-300 p-2 font-medium">{d.name}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-emerald-700">{d.baru}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-amber-700">{d.lama}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-blue-700">{d.L}</td>
                              <td className="border border-gray-300 p-2 text-center font-semibold text-pink-700">{d.P}</td>
                              <td className="border border-gray-300 p-2 text-center font-extrabold text-[#0F2942]">{d.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* E.2, E.3, E.4 Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {/* E.2 Dental */}
                  <div className="border border-gray-300 rounded-lg overflow-hidden">
                    <div className="bg-[#1E3A5F] text-white px-4 py-2.5 flex items-center gap-2 text-xs font-bold uppercase">
                      <FaTooth /> E.2 Pelayanan Gigi
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <MiniRow label="Kunjungan Poli Gigi" value={data.dentalServices?.totalVisits ?? 0} />
                        <MiniRow label="Total Tindakan Gigi" value={data.dentalServices?.totalProcedures ?? 0} highlight />
                        {(data.dentalServices?.topProcedures || []).slice(0, 5).map(p => (
                          <MiniRow key={p.name} label={p.name} value={p.count} subtle />
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* E.3 Lab */}
                  <div className="border border-gray-300 rounded-lg overflow-hidden">
                    <div className="bg-teal-700 text-white px-4 py-2.5 flex items-center gap-2 text-xs font-bold uppercase">
                      <FaFlask /> E.3 Pelayanan Laboratorium
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <MiniRow label="Total Order Lab" value={data.labServices?.totalOrders ?? 0} />
                        <MiniRow label="Selesai / Terverifikasi" value={data.labServices?.completedOrders ?? 0} highlight />
                        <MiniRow label="Belum Selesai" value={data.labServices?.pendingOrders ?? 0} />
                        <MiniRow label="Total Parameter Tes" value={data.labServices?.totalTests ?? 0} highlight />
                        {(data.labServices?.topTests || []).slice(0, 3).map(t => (
                          <MiniRow key={t.name} label={t.name} value={t.count} subtle />
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* E.4 Pharmacy */}
                  <div className="border border-gray-300 rounded-lg overflow-hidden">
                    <div className="bg-[#0F2942] text-white px-4 py-2.5 flex items-center gap-2 text-xs font-bold uppercase">
                      <FaPills /> E.4 Pelayanan Kefarmasian
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <MiniRow label="Total Lembar Resep" value={data.pharmacyServices?.totalPrescriptions ?? 0} />
                        <MiniRow label="Sudah Diserahkan (Dispensed)" value={data.pharmacyServices?.dispensed ?? 0} highlight />
                        <MiniRow label="Belum Diserahkan" value={data.pharmacyServices?.pending ?? 0} />
                        <MiniRow label="Item Obat Non-Racikan" value={data.pharmacyServices?.nonRacikanItems ?? 0} />
                        <MiniRow label="Item Obat Racikan" value={data.pharmacyServices?.racikanItems ?? 0} />
                        <MiniRow label="Item Tebus Apotek Luar" value={data.pharmacyServices?.externalItems ?? 0} />
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Note */}
                <div className="p-3.5 bg-slate-50 border-l-4 border-teal-600 rounded-r-lg text-xs text-slate-700 flex gap-2.5">
                  <FiInfo className="flex-shrink-0 mt-0.5 text-teal-700" />
                  <div>
                    <strong>Catatan Metodologi:</strong> Kasus Baru = pertama kali pasien tercatat/terdiagnosa di klinik dalam periode laporan.
                    Kasus Lama = pasien sudah pernah berkunjung/terdiagnosa sebelum periode laporan.
                    Rujukan hanya menghitung surat rujukan berstatus terkirim/selesai. Seluruh angka dihimpun otomatis dari Rekam Medis Elektronik (EMR).
                  </div>
                </div>
              </section>

              {/* ── Blok Pengesahan / Tanda Tangan ── */}
              <div className="pt-6 border-t border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-8 text-center text-sm">
                <div className="space-y-16">
                  <p className="text-gray-600">Penanggung Jawab Pelaporan / Rekam Medis,</p>
                  <div>
                    <div className="mx-auto w-56 border-b border-gray-500" />
                    <p className="text-xs text-gray-500 mt-1">Petugas Rekam Medis / Admin Klinik</p>
                  </div>
                </div>
                <div className="space-y-14">
                  <div>
                    <p className="text-gray-600">{data.clinic.city || 'Bogor'}, {fmtDateId(new Date().toISOString())}</p>
                    <p className="text-gray-600 font-semibold">Mengetahui, Pimpinan Klinik</p>
                  </div>
                  <div>
                    <p className="font-bold text-[#0F2942] underline decoration-gray-500 underline-offset-4">
                      {data.clinic.leaderName || 'Pimpinan Klinik'}
                    </p>
                    <p className="text-xs text-gray-500 mt-1">Pimpinan {data.clinic.name}</p>
                  </div>
                </div>
              </div>

              {/* ── Footer ── */}
              <div className="border-t border-gray-200 pt-4 text-[11px] text-gray-400 flex flex-wrap justify-between gap-2">
                <span>Dicetak: {new Date().toLocaleString('id-ID')}</span>
                <span>Dokumen Resmi Pelaporan Dinas Kesehatan</span>
                <span>LBK – {data.clinic.name}</span>
              </div>

            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SectionTitle({ letter, title, count }: { letter: string; title: string; count?: number }) {
  return (
    <div className="flex items-center gap-3 mb-3 bg-slate-100 rounded-lg pr-3 border-b-2 border-teal-600/40">
      <span className="flex-shrink-0 w-9 h-8 rounded-l-lg bg-[#0F2942] text-white flex items-center justify-center text-xs font-extrabold">
        {letter}
      </span>
      <h3 className="font-bold text-sm uppercase tracking-wide text-[#0F2942]">{title}</h3>
      {count !== undefined && (
        <span className={`ml-auto text-[11px] font-bold px-2.5 py-0.5 rounded-full ${count === 0 ? 'bg-gray-200 text-gray-500' : 'bg-teal-100 text-teal-800'}`}>
          {count === 0 ? 'Nihil' : `${count} data`}
        </span>
      )}
    </div>
  )
}

function InfoPair({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex border-b border-r border-gray-200">
      <div className="w-40 flex-shrink-0 bg-slate-50 px-3 py-2 text-xs font-semibold text-gray-600 border-r border-gray-200">{label}</div>
      <div className="flex-1 px-3 py-2 text-xs font-bold text-gray-900">{value || '-'}</div>
    </div>
  )
}

function MiniRow({ label, value, highlight, subtle }: { label: string; value: number; highlight?: boolean; subtle?: boolean }) {
  return (
    <tr className={`border-b border-gray-100 last:border-b-0 ${subtle ? 'bg-slate-50/70 text-gray-600' : ''}`}>
      <td className={`px-4 py-2 ${subtle ? 'pl-6 italic' : 'font-medium text-gray-700'}`}>{label}</td>
      <td className={`px-4 py-2 text-right w-20 ${highlight ? 'font-extrabold text-teal-700' : 'font-bold text-[#0F2942]'}`}>{value}</td>
    </tr>
  )
}
