/**
 * Utilitas Presisi Moneter & Validasi Numerik
 * Mencegah anomali IEEE 754 floating-point (misal: 0.1 + 0.2 = 0.30000000000000004)
 * pada perhitungan Invoice, HPP Stok, dan Jurnal Akuntansi (Debit/Kredit).
 */

/**
 * Membulatkan nilai mata uang secara presisi ke 2 angka desimal (atau bilangan bulat terdekat jika tanpa sen).
 */
export function roundCurrency(value: unknown, decimals: number = 2): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return 0
  const factor = Math.pow(10, decimals)
  return Math.round((num + Number.EPSILON) * factor) / factor
}

/**
 * Konversi nilai input apa pun ke angka yang aman (fallback ke defaultVal jika NaN/null/undefined).
 */
export function toSafeNumber(value: unknown, defaultVal: number = 0): number {
  if (value === null || value === undefined || value === '') return defaultVal
  const num = Number(value)
  return Number.isFinite(num) ? num : defaultVal
}

/**
 * Memastikan total Debit dan total Kredit seimbang (toleransi <= 0.01).
 */
export function isJournalBalanced(
  totalDebit: number,
  totalCredit: number,
  tolerance: number = 0.01
): { balanced: boolean; debit: number; credit: number; diff: number } {
  const debit = roundCurrency(totalDebit)
  const credit = roundCurrency(totalCredit)
  const diff = roundCurrency(Math.abs(debit - credit))
  return {
    balanced: diff <= tolerance,
    debit,
    credit,
    diff,
  }
}

/**
 * Menghitung usia pasien secara dinamis dan akurat berdasarkan tanggal lahir (dateOfBirth).
 * Jika pasien telah meninggal (dateOfDeath), usia dihitung sampai tanggal kematian.
 */
export function calculateAgeFromDob(
  dateOfBirth?: Date | string | null,
  referenceDate?: Date | string | null
): number | null {
  if (!dateOfBirth) return null
  const dob = dateOfBirth instanceof Date ? dateOfBirth : new Date(dateOfBirth)
  if (isNaN(dob.getTime())) return null

  const ref = referenceDate
    ? referenceDate instanceof Date
      ? referenceDate
      : new Date(referenceDate)
    : new Date()
  const effectiveRef = isNaN(ref.getTime()) ? new Date() : ref

  let age = effectiveRef.getFullYear() - dob.getFullYear()
  const monthDiff = effectiveRef.getMonth() - dob.getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && effectiveRef.getDate() < dob.getDate())) {
    age--
  }

  return Math.max(0, age)
}

