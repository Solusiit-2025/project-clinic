'use client'

import { useState, useEffect, useCallback } from 'react'
import { FiPrinter, FiDownload, FiRefreshCw, FiAlertCircle } from 'react-icons/fi'
import api from '@/lib/api'
import { AnnualReportData, generateAnnualReportPdf } from '@/lib/generateAnnualReportPdf'
import { toast } from 'react-hot-toast'

const fmtRp = (v: number) => {
  const n = Math.round(Number(v) || 0)
  return n < 0 ? `(Rp ${Math.abs(n).toLocaleString('id-ID')})` : `Rp ${n.toLocaleString('id-ID')}`
}

const fmtRpDec = (v: number) => {
  const n = Number(v) || 0
  const abs = Math.abs(n).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n < 0 ? `(Rp ${abs})` : `Rp ${abs}`
}

export default function AnnualReportTab() {
  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState(currentYear - 1)
  const [report, setReport] = useState<AnnualReportData | null>(null)
  const [loading, setLoading] = useState(true)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const yearOptions = Array.from({ length: 5 }, (_, i) => currentYear - 3 + i)

  const fetchReport = useCallback(async () => {
    setLoading(true)
    setErrorMsg('')
    try {
      const { data } = await api.get('/executive/annual-report', { params: { year } })
      setReport(data)
    } catch (e: any) {
      setErrorMsg(e?.response?.data?.message || 'Gagal memuat Laporan Keuangan Tahunan.')
    } finally {
      setLoading(false)
    }
  }, [year])

  useEffect(() => {
    fetchReport()
  }, [fetchReport])

  const handlePdf = async (mode: 'download' | 'preview') => {
    if (!report) return
    try {
      setPdfBusy(true)
      await generateAnnualReportPdf(report, mode)
      if (mode === 'download') toast.success(`PDF Laporan Tahunan ${report.year} berhasil diunduh`)
    } catch (e: any) {
      toast.error('Gagal membuat PDF: ' + (e?.message || 'Unknown error'))
    } finally {
      setPdfBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-300 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
            <span className="uppercase tracking-wider text-slate-500">Tahun Buku</span>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-[#0F2942] focus:outline-none focus:border-[#0F2942]"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
          {report && (
            <span className={`text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 border ${
              report.isClosed
                ? 'border-emerald-700 text-emerald-800 bg-emerald-50'
                : 'border-amber-700 text-amber-800 bg-amber-50'
            }`}>
              {report.isClosed ? `Closed · ${report.closingJournal?.referenceNo}` : 'Open / Pra-Penutupan'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={fetchReport}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
          >
            <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          <button
            onClick={() => handlePdf('preview')}
            disabled={!report || pdfBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-[#0F2942] bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F2942] disabled:opacity-50"
          >
            <FiPrinter className="w-3.5 h-3.5" />
            Preview PDF
          </button>
          <button
            onClick={() => handlePdf('download')}
            disabled={!report || pdfBusy}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#0F2942] hover:bg-[#163a5c] text-xs font-semibold text-white disabled:opacity-50"
          >
            <FiDownload className="w-3.5 h-3.5" />
            {pdfBusy ? 'Memproses...' : 'Download PDF Resmi'}
          </button>
        </div>
      </div>

      {loading && (
        <div className="bg-white border border-slate-300 py-20 text-center text-xs font-semibold text-slate-500">
          Menyusun Laporan Keuangan Tahunan {year}...
        </div>
      )}

      {!loading && errorMsg && (
        <div className="bg-white border border-red-300 p-6 flex items-center gap-3 text-xs text-red-800">
          <FiAlertCircle className="w-5 h-5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!loading && report && (
        <article className="bg-white border border-slate-300 p-6 md:p-10 space-y-8 text-slate-900">
          {/* Paper Letterhead */}
          <div className="border-b-2 border-[#0F2942] pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">
                Laporan Keuangan &amp; Kinerja Tahunan
              </p>
              <h2 className="text-xl md:text-2xl font-bold text-[#0F2942] tracking-tight mt-0.5 uppercase">
                {report.clinic.name}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                {report.clinic.address}
                {report.clinic.phone && report.clinic.phone !== '-' ? ` · Telp: ${report.clinic.phone}` : ''}
              </p>
            </div>
            <div className="sm:text-right text-xs text-slate-600">
              <p className="font-bold text-[#0F2942] text-sm">Tahun Buku {report.year}</p>
              <p>1 Januari {report.year} s.d. 31 Desember {report.year}</p>
              <p className="text-[11px] text-slate-400">Disajikan dalam Rupiah (IDR)</p>
            </div>
          </div>

          {/* I. Ikhtisar Utama */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2942] border-b border-slate-300 pb-1.5">
              I. Ikhtisar Keuangan Utama
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-300 divide-y sm:divide-y-0 sm:divide-x divide-slate-300">
              {[
                { label: 'Total Pendapatan', value: fmtRp(report.profitLoss.totalRevenue), note: `Rasio Beban ${report.profitLoss.expenseRatio.toFixed(1)}%` },
                { label: 'Total Beban Operasional', value: fmtRp(report.profitLoss.totalExpense), note: 'Termasuk HPP & Penyusutan' },
                { label: 'Laba (Rugi) Bersih', value: fmtRp(report.profitLoss.netProfit), note: `Net Margin ${report.profitLoss.netMargin.toFixed(2)}%`, cls: report.profitLoss.netProfit >= 0 ? 'text-emerald-800' : 'text-red-800' },
                { label: 'Total Aset (31 Des)', value: fmtRp(report.balanceSheet.totalAssets), note: `Ekuitas ${fmtRp(report.balanceSheet.totalEquity)}` },
              ].map((k, i) => (
                <div key={i} className="p-4">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{k.label}</p>
                  <p className={`text-lg font-bold tabular-nums mt-1 ${k.cls || 'text-[#0F2942]'}`}>{k.value}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{k.note}</p>
                </div>
              ))}
            </div>
          </section>

          {/* II. Rasio Keuangan & Operasional */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2942] border-b border-slate-300 pb-1.5 mb-2">
                II. Rasio Keuangan Utama
              </h3>
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead className="bg-[#0F2942] text-white">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Rasio</th>
                    <th className="px-3 py-2 text-right font-semibold">Nilai</th>
                    <th className="px-3 py-2 text-left font-semibold">Basis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {[
                    ['Net Profit Margin', `${report.ratios.netMargin.toFixed(2)}%`, 'Laba / Pendapatan'],
                    ['Expense Ratio', `${report.ratios.expenseRatio.toFixed(2)}%`, 'Beban / Pendapatan'],
                    ['Current Ratio', report.ratios.currentRatio !== null ? `${report.ratios.currentRatio.toFixed(2)}x` : 'N/A', 'Aset Lancar / Hutang'],
                    ['Debt to Equity (DER)', `${report.ratios.debtToEquity.toFixed(2)}%`, 'Kewajiban / Ekuitas'],
                    ['Return on Equity (ROE)', `${report.ratios.roe.toFixed(2)}%`, 'Laba / Ekuitas'],
                    ['Asset Turnover', `${report.ratios.assetTurnover.toFixed(2)}x`, 'Pendapatan / Aset'],
                  ].map(([name, val, basis], i) => (
                    <tr key={i} className={i % 2 === 1 ? 'bg-slate-50' : ''}>
                      <td className="px-3 py-2 font-medium text-slate-800">{name}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#0F2942]">{val}</td>
                      <td className="px-3 py-2 text-slate-500">{basis}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2942] border-b border-slate-300 pb-1.5 mb-2">
                III. Indikator Operasional
              </h3>
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead className="bg-[#0F2942] text-white">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Indikator</th>
                    <th className="px-3 py-2 text-right font-semibold">Realisasi {report.year}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {[
                    ['Total Kunjungan Pasien', `${report.operations.totalVisits.toLocaleString('id-ID')} kunjungan`],
                    ['Pasien Unik Dilayani', `${report.operations.uniquePatients.toLocaleString('id-ID')} pasien`],
                    ['Registrasi Pasien Baru', `${report.operations.newPatients.toLocaleString('id-ID')} pasien`],
                    ['Total Resep Farmasi', `${report.operations.totalPrescriptions.toLocaleString('id-ID')} resep`],
                    ['Total Order Laboratorium', `${report.operations.totalLabOrders.toLocaleString('id-ID')} order`],
                    ['ARPV (Pendapatan / Kunjungan)', fmtRp(report.operations.arpv)],
                  ].map(([name, val], i) => (
                    <tr key={i} className={i % 2 === 1 ? 'bg-slate-50' : ''}>
                      <td className="px-3 py-2 font-medium text-slate-800">{name}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#0F2942]">{val}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* IV. Laba Rugi Tahunan */}
          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2942] border-b border-slate-300 pb-1.5">
              IV. Laporan Laba Rugi Tahun Buku {report.year}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead className="bg-[#0F2942] text-white">
                  <tr>
                    <th className="px-3 py-2 text-left w-32 font-semibold">Kode Akun</th>
                    <th className="px-3 py-2 text-left font-semibold">Nama Akun</th>
                    <th className="px-3 py-2 text-right w-48 font-semibold">Tahun {report.year} (IDR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr className="bg-slate-100 font-bold text-[#0F2942]">
                    <td colSpan={3} className="px-3 py-2">PENDAPATAN OPERASIONAL</td>
                  </tr>
                  {report.profitLoss.revenues.map((r) => (
                    <tr key={r.code}>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{r.code}</td>
                      <td className="px-3 py-1.5">{r.name}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(r.amount)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-[#0F2942] border-t border-slate-400">
                    <td />
                    <td className="px-3 py-2">JUMLAH PENDAPATAN</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRpDec(report.profitLoss.totalRevenue)}</td>
                  </tr>

                  <tr className="bg-slate-100 font-bold text-[#0F2942]">
                    <td colSpan={3} className="px-3 py-2">BEBAN OPERASIONAL &amp; HPP</td>
                  </tr>
                  {report.profitLoss.expenses.map((e) => (
                    <tr key={e.code}>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{e.code}</td>
                      <td className="px-3 py-1.5">{e.name}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(e.amount)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-[#0F2942] border-t border-slate-400">
                    <td />
                    <td className="px-3 py-2">JUMLAH BEBAN OPERASIONAL</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRpDec(report.profitLoss.totalExpense)}</td>
                  </tr>

                  <tr className="bg-[#0F2942] text-white font-bold">
                    <td />
                    <td className="px-3 py-2.5">LABA (RUGI) BERSIH TAHUN BERJALAN</td>
                    <td className="px-3 py-2.5 text-right tabular-nums border-b-4 border-double border-white/60">
                      {fmtRpDec(report.profitLoss.netProfit)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* V. Neraca */}
          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2942] border-b border-slate-300 pb-1.5">
              V. Laporan Posisi Keuangan (Neraca) Per 31 Desember {report.year}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead className="bg-[#0F2942] text-white">
                  <tr>
                    <th className="px-3 py-2 text-left w-32 font-semibold">Kode Akun</th>
                    <th className="px-3 py-2 text-left font-semibold">Nama Akun</th>
                    <th className="px-3 py-2 text-right w-48 font-semibold">Saldo 31 Des {report.year} (IDR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr className="bg-slate-100 font-bold text-[#0F2942]"><td colSpan={3} className="px-3 py-2">ASET (AKTIVA)</td></tr>
                  {report.balanceSheet.assets.map((a) => (
                    <tr key={a.code}>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{a.code}</td>
                      <td className="px-3 py-1.5">{a.name}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(a.balance)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-[#0F2942] border-t border-slate-400">
                    <td />
                    <td className="px-3 py-2">TOTAL ASET (AKTIVA)</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRpDec(report.balanceSheet.totalAssets)}</td>
                  </tr>

                  <tr className="bg-slate-100 font-bold text-[#0F2942]"><td colSpan={3} className="px-3 py-2">KEWAJIBAN (LIABILITIES)</td></tr>
                  {report.balanceSheet.liabilities.length === 0 ? (
                    <tr><td className="px-3 py-1.5 text-slate-400">—</td><td className="px-3 py-1.5 text-slate-500">Tidak ada saldo kewajiban</td><td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(0)}</td></tr>
                  ) : report.balanceSheet.liabilities.map((l) => (
                    <tr key={l.code}>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{l.code}</td>
                      <td className="px-3 py-1.5">{l.name}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(l.balance)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-bold text-[#0F2942] border-t border-slate-400">
                    <td />
                    <td className="px-3 py-2">TOTAL KEWAJIBAN</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRpDec(report.balanceSheet.totalLiabilities)}</td>
                  </tr>

                  <tr className="bg-slate-100 font-bold text-[#0F2942]"><td colSpan={3} className="px-3 py-2">EKUITAS (MODAL)</td></tr>
                  {report.balanceSheet.equity.map((e) => (
                    <tr key={e.code}>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{e.code}</td>
                      <td className="px-3 py-1.5">{e.name}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(e.balance)}</td>
                    </tr>
                  ))}
                  {!report.isClosed && (
                    <tr>
                      <td className="px-3 py-1.5 font-mono text-slate-600">3-9999</td>
                      <td className="px-3 py-1.5">Laba (Rugi) Tahun Berjalan {report.year}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRpDec(report.balanceSheet.currentYearEarnings)}</td>
                    </tr>
                  )}
                  <tr className="bg-[#0F2942] text-white font-bold">
                    <td />
                    <td className="px-3 py-2.5">TOTAL KEWAJIBAN &amp; EKUITAS (PASIVA)</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{fmtRpDec(report.balanceSheet.totalPasiva)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={`text-[11px] font-semibold ${Math.abs(report.balanceSheet.diff) < 1 ? 'text-emerald-800' : 'text-red-800'}`}>
              Validasi Neraca — Selisih (Aktiva − Pasiva): {fmtRpDec(report.balanceSheet.diff)}{' '}
              {Math.abs(report.balanceSheet.diff) < 1 ? '(SEIMBANG)' : '(PERLU PENYESUAIAN)'}
            </p>
          </section>

          {/* VI. Ringkasan Bulanan */}
          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F2942] border-b border-slate-300 pb-1.5">
              VI. Rekapitulasi Kinerja Bulanan ({report.year})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead className="bg-[#0F2942] text-white">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Bulan</th>
                    <th className="px-3 py-2 text-right font-semibold">Kunjungan</th>
                    <th className="px-3 py-2 text-right font-semibold">Pendapatan</th>
                    <th className="px-3 py-2 text-right font-semibold">Beban</th>
                    <th className="px-3 py-2 text-right font-semibold">Laba Bersih</th>
                    <th className="px-3 py-2 text-right font-semibold">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {report.monthly.map((m, i) => (
                    <tr key={m.month} className={i % 2 === 1 ? 'bg-slate-50' : ''}>
                      <td className="px-3 py-1.5 font-semibold text-slate-800">{m.label}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.visits.toLocaleString('id-ID')}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRp(m.revenue)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtRp(m.expense)}</td>
                      <td className={`px-3 py-1.5 text-right font-semibold tabular-nums ${m.profit < 0 ? 'text-red-800' : 'text-slate-900'}`}>
                        {fmtRp(m.profit)}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.margin.toFixed(1)}%</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-200 font-bold text-[#0F2942] border-t-2 border-[#0F2942]">
                    <td className="px-3 py-2">TOTAL</td>
                    <td className="px-3 py-2 text-right tabular-nums">{report.operations.totalVisits.toLocaleString('id-ID')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRp(report.profitLoss.totalRevenue)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRp(report.profitLoss.totalExpense)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtRp(report.profitLoss.netProfit)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{report.profitLoss.netMargin.toFixed(1)}%</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* VII. Pengesahan */}
          <section className="pt-6 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-2 gap-10 text-xs text-center">
            <div className="space-y-16">
              <p className="text-slate-600">Disusun Oleh,</p>
              <div>
                <div className="w-56 mx-auto border-t border-slate-900 pt-1.5 font-bold text-slate-900">
                  Bagian Keuangan &amp; Akuntansi
                </div>
                <p className="text-[11px] text-slate-500">Finance &amp; Accounting Department</p>
              </div>
            </div>
            <div className="space-y-16">
              <p className="text-slate-600">
                {report.clinic.city || 'Bogor'}, Mengetahui / Disetujui Oleh,
              </p>
              <div>
                <div className="w-56 mx-auto border-t border-slate-900 pt-1.5 font-bold text-slate-900">
                  {report.clinic.leaderName || 'Direktur'}
                </div>
                <p className="text-[11px] text-slate-500">Pimpinan / Direktur {report.clinic.name}</p>
              </div>
            </div>
          </section>
        </article>
      )}
    </div>
  )
}
