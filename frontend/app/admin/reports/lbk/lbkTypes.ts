export interface LbkData {
  clinic: {
    name: string
    address: string
    phone: string
    email?: string
    leaderName?: string
    city?: string
    code: string
  }
  summary: {
    totalVisits: number
    newVisits: number
    oldVisits: number
    totalPatients: number
    totalDiseases: number
    totalKasusBaru: number
    totalKasusLama: number
    totalL?: number
    totalP?: number
    unknownDobCount?: number
    totalBirths: number
    totalDeaths: number
    totalReferrals: number
  }
  visits: {
    total: number
    baru: number
    lama: number
    baruL?: number
    baruP?: number
    lamaL?: number
    lamaP?: number
    totalL?: number
    totalP?: number
    rujukan: number
    rujukanInternal?: number
    rujukanExternal?: number
    byDepartment?: Array<{
      name: string
      baru: number
      lama: number
      L: number
      P: number
      total: number
    }>
  }
  dentalServices?: {
    totalVisits: number
    totalProcedures: number
    topProcedures: Array<{ name: string; count: number }>
  }
  labServices?: {
    totalOrders: number
    completedOrders: number
    pendingOrders: number
    totalTests: number
    topTests: Array<{ name: string; category: string; count: number }>
  }
  pharmacyServices?: {
    totalPrescriptions: number
    dispensed: number
    pending: number
    totalItems: number
    racikanItems: number
    nonRacikanItems: number
    externalItems: number
  }
  unknownDobPatients?: Array<{
    medicalRecordNo: string
    name: string
    gender: string
  }>
  morbidity: MorbidityItem[]
  topDiseases: MorbidityItem[]
  births: BirthItem[]
  deaths: DeathItem[]
}

export interface MorbidityItem {
  icdCode: string
  icdName: string
  icdNameEn?: string
  icdNameId?: string
  kasusBaru: number
  kasusLama: number
  totalL?: number
  totalP?: number
  total?: number
  percentage?: number
  demografi: Record<string, { L: number; P: number }>
}

export interface BirthItem {
  babyName?: string
  gender?: string
  birthDate: string
  gestationalAge?: number
  weight?: number
  length?: number
  isNormalBirth: boolean
  imd: boolean
  patient?: { name: string; address: string }
}

export interface DeathItem {
  name: string
  identityNumber?: string
  address?: string
  gender?: string
  age?: string
  dateOfDeath?: string
  deathPlace?: string
  deathCause?: string
  deathIcd10?: { code: string; nameId?: string; nameEn?: string }
}

export const BASE_AGE_GROUPS = [
  '0-7h',
  '8-28h',
  '1-11b',
  '1-4t',
  '5-9t',
  '10-14t',
  '15-19t',
  '20-44t',
  '45-59t',
  '>59t',
] as const

export const fmtDateId = (d: string) =>
  d ? new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }) : '-'

export const fmtDateTimeId = (d: string) =>
  d
    ? new Date(d).toLocaleString('id-ID', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-'
