import { Prisma } from '@prisma/client'
import { roundCurrency } from './currency'

const formatRupiah = (val: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(roundCurrency(val))

export class InsufficientBalanceError extends Error {
  statusCode = 400
  constructor(message: string) {
    super(message)
    this.name = 'InsufficientBalanceError'
  }
}

/**
 * Mengecek apakah sebuah akun COA adalah akun Kas atau Bank (aset likuid).
 */
export function isCashOrBankAccount(coa: {
  code?: string | null
  name?: string | null
  category?: string | null
}): boolean {
  if (coa.category && coa.category !== 'ASSET') return false
  const code = String(coa.code || '')
  const name = String(coa.name || '').toLowerCase()
  return (
    code.startsWith('1-11') ||
    code.startsWith('1-10') ||
    name.includes('kas') ||
    name.includes('cash') ||
    name.includes('bank')
  )
}

/**
 * Menghitung saldo real-time akun Kas/Bank di dalam transaksi DB (atomic).
 */
export async function getAccountBalance(
  tx: Prisma.TransactionClient,
  coaId: string,
  clinicId?: string | null
): Promise<{ coa: { id: string; code: string; name: string; category: string; openingBalance: number }; balance: number }> {
  const coa = await tx.chartOfAccount.findUnique({
    where: { id: coaId },
    select: { id: true, code: true, name: true, category: true, openingBalance: true },
  })
  if (!coa) {
    throw new InsufficientBalanceError('Akun Kas/Bank tidak ditemukan.')
  }

  const agg = await tx.journalDetail.aggregate({
    where: {
      coaId,
      ...(clinicId ? { journalEntry: { clinicId } } : {}),
    },
    _sum: { debit: true, credit: true },
  })

  const netMovement = (agg._sum.debit || 0) - (agg._sum.credit || 0)
  const balance = roundCurrency((coa.openingBalance || 0) + netMovement)
  return { coa, balance }
}

/**
 * Validasi wajib sebelum transaksi mengurangi saldo Kas/Bank.
 * Jika saldo tidak mencukupi (balance < amount), transaksi langsung dibatalkan (throw InsufficientBalanceError / HTTP 400).
 */
export async function assertSufficientCashBalance(
  tx: Prisma.TransactionClient,
  coaId: string,
  amount: number,
  clinicId?: string | null,
  options?: { forceCheck?: boolean }
): Promise<void> {
  const cleanAmount = roundCurrency(Number(amount) || 0)
  if (cleanAmount <= 0) return

  const { coa, balance } = await getAccountBalance(tx, coaId, clinicId)

  if (!options?.forceCheck && !isCashOrBankAccount(coa)) {
    return
  }

  if (balance + 0.01 < cleanAmount) {
    const shortage = roundCurrency(cleanAmount - balance)
    if (balance < 0) {
      throw new InsufficientBalanceError(
        `PERHATIAN: Transaksi tidak dapat dilanjutkan karena saldo ${coa.code} (${coa.name}) saat ini MINUS (${formatRupiah(balance)}). Dibutuhkan: ${formatRupiah(cleanAmount)} (kekurangan total: ${formatRupiah(shortage)}). Harap lakukan pengisian/penyesuaian saldo terlebih dahulu atau pilih akun Kas/Bank lain.`
      )
    }
    throw new InsufficientBalanceError(
      `PERHATIAN: Transaksi tidak dapat dilanjutkan karena saldo ${coa.code} (${coa.name}) tidak mencukupi. Saldo tersedia: ${formatRupiah(balance)}, dibutuhkan: ${formatRupiah(cleanAmount)}, kurang: ${formatRupiah(shortage)}. Harap lakukan pengisian saldo terlebih dahulu atau pilih akun Kas/Bank lain.`
    )
  }
}
