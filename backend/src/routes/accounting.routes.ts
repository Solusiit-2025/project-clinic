import { Router } from 'express'
import { authMiddleware } from '../middleware/auth.middleware'
import { validateRequest, manualJournalSchema } from '../middleware/validate.middleware'
import { 
  getTrialBalance, getProfitLoss, createJournalEntry, 
  getBalanceSheet, getGeneralLedger, postYearEndClosing,
  getYearEndClosingStatus,
  getReconciliationData, postReconciliation
} from '../controllers/accounting.controller'

const accountingRoutes = Router()

accountingRoutes.use(authMiddleware)

accountingRoutes.get('/trial-balance', getTrialBalance)
accountingRoutes.get('/profit-loss', getProfitLoss)
accountingRoutes.get('/balance-sheet', getBalanceSheet)
accountingRoutes.get('/general-ledger', getGeneralLedger)
accountingRoutes.post('/journals', validateRequest(manualJournalSchema), createJournalEntry)
accountingRoutes.get('/closing-status', getYearEndClosingStatus)
accountingRoutes.post('/close-year', postYearEndClosing)
accountingRoutes.get('/reconciliation', getReconciliationData)
accountingRoutes.post('/reconciliation', postReconciliation)

export default accountingRoutes
