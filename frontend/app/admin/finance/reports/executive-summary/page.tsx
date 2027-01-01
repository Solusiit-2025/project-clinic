'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  Legend, ComposedChart, Line,
} from 'recharts'
import {
  FiTrendingUp, FiTrendingDown, FiDollarSign, FiUsers,
  FiAlertTriangle, FiRefreshCw, FiPackage, FiActivity,
  FiCheckCircle, FiCreditCard, FiShield, FiBarChart2,
  FiArrowUp, FiArrowDown, FiClock, FiHome, FiUserPlus,
  FiPrinter, FiInfo, FiChevronDown, FiChevronUp, FiArrowLeft, FiFileText,
} from 'react-icons/fi'
import AnnualReportTab from './AnnualReportTab'
import api from '@/lib/api'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'

// ── Color Palette (Executive Hospital Palette) ─────────────────────────
const COLORS = ['#4f46e5', '#059669', '#d97706', '#e11d48', '#0284c7', '#7c3aed', '#0d9488', '#db2777']

// ── Formatters (Safe for negative values) ──────────────────────────────
const fmtRp = (value: number | null | undefined) => {
  const n = Number(value) || 0
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(2)} M`
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(1)} jt`
  if (abs >= 1_000) return `${sign}Rp ${(abs / 1_000).toFixed(0)} rb`
  return `${sign}Rp ${Math.round(abs).toLocaleString('id-ID')}`
}

const fmtRpFull = (value: number | null | undefined) => {
  const n = Number(value) || 0
  const sign = n < 0 ? '-' : ''
  return `${sign}Rp ${Math.round(Math.abs(n)).toLocaleString('id-ID')}`
}

const fmtAxis = (v: number) => {
  const sign = v < 0 ? '-' : ''
  const abs = Math.abs(v)
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}M`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(0)}jt`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(0)}rb`
  return `${v}`
}

const fmtPct = (n: number | null | undefined) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`
}

// ── Trend Badge ────────────────────────────────────────────────────────
function TrendBadge({ value, suffix = '%' }: { value: number | null | undefined; suffix?: string }) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return <span className="text-[11px] font-semibold text-slate-400">—</span>
  }
  const isPos = value >= 0
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full border ${
      isPos
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : 'bg-rose-50 text-rose-700 border-rose-200'
    }`}>
      {isPos ? <FiArrowUp className="w-3 h-3" /> : <FiArrowDown className="w-3 h-3" />}
      {Math.abs(value).toFixed(1)}{suffix}
    </span>
  )
}

// ── KPI Card ───────────────────────────────────────────────────────────
function KpiCard({
  label, value, sub, trend, icon: Icon, color, bg, border = 'border-slate-200/80',
}: {
  label: string
  value: string
  sub?: string
  trend?: number | null
  icon: any
  color: string
  bg: string
  border?: string
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`bg-white rounded-2xl border ${border} shadow-sm p-5 hover:shadow-md transition-all flex flex-col gap-3`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className={`w-10 h-10 ${bg} rounded-xl flex items-center justify-center flex-shrink-0`}>
          <Icon className={`w-5 h-5 ${color}`} />
        </div>
        {trend !== undefined && trend !== null && <TrendBadge value={trend} />}
      </div>
      <div>
        <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{label}</p>
        <p className="text-xl lg:text-2xl font-black text-slate-900 tracking-tight mt-1 tabular-nums leading-tight">
          {value}
        </p>
        {sub && <p className="text-xs text-slate-500 mt-1">{sub}</p>}
      </div>
    </motion.div>
  )
}

// ── Section Header ─────────────────────────────────────────────────────
function SectionHeader({
  icon: Icon, title, subtitle, badge, action,
}: {
  icon: any
  title: string
  subtitle?: string
  badge?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-center flex-shrink-0">
          <Icon className="w-5 h-5 text-indigo-600" />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-black text-slate-900 tracking-tight">{title}</h2>
            {badge && (
              <span className="text-[11px] font-bold px-2.5 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-full">
                {badge}
              </span>
            )}
          </div>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  )
}

// ── Executive Guide Panel (Professional Collapsible) ───────────────────
function ExecutiveGuide({
  title, description, bullets, tip,
}: {
  title: string
  description: string
  bullets: { label: string; text: string }[]
  tip?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`rounded-2xl border transition-all overflow-hidden print:hidden ${
      open ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-200/80 hover:border-indigo-200'
    }`}>
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-5 py-3.5 text-left gap-4"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${
            open ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-indigo-600'
          }`}>
            <FiInfo className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-800">{title}</p>
            <p className="text-[11px] text-slate-500 truncate">{description}</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 flex-shrink-0">
          {open ? 'Tutup Panduan' : 'Panduan Indikator'}
          {open ? <FiChevronUp className="w-4 h-4" /> : <FiChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-4 border-t border-indigo-200/70 pt-4">
          <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {bullets.map((b, i) => (
              <div key={i} className="bg-white rounded-xl border border-indigo-100 p-3.5">
                <p className="text-[11px] font-black text-slate-800 uppercase tracking-wide">{b.label}</p>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{b.text}</p>
              </div>
            ))}
          </div>
          {tip && (
            <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
              <FiAlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="text-xs text-amber-800 leading-relaxed">
                <span className="font-bold">Rekomendasi Manajemen: </span>
                {tip}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Custom Recharts Tooltip ────────────────────────────────────────────
const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-slate-200 shadow-xl rounded-xl p-3.5 text-xs space-y-1.5 min-w-[200px]">
      <p className="font-black text-slate-900 pb-2 border-b border-slate-100">{label}</p>
      {payload.map((p: any, i: number) => (
        <div key={i} className="flex justify-between items-center gap-6">
          <span className="flex items-center gap-2 text-slate-600 font-semibold">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
            {p.name}
          </span>
          <span className="font-bold text-slate-900 tabular-nums">
            {typeof p.value === 'number' && Math.abs(p.value) >= 1000
              ? fmtRpFull(p.value)
              : (p.value?.toLocaleString?.('id-ID') ?? p.value)}
          </span>
        </div>
      ))}
    </div>
  )
}

// ── Month Selector ─────────────────────────────────────────────────────
function MonthFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="inline-flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 shadow-sm">
      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Periode</span>
      <input
        type="month"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="text-xs font-bold text-slate-800 bg-transparent focus:outline-none cursor-pointer"
      />
    </label>
  )
}

