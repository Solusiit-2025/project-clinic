'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  FiBookOpen, FiSearch, FiPlus, FiEdit2, FiUpload,
  FiRefreshCw, FiChevronLeft, FiChevronRight, FiX,
  FiCheckCircle, FiShield, FiSave
} from 'react-icons/fi'
import { toast } from 'react-hot-toast'
import api from '@/lib/api'
import { useAuthStore } from '@/lib/store/useAuthStore'

interface Icd10Item {
  id: string
  code: string
  nameEn: string | null
  nameId: string | null
  description: string | null
  version: string | null
  isActive: boolean
  updatedAt?: string
}

export default function AdminMasterIcd10Page() {
  const { user } = useAuthStore()
  const isSuperAdmin = user?.role === 'SUPER_ADMIN'

  const [items, setItems] = useState<Icd10Item[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [total, setTotal] = useState(0)
  const limit = 25

  // Form Modal State
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingItem, setEditingItem] = useState<Icd10Item | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    code: '',
    nameEn: '',
    nameId: '',
    version: 'ICD10_2010',
    description: '',
    isActive: true,
  })

  // Import Modal State
  const [showImportModal, setShowImportModal] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim())
      setPage(1)
    }, 350)
    return () => clearTimeout(t)
  }, [search])

  const fetchData = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false)
      return
    }
    try {
      setLoading(true)
      const res = await api.get('/master/icd10', {
        params: { search: debouncedSearch || undefined, page, limit },
      })
      setItems(res.data?.data || [])
      setTotalPages(res.data?.meta?.totalPages || 1)
      setTotal(res.data?.meta?.total || 0)
    } catch (e: any) {
      toast.error(e?.response?.data?.message || 'Gagal memuat data Master ICD-10')
    } finally {
      setLoading(false)
    }
  }, [isSuperAdmin, debouncedSearch, page])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const openCreateModal = () => {
    setEditingItem(null)
    setForm({
      code: '',
      nameEn: '',
      nameId: '',
      version: 'ICD10_2010',
      description: '',
      isActive: true,
    })
    setShowFormModal(true)
  }

  const openEditModal = (item: Icd10Item) => {
    setEditingItem(item)
    setForm({
      code: item.code || '',
      nameEn: item.nameEn || '',
      nameId: item.nameId || '',
      version: item.version || 'ICD10_2010',
      description: item.description || '',
      isActive: item.isActive,
    })
    setShowFormModal(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.code.trim()) {
      return toast.error('Kode ICD-10 wajib diisi')
    }
    if (!form.nameEn.trim() && !form.nameId.trim()) {
      return toast.error('Minimal salah satu nama (Inggris atau Indonesia) wajib diisi')
    }
    try {
      setSaving(true)
      if (editingItem) {
        await api.put(`/master/icd10/${editingItem.id}`, form)
        toast.success('Data ICD-10 berhasil diperbarui')
      } else {
        await api.post('/master/icd10', form)
        toast.success('Kode ICD-10 baru berhasil ditambahkan')
      }
      setShowFormModal(false)
      fetchData()
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal menyimpan data ICD-10')
    } finally {
      setSaving(false)
    }
  }

  const handleImport = async () => {
    if (!importFile) {
      return toast.error('Pilih file Excel (.xlsx) terlebih dahulu')
    }
    try {
      setImporting(true)
      const fd = new FormData()
      fd.append('file', importFile)
      const res = await api.post('/master/icd10/import', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      toast.success(res.data?.message || 'Import ICD-10 selesai')
      setShowImportModal(false)
      setImportFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      fetchData()
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gagal mengimport file ICD-10')
    } finally {
      setImporting(false)
    }
  }

  // Strict SUPER_ADMIN Access Guard
  if (user && !isSuperAdmin) {
    return (
      <div className="w-full min-h-[65vh] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-rose-200 rounded-2xl p-8 text-center shadow-sm space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
            <FiShield className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-lg font-black text-slate-900">Akses Dibatasi</h1>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              Halaman <strong>Master ICD-10</strong> berada di bawah Pengaturan Sistem dan hanya dapat diakses oleh <strong>SUPER_ADMIN</strong>.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-5 space-y-5 min-h-screen pb-24">
      {/* Header */}
      <header className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shadow-indigo-200 shrink-0">
              <FiBookOpen className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">Master ICD-10</h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-full text-[11px] font-bold">
                  <FiShield className="w-3 h-3" /> Super Admin Only
                </span>
                <span className="px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded-full text-[11px] font-bold tabular-nums">
                  {total.toLocaleString('id-ID')} Kode
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Kelola standar kode diagnosis penyakit WHO (Bahasa Inggris &amp; Bahasa Indonesia) untuk Rekam Medis dan Laporan LBK.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={fetchData}
              disabled={loading}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-bold text-slate-700 transition-colors shadow-sm disabled:opacity-60"
            >
              <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors shadow-sm"
            >
              <FiUpload className="w-3.5 h-3.5" />
              Import Excel
            </button>
            <button
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm"
            >
              <FiPlus className="w-4 h-4" />
              Tambah Kode
            </button>
          </div>
        </div>
      </header>

      {/* Search Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 bg-slate-50 border border-slate-200/80 px-4 py-2.5 rounded-xl flex-1 focus-within:ring-2 focus-within:ring-indigo-100 focus-within:border-indigo-400 transition-all">
          <FiSearch className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kode ICD-10, nama Inggris, atau nama Indonesia..."
            className="bg-transparent border-none outline-none text-xs font-semibold text-slate-800 w-full placeholder:text-slate-400"
          />
          {search && (
            <button onClick={() => setSearch('')} className="text-slate-400 hover:text-slate-700">
              <FiX className="w-4 h-4" />
            </button>
          )}
        </div>
        <p className="text-xs font-semibold text-slate-500 whitespace-nowrap">
          Halaman <span className="font-black text-slate-800">{page}</span> dari{' '}
          <span className="font-black text-slate-800">{totalPages}</span>
        </p>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3">
            <div className="w-9 h-9 border-[3px] border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Memuat data ICD-10...</p>
          </div>
        ) : items.length === 0 ? (
          <div className="py-20 text-center text-slate-400 text-sm font-semibold">
            Tidak ada kode ICD-10 yang sesuai pencarian.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="px-6 py-3.5 w-28">Kode</th>
                  <th className="px-4 py-3.5">Nama Inggris (WHO / EN)</th>
                  <th className="px-4 py-3.5">Nama Indonesia (ID)</th>
                  <th className="px-4 py-3.5 w-28">Versi</th>
                  <th className="px-4 py-3.5 w-24 text-center">Status</th>
                  <th className="px-6 py-3.5 w-24 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-6 py-3.5 font-mono font-black text-indigo-700 whitespace-nowrap">
                      {item.code}
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-slate-900">
                      {item.nameEn || <span className="text-slate-300 italic">—</span>}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600">
                      {item.nameId || <span className="text-slate-300 italic">—</span>}
                    </td>
                    <td className="px-4 py-3.5 text-slate-500 font-mono text-[11px]">
                      {item.version || '-'}
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        item.isActive
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}>
                        {item.isActive ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-right">
                      <button
                        onClick={() => openEditModal(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 text-slate-700 hover:text-indigo-700 rounded-lg text-[11px] font-bold transition-colors"
                      >
                        <FiEdit2 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-4 bg-slate-50/60 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500">
              Menampilkan {(page - 1) * limit + 1}–{Math.min(page * limit, total)} dari {total.toLocaleString('id-ID')} kode
            </p>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <FiChevronLeft className="w-4 h-4" /> Sebelumnya
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Selanjutnya <FiChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      <AnimatePresence>
        {showFormModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowFormModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={handleSave}
              className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    {editingItem ? `Edit ICD-10 (${editingItem.code})` : 'Tambah Kode ICD-10 Baru'}
                  </h2>
                  <p className="text-[11px] text-slate-500">Perubahan langsung berlaku pada Rekam Medis &amp; Laporan LBK.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <FiX className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5 block">
                    <span className="font-bold text-slate-700">Kode ICD-10 *</span>
                    <input
                      type="text"
                      value={form.code}
                      onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                      placeholder="Contoh: J06.9"
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500"
                    />
                  </label>
                  <label className="space-y-1.5 block">
                    <span className="font-bold text-slate-700">Versi</span>
                    <input
                      type="text"
                      value={form.version}
                      onChange={(e) => setForm({ ...form, version: e.target.value })}
                      placeholder="ICD10_2010"
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl font-mono text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500"
                    />
                  </label>
                </div>

                <label className="space-y-1.5 block">
                  <span className="font-bold text-slate-700">Nama Inggris (WHO / EN)</span>
                  <input
                    type="text"
                    value={form.nameEn}
                    onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                    placeholder="Acute upper respiratory infection, unspecified"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="font-bold text-slate-700">Nama Indonesia (ID)</span>
                  <input
                    type="text"
                    value={form.nameId}
                    onChange={(e) => setForm({ ...form, nameId: e.target.value })}
                    placeholder="Infeksi saluran pernapasan atas akut, tidak spesifik"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500"
                  />
                </label>

                <label className="space-y-1.5 block">
                  <span className="font-bold text-slate-700">Keterangan / Deskripsi (Opsional)</span>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500"
                  />
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="font-bold text-slate-700">Kode Aktif</span>
                </label>
              </div>

              <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm disabled:opacity-60"
                >
                  <FiSave className="w-3.5 h-3.5" />
                  {saving ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      {/* Import Excel Modal */}
      <AnimatePresence>
        {showImportModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowImportModal(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-base font-black text-slate-900">Import Master ICD-10 (Excel)</h2>
                <button
                  onClick={() => setShowImportModal(false)}
                  className="p-2 rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <FiX className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 space-y-4 text-xs">
                <p className="text-slate-600 leading-relaxed">
                  Upload file <strong>.xlsx</strong> dengan urutan kolom: <strong>Kolom A = Kode</strong>, <strong>Kolom B = Nama Penyakit</strong>, <strong>Kolom C = Versi</strong> (baris pertama dianggap header).
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer"
                />
                {importFile && (
                  <div className="flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 font-semibold">
                    <FiCheckCircle className="w-4 h-4 shrink-0" />
                    <span className="truncate">{importFile.name}</span>
                  </div>
                )}
              </div>
              <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2.5">
                <button
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
                >
                  Batal
                </button>
                <button
                  onClick={handleImport}
                  disabled={!importFile || importing}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold disabled:opacity-50"
                >
                  <FiUpload className="w-3.5 h-3.5" />
                  {importing ? 'Mengimport...' : 'Mulai Import'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}
