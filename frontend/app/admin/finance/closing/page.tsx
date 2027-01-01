'use client'

import { useState, useEffect, useCallback } from 'react'
import api from '@/lib/api'
import {
  FiLock, FiCalendar, FiActivity, FiCheckCircle, FiAlertTriangle,
  FiInfo, FiTrendingUp, FiTrendingDown, FiShield, FiZap, FiRefreshCw,
  FiArrowRight, FiX, FiCheck
} from 'react-icons/fi'
import { useAuthStore } from '@/lib/store/useAuthStore'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { toast } from 'react-hot-toast'

interface ClosingStatus {
  year: number
  isClosed: boolean
  closingJournal: { id: string; referenceNo: string; date: string; description: string } | null
  retainedEarningsAccount: { id: string; code: string; name: string } | null
  summary: {
    totalRevenue: number
    totalExpense: number
    netProfit: number
    activeAccountsCount: number
    totalPLAccounts: number
  }
  checks: {
    totalJournals: number
    unbalancedCount: number
    unbalancedRefs: string[]
    unpostedInvoicesCount: number
    unpostedInvoicesTotal: number
    unpostedCorporateCount: number
    unpostedCorporateTotal: number
    unpostedCorporateRefs: string[]
    negativeCashAccounts: { code: string; name: string; balance: number }[]
  }
  canClose: boolean
}

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(Math.round(Number(amount) || 0))

