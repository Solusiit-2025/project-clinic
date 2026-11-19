import { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../lib/prisma'
import { Role } from '@prisma/client'
import { CacheService } from '../lib/cache'

const JWT_SECRET = process.env.JWT_SECRET
if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not defined in environment variables!')
  process.exit(1)
}
const jwtSecret: string = JWT_SECRET

export async function authMiddleware(req: any, res: Response, next: NextFunction) {
  try {
    // 1. HttpOnly cookie (preferred)
    let token = req.cookies?.auth_token

    // 2. Fallback: Authorization header (API clients / mobile)
    if (!token) {
      const authHeader = req.headers.authorization
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1]
      }
    }

    if (!token) {
      return res.status(401).json({
        message: 'Akses ditolak. Silakan login terlebih dahulu.',
        code: 'NO_TOKEN',
      })
    }

    // Verify — throws TokenExpiredError or JsonWebTokenError
    const decoded = jwt.verify(token, jwtSecret) as any

    // Fetch user with in-memory cache (TTL: 120 seconds)
    const user = await CacheService.getOrSet(
      `auth:user:${decoded.id}`,
      () =>
        prisma.user.findUnique({
          where: { id: decoded.id },
          include: {
            doctor: true,
            clinics: { include: { clinic: true } },
          },
        }),
      120
    )

    if (!user || !user.isActive) {
      CacheService.invalidateUser(decoded.id)
      res.clearCookie('auth_token', { path: '/' })
      return res.status(401).json({
        message: 'Sesi tidak valid atau akun dinonaktifkan.',
        code: 'INVALID_SESSION',
      })
    }

    // Check Guest Doctor Account Expiry if applicable
    if (user.isGuestAccount && user.guestExpiryDate && new Date(user.guestExpiryDate) < new Date()) {
      // Jika akun telah memiliki email permanen (diangkat menjadi dokter/user tetap), otomatis bersihkan flag guest
      if (user.email) {
        await prisma.user.update({
          where: { id: user.id },
          data: { isGuestAccount: false, guestExpiryDate: null },
        })
        user.isGuestAccount = false
        user.guestExpiryDate = null
        CacheService.invalidateUser(decoded.id)
      } else {
        CacheService.invalidateUser(decoded.id)
        res.clearCookie('auth_token', { path: '/' })
        return res.status(401).json({
          message: 'Masa aktif akun Dokter Tamu telah berakhir.',
          code: 'GUEST_EXPIRED',
        })
      }
    }

    const { password: _, doctor, clinics: userClinics, ...userWithoutPassword } = user as any
    const clinics = (userClinics || []).map((uc: any) => uc.clinic)

    // Fetch permissions for the user's role with in-memory cache (TTL: 300 seconds)
    const allowedModules = await CacheService.getOrSet(
      `auth:role:${user.role}`,
      async () => {
        const permissions = await prisma.rolePermission.findMany({
          where: { role: user.role, canAccess: true },
          select: { module: true },
        })
        return permissions.map((p) => p.module)
      },
      300
    )

    req.user = {
      ...userWithoutPassword,
      image: userWithoutPassword.image || doctor?.profilePicture || null,
      clinics,
      doctor,
      permissions: allowedModules, // Attach to user object
    }

    // Resolve active clinic from x-clinic-id header
    const requestedClinicId = req.headers['x-clinic-id']
    const assignedClinicIds = clinics.map((c: any) => c.id)

    if (requestedClinicId && assignedClinicIds.includes(String(requestedClinicId))) {
      req.clinicId = String(requestedClinicId)
    } else {
      req.clinicId = clinics[0]?.id || null
    }

    // Global admin view
    let isAdminView = user.role === 'SUPER_ADMIN'
    if (!isAdminView && user.role === 'ADMIN' && req.clinicId) {
      const activeClinic = clinics.find((c: any) => c.id === req.clinicId)
      if (activeClinic?.isMain) isAdminView = true
    }
    req.isAdminView = isAdminView

    next()
  } catch (error: any) {
    // Always clear the bad access token cookie
    res.clearCookie('auth_token', { path: '/' })

    if (error.name === 'TokenExpiredError') {
      // Signal frontend to attempt silent refresh
      return res.status(401).json({
        message: 'Token kadaluarsa.',
        code: 'TOKEN_EXPIRED',
      })
    }

    // Invalid signature or malformed token
    res.clearCookie('refresh_token', { path: '/api/auth' })
    return res.status(401).json({
      message: 'Sesi tidak valid. Silakan login kembali.',
      code: 'INVALID_TOKEN',
    })
  }
}

export function roleMiddleware(roles: Role[]) {
  return (req: any, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Akses terbatas. Anda tidak memiliki izin.' })
    }
    next()
  }
}
