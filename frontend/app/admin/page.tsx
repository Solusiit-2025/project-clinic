'use client'

import { useEffect, useState, useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import api from '@/lib/api'
import {
  FiUsers, FiCalendar, FiPlus, FiChevronRight,
  FiRefreshCw, FiDollarSign, FiBox, FiShield,
  FiAlertTriangle, FiPackage, FiFileText,
  FiTrendingUp, FiTrendingDown, FiActivity, FiClock,
  FiUserPlus, FiCheckCircle, FiAlertCircle, FiArrowRight, FiLock,
  FiDatabase, FiCreditCard, FiBookOpen, FiShoppingBag, FiBarChart2, FiTool
} from 'react-icons/fi'
import {
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  AreaChart, Area, Legend, PieChart, Pie, Cell
} from 'recharts'
import { useAuthStore } from '@/lib/store/useAuthStore'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'
import { ALL_MENU_GROUPS } from '@/lib/menuConfig'

const BRANCH_COLORS = ['#4f46e5', '#0284c7', '#059669', '#d97706', '#e11d48', '#7c3aed']

const STAT_CONFIG = [
  { icon: FiUsers,      color: 'text-indigo-600',  bg: 'bg-indigo-50',  border: 'border-indigo-100',  bar: 'bg-indigo-600' },
  { icon: FiDollarSign, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-100', bar: 'bg-emerald-600' },
  { icon: FiShield,     color: 'text-sky-600',     bg: 'bg-sky-50',     border: 'border-sky-100',     bar: 'bg-sky-600' },
  { icon: FiBox,        color: 'text-amber-600',   bg: 'bg-amber-50',   border: 'border-amber-100',   bar: 'bg-amber-600' },
]

function formatRupiah(value: number | string | null | undefined): string {
  const num = Number(value) || 0
  return `Rp ${Math.round(num).toLocaleString('id-ID')}`
}

function formatAxisCompact(val: number): string {
  const abs = Math.abs(val)
  const sign = val < 0 ? '-' : ''
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}M`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}jt`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(0)}rb`
  return `${val}`
}

function formatStatusLabel(status: string): { label: string; className: string } {
  const key = (status || '').toLowerCase()
  const map: Record<string, { label: string; className: string }> = {
    completed:   { label: 'Selesai',    className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    in_progress: { label: 'Dilayani',   className: 'bg-sky-50 text-sky-700 border-sky-200' },
    waiting:     { label: 'Menunggu',   className: 'bg-amber-50 text-amber-700 border-amber-200' },
    cancelled:   { label: 'Dibatalkan', className: 'bg-rose-50 text-rose-700 border-rose-200' },
  }
  return map[key] || { label: status || '-', className: 'bg-slate-100 text-slate-600 border-slate-200' }
}

function formatVisitBadge(visitType: string): { label: string; className: string } {
  const key = (visitType || '').toLowerCase()
  const map: Record<string, { label: string; className: string }> = {
    bpjs:        { label: 'BPJS',        className: 'bg-blue-50 text-blue-700 border-blue-100' },
    umum:        { label: 'Umum',        className: 'bg-indigo-50 text-indigo-700 border-indigo-100' },
    asuransi:    { label: 'Asuransi',    className: 'bg-violet-50 text-violet-700 border-violet-100' },
    appointment: { label: 'Appointment', className: 'bg-purple-50 text-purple-700 border-purple-100' },
    walkin:      { label: 'Walk-in',     className: 'bg-teal-50 text-teal-700 border-teal-100' },
    'walk-in':   { label: 'Walk-in',     className: 'bg-teal-50 text-teal-700 border-teal-100' },
  }
  return map[key] || { label: visitType || 'Umum', className: 'bg-slate-50 text-slate-600 border-slate-200' }
}

function TrendBadge({ trend }: { trend: string | null }) {
  if (!trend) return null
  const isPos = trend.startsWith('+') || trend === 'Laba'
  const isNeg = trend.startsWith('-') || trend === 'Rugi'
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${
      isPos
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : isNeg
          ? 'bg-rose-50 text-rose-700 border-rose-200'
          : 'bg-slate-100 text-slate-600 border-slate-200'
    }`}>
      {isPos && <FiTrendingUp className="w-3 h-3" />}
      {isNeg && <FiTrendingDown className="w-3 h-3" />}
      {trend}
    </span>
  )
}

