import { Router } from 'express'
import { getExecutiveSummary, getAnnualReport } from '../controllers/executiveSummary.controller'
import { authMiddleware, roleMiddleware } from '../middleware/auth.middleware'

const router = Router()

router.use(authMiddleware)

// Executive Summary — restricted to Admin & Super Admin
router.get(
  '/executive-summary',
  roleMiddleware(['SUPER_ADMIN', 'ADMIN', 'ACCOUNTING']),
  getExecutiveSummary
)

router.get(
  '/annual-report',
  roleMiddleware(['SUPER_ADMIN', 'ADMIN', 'ACCOUNTING']),
  getAnnualReport
)

export default router