export default function YearEndClosingPage() {
  const { activeClinicId, user } = useAuthStore()
  const currentYear = new Date().getFullYear()
  const [selectedYear, setSelectedYear] = useState(currentYear - 1)
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [status, setStatus] = useState<ClosingStatus | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [showConfirm, setShowConfirm] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [step, setStep] = useState<1 | 2>(1)

  const yearOptions = Array.from({ length: 5 }, (_, i) => currentYear - 3 + i)
  const requiredPhrase = `TUTUP ${selectedYear}`

  const fetchStatus = useCallback(async () => {
    setLoading(true)
    setErrorMsg('')
    try {
      const { data } = await api.get('/accounting/closing-status', {
        params: { year: selectedYear, clinicId: activeClinicId || undefined },
      })
      setStatus(data)
    } catch (e: any) {
      console.error('Failed to fetch closing status', e)
      setErrorMsg(e?.response?.data?.message || 'Gagal memuat status audit Tutup Buku Tahunan.')
    } finally {
      setLoading(false)
    }
  }, [selectedYear, activeClinicId])

  useEffect(() => {
    fetchStatus()
  }, [fetchStatus])

  // Security Guard
  if (user && !['SUPER_ADMIN', 'ADMIN', 'ACCOUNTING'].includes(user.role)) {
    return (
      <div className="h-[70vh] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 bg-rose-50 border border-rose-100 rounded-2xl flex items-center justify-center mb-5">
          <FiShield className="w-8 h-8 text-rose-600" />
        </div>
        <h1 className="text-xl font-black text-slate-900 mb-2">Akses Terbatas</h1>
        <p className="text-slate-500 text-xs max-w-md mb-6 leading-relaxed">
          Halaman <strong>Tutup Buku Tahunan</strong> hanya dapat diakses oleh <strong>SUPER_ADMIN</strong>, <strong>ADMIN</strong>, dan <strong>ACCOUNTING</strong>.
        </p>
        <Link
          href="/admin"
          className="px-6 py-2.5 bg-slate-900 text-white rounded-xl font-bold text-xs hover:bg-slate-800 transition-colors"
        >
          Kembali ke Dashboard
        </Link>
      </div>
    )
  }

  const handleRunClosing = async () => {
    if (confirmText.trim().toUpperCase() !== requiredPhrase) {
      return toast.error(`Ketik "${requiredPhrase}" untuk mengonfirmasi penutupan.`)
    }
    setProcessing(true)
    setStep(2)
    try {
      await api.post('/accounting/close-year', {
        year: selectedYear,
        clinicId: activeClinicId || undefined,
      })
      toast.success(`Tutup Buku Tahun ${selectedYear} berhasil diproses!`)
      setShowConfirm(false)
      setConfirmText('')
      setStep(1)
      fetchStatus()
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Gagal menjalankan Tutup Buku Tahunan')
      setStep(1)
    } finally {
      setProcessing(false)
    }
  }

  const reAccount = status?.retainedEarningsAccount
  const checks = status?.checks
  const summary = status?.summary
  const warningCount =
    ((checks?.unpostedInvoicesTotal || 0) > 0 ? 1 : 0) +
    ((checks?.unpostedCorporateCount || 0) > 0 ? 1 : 0) +
    ((checks?.negativeCashAccounts?.length || 0) > 0 ? 1 : 0)

  const activeClinic = user?.clinics?.find((c: any) => c.id === activeClinicId) || user?.clinics?.[0]

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-5 space-y-6 min-h-screen pb-28">

      {/* ── EXECUTIVE HEADER ── */}
      <header className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-slate-900 text-indigo-400 flex items-center justify-center shadow-sm shrink-0">
              <FiLock className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
                  Tutup Buku Tahunan (Year-End Closing)
                </h1>
                {activeClinic?.name && (
                  <span className="px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded-full text-[11px] font-bold">
                    {activeClinic.name}
                  </span>
                )}
                {status?.isClosed ? (
                  <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[11px] font-bold">
                    Periode Sudah Ditutup
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-full text-[11px] font-bold">
                    Periode Terbuka
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Prosedur penutupan akun Pendapatan &amp; Beban ke Laba Ditahan dengan verifikasi pra-penutupan (Pre-Flight Audit).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 shadow-sm">
              <FiCalendar className="w-4 h-4 text-indigo-600" />
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Tahun Buku</span>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="bg-transparent text-sm font-black text-slate-900 focus:outline-none cursor-pointer pr-1"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </label>
            <button
              onClick={fetchStatus}
              disabled={loading}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 transition-colors shadow-sm disabled:opacity-60"
            >
              <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Audit Ulang
            </button>
          </div>
        </div>
      </header>

      {/* ── ERROR STATE ── */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-rose-700 text-xs font-semibold">
            <FiAlertTriangle className="w-5 h-5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            onClick={fetchStatus}
            className="px-3.5 py-2 bg-rose-600 text-white rounded-xl text-xs font-bold"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* ── CLOSED BANNER ── */}
      {status?.isClosed && status.closingJournal && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 bg-emerald-100 border border-emerald-200 rounded-xl flex items-center justify-center text-emerald-700 shrink-0">
              <FiCheckCircle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-black text-emerald-900">
                Tahun Buku {selectedYear} Sudah Ditutup Resmi
              </h2>
              <p className="text-xs text-emerald-800 mt-0.5">
                Referensi Jurnal Penutup: <strong className="font-mono">{status.closingJournal.referenceNo}</strong>{' '}
                · Tanggal {new Date(status.closingJournal.date).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })}
              </p>
            </div>
          </div>
          <Link
            href="/admin/finance/reports/general-ledger"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-colors self-start sm:self-auto"
          >
            Lihat Buku Besar <FiArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* LEFT COLUMN */}
        <div className="lg:col-span-2 space-y-6">
          {/* KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Pendapatan</span>
                <FiTrendingUp className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-xl font-black text-emerald-700 tabular-nums">
                {loading ? '...' : formatCurrency(summary?.totalRevenue || 0)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">Akumulasi {selectedYear}</p>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Beban</span>
                <FiTrendingDown className="w-4 h-4 text-rose-600" />
              </div>
              <p className="text-xl font-black text-rose-600 tabular-nums">
                {loading ? '...' : formatCurrency(summary?.totalExpense || 0)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">Termasuk HPP &amp; penyusutan</p>
            </div>

            <div className="bg-slate-900 rounded-2xl shadow-md p-5 text-white">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">Laba / Rugi Bersih</span>
                <FiActivity className="w-4 h-4 text-indigo-400" />
              </div>
              <p className="text-xl font-black text-white tabular-nums">
                {loading ? '...' : formatCurrency(summary?.netProfit || 0)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {summary ? `${summary.activeAccountsCount} akun P&L aktif ditutup` : '—'}
              </p>
            </div>
          </div>

          {/* PRE-FLIGHT AUDIT CHECKLIST */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-black text-slate-900">Checklist Audit Pra-Penutupan ({selectedYear})</h2>
                <p className="text-xs text-slate-500 mt-0.5">Pemeriksaan otomatis dari General Ledger &amp; transaksi operasional</p>
              </div>
              {warningCount > 0 && !status?.isClosed && (
                <span className="px-2.5 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-full text-[11px] font-bold">
                  {warningCount} Catatan Audit
                </span>
              )}
            </div>

            {loading ? (
              <div className="py-12 text-center text-xs font-semibold text-slate-400">Menjalankan audit data {selectedYear}...</div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {/* Check 1: Retained Earnings */}
                <div className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      reAccount ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
                    }`}>
                      {reAccount ? <FiCheck className="w-3.5 h-3.5" /> : <FiX className="w-3.5 h-3.5" />}
                    </span>
                    <div>
                      <p className="font-bold text-slate-900">Pemetaan Akun Laba Ditahan (RETAINED_EARNINGS)</p>
                      <p className="text-slate-500 mt-0.5">
                        {reAccount
                          ? `${reAccount.code} — ${reAccount.name}`
                          : 'Belum dipetakan di System Accounts. Wajib diatur sebelum closing.'}
                      </p>
                    </div>
                  </div>
                  <Link href="/admin/master/system-accounts" className="text-indigo-600 font-bold hover:underline shrink-0">
                    Cek Akun
                  </Link>
                </div>

                {/* Check 2: Journal Balance */}
                <div className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      (checks?.unbalancedCount || 0) === 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
                    }`}>
                      {(checks?.unbalancedCount || 0) === 0 ? <FiCheck className="w-3.5 h-3.5" /> : <FiX className="w-3.5 h-3.5" />}
                    </span>
                    <div>
                      <p className="font-bold text-slate-900">Keseimbangan Jurnal (Debit = Kredit)</p>
                      <p className="text-slate-500 mt-0.5">
                        {(checks?.unbalancedCount || 0) === 0
                          ? `Seluruh ${Number(checks?.totalJournals || 0).toLocaleString('id-ID')} jurnal tahun ${selectedYear} seimbang.`
                          : `Ditemukan ${checks?.unbalancedCount} jurnal tidak seimbang (${checks?.unbalancedRefs.join(', ')}).`}
                      </p>
                    </div>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${
                    (checks?.unbalancedCount || 0) === 0
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}>
                    {(checks?.unbalancedCount || 0) === 0 ? 'Seimbang' : 'Blokir'}
                  </span>
                </div>

                {/* Check 3: Patient Invoices Unposted */}
                <div className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      (checks?.unpostedInvoicesTotal || 0) === 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
                    }`}>
                      {(checks?.unpostedInvoicesTotal || 0) === 0 ? <FiCheck className="w-3.5 h-3.5" /> : <FiAlertTriangle className="w-3.5 h-3.5" />}
                    </span>
                    <div>
                      <p className="font-bold text-slate-900">Invoice Pasien Lunas Belum Posting GL</p>
                      <p className="text-slate-500 mt-0.5">
                        {checks?.unpostedInvoicesCount || 0} invoice · Total {formatCurrency(checks?.unpostedInvoicesTotal || 0)}
                      </p>
                    </div>
                  </div>
                  <Link href="/admin/finance" className="text-indigo-600 font-bold hover:underline shrink-0">
                    Billing
                  </Link>
                </div>

                {/* Check 4: Corporate Invoices Unposted */}
                <div className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      (checks?.unpostedCorporateCount || 0) === 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
                    }`}>
                      {(checks?.unpostedCorporateCount || 0) === 0 ? <FiCheck className="w-3.5 h-3.5" /> : <FiAlertTriangle className="w-3.5 h-3.5" />}
                    </span>
                    <div>
                      <p className="font-bold text-slate-900">Invoice Korporat (B2B) Lunas Belum Posting GL</p>
                      <p className="text-slate-500 mt-0.5">
                        {(checks?.unpostedCorporateCount || 0) === 0
                          ? 'Seluruh tagihan korporat lunas sudah terposting.'
                          : `${checks?.unpostedCorporateCount} invoice (${checks?.unpostedCorporateRefs.join(', ')}) · Total ${formatCurrency(checks?.unpostedCorporateTotal || 0)}`}
                      </p>
                    </div>
                  </div>
                  <Link href="/admin/finance/corporate-billing" className="text-indigo-600 font-bold hover:underline shrink-0">
                    Corporate
                  </Link>
                </div>

                {/* Check 5: Negative Cash/Bank */}
                <div className="px-6 py-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      (checks?.negativeCashAccounts?.length || 0) === 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
                    }`}>
                      {(checks?.negativeCashAccounts?.length || 0) === 0 ? <FiCheck className="w-3.5 h-3.5" /> : <FiAlertTriangle className="w-3.5 h-3.5" />}
                    </span>
                    <div>
                      <p className="font-bold text-slate-900">Rekening Kas/Bank Bersaldo Negatif</p>
                      {(checks?.negativeCashAccounts?.length || 0) === 0 ? (
                        <p className="text-slate-500 mt-0.5">Tidak ada akun kas/bank bersaldo minus per 31 Des {selectedYear}.</p>
                      ) : (
                        <ul className="text-amber-800 mt-1 space-y-0.5">
                          {checks?.negativeCashAccounts.map((acc) => (
                            <li key={acc.code}>
                              <span className="font-mono font-bold">{acc.code}</span> {acc.name}: <strong>{formatCurrency(acc.balance)}</strong>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                  <Link href="/admin/finance/cash-transfer" className="text-indigo-600 font-bold hover:underline shrink-0">
                    Transfer Kas
                  </Link>
                </div>
              </div>
            )}
          </section>

          {/* Explanation Card */}
          <section className="bg-indigo-50/50 rounded-2xl border border-indigo-100 p-5 md:p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-indigo-900">
              <FiInfo className="w-5 h-5 text-indigo-600" />
              <h3 className="text-sm font-black">Mekanisme Jurnal Penutup Standar Akuntansi</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {[
                { title: 'Nol-kan Akun Pendapatan', desc: 'Seluruh saldo akun kategori REVENUE didebit sebesar saldonya agar mulai dari Rp 0 di tahun berikutnya.' },
                { title: 'Nol-kan Akun Beban', desc: 'Seluruh saldo akun kategori EXPENSE dikredit sebesar saldonya agar laporan tahun baru bersih.' },
                { title: 'Pindah ke Laba Ditahan', desc: `Laba/Rugi Bersih tahun ${selectedYear} otomatis dipindahkan ke ${reAccount ? `${reAccount.code} (${reAccount.name})` : 'akun Laba Ditahan'}.` },
                { title: 'Jurnal Resmi Terpisah', desc: `Jurnal bertipe CLOSING dicatat dengan referensi CLOSE-${selectedYear} pada tanggal 31 Desember ${selectedYear}.` },
              ].map((item, i) => (
                <div key={i} className="bg-white/80 rounded-xl border border-indigo-100 p-3.5">
                  <p className="font-bold text-slate-900">{item.title}</p>
                  <p className="text-slate-500 mt-1 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* RIGHT ACTION PANEL */}
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-5 lg:sticky lg:top-6">
            <div className="w-14 h-14 bg-slate-100 border border-slate-200 rounded-2xl flex items-center justify-center text-slate-900 mx-auto">
              {processing ? (
                <FiZap className="w-7 h-7 animate-pulse text-indigo-600" />
              ) : status?.isClosed ? (
                <FiCheckCircle className="w-7 h-7 text-emerald-600" />
              ) : (
                <FiShield className="w-7 h-7 text-slate-800" />
              )}
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-lg font-black text-slate-900">
                {status?.isClosed ? `Tahun ${selectedYear} Terkunci` : `Siap Tutup Buku ${selectedYear}?`}
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                {status?.isClosed
                  ? `Proses tutup buku tahun ${selectedYear} telah selesai dilakukan.`
                  : 'Pastikan seluruh catatan audit di samping telah Anda tinjau sebelum menjalankan penutupan permanen.'}
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Akun Tujuan</span>
                <span className="font-mono font-bold text-slate-900 text-right">
                  {reAccount ? reAccount.code : 'Belum ada'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Transfer Laba/Rugi</span>
                <span className="font-black text-indigo-700 tabular-nums">
                  {formatCurrency(summary?.netProfit || 0)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Referensi Jurnal</span>
                <span className="font-mono font-bold text-slate-700">CLOSE-{selectedYear}</span>
              </div>
            </div>

            {!status?.isClosed && (
              <div className="p-3.5 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 leading-relaxed">
                <strong className="flex items-center gap-1.5 text-rose-700 mb-1">
                  <FiAlertTriangle className="w-3.5 h-3.5" /> Perhatian Penting
                </strong>
                Jurnal penutup bersifat permanen dan akan memindahkan seluruh saldo Laba/Rugi tahun {selectedYear} ke Ekuitas.
              </div>
            )}

            <button
              onClick={() => { setConfirmText(''); setStep(1); setShowConfirm(true) }}
              disabled={loading || processing || !status?.canClose}
              className="w-full py-3.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {loading
                ? 'Mengaudit Data...'
                : status?.isClosed
                  ? `Tahun ${selectedYear} Sudah Ditutup`
                  : !status?.canClose
                    ? 'Belum Memenuhi Syarat Closing'
                    : `Jalankan Tutup Buku ${selectedYear}`}
            </button>
          </div>
        </div>
      </div>

      {/* CONFIRMATION MODAL (With Typed Safety Confirmation) */}
      <AnimatePresence>
        {showConfirm && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="h-1.5 bg-gradient-to-r from-indigo-600 via-slate-800 to-rose-600" />
              <div className="p-6 space-y-5">
                {step === 1 ? (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl flex items-center justify-center shrink-0">
                          <FiAlertTriangle className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-lg font-black text-slate-900">Konfirmasi Tutup Buku {selectedYear}</h2>
                          <p className="text-xs text-slate-500">Tindakan ini permanen dan membuat jurnal resmi CLOSE-{selectedYear}.</p>
                        </div>
                      </div>
                      <button onClick={() => setShowConfirm(false)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
                        <FiX className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Akun Tujuan Ekuitas</span>
                        <span className="font-bold text-slate-900">
                          {reAccount ? `${reAccount.code} (${reAccount.name})` : '-'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Laba / Rugi Dipindahkan</span>
                        <span className="font-black text-indigo-700 tabular-nums">
                          {formatCurrency(summary?.netProfit || 0)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Jumlah Akun P&amp;L Ditutup</span>
                        <span className="font-bold text-slate-900">{summary?.activeAccountsCount || 0} akun</span>
                      </div>
                    </div>

                    <label className="block space-y-1.5 text-xs">
                      <span className="font-bold text-slate-700">
                        Ketik <code className="px-1.5 py-0.5 bg-slate-100 rounded text-rose-700 font-black">{requiredPhrase}</code> untuk mengonfirmasi:
                      </span>
                      <input
                        type="text"
                        value={confirmText}
                        onChange={(e) => setConfirmText(e.target.value)}
                        placeholder={requiredPhrase}
                        className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-100 focus:border-rose-500"
                      />
                    </label>

                    <div className="flex justify-end gap-2.5 pt-1">
                      <button
                        onClick={() => setShowConfirm(false)}
                        className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
                      >
                        Batalkan
                      </button>
                      <button
                        onClick={handleRunClosing}
                        disabled={confirmText.trim().toUpperCase() !== requiredPhrase}
                        className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Ya, Tutup Buku Sekarang
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="py-10 flex flex-col items-center text-center gap-4">
                    <div className="w-16 h-16 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
                    <div>
                      <h2 className="text-lg font-black text-slate-900">Memproses Tutup Buku {selectedYear}...</h2>
                      <p className="text-xs text-slate-500 mt-1">Sedang menghitung saldo akhir dan membuat jurnal penutup CLOSE-{selectedYear}.</p>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}
