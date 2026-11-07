/**
 * Master Data Controller Barrel
 * =============================
 * Seluruh handler Master Data kini telah dimodularisasi berdasarkan domain bisnis
 * di dalam direktori `./master/` untuk menjaga kemudahan pemeliharaan (maintainability)
 * tanpa mengubah kontrak import pada `routes/master.routes.ts`.
 */

export * from './master/user.controller'
export * from './master/medicalStaff.controller'
export * from './master/service.controller'
export * from './master/catalog.controller'
export * from './master/asset.controller'
export * from './master/patient.controller'
