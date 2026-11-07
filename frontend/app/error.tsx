'use client'

import { useEffect, useState } from 'react'
import { FiAlertTriangle, FiRefreshCw, FiHome, FiChevronDown, FiChevronUp } from 'react-icons/fi'

export default function GlobalAppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const [showDetails, setShowDetails] = useState(false)

  useEffect(() => {
    console.error('[App Error Boundary]:', error)
  }, [error])

  return (
    <div
      className="min-h-screen w-full flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-app, #f8fafc)' }}
    >
      <div
        className="max-w-lg w-full rounded-2xl p-6 sm:p-8 shadow-xl border text-center"
        style={{
          backgroundColor: 'var(--bg-surface, #ffffff)',
          borderColor: 'var(--border, #e2e8f0)',
        }}
      >
        <div className="w-16 h-16 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto mb-5">
          <FiAlertTriangle className="w-8 h-8" />
        </div>

        <h1
          className="text-xl font-bold mb-2"
          style={{ color: 'var(--text-primary, #0f172a)' }}
        >
          Terjadi Kendala Saat Memuat Halaman
        </h1>
        <p
          className="text-sm mb-6 leading-relaxed"
          style={{ color: 'var(--text-secondary, #475569)' }}
        >
          Sistem mendeteksi gangguan tak terduga pada komponen ini. Data transaksi Anda tetap aman.
          Silakan muat ulang halaman atau kembali ke beranda.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={() => reset()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-all shadow-sm"
          >
            <FiRefreshCw className="w-4 h-4" />
            Coba Muat Ulang
          </button>
          <a
            href="/admin"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border font-semibold text-sm transition-all"
            style={{
              borderColor: 'var(--border, #cbd5e1)',
              color: 'var(--text-primary, #1e293b)',
            }}
          >
            <FiHome className="w-4 h-4" />
            Ke Dashboard
          </a>
        </div>

        {error?.message && (
          <div className="mt-6 pt-4 border-t text-left" style={{ borderColor: 'var(--border, #e2e8f0)' }}>
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              className="flex items-center justify-between w-full text-xs font-medium"
              style={{ color: 'var(--text-faint, #94a3b8)' }}
            >
              <span>Detail Teknis</span>
              {showDetails ? <FiChevronUp /> : <FiChevronDown />}
            </button>
            {showDetails && (
              <pre className="mt-2 p-3 rounded-lg bg-slate-900 text-slate-200 text-xs overflow-x-auto whitespace-pre-wrap break-words font-mono">
                {error.message}
                {error.digest ? `\nDigest: ${error.digest}` : ''}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

