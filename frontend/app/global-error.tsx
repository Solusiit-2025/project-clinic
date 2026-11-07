'use client'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="id">
      <body className="min-h-screen flex items-center justify-center bg-slate-50 p-4 font-sans text-slate-800">
        <div className="max-w-md w-full bg-white rounded-2xl p-8 shadow-xl border border-slate-200 text-center">
          <h1 className="text-xl font-bold text-slate-900 mb-2">
            Sistem Sedang Memulihkan Sesi
          </h1>
          <p className="text-sm text-slate-600 mb-6">
            Terjadi gangguan kritis pada antarmuka aplikasi ({error?.message || 'Unknown Error'}).
          </p>
          <button
            onClick={() => reset()}
            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-all"
          >
            Muat Ulang Aplikasi
          </button>
        </div>
      </body>
    </html>
  )
}