// ══════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ══════════════════════════════════════════════════════════════════════
export default function ExecutiveSummaryPage() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [isClient, setIsClient] = useState(false)
  const [activeTab, setActiveTab] = useState<'annual' | 'profitability' | 'cash' | 'receivable' | 'doctor' | 'inventory' | 'kpi' | 'trend' | 'branch'>('annual')
  const [selectedBucket, setSelectedBucket] = useState<any>(null)

  const currentMonthStr = format(new Date(), 'yyyy-MM')
  const [doctorMonth, setDoctorMonth] = useState<string>(currentMonthStr)
  const [kpiMonth, setKpiMonth] = useState<string>(currentMonthStr)
  const [branchMonth, setBranchMonth] = useState<string>(currentMonthStr)

  useEffect(() => { setIsClient(true) }, [])

  const fetchData = useCallback(async () => {
    try {
      setRefreshing(true)
      setErrorMsg('')
      const res = await api.get(
        `/executive/executive-summary?doctorMonth=${doctorMonth}&kpiMonth=${kpiMonth}&branchMonth=${branchMonth}`
      )
      setData(res.data)
    } catch (e: any) {
      console.error('Executive summary error', e)
      setErrorMsg(e?.response?.data?.message || e?.message || 'Gagal memuat data Executive Summary.')
    } finally {
      setRefreshing(false)
      setLoading(false)
    }
  }, [doctorMonth, kpiMonth, branchMonth])

  useEffect(() => { fetchData() }, [fetchData])

  if (loading) {
    return (
      <div className="h-[65vh] flex flex-col items-center justify-center gap-4">
        <div className="w-11 h-11 border-[3px] border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
        <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Menyusun Laporan Eksekutif...</p>
      </div>
    )
  }

  if (errorMsg && !data) {
    return (
      <div className="h-[65vh] flex flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="w-14 h-14 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center border border-rose-100">
          <FiAlertTriangle className="w-7 h-7" />
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-900">Gagal Memuat Executive Summary</h2>
          <p className="text-sm text-slate-500 mt-1">{errorMsg}</p>
        </div>
        <button
          onClick={() => { setLoading(true); fetchData() }}
          className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 transition-colors shadow-sm"
        >
          <FiRefreshCw className="w-4 h-4" /> Coba Lagi
        </button>
      </div>
    )
  }

  const p = data?.profitability || {}
  const cb = data?.cashBank || {}
  const ag = data?.aging || {}
  const dp = data?.doctorPerformance || {}
  const inv = data?.inventoryFinancial || {}
  const kpi = data?.kpi || {}
  const mt = data?.monthlyTrend || []
  const br = data?.branchRanking || []
  const totalReceivableAll = (ag.totalReceivable || 0) + (ag.unpaidRegular || 0)
  const over90Value = ag.buckets?.[3]?.value || 0

  const TABS = [
    { key: 'annual',        label: 'Laporan Tahunan', icon: FiFileText },
    { key: 'profitability', label: 'Profitabilitas',  icon: FiDollarSign },
    { key: 'cash',          label: 'Kas & Bank',      icon: FiCreditCard },
    { key: 'receivable',    label: 'Aging Piutang',   icon: FiShield },
    { key: 'doctor',        label: 'Kinerja Dokter',  icon: FiUsers },
    { key: 'inventory',     label: 'Inventaris',      icon: FiPackage },
    { key: 'kpi',           label: 'KPI Bisnis',      icon: FiActivity },
    { key: 'trend',         label: 'Tren 12 Bulan',   icon: FiTrendingUp },
    { key: 'branch',        label: 'Antar Cabang',    icon: FiHome },
  ] as const

  const generatedLabel = data?.generatedAt
    ? format(new Date(data.generatedAt), 'dd MMMM yyyy, HH:mm', { locale: localeId })
    : '—'

  return (
    <div className="space-y-6 pb-14 w-full">

      {/* ── EXECUTIVE HEADER (Hospital Boardroom Style) ── */}
      <header className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 rounded-2xl p-6 md:p-8 relative overflow-hidden shadow-lg print:bg-white print:text-slate-900 print:shadow-none print:border print:border-slate-300">
        <div className="absolute -top-16 -right-16 w-72 h-72 bg-indigo-500/15 blur-[90px] rounded-full pointer-events-none print:hidden" />
        <div className="absolute -bottom-20 left-10 w-56 h-56 bg-emerald-500/10 blur-[80px] rounded-full pointer-events-none print:hidden" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                href="/admin"
                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-200 hover:text-white transition-colors print:hidden"
              >
                <FiArrowLeft className="w-3.5 h-3.5" /> Dashboard
              </Link>
              <span className="text-white/25 print:hidden">/</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-300 uppercase tracking-widest">
                <FiBarChart2 className="w-3.5 h-3.5" />
                Laporan Eksekutif Direksi
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight print:text-slate-900">
              Executive Summary
            </h1>
            <p className="text-xs text-slate-300 print:text-slate-600">
              Analisis terpadu keuangan, likuiditas, piutang, kinerja dokter, inventaris, dan KPI operasional · Diperbarui {generatedLabel} WIB
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 print:hidden">
            <button
              onClick={fetchData}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-white text-xs font-bold transition-all disabled:opacity-60"
            >
              <FiRefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-500 hover:bg-indigo-400 rounded-xl text-white text-xs font-bold transition-all shadow-sm"
            >
              <FiPrinter className="w-3.5 h-3.5" />
              Cetak / PDF
            </button>
          </div>
        </div>

        {/* Executive Top KPI Strip */}
        <div className="relative z-10 mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            {
              label: 'Pendapatan Bulan Ini',
              value: fmtRpFull(p.thisMonth?.revenue || 0),
              sub: `Bulan lalu: ${fmtRp(p.lastMonth?.revenue || 0)}`,
              trend: p.mom?.revenue,
              icon: FiTrendingUp,
              iconColor: 'text-emerald-400',
            },
            {
              label: 'Laba / Rugi Bersih Bulan Ini',
              value: fmtRpFull(p.thisMonth?.profit || 0),
              sub: `Margin: ${(p.thisMonth?.margin || 0).toFixed(1)}%`,
              trend: p.mom?.profit,
              icon: FiDollarSign,
              iconColor: (p.thisMonth?.profit || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400',
            },
            {
              label: 'Total Kas & Bank',
              value: fmtRpFull(cb.total || 0),
              sub: `Cash Runway: ${cb.runway || 0} hari`,
              trend: null,
              icon: FiCreditCard,
              iconColor: 'text-sky-400',
            },
            {
              label: 'Total Piutang Belum Tertagih',
              value: fmtRpFull(totalReceivableAll),
              sub: over90Value > 0 ? `>90 hari: ${fmtRp(over90Value)}` : 'Tidak ada piutang >90 hari',
              trend: null,
              icon: FiAlertTriangle,
              iconColor: over90Value > 0 ? 'text-rose-400' : 'text-amber-400',
            },
          ].map((item, i) => {
            const Icon = item.icon
            return (
              <div key={i} className="bg-white/10 backdrop-blur-sm border border-white/10 rounded-xl p-4 print:border-slate-200">
                <div className="flex items-center justify-between mb-2">
                  <Icon className={`w-4 h-4 ${item.iconColor}`} />
                  {item.trend !== null && item.trend !== undefined && <TrendBadge value={item.trend} />}
                </div>
                <p className="text-[11px] font-semibold text-slate-300">{item.label}</p>
                <p className="text-lg font-black text-white mt-0.5 tabular-nums print:text-slate-900">{item.value}</p>
                <p className="text-[11px] text-slate-400 mt-1">{item.sub}</p>
              </div>
            )
          })}
        </div>
      </header>

      {/* ── CLEAN TAB NAVIGATION ── */}
      <nav className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-1.5 flex gap-1 overflow-x-auto print:hidden">
        {TABS.map((tab) => {
          const TabIcon = tab.icon
          const active = activeTab === tab.key
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex-shrink-0 inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-200'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <TabIcon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          )
        })}
      </nav>

      {/* ══════════════════════════════════════════════════════
          TAB 0: LAPORAN TAHUNAN (REALISTIC HOSPITAL BOARD REPORT)
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'annual' && <AnnualReportTab />}

      {/* ══════════════════════════════════════════════════════
          TAB 1: PROFITABILITAS
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'profitability' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiDollarSign}
            title="Analisis Profitabilitas"
            subtitle="Perbandingan pendapatan, beban operasional, laba bersih, dan margin berdasarkan Jurnal Akuntansi"
            badge="Bulan Ini vs Bulan Lalu"
          />

          <ExecutiveGuide
            title="Cara membaca analisis profitabilitas"
            description="Menilai apakah rumah sakit/klinik menghasilkan laba atau rugi dengan membandingkan seluruh pendapatan (Revenue) terhadap beban operasional (Expense) dari General Ledger."
            bullets={[
              { label: 'Pendapatan (Revenue)', text: 'Total pengakuan pendapatan layanan, farmasi, dan laboratorium yang tercatat di jurnal akuntansi.' },
              { label: 'Beban Operasional', text: 'Seluruh biaya operasional: jasa dokter, obat/HPP, gaji, penyusutan aset, utilitas, dan biaya umum.' },
              { label: 'Laba / Rugi Bersih', text: 'Pendapatan dikurangi seluruh beban. Nilai positif berarti laba bersih; negatif berarti defisit/rugi.' },
              { label: 'Net Margin (%)', text: 'Persentase laba bersih dari setiap Rp 100 pendapatan. Benchmark sehat layanan klinik/RS umumnya 15%–30%.' },
              { label: 'MoM (Month-over-Month)', text: 'Pertumbuhan dibandingkan bulan sebelumnya untuk mendeteksi tren jangka pendek.' },
              { label: 'YoY (Year-over-Year)', text: 'Pertumbuhan tahun berjalan (YTD) dibandingkan periode sama tahun lalu.' },
            ]}
            tip="Jika margin menurun atau laba negatif, evaluasi pos beban terbesar di Laporan Laba Rugi dan pastikan seluruh tagihan korporat/asuransi sudah ditagih."
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KpiCard
              label="Pendapatan Bulan Ini"
              value={fmtRpFull(p.thisMonth?.revenue || 0)}
              sub={`Bulan lalu: ${fmtRpFull(p.lastMonth?.revenue || 0)}`}
              trend={p.mom?.revenue}
              icon={FiTrendingUp}
              color="text-emerald-600"
              bg="bg-emerald-50"
            />
            <KpiCard
              label="Beban Operasional Bulan Ini"
              value={fmtRpFull(p.thisMonth?.expense || 0)}
              sub={`Bulan lalu: ${fmtRpFull(p.lastMonth?.expense || 0)}`}
              icon={FiTrendingDown}
              color="text-rose-600"
              bg="bg-rose-50"
            />
            <KpiCard
              label="Laba / Rugi Bersih"
              value={fmtRpFull(p.thisMonth?.profit || 0)}
              sub={`Net Margin: ${(p.thisMonth?.margin || 0).toFixed(1)}%`}
              trend={p.mom?.profit}
              icon={FiDollarSign}
              color={(p.thisMonth?.profit || 0) >= 0 ? 'text-indigo-600' : 'text-rose-600'}
              bg={(p.thisMonth?.profit || 0) >= 0 ? 'bg-indigo-50' : 'bg-rose-50'}
            />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
            <div className="mb-4">
              <h3 className="text-sm font-black text-slate-900">Pendapatan vs Beban vs Laba Bersih (12 Bulan)</h3>
              <p className="text-xs text-slate-500 mt-0.5">Visualisasi performa finansial bulanan</p>
            </div>
            {isClient && (
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={mt} margin={{ top: 8, right: 12, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} tickFormatter={fmtAxis} width={54} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
                    <Bar dataKey="revenue" name="Pendapatan" fill="#059669" radius={[5, 5, 0, 0]} opacity={0.9} />
                    <Bar dataKey="expense" name="Beban" fill="#e11d48" radius={[5, 5, 0, 0]} opacity={0.85} />
                    <Line type="monotone" dataKey="profit" name="Laba Bersih" stroke="#4f46e5" strokeWidth={2.5} dot={{ fill: '#4f46e5', r: 3.5 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* YoY Comparison (Static Tailwind classes — never purged) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
              <div className="flex items-center gap-2 mb-2 text-emerald-700">
                <FiTrendingUp className="w-4 h-4" />
                <span className="text-xs font-black uppercase tracking-wider">Pendapatan Tahun Berjalan (YTD)</span>
              </div>
              <p className="text-2xl font-black text-slate-900 tabular-nums">{fmtRpFull(p.thisYear?.revenue || 0)}</p>
              <div className="flex items-center gap-2.5 mt-2">
                <TrendBadge value={p.yoy?.revenue} />
                <span className="text-xs text-slate-500">vs tahun lalu ({fmtRpFull(p.lastYear?.revenue || 0)})</span>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
              <div className="flex items-center gap-2 mb-2 text-indigo-700">
                <FiDollarSign className="w-4 h-4" />
                <span className="text-xs font-black uppercase tracking-wider">Laba Bersih Tahun Berjalan (YTD)</span>
              </div>
              <p className="text-2xl font-black text-slate-900 tabular-nums">{fmtRpFull(p.thisYear?.profit || 0)}</p>
              <div className="flex items-center gap-2.5 mt-2">
                <TrendBadge value={p.yoy?.profit} />
                <span className="text-xs text-slate-500">vs tahun lalu ({fmtRpFull(p.lastYear?.profit || 0)})</span>
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 2: KAS & BANK
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'cash' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiCreditCard}
            title="Posisi Kas & Bank Real-Time"
            subtitle="Saldo likuiditas aktual pada seluruh rekening bank dan kas klinik"
          />

          <ExecutiveGuide
            title="Cara membaca likuiditas kas & bank"
            description="Mengukur kemampuan klinik memenuhi kewajiban operasional jangka pendek menggunakan saldo kas/bank aktual dan rata-rata pengeluaran harian."
            bullets={[
              { label: 'Total Kas & Bank', text: 'Akumulasi saldo bersih seluruh rekening bank dan kas yang terdaftar pada COA.' },
              { label: 'Burn Rate Harian', text: 'Rata-rata pengeluaran operasional per hari berdasarkan total beban bulan berjalan.' },
              { label: 'Cash Runway', text: 'Estimasi daya tahan kas tanpa pemasukan baru. Target ideal manajemen adalah di atas 90 hari.' },
            ]}
            tip="Apabila terdapat rekening kas/bank berstatus Defisit (saldo negatif), hentikan sementara pembebanan transaksi pengeluaran baru dari akun tersebut dan gunakan rekening kas/bank lain yang memiliki saldo mencukupi agar tidak terjadi anomali pencatatan keuangan. Segera lakukan pengisian kembali (top-up) melalui menu Transfer Kas atau rekonsiliasi mutasi Buku Besar."
          />

          {/* Dynamic Deficit Warning & Actionable Recommendation */}
          {(() => {
            const deficitAccounts = (cb.accounts || []).filter((a: any) => (Number(a.balance) || 0) < 0)
            const healthyAccounts = (cb.accounts || []).filter((a: any) => (Number(a.balance) || 0) > 0)
            if (deficitAccounts.length === 0) return null
            return (
              <div className="bg-rose-50/90 border border-rose-200 rounded-2xl p-5 md:p-6 shadow-sm space-y-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center flex-shrink-0">
                    <FiAlertTriangle className="w-5 h-5 text-rose-600" />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <h3 className="text-sm font-black text-rose-900 uppercase tracking-wide">
                      Peringatan Defisit Saldo Kas / Bank ({deficitAccounts.length} Akun)
                    </h3>
                    <p className="text-xs text-rose-800 leading-relaxed">
                      Terdeteksi akun kas/bank dengan saldo negatif:{' '}
                      <span className="font-bold">
                        {deficitAccounts.map((a: any) => `${a.bankName} (${fmtRpFull(a.balance)})`).join(', ')}
                      </span>.
                      Dalam standar tata kelola keuangan rumah sakit, saldo kas/bank tidak seharusnya bernilai minus karena dapat menimbulkan anomali laporan Neraca dan arus kas.
                    </p>
                  </div>
                </div>

                <div className="bg-white/80 border border-rose-200/80 rounded-xl p-4 space-y-2.5 text-xs text-slate-700 leading-relaxed">
                  <p className="font-black text-slate-900 uppercase tracking-wider text-[11px]">
                    Rekomendasi Tindakan Segera:
                  </p>
                  <ul className="list-disc pl-5 space-y-1.5">
                    <li>
                      <span className="font-bold text-slate-900">Alihkan sumber transaksi pengeluaran:</span>{' '}
                      Untuk seluruh transaksi pembayaran dan pengeluaran operasional berikutnya, silakan{' '}
                      <span className="font-semibold text-indigo-700">memilih rekening kas atau bank lain yang bersaldo positif</span>
                      {healthyAccounts.length > 0
                        ? ` (misalnya ${healthyAccounts.map((a: any) => `${a.bankName} — ${fmtRpFull(a.balance)}`).join(', ')})`
                        : ''}
                      {' '}guna mencegah anomali saldo semakin besar.
                    </li>
                    <li>
                      <span className="font-bold text-slate-900">Lakukan pengisian kembali (Replenishment / Top-Up):</span>{' '}
                      Catat transfer dana dari rekening bank utama ke akun yang defisit sebesar kebutuhan aktual agar saldo kembali normal (≥ Rp 0).
                    </li>
                    <li>
                      <span className="font-bold text-slate-900">Audit mutasi Buku Besar:</span>{' '}
                      Periksa kemungkinan adanya transaksi pengeluaran yang salah pilih akun, duplikasi input, atau setoran penerimaan kas yang belum dijurnal.
                    </li>
                  </ul>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 print:hidden">
                  <Link
                    href="/admin/finance/cash-transfer"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm"
                  >
                    <FiCreditCard className="w-3.5 h-3.5" />
                    Transfer Kas / Top-Up
                  </Link>
                  <Link
                    href="/admin/finance/reports/general-ledger"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-bold transition-colors"
                  >
                    <FiBarChart2 className="w-3.5 h-3.5" />
                    Audit Buku Besar
                  </Link>
                </div>
              </div>
            )
          })()}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KpiCard label="Total Kas & Bank" value={fmtRpFull(cb.total || 0)} sub="Seluruh rekening aktif" icon={FiCreditCard} color="text-sky-600" bg="bg-sky-50" />
            <KpiCard label="Burn Rate Harian" value={fmtRpFull(cb.burnRate || 0)} sub="Rata-rata beban per hari" icon={FiTrendingDown} color="text-amber-600" bg="bg-amber-50" />
            <KpiCard
              label="Cash Runway"
              value={`${cb.runway || 0} hari`}
              sub={cb.runway > 90 ? 'Likuiditas sangat aman (>90 hari)' : cb.runway > 30 ? 'Perlu pemantauan arus kas' : 'Likuiditas kritis (<30 hari)'}
              icon={FiClock}
              color={cb.runway > 90 ? 'text-emerald-600' : cb.runway > 30 ? 'text-amber-600' : 'text-rose-600'}
              bg={cb.runway > 90 ? 'bg-emerald-50' : cb.runway > 30 ? 'bg-amber-50' : 'bg-rose-50'}
            />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <h3 className="text-sm font-black text-slate-900">Rincian Saldo per Rekening</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3">No</th>
                    <th className="px-4 py-3">Nama Bank / Akun</th>
                    <th className="px-4 py-3">No. Rekening / Pemegang</th>
                    <th className="px-4 py-3">Cabang</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {(cb.accounts || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">Belum ada data rekening bank.</td>
                    </tr>
                  ) : (cb.accounts || []).map((acc: any, i: number) => (
                    <tr key={i} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-6 py-3.5 font-bold text-slate-400">{i + 1}</td>
                      <td className="px-4 py-3.5 font-bold text-slate-900">{acc.bankName}</td>
                      <td className="px-4 py-3.5 text-slate-600">{acc.accountNumber} · {acc.accountName}</td>
                      <td className="px-4 py-3.5 font-semibold text-indigo-700">{acc.branch}</td>
                      <td className="px-4 py-3.5">
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          acc.balance > 0
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : acc.balance < 0
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}>
                          {acc.balance > 0 ? 'Aktif' : acc.balance < 0 ? 'Defisit' : 'Kosong'}
                        </span>
                      </td>
                      <td className={`px-6 py-3.5 text-right font-black tabular-nums ${acc.balance < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                        {fmtRpFull(acc.balance || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {(cb.accounts || []).length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-50 border-t-2 border-slate-200">
                      <td colSpan={5} className="px-6 py-3.5 text-xs font-black text-slate-700 uppercase tracking-wider">Total Saldo Kas &amp; Bank</td>
                      <td className="px-6 py-3.5 text-right text-base font-black text-indigo-700 tabular-nums">{fmtRpFull(cb.total || 0)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {isClient && (cb.accounts || []).some((a: any) => a.balance > 0) && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
              <h3 className="text-sm font-black text-slate-900 mb-4">Distribusi Saldo Positif per Rekening</h3>
              <div className="h-[250px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={(cb.accounts || []).filter((a: any) => a.balance > 0)}
                      dataKey="balance"
                      nameKey="bankName"
                      cx="50%"
                      cy="50%"
                      outerRadius={90}
                      innerRadius={52}
                      paddingAngle={3}
                    >
                      {(cb.accounts || []).filter((a: any) => a.balance > 0).map((_: any, i: number) => (
                        <Cell key={i} fill={COLORS[i % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: any) => fmtRpFull(v)} />
                    <Legend formatter={(v) => <span className="text-xs font-semibold text-slate-700">{v}</span>} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 3: PIUTANG AGING
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'receivable' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiShield}
            title="Aging Piutang (B2B / BPJS / Asuransi)"
            subtitle="Klasifikasi umur tagihan untuk mempercepat penagihan dan menjaga arus kas"
            badge={`Total B2B: ${fmtRpFull(ag.totalReceivable || 0)}`}
          />

          <ExecutiveGuide
            title="Cara membaca laporan aging piutang"
            description="Mengelompokkan tagihan yang belum dibayar berdasarkan lama keterlambatan agar tim penagihan memprioritaskan piutang berisiko tinggi."
            bullets={[
              { label: '0–30 Hari (Lancar)', text: 'Tagihan masih dalam periode verifikasi normal oleh BPJS, asuransi, atau mitra korporat.' },
              { label: '31–60 Hari (Perhatian)', text: 'Mulai lakukan follow-up aktif dan pastikan kelengkapan dokumen klaim.' },
              { label: '61–90 Hari & >90 Hari', text: 'Risiko piutang macet tinggi — segera eskalasikan ke PIC mitra atau manajemen.' },
            ]}
            tip="Klik salah satu baris bucket umur piutang di bawah untuk melihat daftar rincian invoice-nya."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Piutang B2B / Klaim" value={fmtRpFull(ag.totalReceivable || 0)} sub="Corporate / BPJS / Asuransi" icon={FiShield} color="text-indigo-600" bg="bg-indigo-50" />
            <KpiCard label="Piutang Pasien Umum" value={fmtRpFull(ag.unpaidRegular || 0)} sub={`${ag.unpaidRegularCount || 0} invoice belum lunas`} icon={FiUsers} color="text-amber-600" bg="bg-amber-50" />
            <KpiCard label="Kritis (>90 Hari)" value={fmtRpFull(over90Value)} sub={`${ag.buckets?.[3]?.count || 0} invoice`} icon={FiAlertTriangle} color="text-rose-600" bg="bg-rose-50" />
            <KpiCard label="Total Piutang Gabungan" value={fmtRpFull(totalReceivableAll)} sub="Seluruh kategori piutang" icon={FiDollarSign} color="text-slate-700" bg="bg-slate-100" />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-black text-slate-900">Distribusi Umur Piutang B2B</h3>
              <span className="text-xs text-slate-400">Klik baris untuk membuka rincian</span>
            </div>
            <div className="space-y-4">
              {(ag.buckets || []).map((bucket: any, i: number) => {
                const barColors: Record<string, string> = { emerald: 'bg-emerald-500', amber: 'bg-amber-500', orange: 'bg-orange-500', rose: 'bg-rose-500' }
                const txtColors: Record<string, string> = { emerald: 'text-emerald-700', amber: 'text-amber-700', orange: 'text-orange-700', rose: 'text-rose-700' }
                const expanded = selectedBucket?.label === bucket.label
                return (
                  <div key={i} className="space-y-2">
                    <button
                      onClick={() => setSelectedBucket(expanded ? null : bucket)}
                      className="w-full text-left group"
                    >
                      <div className="flex flex-wrap justify-between items-center gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <span className={`w-2.5 h-2.5 rounded-full ${barColors[bucket.color]}`} />
                          <span className="text-xs font-bold text-slate-800">{bucket.label}</span>
                          <span className="text-[11px] font-semibold text-slate-500">({bucket.count} invoice)</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`text-sm font-black tabular-nums ${txtColors[bucket.color]}`}>
                            {fmtRpFull(bucket.value)}
                          </span>
                          <span className="text-xs text-slate-400 font-semibold">({bucket.pct}%)</span>
                        </div>
                      </div>
                      <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
                        <div className={`h-full ${barColors[bucket.color]} rounded-full transition-all`} style={{ width: `${bucket.pct}%` }} />
                      </div>
                    </button>

                    {expanded && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl overflow-hidden mt-2">
                        {(bucket.details || []).length === 0 ? (
                          <div className="p-5 text-center text-xs text-slate-400 font-semibold">Tidak ada invoice pada rentang umur ini.</div>
                        ) : (
                          <div className="overflow-x-auto max-h-72 overflow-y-auto">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead className="bg-slate-100 sticky top-0 text-[11px] font-bold text-slate-500 uppercase">
                                <tr>
                                  <th className="px-4 py-2.5">Tanggal</th>
                                  <th className="px-4 py-2.5">Mitra / Pasien</th>
                                  <th className="px-4 py-2.5">Umur</th>
                                  <th className="px-4 py-2.5 text-right">Total Invoice</th>
                                  <th className="px-4 py-2.5 text-right">Sisa Tagihan</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70">
                                {bucket.details.map((inv: any, idx: number) => (
                                  <tr key={idx} className="hover:bg-white transition-colors">
                                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                                      {format(new Date(inv.invoiceDate), 'dd MMM yyyy', { locale: localeId })}
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <p className="font-bold text-slate-900">{inv.name}</p>
                                      <p className="text-[11px] text-indigo-600 font-semibold">{inv.type}</p>
                                    </td>
                                    <td className="px-4 py-2.5 whitespace-nowrap">
                                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold text-white ${barColors[bucket.color]}`}>
                                        {inv.days} hari
                                      </span>
                                    </td>
                                    <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">{fmtRpFull(inv.total)}</td>
                                    <td className="px-4 py-2.5 text-right font-black text-rose-600 tabular-nums">{fmtRpFull(inv.outstanding)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {(ag.topDebtors || []).length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100">
                <h3 className="text-sm font-black text-slate-900">Top Debitor Terbesar</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {ag.topDebtors.map((d: any, i: number) => (
                  <div key={i} className="flex items-center justify-between px-6 py-3.5 hover:bg-slate-50/70">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black flex-shrink-0 ${
                        d.days > 90 ? 'bg-rose-50 text-rose-700' : d.days > 60 ? 'bg-orange-50 text-orange-700' : 'bg-amber-50 text-amber-700'
                      }`}>
                        {i + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{d.partner}</p>
                        <p className="text-[11px] text-slate-500">{d.type} · Cabang {d.branch}</p>
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0 ml-4">
                      <p className="text-sm font-black text-slate-900 tabular-nums">{fmtRpFull(d.amount)}</p>
                      <p className={`text-[11px] font-bold ${d.days > 90 ? 'text-rose-600' : d.days > 60 ? 'text-orange-600' : 'text-amber-600'}`}>
                        {d.days} hari
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(ag.topDebtors || []).length === 0 && (ag.totalReceivable || 0) === 0 && (
            <div className="bg-emerald-50 rounded-2xl border border-emerald-200 p-8 text-center">
              <FiCheckCircle className="w-9 h-9 text-emerald-600 mx-auto mb-2" />
              <p className="font-bold text-emerald-800">Tidak ada piutang B2B yang outstanding</p>
              <p className="text-xs text-emerald-700 mt-1">Seluruh tagihan korporat/asuransi sudah terbayar.</p>
            </div>
          )}
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 4: KINERJA DOKTER
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'doctor' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiUsers}
            title="Kinerja Finansial Dokter"
            subtitle="Kontribusi pendapatan, beban jasa medik, net kontribusi, dan ARPV per dokter"
            action={<MonthFilter value={doctorMonth} onChange={setDoctorMonth} />}
          />

          <ExecutiveGuide
            title="Cara membaca kinerja finansial dokter"
            description="Membantu manajemen memahami kontribusi pendapatan bersih per dokter untuk evaluasi skema jasa medik dan perencanaan jadwal praktik."
            bullets={[
              { label: 'Net Kontribusi', text: 'Pendapatan dikurangi jasa medik/komisi dokter. Nilai ini menjadi kontribusi bersih untuk menutup biaya tetap klinik.' },
              { label: 'Rasio Komisi (%)', text: 'Persentase komisi terhadap pendapatan. Rasio ideal berada di bawah 30%; di atas 40% perlu ditinjau ulang.' },
              { label: 'ARPV', text: 'Rata-rata pendapatan per kunjungan pasien yang ditangani dokter tersebut.' },
            ]}
          />

          {(dp.data || []).length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-12 text-center text-slate-400">
              <FiUsers className="w-10 h-10 mx-auto mb-2 text-slate-300" />
              <p className="text-sm font-bold">Belum ada data kinerja dokter pada periode ini</p>
            </div>
          ) : (
            <>
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
                <h3 className="text-sm font-black text-slate-900 mb-4">Top 10 Pendapatan per Dokter</h3>
                {isClient && (
                  <div className="h-[280px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dp.data.slice(0, 10)} layout="vertical" margin={{ top: 0, right: 20, left: 20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                        <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={fmtAxis} />
                        <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#334155', fontWeight: 600 }} width={130} />
                        <Tooltip content={<CustomTooltip />} />
                        <Bar dataKey="revenue" name="Pendapatan" radius={[0, 5, 5, 0]}>
                          {dp.data.slice(0, 10).map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <tr>
                        <th className="px-5 py-3 text-left">#</th>
                        <th className="px-4 py-3 text-left">Dokter</th>
                        <th className="px-4 py-3 text-left">Spesialisasi</th>
                        <th className="px-4 py-3 text-right">Pasien</th>
                        <th className="px-4 py-3 text-right">Pendapatan</th>
                        <th className="px-4 py-3 text-right">Komisi</th>
                        <th className="px-4 py-3 text-right">Net Kontribusi</th>
                        <th className="px-4 py-3 text-left">Rasio Komisi</th>
                        <th className="px-5 py-3 text-right">ARPV</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dp.data.map((doc: any, i: number) => (
                        <tr key={doc.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-5 py-3.5">
                            <span className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-black ${
                              i === 0 ? 'bg-amber-100 text-amber-800' : i === 1 ? 'bg-slate-200 text-slate-700' : i === 2 ? 'bg-orange-100 text-orange-700' : 'bg-slate-100 text-slate-500'
                            }`}>
                              {i + 1}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 font-bold text-slate-900 whitespace-nowrap">{doc.name}</td>
                          <td className="px-4 py-3.5 text-slate-500">{doc.specialization || 'Dokter Umum'}</td>
                          <td className="px-4 py-3.5 text-right font-bold text-slate-700 tabular-nums">{doc.patients}</td>
                          <td className="px-4 py-3.5 text-right font-black text-emerald-700 tabular-nums whitespace-nowrap">{fmtRpFull(doc.revenue)}</td>
                          <td className="px-4 py-3.5 text-right font-bold text-rose-600 tabular-nums whitespace-nowrap">{fmtRpFull(doc.commission)}</td>
                          <td className={`px-4 py-3.5 text-right font-black tabular-nums whitespace-nowrap ${doc.netContribution >= 0 ? 'text-indigo-700' : 'text-rose-600'}`}>
                            {fmtRpFull(doc.netContribution)}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-2 min-w-[100px]">
                              <div className="h-2 flex-1 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${doc.commissionRatio > 40 ? 'bg-rose-500' : doc.commissionRatio > 25 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                  style={{ width: `${Math.min(doc.commissionRatio, 100)}%` }}
                                />
                              </div>
                              <span className={`font-bold tabular-nums ${doc.commissionRatio > 40 ? 'text-rose-600' : doc.commissionRatio > 25 ? 'text-amber-600' : 'text-emerald-700'}`}>
                                {doc.commissionRatio}%
                              </span>
                            </div>
                          </td>
                          <td className="px-5 py-3.5 text-right font-bold text-slate-700 tabular-nums whitespace-nowrap">{fmtRpFull(doc.arpv)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 5: INVENTARIS FINANSIAL
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'inventory' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiPackage}
            title="Valuasi Inventaris Finansial"
            subtitle="Total nilai stok fisik, risiko kedaluwarsa, dead stock, dan produk bernilai tinggi"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="Total Nilai Inventaris" value={fmtRpFull(inv.totalValue || 0)} sub="Seluruh stok aktif" icon={FiPackage} color="text-indigo-600" bg="bg-indigo-50" />
            <KpiCard label="Nilai Stok Kedaluwarsa" value={fmtRpFull(inv.expiredValue || 0)} sub="Potensi kerugian" icon={FiAlertTriangle} color="text-rose-600" bg="bg-rose-50" />
            <KpiCard label="Nilai Dead Stock" value={fmtRpFull(inv.deadStockValue || 0)} sub={`${inv.deadStockCount || 0} produk lambat bergerak`} icon={FiClock} color="text-amber-600" bg="bg-amber-50" />
            <KpiCard
              label="Rasio Stok Sehat"
              value={`${inv.totalValue > 0 ? Math.round(((inv.totalValue - inv.expiredValue - inv.deadStockValue) / inv.totalValue) * 100) : 100}%`}
              sub="Aktif & likuid"
              icon={FiCheckCircle}
              color="text-emerald-600"
              bg="bg-emerald-50"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
              <h3 className="text-sm font-black text-slate-900 mb-4">Distribusi Nilai per Kategori</h3>
              {isClient && (inv.categoryBreakdown || []).length > 0 ? (
                <div className="h-[250px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={inv.categoryBreakdown} dataKey="value" nameKey="category" cx="50%" cy="50%" outerRadius={90} innerRadius={50} paddingAngle={3}>
                        {(inv.categoryBreakdown || []).map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                      </Pie>
                      <Tooltip formatter={(v: any) => fmtRpFull(v)} />
                      <Legend formatter={(v) => <span className="text-xs font-semibold text-slate-700">{v}</span>} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-[250px] flex items-center justify-center text-slate-400 text-xs">Tidak ada data kategori</div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100">
                <h3 className="text-sm font-black text-slate-900">Top 10 Produk Bernilai Tertinggi</h3>
              </div>
              <div className="divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
                {(inv.top10 || []).map((prod: any, i: number) => (
                  <div key={i} className="flex items-center justify-between px-6 py-3 hover:bg-slate-50/70">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-xs font-black text-slate-400 w-5">{i + 1}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{prod.name}</p>
                        <p className="text-[11px] text-slate-500">{prod.code} · {prod.branch} · Qty: {prod.qty.toLocaleString('id-ID')}</p>
                      </div>
                    </div>
                    <span className="text-xs font-black text-indigo-700 tabular-nums flex-shrink-0 ml-3">{fmtRpFull(prod.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 6: KPI BISNIS
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'kpi' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiActivity}
            title="KPI Operasional & Benchmark Bisnis"
            subtitle="Perbandingan kinerja aktual terhadap target standar industri kesehatan"
            action={<MonthFilter value={kpiMonth} onChange={setKpiMonth} />}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="ARPV (Revenue / Kunjungan)" value={fmtRpFull(kpi.arpv || 0)} sub="Rata-rata per pasien" icon={FiDollarSign} color="text-emerald-600" bg="bg-emerald-50" />
            <KpiCard label="Biaya per Pasien" value={fmtRpFull(kpi.costPerPatient || 0)} sub="Efisiensi operasional" icon={FiTrendingDown} color="text-rose-600" bg="bg-rose-50" />
            <KpiCard label="Gross Profit Margin" value={`${kpi.grossMargin || 0}%`} sub={(kpi.grossMargin || 0) >= 30 ? 'Di atas target (>30%)' : 'Di bawah target (>30%)'} icon={FiBarChart2} color={(kpi.grossMargin || 0) >= 30 ? 'text-emerald-600' : 'text-amber-600'} bg={(kpi.grossMargin || 0) >= 30 ? 'bg-emerald-50' : 'bg-amber-50'} />
            <KpiCard label="Patient Retention Rate" value={`${kpi.retentionRate || 0}%`} sub={(kpi.retentionRate || 0) >= 40 ? 'Loyalitas baik (>40%)' : 'Perlu ditingkatkan'} icon={FiUsers} color={(kpi.retentionRate || 0) >= 40 ? 'text-emerald-600' : 'text-amber-600'} bg={(kpi.retentionRate || 0) >= 40 ? 'bg-emerald-50' : 'bg-amber-50'} />
            <KpiCard label="No-Show Rate" value={`${kpi.noShowRate || 0}%`} sub={(kpi.noShowRate || 0) <= 10 ? 'Terkendali (<10%)' : 'Perlu pengingat janji'} icon={FiAlertTriangle} color={(kpi.noShowRate || 0) <= 10 ? 'text-emerald-600' : 'text-rose-600'} bg={(kpi.noShowRate || 0) <= 10 ? 'bg-emerald-50' : 'bg-rose-50'} />
            <KpiCard label="Kunjungan Bulan Ini" value={Number(kpi.thisMonthPatients || 0).toLocaleString('id-ID')} sub={`Bulan lalu: ${Number(kpi.lastMonthPatients || 0).toLocaleString('id-ID')}`} trend={kpi.momPatients} icon={FiUserPlus} color="text-indigo-600" bg="bg-indigo-50" />
            <KpiCard label="Total Database Pasien" value={Number(kpi.totalPatients || 0).toLocaleString('id-ID')} sub="Seluruh pasien terdaftar" icon={FiUsers} color="text-sky-600" bg="bg-sky-50" />
            <KpiCard label="Margin Tahun Ini (YTD)" value={`${(p.thisYear?.margin || 0).toFixed(1)}%`} sub={`Tahun lalu: ${(p.lastYear?.margin || 0).toFixed(1)}%`} trend={p.yoy?.profit} icon={FiTrendingUp} color="text-violet-600" bg="bg-violet-50" />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <h3 className="text-sm font-black text-slate-900">Matriks Benchmark Industri Kesehatan</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="px-6 py-3">Indikator Kinerja</th>
                    <th className="px-4 py-3 text-right">Capaian Aktual</th>
                    <th className="px-4 py-3">Target Standar</th>
                    <th className="px-6 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[
                    { metric: 'ARPV (Average Revenue Per Visit)', actual: fmtRpFull(kpi.arpv || 0), target: 'Rp 150.000 – Rp 300.000', status: (kpi.arpv || 0) >= 150000 ? 'ok' : 'warn' },
                    { metric: 'Gross Profit Margin', actual: `${kpi.grossMargin || 0}%`, target: '> 30%', status: (kpi.grossMargin || 0) >= 30 ? 'ok' : 'warn' },
                    { metric: 'Patient Retention Rate', actual: `${kpi.retentionRate || 0}%`, target: '> 40%', status: (kpi.retentionRate || 0) >= 40 ? 'ok' : 'warn' },
                    { metric: 'No-Show Rate (Janji Temu)', actual: `${kpi.noShowRate || 0}%`, target: '< 10%', status: (kpi.noShowRate || 0) <= 10 ? 'ok' : 'bad' },
                    { metric: 'Cash Runway (Likuiditas)', actual: `${cb.runway || 0} hari`, target: '> 90 hari', status: (cb.runway || 0) >= 90 ? 'ok' : (cb.runway || 0) >= 30 ? 'warn' : 'bad' },
                  ].map((row, i) => (
                    <tr key={i} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3.5 font-bold text-slate-800">{row.metric}</td>
                      <td className="px-4 py-3.5 text-right font-black text-slate-900 tabular-nums">{row.actual}</td>
                      <td className="px-4 py-3.5 text-slate-500">{row.target}</td>
                      <td className="px-6 py-3.5 text-right">
                        <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          row.status === 'ok'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : row.status === 'warn'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}>
                          {row.status === 'ok' ? 'Optimal' : row.status === 'warn' ? 'Perhatian' : 'Kritis'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 7: TREN 12 BULAN
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'trend' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiTrendingUp}
            title="Tren Kinerja 12 Bulan Terakhir"
            subtitle="Analisis pertumbuhan Month-over-Month (MoM), Year-over-Year (YoY), margin, dan volume pasien"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="MoM Pendapatan" value={fmtPct(p.mom?.revenue)} sub="vs bulan lalu" icon={FiTrendingUp} color="text-emerald-600" bg="bg-emerald-50" trend={p.mom?.revenue} />
            <KpiCard label="MoM Laba Bersih" value={fmtPct(p.mom?.profit)} sub="vs bulan lalu" icon={FiDollarSign} color="text-indigo-600" bg="bg-indigo-50" trend={p.mom?.profit} />
            <KpiCard label="YoY Pendapatan" value={fmtPct(p.yoy?.revenue)} sub="vs tahun lalu" icon={FiBarChart2} color="text-sky-600" bg="bg-sky-50" trend={p.yoy?.revenue} />
            <KpiCard label="YoY Laba Bersih" value={fmtPct(p.yoy?.profit)} sub="vs tahun lalu" icon={FiTrendingUp} color="text-violet-600" bg="bg-violet-50" trend={p.yoy?.profit} />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
            <h3 className="text-sm font-black text-slate-900 mb-4">Tren Pendapatan, Beban &amp; Laba Bersih</h3>
            {isClient && (
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={mt} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
                    <defs>
                      <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#059669" stopOpacity={0.18} />
                        <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gExp" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#e11d48" stopOpacity={0.14} />
                        <stop offset="95%" stopColor="#e11d48" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gPro" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.16} />
                        <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} tickFormatter={fmtAxis} width={54} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
                    <Area name="Pendapatan" type="monotone" dataKey="revenue" stroke="#059669" strokeWidth={2} fill="url(#gRev)" />
                    <Area name="Beban" type="monotone" dataKey="expense" stroke="#e11d48" strokeWidth={2} fill="url(#gExp)" />
                    <Area name="Laba Bersih" type="monotone" dataKey="profit" stroke="#4f46e5" strokeWidth={2.5} fill="url(#gPro)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
              <h3 className="text-sm font-black text-slate-900 mb-4">Tren Profit Margin (%)</h3>
              {isClient && (
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={mt} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(v) => `${v}%`} width={44} />
                      <Tooltip formatter={(v: any) => [`${v}%`, 'Margin']} />
                      <Bar dataKey="margin" name="Profit Margin" radius={[4, 4, 0, 0]}>
                        {mt.map((entry: any, i: number) => (
                          <Cell key={i} fill={entry.margin >= 30 ? '#059669' : entry.margin >= 15 ? '#d97706' : '#e11d48'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
              <h3 className="text-sm font-black text-slate-900 mb-4">Tren Volume Pasien</h3>
              {isClient && (
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={mt} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                      <defs>
                        <linearGradient id="gPat" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0284c7" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#0284c7" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} width={40} />
                      <Tooltip />
                      <Area name="Pasien" type="monotone" dataKey="patients" stroke="#0284c7" strokeWidth={2.5} fill="url(#gPat)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}

      {/* ══════════════════════════════════════════════════════
          TAB 8: PERFORMA ANTAR CABANG
      ══════════════════════════════════════════════════════ */}
      {activeTab === 'branch' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
          <SectionHeader
            icon={FiHome}
            title="Perbandingan Performa Antar Cabang"
            subtitle="Evaluasi pendapatan, laba bersih, margin, dan efisiensi biaya per pasien"
            action={<MonthFilter value={branchMonth} onChange={setBranchMonth} />}
          />

          {br.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-12 text-center text-slate-400">
              <FiHome className="w-10 h-10 mx-auto mb-2 text-slate-300" />
              <p className="text-sm font-bold">Tidak ada data cabang pada periode ini</p>
            </div>
          ) : (
            <>
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
                <h3 className="text-sm font-black text-slate-900 mb-4">Pendapatan &amp; Laba Bersih per Cabang</h3>
                {isClient && (
                  <div className="h-[260px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={br} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="code" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#334155', fontWeight: 700 }} />
                        <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={fmtAxis} width={54} />
                        <Tooltip content={<CustomTooltip />} />
                        <Legend wrapperStyle={{ fontSize: 12, fontWeight: 600 }} />
                        <Bar dataKey="revenue" name="Pendapatan" fill="#059669" radius={[5, 5, 0, 0]} />
                        <Bar dataKey="profit" name="Laba Bersih" fill="#4f46e5" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {br.map((branch: any, i: number) => (
                  <div
                    key={branch.id}
                    className={`bg-white rounded-2xl border shadow-sm p-5 ${
                      i === 0 ? 'border-amber-300 ring-1 ring-amber-100' : 'border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-black text-xs flex-shrink-0 ${
                          i === 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {branch.code}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-black text-slate-900 truncate">{branch.name}</p>
                          {branch.isMain && (
                            <span className="inline-block text-[10px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full mt-0.5">
                              Cabang Pusat
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-black text-slate-400">#{i + 1}</span>
                    </div>
                    <div className="space-y-2.5 text-xs">
                      {[
                        { label: 'Pendapatan', value: fmtRpFull(branch.revenue), color: 'text-emerald-700' },
                        { label: 'Laba / Rugi Bersih', value: fmtRpFull(branch.profit), color: branch.profit >= 0 ? 'text-indigo-700' : 'text-rose-600' },
                        { label: 'Profit Margin', value: `${branch.margin}%`, color: branch.margin >= 30 ? 'text-emerald-700' : 'text-amber-600' },
                        { label: 'Total Pasien', value: Number(branch.patients || 0).toLocaleString('id-ID'), color: 'text-sky-700' },
                        { label: 'ARPV', value: fmtRpFull(branch.arpv), color: 'text-slate-800' },
                        { label: 'Biaya / Pasien', value: fmtRpFull(branch.efficiency), color: 'text-slate-600' },
                      ].map((item, j) => (
                        <div key={j} className="flex justify-between items-center">
                          <span className="text-slate-500 font-medium">{item.label}</span>
                          <span className={`font-black tabular-nums ${item.color}`}>{item.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </motion.div>
      )}

      {/* Footer */}
      <footer className="text-center pt-4 border-t border-slate-100 text-[11px] font-semibold text-slate-400">
        Executive Summary Direksi &middot; Sumber data real-time General Ledger &amp; Operasional &middot; Diperbarui {generatedLabel} WIB
      </footer>
    </div>
  )
}
