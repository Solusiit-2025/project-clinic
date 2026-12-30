import { prisma } from '../lib/prisma'
import { roundCurrency } from '../utils/currency'
import { getJakartaDateString } from '../utils/date'

let isDepreciationRunning = false

async function resolveCoa(key: string, fallbackCode: string, clinicId: string) {
  const sys = await prisma.systemAccount.findFirst({
    where: { key, OR: [{ clinicId }, { clinicId: null }] },
    include: { coa: true },
    orderBy: { clinicId: 'desc' },
  })
  if (sys?.coa) return sys.coa

  const coa = await prisma.chartOfAccount.findFirst({
    where: { code: fallbackCode, OR: [{ clinicId }, { clinicId: null }] },
    orderBy: { clinicId: 'desc' },
  })
  if (!coa) throw new Error(`COA tidak ditemukan: key="${key}", fallback="${fallbackCode}"`)
  return coa
}

export function calcMonthlyDepreciation(asset: {
  purchasePrice: number
  salvageValue: number
  usefulLifeYears: number
  depreciationMethod: string
  totalDepreciated: number
  depreciationRate?: number
}): number {
  const bookValue = asset.purchasePrice - asset.totalDepreciated
  const minBookValue = asset.salvageValue || 0
  if (bookValue <= minBookValue) return 0

  if (asset.depreciationMethod === 'DECLINING_BALANCE') {
    const rate = asset.depreciationRate || 0.2
    const monthlyDep = (bookValue * rate) / 12
    return roundCurrency(Math.min(monthlyDep, Math.max(0, bookValue - minBookValue)))
  }

  const usefulLifeMonths = Math.max(1, (asset.usefulLifeYears || 5) * 12)
  const depreciableAmount = asset.purchasePrice - minBookValue
  if (depreciableAmount <= 0) return 0
  const monthlyDep = depreciableAmount / usefulLifeMonths
  return roundCurrency(Math.min(monthlyDep, Math.max(0, bookValue - minBookValue)))
}

/**
 * Mengembalikan tanggal akhir bulan (UTC midnight) yang aman terhadap zona waktu WIB.
 * Contoh: "2026-12" -> 2026-12-31T00:00:00.000Z
 */
export function getPeriodEndDate(period: string): Date {
  const [year, month] = period.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return new Date(`${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}T00:00:00.000Z`)
}

/**
 * Menjalankan penyusutan bulanan untuk semua aset aktif pada periode tertentu (YYYY-MM).
 * Idempotent 100% — tidak akan pernah membuat jurnal ganda untuk aset + periode yang sama.
 */
