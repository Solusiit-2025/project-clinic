'use client'

import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import { FiCalendar, FiSearch, FiPrinter, FiDownload, FiActivity, FiFilter, FiFileText, FiRefreshCw } from 'react-icons/fi'
import { useAuthStore } from '@/lib/store/useAuthStore'
import api from '@/lib/api'
import toast from 'react-hot-toast'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import * as XLSX from 'xlsx'

const formatYMD = (date: Date) => {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const today = new Date()
const firstDay = new Date(today.getFullYear(), today.getMonth(), 1)

export default function DiagnosisReportPage() {
  const { user, activeClinicId } = useAuthStore()
  const activeClinic = user?.clinics?.find((c) => c.id === activeClinicId) || user?.clinics?.[0]
  const clinicName = activeClinic?.name || 'Klinik Yasfina'

  const [data, setData] = useState<any[]>([])
  const [totalRecords, setTotalRecords] = useState(0)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)

  const [startDate, setStartDate] = useState(formatYMD(firstDay))
  const [endDate, setEndDate] = useState(formatYMD(today))
  const [search, setSearch] = useState('')

  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const limit = 20

  useEffect(() => {
    if (activeClinicId) {
      fetchData(1)
    }
  }, [activeClinicId])

  const fetchData = async (currentPage = page) => {
    if (!activeClinicId) return
    setLoading(true)
    try {
      const res = await api.get('/reports/diagnosis', {
        params: {
          startDate,
          endDate,
          clinicId: activeClinicId,
          search: search || undefined,
          page: currentPage,
          limit,
        },
      })
      setData(res.data.data || res.data)
      if (res.data.meta) {
        setTotalPages(res.data.meta.totalPages)
        setTotalRecords(res.data.meta.total)
      }
    } catch (error: any) {
      console.error(error)
      toast.error('Gagal mengambil data laporan diagnosa')
    } finally {
      setLoading(false)
    }
  }

  // Fetch ALL filtered rows (without pagination) for Excel/PDF exports
  const fetchAllFiltered = async (): Promise<any[]> => {
    const res = await api.get('/reports/diagnosis', {
      params: {
        startDate,
        endDate,
        clinicId: activeClinicId,
        search: search || undefined,
      },
    })
    return Array.isArray(res.data) ? res.data : res.data?.data || []
  }

  const handleFilter = () => {
    setPage(1)
    fetchData(1)
  }

  const handlePrint = () => {
    window.print()
  }

  const handleExportExcel = async () => {
    try {
      setExporting(true)
      const rows = await fetchAllFiltered()
      if (!rows.length) {
        toast.error('Tidak ada data untuk diexport')
        return
      }
      const wsData = rows.map((item, idx) => ({
        No: idx + 1,
        Tanggal: new Date(item.recordDate).toLocaleDateString('id-ID'),
        'No. RM': item.patientMRN,
        'Nama Pasien': item.patientName,
        'L/P': item.patientGender,
        'Umur (Thn)': item.patientAge ?? '-',
        Dokter: item.doctorName,
        Diagnosa: item.diagnosis,
        'Kode ICD-10': item.icd10Code || '-',
        'Nama ICD-10': item.icd10Name || '-',
      }))
      const ws = XLSX.utils.json_to_sheet(wsData)
      ws['!cols'] = [
        { wch: 5 }, { wch: 12 }, { wch: 18 }, { wch: 26 }, { wch: 6 },
        { wch: 11 }, { wch: 22 }, { wch: 34 }, { wch: 14 }, { wch: 34 },
      ]
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Laporan_Diagnosa')
      XLSX.writeFile(wb, `Laporan_Diagnosa_${clinicName.replace(/\s+/g, '_')}_${startDate}_${endDate}.xlsx`)
      toast.success(`Berhasil export ${rows.length} baris ke Excel!`)
    } catch {
      toast.error('Gagal mengexport Excel')
    } finally {
      setExporting(false)
    }
  }

  const handleExportPdf = async () => {
    try {
      setExporting(true)
      const rows = await fetchAllFiltered()
      if (!rows.length) {
        toast.error('Tidak ada data untuk diexport')
        return
      }

      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const pageW = doc.internal.pageSize.getWidth()

      // Try loading Plus Jakarta Sans font
      let fontName = 'helvetica'
      try {
        const toB64 = async (url: string) => {
          const r = await fetch(url)
          if (!r.ok) throw new Error('font missing')
          const buf = new Uint8Array(await r.arrayBuffer())
          let bin = ''
          for (let i = 0; i < buf.length; i += 0x8000) {
            bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
          }
          return btoa(bin)
        }
        const [reg, bold] = await Promise.all([
          toB64('/fonts/PlusJakartaSans-Regular.ttf'),
          toB64('/fonts/PlusJakartaSans-Bold.ttf'),
        ])
        doc.addFileToVFS('PlusJakartaSans-Regular.ttf', reg)
        doc.addFont('PlusJakartaSans-Regular.ttf', 'PlusJakartaSans', 'normal')
        doc.addFileToVFS('PlusJakartaSans-Bold.ttf', bold)
        doc.addFont('PlusJakartaSans-Bold.ttf', 'PlusJakartaSans', 'bold')
        fontName = 'PlusJakartaSans'
      } catch {
        fontName = 'helvetica'
      }

      doc.setFillColor(15, 41, 66)
      doc.rect(0, 0, pageW, 2.5, 'F')
      doc.setFont(fontName, 'bold')
      doc.setFontSize(13)
      doc.setTextColor(15, 41, 66)
      doc.text('LAPORAN DIAGNOSA PASIEN', 14, 13)
      doc.setFont(fontName, 'normal')
      doc.setFontSize(8.5)
      doc.setTextColor(71, 85, 105)
      doc.text(`${clinicName}  •  Periode: ${startDate} s/d ${endDate}  •  Total: ${rows.length} rekam medis`, 14, 19)
      if (search.trim()) {
        doc.text(`Filter pencarian: "${search.trim()}"`, 14, 24)
      }

      autoTable(doc, {
        startY: search.trim() ? 28 : 24,
        margin: { left: 14, right: 14, bottom: 14 },
        head: [['No', 'Tanggal', 'No. RM', 'Nama Pasien', 'L/P', 'Umur', 'Dokter', 'Diagnosa', 'ICD-10']],
        body: rows.map((item, idx) => [
          String(idx + 1),
          new Date(item.recordDate).toLocaleDateString('id-ID'),
          item.patientMRN,
          item.patientName,
          item.patientGender,
          item.patientAge !== null && item.patientAge !== undefined ? `${item.patientAge} Thn` : '-',
          item.doctorName,
          item.diagnosis,
          item.icd10Code ? `${item.icd10Code}${item.icd10Name ? ` - ${item.icd10Name}` : ''}` : '-',
        ]),
        theme: 'grid',
        styles: { font: fontName, fontSize: 7, cellPadding: 2, textColor: [15, 23, 42] },
        headStyles: { font: fontName, fillColor: [30, 58, 95], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { halign: 'center', cellWidth: 9 },
          1: { halign: 'center', cellWidth: 20 },
          2: { cellWidth: 28 },
          4: { halign: 'center', cellWidth: 10 },
          5: { halign: 'center', cellWidth: 16 },
        },
      })

      const totalPagesPdf = (doc.internal as any).getNumberOfPages()
      const pageH = doc.internal.pageSize.getHeight()
      for (let i = 1; i <= totalPagesPdf; i++) {
        doc.setPage(i)
        doc.setFont(fontName, 'normal')
        doc.setFontSize(6.5)
        doc.setTextColor(100, 116, 139)
        doc.text(`Dicetak: ${new Date().toLocaleString('id-ID')}  |  ${clinicName}`, 14, pageH - 6)
        doc.text(`Halaman ${i} dari ${totalPagesPdf}`, pageW - 14, pageH - 6, { align: 'right' })
      }

      doc.save(`Laporan_Diagnosa_${clinicName.replace(/\s+/g, '_')}_${startDate}_${endDate}.pdf`)
      toast.success(`PDF berhasil diunduh (${rows.length} baris)!`)
    } catch {
      toast.error('Gagal mengexport PDF')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="w-full space-y-6 animate-fade-in print:p-0 print:m-0 print:block">
      {/* HEADER - Hidden on Print */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-[2rem] shadow-sm border border-gray-100 print:hidden">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-2xl flex items-center justify-center shadow-lg shadow-blue-500/20 text-white">
            <FiActivity className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-gray-900 tracking-tight">Laporan Diagnosa Pasien</h1>
            <p className="text-sm font-medium text-gray-500 mt-1">
              {clinicName} • {totalRecords} rekam medis ditemukan
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleExportExcel}
            disabled={exporting}
            className="px-4 py-2 bg-emerald-600 text-white font-bold rounded-xl hover:bg-emerald-700 transition-colors flex items-center gap-2 text-sm shadow-sm disabled:opacity-50"
          >
            {exporting ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiFileText className="w-4 h-4" />} Excel
          </button>
          <button onClick={handlePrint} className="px-4 py-2 bg-gray-50 text-gray-700 font-bold rounded-xl hover:bg-gray-100 transition-colors flex items-center gap-2 text-sm shadow-sm border border-gray-200">
            <FiPrinter className="w-4 h-4" /> Print
          </button>
          <button
            onClick={handleExportPdf}
            disabled={exporting}
            className="px-4 py-2 bg-[#0F2942] text-white font-bold rounded-xl hover:bg-[#1E3A5F] transition-colors flex items-center gap-2 text-sm shadow-lg disabled:opacity-50"
          >
            {exporting ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiDownload className="w-4 h-4" />} PDF
          </button>
        </div>
      </div>

      {/* FILTERS - Hidden on Print */}
      <div className="bg-white p-6 rounded-[2rem] shadow-sm border border-gray-100 print:hidden space-y-4">
        <div className="flex items-center gap-2 mb-2">
          <FiFilter className="text-blue-500" />
          <h2 className="text-sm font-black text-gray-900 uppercase tracking-widest">Filter Laporan</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 block">Tanggal Mulai</label>
            <div className="relative">
              <FiCalendar className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-2xl text-xs font-bold text-gray-900 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
              />
            </div>
          </div>
          <div>
            <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 block">Tanggal Akhir</label>
            <div className="relative">
              <FiCalendar className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="date"
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-2xl text-xs font-bold text-gray-900 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
              />
            </div>
          </div>
          <div>
            <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 block">Cari Pasien / Diagnosa / ICD</label>
            <div className="relative">
              <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Ketik kata kunci..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleFilter()}
                className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-2xl text-xs font-bold text-gray-900 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
              />
            </div>
          </div>
          <div className="flex items-end">
            <button
              onClick={handleFilter}
              disabled={loading}
              className="w-full py-3 bg-gray-900 text-white font-black text-xs uppercase tracking-widest rounded-2xl hover:bg-gray-800 transition-colors shadow-lg shadow-gray-900/20 disabled:opacity-50"
            >
              {loading ? 'Memuat...' : 'Terapkan Filter'}
            </button>
          </div>
        </div>
      </div>

      {/* PRINT HEADER */}
      <div className="hidden print:block mb-6">
        <h1 className="text-2xl font-bold text-center">Laporan Diagnosa Pasien</h1>
        <p className="text-sm text-center mt-1">{clinicName}</p>
        <p className="text-xs text-center mt-1">Periode: {new Date(startDate).toLocaleDateString('id-ID')} s/d {new Date(endDate).toLocaleDateString('id-ID')}</p>
      </div>

      {/* TABLE DATA */}
      <div className="bg-white rounded-[2rem] shadow-sm border border-gray-100 overflow-hidden print:border-none print:shadow-none print:rounded-none">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100 print:bg-white print:border-black">
                <th className="px-6 py-4 text-[10px] font-black text-gray-500 uppercase tracking-widest print:text-black">Tanggal</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-500 uppercase tracking-widest print:text-black">No. RM</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-500 uppercase tracking-widest print:text-black">Pasien</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-500 uppercase tracking-widest print:text-black">Dokter</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-500 uppercase tracking-widest print:text-black">Diagnosa</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-500 uppercase tracking-widest print:text-black">ICD-10</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 print:divide-black">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-sm font-medium text-gray-400">
                    <div className="flex flex-col items-center justify-center gap-3">
                      <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
                      Memuat data laporan...
                    </div>
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-sm font-medium text-gray-400">
                    Tidak ada data diagnosa pada periode ini.
                  </td>
                </tr>
              ) : (
                data.map((item, idx) => (
                  <motion.tr
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.02 }}
                    key={item.id}
                    className="hover:bg-gray-50/50 transition-colors group print:text-sm"
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-xs font-bold text-gray-900 print:font-normal">
                        {new Date(item.recordDate).toLocaleDateString('id-ID')}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-xs font-black text-gray-900 font-mono bg-gray-100 px-2 py-1 rounded-lg print:bg-transparent print:p-0 print:font-normal">
                        {item.patientMRN}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-sm font-bold text-gray-900 leading-tight print:font-normal">{item.patientName}</p>
                      <p className="text-[10px] font-medium text-gray-500 mt-0.5 print:hidden">
                        {item.patientGender} • {item.patientAge !== null && item.patientAge !== undefined ? `${item.patientAge} Thn` : '-'}
                      </p>
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-xs font-bold text-blue-600 bg-blue-50 px-2 py-1 rounded-lg print:bg-transparent print:text-black print:p-0 print:font-normal">
                        {item.doctorName}
                      </span>
                    </td>
                    <td className="px-6 py-4 min-w-[200px]">
                      <p className="text-xs font-medium text-gray-700 whitespace-pre-wrap">{item.diagnosis}</p>
                    </td>
                    <td className="px-6 py-4">
                      {item.icd10Code ? (
                        <div className="flex flex-col">
                          <span className="text-xs font-black text-emerald-700 bg-emerald-50 px-2 py-1 rounded-lg w-fit print:bg-transparent print:text-black print:p-0 print:font-normal">
                            {item.icd10Code}
                          </span>
                          <span className="text-[10px] text-gray-500 mt-1 line-clamp-2 print:hidden">{item.icd10Name}</span>
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400">-</span>
                      )}
                    </td>
                  </motion.tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* PAGINATION */}
      {totalPages > 1 && (
        <div className="flex justify-between items-center bg-white p-4 rounded-[2rem] shadow-sm border border-gray-100 print:hidden mt-4">
          <button
            onClick={() => {
              const p = page - 1
              setPage(p)
              fetchData(p)
            }}
            disabled={page === 1}
            className="px-4 py-2 bg-gray-50 text-gray-700 font-bold rounded-xl hover:bg-gray-100 transition-colors flex items-center gap-2 text-sm shadow-sm border border-gray-200 disabled:opacity-50"
          >
            Sebelumnya
          </button>
          <span className="text-xs font-bold text-gray-500">Halaman {page} dari {totalPages}</span>
          <button
            onClick={() => {
              const p = page + 1
              setPage(p)
              fetchData(p)
            }}
            disabled={page === totalPages}
            className="px-4 py-2 bg-gray-50 text-gray-700 font-bold rounded-xl hover:bg-gray-100 transition-colors flex items-center gap-2 text-sm shadow-sm border border-gray-200 disabled:opacity-50"
          >
            Berikutnya
          </button>
        </div>
      )}
    </div>
  )
}
