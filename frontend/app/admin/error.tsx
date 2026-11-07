'use client'

import { useEffect, useState } from 'react'
import { FiAlertTriangle, FiRefreshCw, FiArrowLeft, FiChevronDown, FiChevronUp } from 'react-icons/fi'

export default function AdminModuleError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const [showDetails, setShowDetails] = useState(false)

  useEffect(() => {
    console.error('[Admin Module Error Boundary]:', error)
  }, [error])

  return (
    <div className="w-full py-12 px-4 flex items-center justify-center">
      <div
        className="max-w-xl w-full rounded-2xl p-6 sm:p-8 shadow-lg border text-center"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto mb-4">
          <FiAlertTriangle className="w-7 h-7" />
        </div>

        <h2
          className="text-lg font-bold mb-2"
          style={{ color: 'var(--text-primary)' }}
        >
          Modul Mengalami Gangguan Tampilan
        </h2>
        <p
          className="text-sm mb-6 leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          Terjadi kesalahan saat merender modul ini. Navigasi utama tetap aktif—Anda dapat mencoba memuat ulang modul atau berpindah ke menu lain di sidebar.
        </p>

        <div className="flex flex-wrap gap-3 justify-center">
          <button
            onClick={() => reset()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold text-sm transition-all shadow-sm"
          >
            <FiRefreshCw className="w-4 h-4" />
            Muat Ulang Modul
          </button>
          <a
            href="/admin"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border font-semibold text-sm transition-all"
            style={{
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            <FiArrowLeft className="w-4 h-4" />
            Kembali ke Dashboard Utama
          </a>
        </div>

        {error?.message && (
          <div className="mt-6 pt-4 border-t text-left" style={{ borderColor: 'var(--border)' }}>
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              className="flex items-center justify-between w-full text-xs font-medium"
              style={{ color: 'var(--text-faint)' }}
            >
              <span>Informasi Diagnostik</span>
              {showDetails ? <FiChevronUp /> : <FiChevronDown />}
            </button>
            {showDetails && (
              <pre className="mt-2 p-3 rounded-lg bg-slate-900 text-slate-200 text-xs overflow-x-auto whitespace-pre-wrap break-words font-mono">
                {error.message}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