export async function runMonthlyDepreciation(period: string, targetClinicId?: string) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) {
    throw new Error('Format periode wajib YYYY-MM (contoh: 2026-12)')
  }

  if (isDepreciationRunning) {
    return {
      success: true,
      period,
      total: 0,
      synced: 0,
      skipped: 0,
      errorCount: 0,
      errors: [] as string[],
      message: 'Proses penyusutan lain sedang berjalan.',
    }
  }

  isDepreciationRunning = true
  const results = { synced: 0, skipped: 0, errors: [] as string[] }

  try {
    const assets = await prisma.asset.findMany({
      where: {
        status: 'active',
        ...(targetClinicId ? { clinicId: targetClinicId } : {}),
        purchasePrice: { gt: 0 },
      },
    })

    const journalDate = getPeriodEndDate(period)

    for (const asset of assets) {
      const purchasePeriod = `${asset.purchaseDate.getUTCFullYear()}-${String(asset.purchaseDate.getUTCMonth() + 1).padStart(2, '0')}`
      if (purchasePeriod > period) {
        results.skipped++
        continue
      }

      const referenceNo = `DEP-${asset.assetCode}-${period}`
      const existing = await prisma.journalEntry.findFirst({ where: { referenceNo } })
      if (existing) {
        results.skipped++
        continue
      }

      const bookValue = roundCurrency(asset.purchasePrice - asset.totalDepreciated)
      if (bookValue <= (asset.salvageValue || 0) + 0.01) {
        results.skipped++
        continue
      }

      try {
        const assetClinicId = asset.clinicId || targetClinicId
        if (!assetClinicId) throw new Error('Klinik/cabang aset belum ditentukan')
        const depExpenseCoa = await resolveCoa('DEPRECIATION_EXPENSE', '6-1501', assetClinicId)
        const accumDepCoa = asset.coaAccumDepId
          ? await prisma.chartOfAccount.findUnique({ where: { id: asset.coaAccumDepId } })
          : await resolveCoa('ACCUM_DEPRECIATION', '1-2102', assetClinicId)

        if (!accumDepCoa) throw new Error('COA Akumulasi Penyusutan tidak ditemukan')

        const depAmount = calcMonthlyDepreciation({
          purchasePrice: asset.purchasePrice,
          salvageValue: asset.salvageValue,
          usefulLifeYears: asset.usefulLifeYears,
          depreciationMethod: asset.depreciationMethod,
          totalDepreciated: asset.totalDepreciated,
        })

        if (depAmount <= 0) {
          results.skipped++
          continue
        }

        const newTotalDepreciated = roundCurrency(asset.totalDepreciated + depAmount)
        const newCurrentValue = Math.max(0, roundCurrency(asset.purchasePrice - newTotalDepreciated))

        await prisma.$transaction(async (tx) => {
          await tx.journalEntry.create({
            data: {
              date: journalDate,
              description: `Penyusutan ${period}: ${asset.assetName} (${asset.assetCode})`,
              referenceNo,
              entryType: 'SYSTEM',
              clinicId: assetClinicId,
              details: {
                create: [
                  {
                    coaId: depExpenseCoa.id,
                    debit: depAmount,
                    credit: 0,
                    description: `Beban Penyusutan ${asset.assetName} - ${period}`,
                  },
                  {
                    coaId: accumDepCoa.id,
                    debit: 0,
                    credit: depAmount,
                    description: `Akumulasi Penyusutan ${asset.assetName} - ${period}`,
                  },
                ],
              },
            },
          })

          await tx.asset.update({
            where: { id: asset.id },
            data: {
              totalDepreciated: newTotalDepreciated,
              currentValue: newCurrentValue,
            },
          })
        })

        results.synced++
      } catch (err: any) {
        results.errors.push(`${asset.assetCode}: ${err.message}`)
      }
    }

    return {
      success: true,
      period,
      total: assets.length,
      synced: results.synced,
      skipped: results.skipped,
      errorCount: results.errors.length,
      errors: results.errors.slice(0, 10),
    }
  } finally {
    isDepreciationRunning = false
  }
}

/**
 * Scheduler Penyusutan Aset Otomatis Bulanan.
 * - Berjalan pertama kali 10 detik setelah server aktif (non-blocking)
 * - Memeriksa ulang setiap 6 jam agar pergantian bulan otomatis terproses
 * - Idempotent: setiap aset hanya akan disusutkan 1x per bulan (DEP-{code}-{YYYY-MM})
 */
export function startAutoDepreciationScheduler(): void {
  const execute = async () => {
    try {
      const currentPeriod = getJakartaDateString().slice(0, 7) // YYYY-MM (WIB)
      const res = await runMonthlyDepreciation(currentPeriod)
      if (res.synced > 0 || res.errorCount > 0) {
        console.log(
          `[AutoDepreciation] Periode ${currentPeriod}: ${res.synced} aset disusutkan, ${res.skipped} dilewati, ${res.errorCount} error.`
        )
      }
    } catch (err: any) {
      console.error('[AutoDepreciation] Gagal menjalankan scheduler:', err.message)
    }
  }

  // Initial check 10 seconds after server start
  setTimeout(execute, 10_000)
  // Re-check every 6 hours (handles month rollover seamlessly)
  setInterval(execute, 6 * 60 * 60 * 1000)
  console.log('[AutoDepreciation] Scheduler penyusutan bulanan otomatis aktif (cek setiap 6 jam).')
}
