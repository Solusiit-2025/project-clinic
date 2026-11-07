import { Request, Response, NextFunction } from 'express'
import { z, ZodSchema } from 'zod'

/**
 * Middleware validasi request (body, query, atau params) berbasis Zod.
 * Menghasilkan pesan error terstruktur yang ramah pengguna dalam Bahasa Indonesia.
 */
export function validateRequest(
  schema: ZodSchema,
  source: 'body' | 'query' | 'params' = 'body'
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source])
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }))
      return res.status(400).json({
        message: issues[0]?.message || 'Data yang dikirimkan tidak valid.',
        errors: issues,
      })
    }
    req[source] = result.data
    next()
  }
}

/**
 * Skema validasi umum untuk Jurnal Manual (Double-Entry)
 */
export const manualJournalSchema = z.object({
  date: z.string().min(1, 'Tanggal jurnal wajib diisi'),
  description: z.string().min(1, 'Deskripsi jurnal wajib diisi'),
  referenceNo: z.string().optional().nullable(),
  clinicId: z.string().optional().nullable(),
  details: z
    .array(
      z.object({
        coaId: z.string().min(1, 'Akun COA wajib dipilih'),
        debit: z.union([z.number(), z.string()]).transform((v) => Number(v) || 0),
        credit: z.union([z.number(), z.string()]).transform((v) => Number(v) || 0),
        description: z.string().optional().nullable(),
      })
    )
    .min(2, 'Jurnal minimal terdiri dari 2 baris (Debit & Kredit)'),
})