function StatCard({ stat, index, isClient }: { stat: any; index: number; isClient: boolean }) {
  const cfg = STAT_CONFIG[index] || STAT_CONFIG[0]
  const Icon = cfg.icon
  const isCurrency = index === 1 || index === 2

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05 }}
      className="bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md transition-all flex flex-col overflow-hidden"
    >
      <div className={`h-1 w-full ${cfg.bar}`} />
      <div className="p-5 flex flex-col gap-4 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className={`w-10 h-10 ${cfg.bg} ${cfg.border} border rounded-xl flex items-center justify-center flex-shrink-0`}>
            <Icon className={`w-5 h-5 ${cfg.color}`} />
          </div>
          <TrendBadge trend={stat.trend} />
        </div>

        <div>
          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{stat.label}</p>
          <p className="text-xl lg:text-2xl font-black text-slate-900 tracking-tight mt-1 leading-tight">
            {isCurrency ? 'Rp ' : ''}{stat.value}
          </p>
          {stat.trendLabel && (
            <p className="text-[11px] text-slate-400 font-medium mt-1">{stat.trendLabel}</p>
          )}
        </div>

        {isClient && stat.breakdown && stat.breakdown.length > 0 && (
          <div className="pt-4 mt-auto border-t border-slate-100">
            <div className="flex items-center gap-4">
              <div className="h-[72px] w-[72px] flex-shrink-0 relative">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 72, height: 72 }}>
                  <PieChart>
                    <Pie
                      data={stat.breakdown}
                      dataKey="quantity"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={22}
                      outerRadius={34}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {stat.breakdown.map((_: any, i: number) => (
                        <Cell key={i} fill={BRANCH_COLORS[i % BRANCH_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e2e8f0',
                        boxShadow: '0 8px 24px rgba(15,23,42,0.08)',
                        fontSize: '11px',
                        fontWeight: 600,
                      }}
                      formatter={(val: any) => [
                        stat.breakdown[0]?.isCurrency ? formatRupiah(val) : Number(val).toLocaleString('id-ID'),
                        '',
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                {stat.breakdown.map((item: any, i: number) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full flex-shrink-0"
                        style={{ backgroundColor: BRANCH_COLORS[i % BRANCH_COLORS.length] }}
                      />
                      <span className="font-semibold text-slate-600 truncate" title={item.name}>
                        {item.code}
                      </span>
                    </div>
                    <span className="font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {item.isCurrency ? `Rp ${formatAxisCompact(Number(item.quantity))}` : Number(item.quantity).toLocaleString('id-ID')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  )
}

function QuickShortcuts({ user }: { user: any }) {
  const [activeSection, setActiveSection] = useState<string | null>(null)

  const groups = [
    { label: 'Pendaftaran', id: 'reg',        icon: FiUserPlus,    color: 'bg-emerald-600', section: 'Layanan Utama',         groupLabel: 'Pendaftaran & Antrian' },
    { label: 'Pelayanan',   id: 'medis',      icon: FiActivity,    color: 'bg-indigo-600',  section: 'Layanan Utama',         groupLabel: 'Pelayanan Medis' },
    { label: 'Farmasi',     id: 'farmasi',    icon: FiPackage,     color: 'bg-violet-600',  section: 'Layanan Utama',         groupLabel: 'Farmasi' },
    { label: 'Billing',     id: 'billing',    icon: FiCreditCard,  color: 'bg-teal-600',    section: 'Keuangan & Akuntansi',  groupLabel: 'Billing & Pembayaran' },
    { label: 'Logistik',    id: 'logistik',   icon: FiShoppingBag, color: 'bg-orange-600',  section: 'Logistik & Inventaris', groupLabel: 'Pengadaan & Logistik' },
    { label: 'Inventaris',  id: 'inventaris', icon: FiBox,         color: 'bg-cyan-600',    section: 'Logistik & Inventaris', groupLabel: 'Stok & Inventaris' },
    { label: 'Akuntansi',   id: 'accounting', icon: FiBookOpen,    color: 'bg-amber-600',   section: 'Keuangan & Akuntansi',  groupLabel: 'Laporan & Akuntansi' },
    { label: 'Master Data', id: 'master',     icon: FiDatabase,    color: 'bg-slate-700',   section: 'Pengaturan Master',     groupLabel: 'Pengaturan Sistem' },
  ]

  const colors = [
    { text: 'text-indigo-600', bg: 'bg-indigo-50' },
    { text: 'text-emerald-600', bg: 'bg-emerald-50' },
    { text: 'text-sky-600', bg: 'bg-sky-50' },
    { text: 'text-amber-600', bg: 'bg-amber-50' },
    { text: 'text-rose-600', bg: 'bg-rose-50' },
    { text: 'text-violet-600', bg: 'bg-violet-50' },
    { text: 'text-teal-600', bg: 'bg-teal-50' },
    { text: 'text-orange-600', bg: 'bg-orange-50' },
  ]

  const getGroupItems = (sectionName: string, groupLabel: string) => {
    const section = ALL_MENU_GROUPS.find(s => s.section === sectionName)
    if (!section) return []
    const group = section.groups.find(g => g.label === groupLabel)
    if (!group) return []

    return group.items.filter((item: any) => {
      if (item.roles && !item.roles.includes(user.role)) return false
      if (item.role && item.role !== user.role) return false
      if (group.moduleId && user.permissions && !user.permissions.includes(group.moduleId)) {
        if (user.role !== 'SUPER_ADMIN') return false
      }
      return true
    })
  }

  const visibleGroups = groups.filter(g => getGroupItems(g.section, g.groupLabel).length > 0)
  if (visibleGroups.length === 0) return null

  const activeItems = activeSection
    ? getGroupItems(
        groups.find(g => g.id === activeSection)?.section || '',
        groups.find(g => g.id === activeSection)?.groupLabel || ''
      )
    : []

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">Akses Cepat Modul</h2>
          <p className="text-xs text-slate-500 mt-0.5">Pintasan langsung ke modul operasional sesuai hak akses Anda</p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {visibleGroups.map((group) => {
          const items = getGroupItems(group.section, group.groupLabel)
          const isActive = activeSection === group.id
          return (
            <button
              key={group.id}
              onClick={() => setActiveSection(isActive ? null : group.id)}
              className={`p-4 rounded-2xl border transition-all flex flex-col items-center gap-2.5 text-center ${
                isActive
                  ? 'bg-indigo-50/40 border-indigo-500 shadow-md ring-2 ring-indigo-100'
                  : 'bg-white border-slate-200/80 hover:border-slate-300 hover:shadow-sm'
              }`}
            >
              <div className={`w-11 h-11 rounded-xl flex items-center justify-center text-white shadow-sm ${group.color}`}>
                <group.icon className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-800 leading-tight">{group.label}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">{items.length} menu</p>
              </div>
            </button>
          )
        })}
      </div>

      <AnimatePresence mode="wait">
        {activeSection && activeItems.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.2 }}
            className="p-5 bg-white rounded-2xl border border-slate-200 shadow-md space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                Menu {groups.find(g => g.id === activeSection)?.label}
              </h4>
              <button
                onClick={() => setActiveSection(null)}
                className="text-xs font-semibold text-slate-500 hover:text-indigo-600 transition-colors"
              >
                Tutup
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {activeItems.map((item: any, i: number) => {
                const ItemIcon = item.icon
                const color = colors[i % colors.length]
                return (
                  <Link
                    key={i}
                    href={item.href}
                    className="flex items-center gap-3 p-3 rounded-xl border border-slate-100 hover:border-indigo-200 hover:bg-indigo-50/40 transition-all group"
                  >
                    <div className={`w-9 h-9 rounded-lg ${color.bg} flex items-center justify-center flex-shrink-0`}>
                      <ItemIcon className={`w-4 h-4 ${color.text}`} />
                    </div>
                    <span className="text-xs font-bold text-slate-700 group-hover:text-indigo-700 leading-tight">
                      {item.label}
                    </span>
                  </Link>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

function StaffDashboard({ user, data, refreshing, fetchStats, todayLabel }: any) {
  const todayData = data?.today || {}

  return (
    <div className="space-y-6 pb-10 w-full">
      {/* Header */}
      <div className="bg-white p-6 md:p-8 rounded-2xl border border-slate-200/80 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 mb-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[11px] font-bold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Operasional Aktif
            </span>
            <span className="text-xs font-medium text-slate-500">{todayLabel}</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">
            Selamat Datang, {user?.name?.split(' ')[0]}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Saat ini terdapat <span className="font-bold text-indigo-600">{todayData.activeQueue || 0} pasien</span> dalam antrian aktif dan{' '}
            <span className="font-bold text-violet-600">{todayData.pendingPharmacy || 0} resep</span> menunggu di farmasi.
          </p>
        </div>
        <button
          onClick={fetchStats}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-700 font-bold text-xs hover:bg-slate-50 transition-all shadow-sm"
        >
          <FiRefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Perbarui Data
        </button>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Kunjungan Hari Ini', value: todayData.registrations ?? 0, sub: 'Pasien baru & lama', icon: FiUserPlus, color: 'text-indigo-600', bg: 'bg-indigo-50' },
          { label: 'Antrian Aktif', value: todayData.activeQueue ?? 0, sub: 'Sedang menunggu / dilayani', icon: FiActivity, color: 'text-emerald-600', bg: 'bg-emerald-50' },
          { label: 'Menunggu Farmasi', value: todayData.pendingPharmacy ?? 0, sub: 'Resep belum selesai', icon: FiPackage, color: 'text-violet-600', bg: 'bg-violet-50' },
          { label: 'Janji Temu', value: todayData.appointments ?? 0, sub: 'Jadwal konsultasi hari ini', icon: FiCalendar, color: 'text-amber-600', bg: 'bg-amber-50' },
        ].map((kpi, i) => (
          <div key={i} className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-slate-500">{kpi.label}</p>
              <p className="text-3xl font-black text-slate-900 mt-2 tabular-nums">{kpi.value}</p>
              <p className="text-[11px] text-slate-400 mt-1">{kpi.sub}</p>
            </div>
            <div className={`w-11 h-11 rounded-xl ${kpi.bg} flex items-center justify-center flex-shrink-0`}>
              <kpi.icon className={`w-5 h-5 ${kpi.color}`} />
            </div>
          </div>
        ))}
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { label: 'Registrasi Pasien', desc: 'Daftarkan kunjungan pasien baru atau lama', icon: FiUserPlus, color: 'text-indigo-600', bg: 'bg-indigo-50', href: '/admin/transactions/registration' },
          { label: 'Monitor Antrian', desc: 'Pantau alur pelayanan poli secara real-time', icon: FiActivity, color: 'text-emerald-600', bg: 'bg-emerald-50', href: '/admin/transactions/queue' },
          { label: 'Database Pasien', desc: 'Cari riwayat kunjungan dan rekam medis', icon: FiUsers, color: 'text-sky-600', bg: 'bg-sky-50', href: '/admin/master/patients' },
        ].map((act, i) => (
          <Link
            key={i}
            href={act.href}
            className="group bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm hover:border-indigo-300 hover:shadow-md transition-all flex items-start gap-4"
          >
            <div className={`w-12 h-12 ${act.bg} rounded-xl flex items-center justify-center flex-shrink-0`}>
              <act.icon className={`w-6 h-6 ${act.color}`} />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-black text-slate-900 group-hover:text-indigo-700 transition-colors">{act.label}</h3>
              <p className="text-xs text-slate-500 mt-1">{act.desc}</p>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 mt-3">
                Buka Modul <FiArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>
          </Link>
        ))}
      </div>

      <QuickShortcuts user={user} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black text-slate-900">Pasien Terdaftar Hari Ini</h2>
              <p className="text-xs text-slate-500">Daftar registrasi terbaru</p>
            </div>
            <Link
              href="/admin/transactions/registration"
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1"
            >
              Lihat Semua <FiChevronRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {data?.recentRegistrations?.length > 0 ? (
              data.recentRegistrations.map((reg: any) => {
                const st = formatStatusLabel(reg.status)
                return (
                  <div key={reg.id} className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{reg.patient?.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        RM: {reg.patient?.medicalRecordNo} · {reg.visitType} ·{' '}
                        {reg.createdAt && !isNaN(new Date(reg.createdAt).getTime())
                          ? `${format(new Date(reg.createdAt), 'HH:mm')} WIB`
                          : '--:--'}
                      </p>
                    </div>
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border flex-shrink-0 ${st.className}`}>
                      {st.label}
                    </span>
                  </div>
                )
              })
            ) : (
              <div className="py-12 text-center text-slate-400 text-sm font-medium">
                Belum ada pendaftaran pasien hari ini
              </div>
            )}
          </div>
        </div>

        <div className="bg-slate-900 p-6 rounded-2xl text-white shadow-md flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <div className="w-11 h-11 rounded-xl bg-indigo-500/20 flex items-center justify-center">
              <FiShield className="w-6 h-6 text-indigo-300" />
            </div>
            <h3 className="text-lg font-black">Keamanan Data Pasien</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Selalu kunci layar atau keluar dari akun saat meninggalkan komputer. Data rekam medis pasien dilindungi kerahasiaannya.
            </p>
          </div>
          <div className="pt-4 border-t border-white/10 flex items-center gap-3 text-xs text-indigo-200 font-semibold">
            <FiLock className="w-4 h-4" />
            Sesi Terenkripsi Aktif
          </div>
        </div>
      </div>
    </div>
  )
}

export default function AdminDashboard() {
  const { activeClinicId, user, isAuthenticated } = useAuthStore()
  const router = useRouter()
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [range, setRange] = useState<'week' | 'month' | 'year'>('week')
  const [isClient, setIsClient] = useState(false)
  const [alertTab, setAlertTab] = useState<'stock' | 'expiry' | 'maintenance' | 'insurance'>('stock')

  useEffect(() => { setIsClient(true) }, [])

  // Redirect FARMASI to their dedicated dashboard
  useEffect(() => {
    if (user?.role === 'FARMASI') {
      router.replace('/admin/farmasi')
    }
  }, [user, router])

  const fetchStats = useCallback(async () => {
    if (!isAuthenticated) return
    try {
      setRefreshing(true)
      setErrorMsg(null)
      const res = await api.get(`/dashboard/stats?range=${range}`)
      setData(res.data)
    } catch (e: any) {
      console.error('Failed to fetch dashboard data', e)
      setErrorMsg(e?.response?.data?.message || 'Gagal memuat data dashboard. Silakan coba lagi.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [isAuthenticated, range, activeClinicId])

  useEffect(() => { fetchStats() }, [fetchStats])

  const periodTotals = useMemo(() => {
    const trend = data?.financialTrend || []
    const revenue = trend.reduce((s: number, d: any) => s + (Number(d.revenue) || 0), 0)
    const expense = trend.reduce((s: number, d: any) => s + (Number(d.expense) || 0), 0)
    return { revenue, expense, profit: revenue - expense }
  }, [data?.financialTrend])

  if (loading) {
    return (
      <div className="h-[65vh] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-[3px] border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
        <p className="text-slate-500 text-xs font-semibold uppercase tracking-widest">Memuat ringkasan operasional...</p>
      </div>
    )
  }

  if (user?.role === 'FARMASI') return null

  const todayLabel = format(new Date(), 'EEEE, dd MMMM yyyy', { locale: localeId })
  const activeClinic = user?.clinics?.find((c: any) => c.id === activeClinicId) || user?.clinics?.[0]

  if (user?.role === 'STAFF') {
    return <StaffDashboard user={user} data={data} refreshing={refreshing} fetchStats={fetchStats} todayLabel={todayLabel} />
  }

  const alerts = data?.alerts || {}
  const todayData = data?.today || {}
  const criticalCount = alerts.criticalStocks?.length || 0
  const expiryCount = alerts.expiringBatches?.length || 0
  const maintCount = alerts.maintenanceOverdue?.length || 0
  const insCount = alerts.insuranceExpiring?.length || 0
  const totalAlerts = criticalCount + expiryCount + maintCount + insCount
  const onDutyDoctors = data?.dutyStatus?.filter((doc: any) => doc.isOnDuty) || []

  const todayKpis = [
    {
      label: 'Kunjungan Hari Ini',
      value: Number(todayData.registrations ?? 0).toLocaleString('id-ID'),
      sub: 'Total pasien terdaftar',
      trend: todayData.registrationTrend,
      icon: FiUserPlus,
      iconColor: 'text-indigo-600',
      iconBg: 'bg-indigo-50',
      href: '/admin/transactions/registration',
    },
    {
      label: 'Pendapatan Hari Ini',
      value: formatRupiah(todayData.revenue ?? 0),
      sub: 'Dari invoice lunas',
      trend: todayData.revenueTrend,
      icon: FiDollarSign,
      iconColor: 'text-emerald-600',
      iconBg: 'bg-emerald-50',
      href: '/admin/finance',
    },
    {
      label: 'Antrian Poli Aktif',
      value: Number(todayData.activeQueue ?? 0).toLocaleString('id-ID'),
      sub: 'Menunggu & dilayani',
      trend: null,
      icon: FiActivity,
      iconColor: 'text-sky-600',
      iconBg: 'bg-sky-50',
      href: '/admin/transactions/queue',
    },
    {
      label: 'Antrian Farmasi',
      value: Number(todayData.pendingPharmacy ?? 0).toLocaleString('id-ID'),
      sub: 'Resep belum selesai',
      trend: null,
      icon: FiPackage,
      iconColor: 'text-violet-600',
      iconBg: 'bg-violet-50',
      href: '/admin/transactions/pharmacy',
    },
    {
      label: 'Invoice Belum Lunas',
      value: formatRupiah(todayData.unpaidInvoicesAmount ?? 0),
      sub: `${todayData.unpaidInvoicesCount ?? 0} invoice tertunda`,
      trend: null,
      icon: FiFileText,
      iconColor: 'text-rose-600',
      iconBg: 'bg-rose-50',
      href: '/admin/finance',
    },
    {
      label: 'Hutang Supplier',
      value: formatRupiah(todayData.supplierDebt ?? 0),
      sub: `${todayData.pendingProcurements ?? 0} PO belum lunas`,
      trend: null,
      icon: FiClock,
      iconColor: 'text-amber-600',
      iconBg: 'bg-amber-50',
      href: '/admin/inventory/procurement/payables',
    },
  ]

  const rangeLabel = range === 'week' ? '7 Hari Terakhir' : range === 'month' ? '30 Hari Terakhir' : `Tahun ${new Date().getFullYear()}`

  return (
    <div className="space-y-6 pb-12 w-full">

      {/* ── EXECUTIVE COMMAND HEADER ── */}
      <header className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[11px] font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Sistem Operasional Aktif
              </span>
              {activeClinic?.name && (
                <span className="inline-flex items-center px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded-full text-[11px] font-bold">
                  {activeClinic.name}
                </span>
              )}
              <span className="text-xs font-medium text-slate-500">{todayLabel}</span>
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight">
              Pusat Kendali Operasional &mdash; {user?.name?.split(' ')[0]}
            </h1>
            <p className="text-xs text-slate-500">
              Ringkasan real-time pelayanan pasien, farmasi, kesiapan dokter, keuangan, dan peringatan operasional klinik.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={fetchStats}
              disabled={refreshing}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-700 hover:bg-slate-50 hover:border-slate-300 text-xs font-bold transition-all shadow-sm disabled:opacity-60"
              title="Perbarui data dashboard"
            >
              <FiRefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <Link
              href="/admin/finance/reports/executive-summary"
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
            >
              <FiBarChart2 className="w-3.5 h-3.5" />
              <span>Laporan Eksekutif</span>
            </Link>
            <Link
              href="/admin/transactions/registration"
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm shadow-indigo-200"
            >
              <FiPlus className="w-4 h-4" />
              <span>Pendaftaran Baru</span>
            </Link>
          </div>
        </div>
      </header>

      {/* ── ERROR BANNER ── */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-rose-700">
            <FiAlertCircle className="w-5 h-5 flex-shrink-0" />
            <p className="text-sm font-semibold">{errorMsg}</p>
          </div>
          <button
            onClick={fetchStats}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition-all self-start sm:self-auto"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* ── RINGKASAN OPERASIONAL HARI INI ── */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">Ringkasan Hari Ini</h2>
          <span className="text-xs text-slate-400 font-medium">Klik kartu untuk membuka modul terkait</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          {todayKpis.map((item, i) => {
            const Icon = item.icon
            return (
              <Link
                key={i}
                href={item.href}
                className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 hover:shadow-md hover:border-indigo-300 transition-all flex flex-col gap-3 group"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className={`w-9 h-9 ${item.iconBg} rounded-xl flex items-center justify-center flex-shrink-0`}>
                    <Icon className={`w-4 h-4 ${item.iconColor}`} />
                  </div>
                  {item.trend && <TrendBadge trend={item.trend} />}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-slate-500 leading-snug">{item.label}</p>
                  <p className="text-lg font-black text-slate-900 tracking-tight mt-0.5 tabular-nums truncate group-hover:text-indigo-700 transition-colors">
                    {item.value}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5 truncate">{item.sub}</p>
                </div>
              </Link>
            )
          })}
        </div>
      </section>

      {/* ── PUSAT PERINGATAN OPERASIONAL ── */}
      {totalAlerts > 0 ? (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white rounded-2xl border border-rose-200/80 shadow-sm overflow-hidden"
        >
          <div className="px-5 py-3.5 bg-rose-50/70 border-b border-rose-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-rose-100 flex items-center justify-center">
                <FiAlertTriangle className="w-4 h-4 text-rose-600" />
              </div>
              <div>
                <h2 className="text-sm font-black text-rose-900 leading-tight">
                  Perhatian Operasional &amp; Aset ({totalAlerts} item perlu ditinjau)
                </h2>
                <p className="text-[11px] text-rose-700/80">Segera tindak lanjuti stok kritis, obat mendekati kedaluwarsa, maintenance, atau asuransi aset.</p>
              </div>
            </div>
          </div>

          <div className="flex overflow-x-auto border-b border-slate-100 px-4 gap-1 bg-slate-50/40">
            {[
              { key: 'stock',       label: 'Stok Kritis',          count: criticalCount, icon: FiBox,      activeClass: 'border-rose-600 text-rose-700' },
              { key: 'expiry',      label: 'Hampir Kedaluwarsa',   count: expiryCount,   icon: FiClock,    activeClass: 'border-amber-600 text-amber-700' },
              { key: 'maintenance', label: 'Jadwal Maintenance',   count: maintCount,    icon: FiTool,     activeClass: 'border-orange-600 text-orange-700' },
              { key: 'insurance',   label: 'Asuransi Aset',        count: insCount,      icon: FiShield,   activeClass: 'border-violet-600 text-violet-700' },
            ].map((tab) => {
              const TabIcon = tab.icon
              const active = alertTab === tab.key
              return (
                <button
                  key={tab.key}
                  onClick={() => setAlertTab(tab.key as any)}
                  className={`flex items-center gap-2 px-3.5 py-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
                    active
                      ? tab.activeClass
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <TabIcon className="w-3.5 h-3.5" />
                  {tab.label}
                  <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${
                    active ? 'bg-slate-900 text-white' : 'bg-slate-200/70 text-slate-600'
                  }`}>
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="p-4">
            {alertTab === 'stock' && (
              criticalCount === 0 ? (
                <div className="flex items-center gap-2 py-3 px-2 text-emerald-700 text-xs font-semibold">
                  <FiCheckCircle className="w-4 h-4" /> Tidak ada stok kritis saat ini.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {alerts.criticalStocks.map((s: any, i: number) => (
                    <Link
                      key={i}
                      href="/admin/inventory"
                      className="flex items-center justify-between p-3 rounded-xl bg-rose-50/40 border border-rose-100 hover:bg-rose-50 transition-all"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{s.productName}</p>
                        <p className="text-[11px] text-slate-500">{s.productCode}</p>
                      </div>
                      <div className="text-right flex-shrink-0 ml-3">
                        <p className={`text-sm font-black tabular-nums ${s.isCritical ? 'text-rose-600' : 'text-amber-600'}`}>
                          {s.onHandQty}
                        </p>
                        <p className="text-[10px] font-semibold text-slate-400">Sisa stok</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )
            )}

            {alertTab === 'expiry' && (
              expiryCount === 0 ? (
                <div className="flex items-center gap-2 py-3 px-2 text-emerald-700 text-xs font-semibold">
                  <FiCheckCircle className="w-4 h-4" /> Tidak ada batch yang mendekati kedaluwarsa.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {alerts.expiringBatches.map((b: any, i: number) => (
                    <Link
                      key={i}
                      href="/admin/inventory/expired"
                      className="flex items-center justify-between p-3 rounded-xl bg-amber-50/40 border border-amber-100 hover:bg-amber-50 transition-all"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{b.productName}</p>
                        <p className="text-[11px] text-slate-500">
                          Exp: {format(new Date(b.expiryDate), 'dd MMM yyyy', { locale: localeId })}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0 ml-3">
                        <p className="text-sm font-black text-amber-700 tabular-nums">{b.daysLeft} hari</p>
                        <p className="text-[10px] font-semibold text-slate-400">Tersisa</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )
            )}

            {alertTab === 'maintenance' && (
              maintCount === 0 ? (
                <div className="flex items-center gap-2 py-3 px-2 text-emerald-700 text-xs font-semibold">
                  <FiCheckCircle className="w-4 h-4" /> Seluruh jadwal maintenance aset terpantau aman.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {alerts.maintenanceOverdue.map((a: any, i: number) => (
                    <Link
                      key={i}
                      href="/admin/assets/maintenance"
                      className="flex items-center justify-between p-3 rounded-xl bg-orange-50/40 border border-orange-100 hover:bg-orange-50 transition-all"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{a.assetName}</p>
                        <p className="text-[11px] text-slate-500">{a.assetCode}</p>
                      </div>
                      <div className="text-right flex-shrink-0 ml-3">
                        <p className="text-sm font-black text-orange-700 tabular-nums">+{a.daysOverdue} hari</p>
                        <p className="text-[10px] font-semibold text-slate-400">Terlambat</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )
            )}

            {alertTab === 'insurance' && (
              insCount === 0 ? (
                <div className="flex items-center gap-2 py-3 px-2 text-emerald-700 text-xs font-semibold">
                  <FiCheckCircle className="w-4 h-4" /> Seluruh polis asuransi aset masih aktif.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {alerts.insuranceExpiring.map((ins: any, i: number) => (
                    <Link
                      key={i}
                      href="/admin/assets/insurance"
                      className="flex items-center justify-between p-3 rounded-xl bg-violet-50/40 border border-violet-100 hover:bg-violet-50 transition-all"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{ins.assetName}</p>
                        <p className="text-[11px] text-slate-500">
                          Berakhir: {format(new Date(ins.endDate), 'dd MMM yyyy', { locale: localeId })}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0 ml-3">
                        <p className="text-sm font-black text-violet-700 tabular-nums">{ins.daysLeft} hari</p>
                        <p className="text-[10px] font-semibold text-slate-400">Tersisa</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )
            )}
          </div>
        </motion.section>
      ) : (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl px-5 py-3.5 flex items-center gap-3">
          <FiCheckCircle className="w-5 h-5 text-emerald-600 flex-shrink-0" />
          <p className="text-xs font-bold text-emerald-800">
            Seluruh indikator stok, masa kedaluwarsa obat, maintenance, dan asuransi aset dalam kondisi aman.
          </p>
        </div>
      )}

      {/* ── CHARTS & DOKTER ON DUTY ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Financial Performance */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 flex flex-col gap-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-slate-900">Performa Keuangan ({rangeLabel})</h2>
              <p className="text-xs text-slate-500 mt-0.5">Sumber data valid dari Jurnal Akuntansi (General Ledger)</p>
            </div>
            <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200/70 self-start sm:self-auto">
              {[
                { id: 'week', label: '7 Hari' },
                { id: 'month', label: '30 Hari' },
                { id: 'year', label: 'Tahun Ini' },
              ].map((btn) => (
                <button
                  key={btn.id}
                  onClick={() => setRange(btn.id as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    range === btn.id
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>

          {/* Period KPI strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-100">
              <p className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">Total Pendapatan</p>
              <p className="text-lg font-black text-emerald-900 mt-1 tabular-nums">{formatRupiah(periodTotals.revenue)}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-rose-50/60 border border-rose-100">
              <p className="text-[11px] font-bold text-rose-700 uppercase tracking-wider">Total Beban / Biaya</p>
              <p className="text-lg font-black text-rose-900 mt-1 tabular-nums">{formatRupiah(periodTotals.expense)}</p>
            </div>
            <div className={`p-3.5 rounded-xl border ${
              periodTotals.profit >= 0
                ? 'bg-indigo-50/60 border-indigo-100'
                : 'bg-amber-50/60 border-amber-100'
            }`}>
              <p className={`text-[11px] font-bold uppercase tracking-wider ${
                periodTotals.profit >= 0 ? 'text-indigo-700' : 'text-amber-700'
              }`}>
                {periodTotals.profit >= 0 ? 'Laba Bersih Periode' : 'Rugi Bersih Periode'}
              </p>
              <p className={`text-lg font-black mt-1 tabular-nums ${
                periodTotals.profit >= 0 ? 'text-indigo-900' : 'text-amber-900'
              }`}>
                {formatRupiah(periodTotals.profit)}
              </p>
            </div>
          </div>

          <div className="h-[260px] w-full">
            {isClient && data?.financialTrend?.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 600, height: 260 }}>
                <AreaChart data={data.financialTrend} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#059669" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="colorExp" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#e11d48" stopOpacity={0.16} />
                      <stop offset="95%" stopColor="#e11d48" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fontWeight: 600, fill: '#64748b' }}
                    dy={8}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fontWeight: 600, fill: '#64748b' }}
                    tickFormatter={formatAxisCompact}
                    width={54}
                  />
                  <Tooltip
                    content={({ active, payload, label: lbl }) => {
                      if (!active || !payload?.length) return null
                      const rev = Number(payload[0]?.value) || 0
                      const exp = Number(payload[1]?.value) || 0
                      const profit = rev - exp
                      return (
                        <div className="bg-white p-4 rounded-xl shadow-xl border border-slate-200 min-w-[220px]">
                          <p className="text-xs font-black text-slate-900 mb-3 pb-2 border-b border-slate-100">{lbl}</p>
                          <div className="space-y-2 text-xs">
                            <div className="flex justify-between items-center gap-6">
                              <span className="flex items-center gap-2 text-slate-600 font-semibold">
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                                Pendapatan
                              </span>
                              <span className="font-bold text-slate-900 tabular-nums">{formatRupiah(rev)}</span>
                            </div>
                            <div className="flex justify-between items-center gap-6">
                              <span className="flex items-center gap-2 text-slate-600 font-semibold">
                                <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
                                Beban
                              </span>
                              <span className="font-bold text-slate-900 tabular-nums">{formatRupiah(exp)}</span>
                            </div>
                            <div className="pt-2 border-t border-slate-100 flex justify-between items-center">
                              <span className="font-bold text-indigo-700">Laba / Rugi</span>
                              <span className={`font-black tabular-nums ${profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                {formatRupiah(profit)}
                              </span>
                            </div>
                          </div>
                        </div>
                      )
                    }}
                  />
                  <Legend
                    verticalAlign="top"
                    align="right"
                    content={({ payload }) => (
                      <div className="flex gap-5 mb-2 justify-end">
                        {payload?.map((entry: any, i: number) => (
                          <div key={i} className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: entry.color }} />
                            <span className="text-xs font-bold text-slate-600">
                              {entry.value === 'revenue' ? 'Pendapatan' : 'Beban / Biaya'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  />
                  <Area name="revenue" type="monotone" dataKey="revenue" stroke="#059669" strokeWidth={2.5} fill="url(#colorRev)" />
                  <Area name="expense" type="monotone" dataKey="expense" stroke="#e11d48" strokeWidth={2.5} fill="url(#colorExp)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-slate-400 text-xs font-semibold">
                {isClient ? 'Belum ada data jurnal pada periode ini' : 'Menyiapkan grafik...'}
              </div>
            )}
          </div>
        </motion.div>

        {/* Doctor On Duty */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08 }}
          className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 flex flex-col"
        >
          <div className="flex items-start justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <FiUsers className="w-4 h-4 text-indigo-600" />
                Dokter Bertugas Hari Ini
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{format(new Date(), 'dd MMMM yyyy', { locale: localeId })}</p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 border border-emerald-200 rounded-full text-[11px] font-bold text-emerald-700 whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              {onDutyDoctors.length} Aktif
            </span>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-[310px] my-2 pr-1">
            {onDutyDoctors.length > 0 ? (
              onDutyDoctors.map((doc: any) => (
                <div key={doc.id} className="flex items-center gap-3 py-3">
                  <div className="relative flex-shrink-0">
                    <div className="w-10 h-10 bg-slate-100 rounded-xl overflow-hidden border border-slate-200">
                      {doc.photo ? (
                        <img
                          src={`${process.env.NEXT_PUBLIC_API_URL}${doc.photo}`}
                          alt={doc.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-black text-slate-400 text-sm">
                          {doc.name?.[0] || 'D'}
                        </div>
                      )}
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white bg-emerald-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-slate-900 truncate">{doc.name}</h4>
                    <p className="text-[11px] text-slate-500 truncate">{doc.specialization || 'Dokter Umum'}</p>
                    <div className="flex items-center gap-2 mt-1 flex-wrap text-[11px] text-slate-500">
                      {doc.schedule && (
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                          <FiClock className="w-3 h-3 text-indigo-500" />
                          {doc.schedule.startTime}–{doc.schedule.endTime}
                        </span>
                      )}
                      {doc.clinic?.name && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold text-[10px] truncate max-w-[110px]">
                          {doc.clinic.name}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-2">
                <FiUsers className="w-8 h-8 text-slate-300" />
                <p className="text-xs font-semibold">Belum ada jadwal dokter aktif hari ini</p>
              </div>
            )}
          </div>

          <Link
            href="/admin/master/schedules"
            className="mt-2 flex items-center justify-center gap-2 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all"
          >
            Kelola Jadwal Dokter <FiChevronRight className="w-4 h-4" />
          </Link>
        </motion.div>
      </div>

      {/* ── RINGKASAN KINERJA AKUMULATIF ── */}
      {data?.summary?.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">Ringkasan Kinerja Akumulatif</h2>
            <span className="text-xs text-slate-400 font-medium">Total posisi pasien, laba, aset &amp; stok</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {data.summary.map((stat: any, index: number) => (
              <StatCard key={index} stat={stat} index={index} isClient={isClient} />
            ))}
          </div>
        </section>
      )}

      {/* ── AKSES CEPAT MODUL ── */}
      {user?.role !== 'ADMIN' && <QuickShortcuts user={user} />}

      {/* ── PENDAFTARAN TERAKHIR (Hospital Table + Mobile Cards) ── */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12 }}
        className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-black text-slate-900">Aktivitas Pendaftaran Terakhir</h2>
            <p className="text-xs text-slate-500 mt-0.5">Monitoring kunjungan pasien terbaru secara real-time</p>
          </div>
          <Link
            href="/admin/transactions/registration"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
          >
            Lihat Semua <FiChevronRight className="w-4 h-4" />
          </Link>
        </div>

        {data?.recentRegistrations && data.recentRegistrations.length > 0 ? (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3">No. RM</th>
                    <th className="px-4 py-3">Nama Pasien</th>
                    <th className="px-4 py-3">Poli &amp; Dokter</th>
                    <th className="px-4 py-3">Tipe / Penjamin</th>
                    <th className="px-4 py-3">Waktu Daftar</th>
                    <th className="px-6 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {data.recentRegistrations.map((reg: any) => {
                    const st = formatStatusLabel(reg.status)
                    const vt = formatVisitBadge(reg.visitType)
                    return (
                      <tr key={reg.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-6 py-3.5 font-mono text-xs font-bold text-slate-600 whitespace-nowrap">
                          {reg.patient?.medicalRecordNo || '-'}
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="text-xs font-bold text-slate-900">{reg.patient?.name || '-'}</p>
                          {reg.clinic?.code && (
                            <p className="text-[11px] text-slate-400">Cabang {reg.clinic.code}</p>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="text-xs font-semibold text-slate-800">{reg.department?.name || 'Poli Umum'}</p>
                          <p className="text-[11px] text-slate-500">{reg.doctor?.name || '-'}</p>
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${vt.className}`}>
                            {vt.label}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          {reg.registrationDate && !isNaN(new Date(reg.registrationDate).getTime())
                            ? format(new Date(reg.registrationDate), 'dd MMM yyyy, HH:mm', { locale: localeId })
                            : '-'}
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${st.className}`}>
                            {st.label}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {data.recentRegistrations.map((reg: any) => {
                const st = formatStatusLabel(reg.status)
                const vt = formatVisitBadge(reg.visitType)
                return (
                  <div key={reg.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{reg.patient?.name}</p>
                        <p className="text-xs text-slate-500 font-mono">RM: {reg.patient?.medicalRecordNo}</p>
                      </div>
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border flex-shrink-0 ${st.className}`}>
                        {st.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span>{reg.doctor?.name || '-'}</span>
                      <span className="text-slate-300">&bull;</span>
                      <span>{reg.department?.name || 'Poli Umum'}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${vt.className}`}>
                        {vt.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {reg.registrationDate && !isNaN(new Date(reg.registrationDate).getTime())
                        ? format(new Date(reg.registrationDate), 'dd MMM yyyy, HH:mm', { locale: localeId })
                        : '-'}
                      {reg.clinic?.code ? ` · ${reg.clinic.code}` : ''}
                    </p>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center py-14 text-slate-400 gap-2">
            <FiCalendar className="w-9 h-9 text-slate-300" />
            <p className="text-sm font-semibold">Belum ada aktivitas pendaftaran</p>
          </div>
        )}
      </motion.section>

    </div>
  )
}
