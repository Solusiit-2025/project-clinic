import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { BASE_AGE_GROUPS, LbkData, fmtDateId, fmtDateTimeId } from './lbkTypes'

// ─── Hospital Enterprise Color Palette ─────────────────────────────────────────
const C = {
  navy: [15, 41, 66] as [number, number, number],          // #0F2942 Primary authoritative navy
  navyMid: [30, 58, 95] as [number, number, number],       // #1E3A5F
  teal: [13, 148, 136] as [number, number, number],        // #0D9488 Clinical teal accent
  tealBg: [240, 253, 250] as [number, number, number],     // #F0FDFA
  slate50: [248, 250, 252] as [number, number, number],
  slate100: [241, 245, 249] as [number, number, number],
  slate200: [226, 232, 240] as [number, number, number],
  slate300: [203, 213, 225] as [number, number, number],
  slate500: [100, 116, 139] as [number, number, number],
  slate700: [51, 65, 85] as [number, number, number],
  slate900: [15, 23, 42] as [number, number, number],
  blue: [29, 78, 216] as [number, number, number],         // Laki-laki
  blueBg: [239, 246, 255] as [number, number, number],
  pink: [190, 24, 93] as [number, number, number],         // Perempuan
  pinkBg: [253, 242, 248] as [number, number, number],
  emerald: [4, 120, 87] as [number, number, number],       // Kasus Baru
  emeraldBg: [236, 253, 245] as [number, number, number],
  amber: [180, 83, 9] as [number, number, number],         // Kasus Lama
  amberBg: [255, 251, 235] as [number, number, number],
  red: [185, 28, 28] as [number, number, number],
  redBg: [254, 242, 242] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
}

const MARGIN = 12

// ─── Logo Loader with Auto-Crop (Preserves Exact Aspect Ratio) ────────────────
interface CroppedLogo {
  dataUrl: string
  aspectRatio: number // width / height
}

let cachedLogo: CroppedLogo | null | undefined = undefined

async function loadClinicLogo(): Promise<CroppedLogo | null> {
  if (cachedLogo !== undefined) return cachedLogo
  if (typeof window === 'undefined') return null
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.crossOrigin = 'anonymous'
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = '/logo-yasfina_web.png'
    })

    // Draw full image to offscreen canvas and scan non-white / non-transparent bounding box
    const srcCanvas = document.createElement('canvas')
    srcCanvas.width = img.naturalWidth || img.width
    srcCanvas.height = img.naturalHeight || img.height
    const sCtx = srcCanvas.getContext('2d')
    if (!sCtx) return null
    sCtx.drawImage(img, 0, 0)

    const { width, height } = srcCanvas
    const pixels = sCtx.getImageData(0, 0, width, height).data
    let minX = width, minY = height, maxX = 0, maxY = 0
    let found = false

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3]
        // Detect visible non-white pixels (handles both transparent and white backgrounds)
        const isContent = a > 20 && !(r > 240 && g > 240 && b > 240)
        if (isContent) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
          found = true
        }
      }
    }

    if (!found) {
      cachedLogo = null
      return null
    }

    // Add tiny breathing padding around cropped logo
    const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.04)
    const cx = Math.max(0, minX - pad)
    const cy = Math.max(0, minY - pad)
    const cw = Math.min(width - cx, maxX - minX + 1 + pad * 2)
    const ch = Math.min(height - cy, maxY - minY + 1 + pad * 2)

    const cropCanvas = document.createElement('canvas')
    cropCanvas.width = cw
    cropCanvas.height = ch
    const cCtx = cropCanvas.getContext('2d')
    if (!cCtx) return null
    cCtx.fillStyle = '#FFFFFF'
    cCtx.fillRect(0, 0, cw, ch)
    cCtx.drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch)

    cachedLogo = {
      dataUrl: cropCanvas.toDataURL('image/png'),
      aspectRatio: cw / ch,
    }
    return cachedLogo
  } catch {
    cachedLogo = null
    return null
  }
}

// ─── Font Loader (Plus Jakarta Sans — matches web page) ────────────────────────
interface LoadedFontSet {
  regular: string
  bold: string
  italic: string
}

let cachedFontSet: LoadedFontSet | null | undefined = undefined

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = ''
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function fetchFontBase64(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch font: ${url}`)
  const buf = await res.arrayBuffer()
  return arrayBufferToBase64(buf)
}

async function registerPlusJakartaSans(doc: jsPDF): Promise<string> {
  if (typeof window === 'undefined') return 'helvetica'
  try {
    if (cachedFontSet === undefined) {
      const [regular, bold, italic] = await Promise.all([
        fetchFontBase64('/fonts/PlusJakartaSans-Regular.ttf'),
        fetchFontBase64('/fonts/PlusJakartaSans-Bold.ttf'),
        fetchFontBase64('/fonts/PlusJakartaSans-Italic.ttf'),
      ])
      cachedFontSet = { regular, bold, italic }
    }
    if (!cachedFontSet) return 'helvetica'

    doc.addFileToVFS('PlusJakartaSans-Regular.ttf', cachedFontSet.regular)
    doc.addFont('PlusJakartaSans-Regular.ttf', 'PlusJakartaSans', 'normal')

    doc.addFileToVFS('PlusJakartaSans-Bold.ttf', cachedFontSet.bold)
    doc.addFont('PlusJakartaSans-Bold.ttf', 'PlusJakartaSans', 'bold')

    doc.addFileToVFS('PlusJakartaSans-Italic.ttf', cachedFontSet.italic)
    doc.addFont('PlusJakartaSans-Italic.ttf', 'PlusJakartaSans', 'italic')

    // Map bolditalic cleanly to bold so jsPDF never falls back unexpectedly
    doc.addFont('PlusJakartaSans-Bold.ttf', 'PlusJakartaSans', 'bolditalic')

    doc.setFont('PlusJakartaSans', 'normal')
    return 'PlusJakartaSans'
  } catch (err) {
    console.warn('[LBK PDF] Gagal memuat Plus Jakarta Sans, fallback ke Helvetica:', err)
    cachedFontSet = null
    return 'helvetica'
  }
}

// ─── Active Font Helper ────────────────────────────────────────────────────────
let FONT = 'helvetica'

// ─── Institutional Letterhead (Kop Surat) ──────────────────────────────────────
function drawLetterhead(
  doc: jsPDF,
  data: LbkData,
  startDate: string,
  endDate: string,
  logo: CroppedLogo | null
): number {
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - MARGIN * 2

  // Subtle top navy bar
  doc.setFillColor(...C.navy)
  doc.rect(0, 0, pageW, 2.5, 'F')
  doc.setFillColor(...C.teal)
  doc.rect(0, 2.5, pageW * 0.35, 1.2, 'F')

  const kopY = 7
  // Logo (Left) — Auto-cropped & proportional, no cramped square box
  let logoDrawnW = 24
  if (logo) {
    try {
      const maxH = 18
      const maxW = 36
      let drawW = maxH * logo.aspectRatio
      let drawH = maxH
      if (drawW > maxW) {
        drawW = maxW
        drawH = maxW / logo.aspectRatio
      }
      const offsetY = kopY + 1 + (maxH - drawH) / 2
      doc.addImage(logo.dataUrl, 'PNG', MARGIN, offsetY, drawW, drawH, undefined, 'FAST')
      logoDrawnW = drawW + 4
    } catch {
      // Ignore invalid image format gracefully
    }
  } else {
    doc.setFillColor(...C.navy)
    doc.roundedRect(MARGIN, kopY + 1, 18, 18, 2, 2, 'F')
    doc.setFontSize(10)
    doc.setFont(FONT, 'bold')
    doc.setTextColor(...C.white)
    doc.text(data.clinic.name.slice(0, 2).toUpperCase(), MARGIN + 9, kopY + 12, { align: 'center' })
    logoDrawnW = 22
  }

  // Right-side document classification badge
  const docPeriodCode = (startDate || new Date().toISOString().slice(0, 7)).slice(0, 7).replace('-', '')
  const docRefNo = `LBK/${data.clinic.code !== '-' ? data.clinic.code : 'KLN'}/${docPeriodCode}`
  const badgeW = 54
  const badgeX = pageW - MARGIN - badgeW
  doc.setFillColor(...C.slate50)
  doc.setDrawColor(...C.slate300)
  doc.setLineWidth(0.3)
  doc.roundedRect(badgeX, kopY + 1, badgeW, 18, 1.5, 1.5, 'FD')
  doc.setFillColor(...C.teal)
  doc.rect(badgeX, kopY + 1, badgeW, 4.5, 'F')
  doc.setFontSize(5.4)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.white)
  doc.text('DOKUMEN RESMI • FORMULIR DINKES', badgeX + badgeW / 2, kopY + 4.1, { align: 'center' })
  doc.setFontSize(6.6)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text(docRefNo, badgeX + badgeW / 2, kopY + 10.5, { align: 'center' })
  doc.setFontSize(5.5)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate500)
  doc.text(`Kode Faskes: ${data.clinic.code || '-'}`, badgeX + badgeW / 2, kopY + 14, { align: 'center' })
  doc.text('Sifat: Rahasia Medis (Agregat)', badgeX + badgeW / 2, kopY + 17, { align: 'center' })

  // Center Clinic Identity (balanced between cropped logo & right badge)
  const centerX = MARGIN + logoDrawnW + (usableW - logoDrawnW - badgeW - 4) / 2
  const maxTextW = usableW - logoDrawnW - badgeW - 8

  doc.setFontSize(13.5)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text(data.clinic.name.toUpperCase(), centerX, kopY + 6.5, { align: 'center', maxWidth: maxTextW })

  doc.setFontSize(7.2)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate700)
  doc.text(data.clinic.address || '-', centerX, kopY + 11.6, { align: 'center', maxWidth: maxTextW })

  const contactParts = [
    data.clinic.phone && data.clinic.phone !== '-' ? `Telp: ${data.clinic.phone}` : null,
    data.clinic.email && data.clinic.email !== '-' ? `Email: ${data.clinic.email}` : null,
  ].filter(Boolean)
  doc.setFontSize(6.8)
  doc.setTextColor(...C.slate500)
  doc.text(contactParts.join('   •   '), centerX, kopY + 16.5, { align: 'center', maxWidth: maxTextW })

  // Double horizontal rule under letterhead
  const ruleY = kopY + 22.5
  doc.setDrawColor(...C.navy)
  doc.setLineWidth(0.9)
  doc.line(MARGIN, ruleY, pageW - MARGIN, ruleY)
  doc.setDrawColor(...C.teal)
  doc.setLineWidth(0.3)
  doc.line(MARGIN, ruleY + 1.2, pageW - MARGIN, ruleY + 1.2)

  // Report Title Block
  const titleY = ruleY + 7.5
  doc.setFontSize(12)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text('LAPORAN BULANAN KLINIK (LBK)', pageW / 2, titleY, { align: 'center' })

  const periodStr =
    startDate && endDate ? `${fmtDateId(startDate)}  s/d  ${fmtDateId(endDate)}` : '-'
  doc.setFontSize(8)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate700)
  doc.text(`Periode Pelaporan: ${periodStr}`, pageW / 2, titleY + 4.8, { align: 'center' })

  return titleY + 9
}

// ─── Section Header ────────────────────────────────────────────────────────────
function drawSectionHeader(
  doc: jsPDF,
  y: number,
  letter: string,
  title: string,
  subtitle?: string,
  countText?: string
): number {
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - MARGIN * 2

  // Strip container
  doc.setFillColor(...C.slate100)
  doc.roundedRect(MARGIN, y, usableW, 7.5, 1, 1, 'F')

  // Left navy badge
  doc.setFillColor(...C.navy)
  doc.roundedRect(MARGIN, y, 10, 7.5, 1, 1, 'F')
  doc.setFontSize(7.5)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.white)
  doc.text(letter, MARGIN + 5, y + 5.1, { align: 'center' })

  // Title
  doc.setFontSize(8.8)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text(title.toUpperCase(), MARGIN + 13, y + 5.1)

  // Right count / subtitle
  const rightText = countText || subtitle
  if (rightText) {
    doc.setFontSize(6.5)
    doc.setFont(FONT, 'bold')
    doc.setTextColor(...C.teal)
    doc.text(rightText, pageW - MARGIN - 3, y + 4.9, { align: 'right' })
  }

  // Bottom accent line
  doc.setDrawColor(...C.teal)
  doc.setLineWidth(0.35)
  doc.line(MARGIN, y + 7.5, MARGIN + 35, y + 7.5)

  return y + 10.5
}

// ─── Executive KPI Summary Strip ───────────────────────────────────────────────
function drawSummaryCards(doc: jsPDF, y: number, data: LbkData): number {
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - MARGIN * 2
  const gap = 3

  // Hitung fallback dari data.morbidity agar selalu identik 100% dengan halaman web
  let fallbackL = 0
  let fallbackP = 0
  for (const item of data.morbidity || []) {
    for (const ag of Object.values(item.demografi || {})) {
      fallbackL += ag?.L || 0
      fallbackP += ag?.P || 0
    }
  }
  const totalL = data.summary.totalL ?? fallbackL
  const totalP = data.summary.totalP ?? fallbackP
  const totalCases = totalL + totalP || data.summary.totalKasusBaru + data.summary.totalKasusLama

  const cards = [
    {
      label: 'TOTAL KUNJUNGAN',
      value: String(data.summary.totalVisits),
      sub: `${data.summary.newVisits} Baru  •  ${data.summary.oldVisits} Lama`,
      accent: C.navy,
      bg: C.slate50,
    },
    {
      label: 'PASIEN UNIK',
      value: String(data.summary.totalPatients),
      sub: 'terdiagnosa ICD-10',
      accent: C.teal,
      bg: C.tealBg,
    },
    {
      label: 'KASUS (L / P)',
      value: `${totalL} / ${totalP}`,
      sub: `Total ${totalCases} kasus`,
      accent: C.blue,
      bg: C.blueBg,
    },
    {
      label: 'JENIS PENYAKIT',
      value: String(data.summary.totalDiseases),
      sub: `${data.summary.totalKasusBaru} Baru  •  ${data.summary.totalKasusLama} Lama`,
      accent: C.emerald,
      bg: C.emeraldBg,
    },
    {
      label: 'LAHIR / WAFAT',
      value: `${data.summary.totalBirths} / ${data.summary.totalDeaths}`,
      sub: 'tercatat periode ini',
      accent: C.pink,
      bg: C.pinkBg,
    },
    {
      label: 'RUJUKAN',
      value: String(data.summary.totalReferrals),
      sub: `${data.visits.rujukanExternal ?? 0} Ekst  •  ${data.visits.rujukanInternal ?? 0} Int`,
      accent: C.amber,
      bg: C.amberBg,
    },
  ]

  const cardW = (usableW - gap * (cards.length - 1)) / cards.length
  const cardH = 18

  cards.forEach((card, i) => {
    const x = MARGIN + i * (cardW + gap)
    doc.setFillColor(...card.bg)
    doc.setDrawColor(...C.slate200)
    doc.setLineWidth(0.3)
    doc.roundedRect(x, y, cardW, cardH, 1.5, 1.5, 'FD')

    // Top accent bar
    doc.setFillColor(...card.accent)
    doc.rect(x, y, cardW, 1.8, 'F')

    doc.setFontSize(12)
    doc.setFont(FONT, 'bold')
    doc.setTextColor(...card.accent)
    doc.text(card.value, x + cardW / 2, y + 8.8, { align: 'center' })

    doc.setFontSize(5.3)
    doc.setFont(FONT, 'bold')
    doc.setTextColor(...C.slate700)
    doc.text(card.label, x + cardW / 2, y + 12.8, { align: 'center' })

    doc.setFontSize(5.2)
    doc.setFont(FONT, 'normal')
    doc.setTextColor(...C.slate500)
    doc.text(card.sub, x + cardW / 2, y + 16, { align: 'center' })
  })

  return y + cardH + 6
}

// ─── Ensure Space Helper ───────────────────────────────────────────────────────
function ensureSpace(doc: jsPDF, y: number, minNeeded: number): number {
  const pageH = doc.internal.pageSize.getHeight()
  if (y + minNeeded > pageH - 16) {
    doc.addPage()
    return 18 // leave room for continuation running header
  }
  return y
}

// ─── Section A: Data Umum (2-Column Professional Grid) ─────────────────────────
function drawSectionA(doc: jsPDF, y: number, data: LbkData, startDate: string, endDate: string): number {
  y = drawSectionHeader(doc, y, 'A', 'Data Umum Fasilitas Kesehatan')
  const periodLabel = startDate && endDate ? `${fmtDateId(startDate)} s/d ${fmtDateId(endDate)}` : '-'

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 15 },
    theme: 'grid',
    styles: {
      font: FONT,
      fontSize: 7.5,
      cellPadding: { top: 2.2, bottom: 2.2, left: 3.5, right: 3.5 },
      lineColor: C.slate200,
      lineWidth: 0.25,
      textColor: C.slate900,
    },
    columnStyles: {
      0: { cellWidth: 38, fillColor: C.slate50, textColor: C.slate700, fontStyle: 'bold' },
      1: { cellWidth: 98.5 },
      2: { cellWidth: 38, fillColor: C.slate50, textColor: C.slate700, fontStyle: 'bold' },
      3: { cellWidth: 98.5 },
    },
    body: [
      ['Nama Klinik', data.clinic.name, 'Kode Faskes', data.clinic.code || '-'],
      ['Pimpinan Klinik', data.clinic.leaderName || '-', 'Telepon / Ponsel', data.clinic.phone || '-'],
      ['Alamat Lengkap', data.clinic.address || '-', 'Email Resmi', data.clinic.email || '-'],
      ['Periode Laporan', periodLabel, 'Kota / Tanggal Cetak', `${data.clinic.city || 'Bogor'}, ${fmtDateId(new Date().toISOString())}`],
    ],
  })

  return (doc as any).lastAutoTable.finalY + 5
}

// ─── Section B: Kelahiran ──────────────────────────────────────────────────────
function drawSectionB(doc: jsPDF, y: number, data: LbkData): number {
  y = ensureSpace(doc, y, 28)
  y = drawSectionHeader(
    doc,
    y,
    'B',
    'Data Kelahiran di Klinik',
    undefined,
    data.births.length === 0 ? 'NIHIL' : `${data.births.length} KELAHIRAN`
  )

  const body =
    data.births.length === 0
      ? [[{ content: 'Nihil — Tidak terdapat catatan kelahiran pada periode ini.', colSpan: 10, styles: { halign: 'center' as const, fontStyle: 'italic' as const, textColor: C.slate500 } }]]
      : data.births.map((b, i) => [
          String(i + 1),
          b.babyName || 'Belum Diberi Nama',
          b.gender || '-',
          b.patient?.name || '-',
          b.patient?.address || '-',
          fmtDateTimeId(b.birthDate),
          b.gestationalAge ? `${b.gestationalAge} mgg` : '-',
          `${b.weight ? b.weight + ' g' : '-'} / ${b.length ? b.length + ' cm' : '-'}`,
          b.isNormalBirth ? 'Normal' : 'Dirujuk',
          b.imd ? 'Ya' : 'Tidak',
        ])

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 15 },
    head: [['No', 'Nama Bayi', 'L/P', 'Nama Ibu', 'Alamat', 'Tgl & Jam Lahir', 'Usia Kehamilan', 'BB / TB', 'Status', 'IMD']],
    body,
    theme: 'grid',
    styles: {
      font: FONT,
      fontSize: 6.8,
      cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 },
      textColor: C.slate900,
      lineColor: C.slate200,
      lineWidth: 0.25,
    },
    headStyles: { font: FONT, fillColor: C.navyMid, textColor: C.white, fontStyle: 'bold', halign: 'center' },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      2: { halign: 'center', cellWidth: 10 },
      5: { halign: 'center', cellWidth: 28 },
      6: { halign: 'center', cellWidth: 22 },
      7: { halign: 'center', cellWidth: 22 },
      8: { halign: 'center', cellWidth: 18 },
      9: { halign: 'center', cellWidth: 12 },
    },
    didParseCell: (hook) => {
      if (hook.section === 'body' && data.births.length > 0) {
        const val = String(hook.cell.raw)
        if (hook.column.index === 2) {
          hook.cell.styles.textColor = val === 'L' ? C.blue : C.pink
          hook.cell.styles.fontStyle = 'bold'
        }
        if (hook.column.index === 8) {
          hook.cell.styles.textColor = val === 'Normal' ? C.emerald : C.red
          hook.cell.styles.fontStyle = 'bold'
        }
      }
    },
  })

  return (doc as any).lastAutoTable.finalY + 5
}

// ─── Section C: Kematian ───────────────────────────────────────────────────────
function drawSectionC(doc: jsPDF, y: number, data: LbkData): number {
  y = ensureSpace(doc, y, 28)
  y = drawSectionHeader(
    doc,
    y,
    'C',
    'Data Kematian di Klinik',
    undefined,
    data.deaths.length === 0 ? 'NIHIL' : `${data.deaths.length} KEMATIAN`
  )

  const body =
    data.deaths.length === 0
      ? [[{ content: 'Nihil — Tidak terdapat catatan kematian pada periode ini.', colSpan: 10, styles: { halign: 'center' as const, fontStyle: 'italic' as const, textColor: C.slate500 } }]]
      : data.deaths.map((d, i) => [
          String(i + 1),
          d.identityNumber || '-',
          d.name,
          d.address || '-',
          d.age || '-',
          d.gender || '-',
          d.dateOfDeath ? fmtDateId(d.dateOfDeath) : '-',
          d.deathPlace || '-',
          d.deathCause || '-',
          d.deathIcd10 ? `${d.deathIcd10.code} – ${d.deathIcd10.nameId || d.deathIcd10.nameEn || ''}` : '-',
        ])

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 15 },
    head: [['No', 'NIK', 'Nama Pasien', 'Alamat', 'Umur', 'L/P', 'Tgl Meninggal', 'Tempat', 'Sebab Dasar', 'Diagnosa & ICD-10']],
    body,
    theme: 'grid',
    styles: {
      font: FONT,
      fontSize: 6.8,
      cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 },
      textColor: C.slate900,
      lineColor: C.slate200,
      lineWidth: 0.25,
    },
    headStyles: { font: FONT, fillColor: C.navyMid, textColor: C.white, fontStyle: 'bold', halign: 'center' },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 8 },
      4: { halign: 'center', cellWidth: 16 },
      5: { halign: 'center', cellWidth: 10 },
      6: { halign: 'center', cellWidth: 25 },
      7: { halign: 'center', cellWidth: 22 },
    },
    didParseCell: (hook) => {
      if (hook.section === 'body' && data.deaths.length > 0 && hook.column.index === 5) {
        const val = String(hook.cell.raw)
        hook.cell.styles.textColor = val === 'L' ? C.blue : C.pink
        hook.cell.styles.fontStyle = 'bold'
      }
    },
  })

  return (doc as any).lastAutoTable.finalY + 5
}

// ─── Section D.1: Kesakitan Per Kelompok Umur ──────────────────────────────────
function drawSectionD1(doc: jsPDF, y: number, data: LbkData): number {
  y = ensureSpace(doc, y, 48)
  y = drawSectionHeader(
    doc,
    y,
    'D.1',
    'Data Kesakitan Per Kelompok Umur & Jenis Kelamin',
    undefined,
    `${data.morbidity.length} JENIS PENYAKIT`
  )

  const hasUnknownAge = data.morbidity.some(
    (item) => (item.demografi['unknown']?.L || 0) > 0 || (item.demografi['unknown']?.P || 0) > 0
  )
  const ageGroups = hasUnknownAge ? [...BASE_AGE_GROUPS, 'unknown'] : [...BASE_AGE_GROUPS]

  const grandDem: Record<string, { L: number; P: number }> = {}
  ageGroups.forEach((ag) => (grandDem[ag] = { L: 0, P: 0 }))
  let grandTotal = 0, grandL = 0, grandP = 0, grandBaru = 0, grandLama = 0

  const body: any[] = data.morbidity.map((item, idx) => {
    let rowL = 0, rowP = 0
    const demCells: string[] = []
    ageGroups.forEach((ag) => {
      const L = item.demografi[ag]?.L || 0
      const P = item.demografi[ag]?.P || 0
      grandDem[ag].L += L
      grandDem[ag].P += P
      rowL += L
      rowP += P
      demCells.push(L > 0 ? String(L) : '-', P > 0 ? String(P) : '-')
    })
    const rowTotal = rowL + rowP
    grandL += rowL
    grandP += rowP
    grandTotal += rowTotal
    grandBaru += item.kasusBaru
    grandLama += item.kasusLama
    return [
      String(idx + 1),
      item.icdName,
      item.icdCode,
      ...demCells,
      rowL > 0 ? String(rowL) : '-',
      rowP > 0 ? String(rowP) : '-',
      item.kasusBaru > 0 ? String(item.kasusBaru) : '-',
      item.kasusLama > 0 ? String(item.kasusLama) : '-',
      String(rowTotal),
    ]
  })

  if (data.morbidity.length > 0) {
    const grandDemCells: string[] = []
    ageGroups.forEach((ag) => {
      grandDemCells.push(
        grandDem[ag].L > 0 ? String(grandDem[ag].L) : '-',
        grandDem[ag].P > 0 ? String(grandDem[ag].P) : '-'
      )
    })
    body.push([
      '',
      'TOTAL KESELURUHAN',
      '',
      ...grandDemCells,
      String(grandL),
      String(grandP),
      String(grandBaru),
      String(grandLama),
      String(grandTotal),
    ])
  } else {
    body.push([
      {
        content: 'Nihil — Tidak terdapat catatan diagnosa ICD-10 pada periode ini.',
        colSpan: 3 + ageGroups.length * 2 + 5,
        styles: { halign: 'center' as const, fontStyle: 'italic' as const, textColor: C.slate500 },
      },
    ])
  }

  const headRow1: any[] = [
    { content: 'No', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
    { content: 'Jenis Penyakit', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
    { content: 'ICD-10', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
    ...ageGroups.map((ag) => ({
      content: ag === 'unknown' ? 'Tdk Dik' : ag,
      colSpan: 2,
      styles: { halign: 'center' },
    })),
    { content: 'Jml\nL', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [23, 55, 100] as [number, number, number] } },
    { content: 'Jml\nP', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [120, 28, 70] as [number, number, number] } },
    { content: 'Baru', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [6, 95, 70] as [number, number, number] } },
    { content: 'Lama', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [146, 64, 14] as [number, number, number] } },
    { content: 'Total', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
  ]
  const headRow2: any[] = ageGroups.flatMap(() => [
    { content: 'L', styles: { halign: 'center', textColor: [147, 197, 253] as [number, number, number] } },
    { content: 'P', styles: { halign: 'center', textColor: [249, 168, 212] as [number, number, number] } },
  ])

  const summaryColStart = 3 + ageGroups.length * 2

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 15 },
    head: [headRow1, headRow2],
    body,
    theme: 'grid',
    styles: {
      font: FONT,
      fontSize: 5.5,
      cellPadding: { top: 1.6, bottom: 1.6, left: 1.1, right: 1.1 },
      textColor: C.slate900,
      lineColor: C.slate200,
      lineWidth: 0.2,
      halign: 'center',
    },
    headStyles: { font: FONT, fillColor: C.navyMid, textColor: C.white, fontStyle: 'bold', fontSize: 5.5 },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: {
      0: { cellWidth: 6.5 },
      1: { halign: 'left', cellWidth: hasUnknownAge ? 40 : 46 },
      2: { cellWidth: 11.5, textColor: C.navyMid, fontStyle: 'bold' },
      [summaryColStart]: { cellWidth: 7.5, fontStyle: 'bold', textColor: C.blue, fillColor: C.blueBg },
      [summaryColStart + 1]: { cellWidth: 7.5, fontStyle: 'bold', textColor: C.pink, fillColor: C.pinkBg },
      [summaryColStart + 2]: { cellWidth: 7.5, fontStyle: 'bold', textColor: C.emerald, fillColor: C.emeraldBg },
      [summaryColStart + 3]: { cellWidth: 7.5, fontStyle: 'bold', textColor: C.amber, fillColor: C.amberBg },
      [summaryColStart + 4]: { cellWidth: 8.5, fontStyle: 'bold', textColor: C.navy },
    },
    didParseCell: (hook) => {
      if (hook.section === 'body' && data.morbidity.length > 0) {
        const isLast = hook.row.index === data.morbidity.length
        if (isLast) {
          hook.cell.styles.fillColor = C.slate200
          hook.cell.styles.fontStyle = 'bold'
          hook.cell.styles.textColor = C.navy
        } else if (hook.column.index >= 3 && hook.column.index < summaryColStart) {
          const val = hook.cell.raw
          if (val !== '-') {
            hook.cell.styles.textColor = (hook.column.index - 3) % 2 === 0 ? C.blue : C.pink
            hook.cell.styles.fontStyle = 'bold'
          } else {
            hook.cell.styles.textColor = C.slate300
          }
        }
      }
    },
  })

  return (doc as any).lastAutoTable.finalY + 5
}

// ─── Section D.2: 10 Penyakit Terbanyak (with inline bar chart) ───────────────
function drawSectionD2(doc: jsPDF, y: number, data: LbkData): number {
  y = ensureSpace(doc, y, 48)
  y = drawSectionHeader(doc, y, 'D.2', '10 Penyakit Terbanyak (Morbiditas Utama)')

  const maxTotal =
    data.topDiseases.length > 0
      ? Math.max(...data.topDiseases.map((d) => d.kasusBaru + d.kasusLama), 1)
      : 1

  const body =
    data.topDiseases.length === 0
      ? [[{ content: 'Nihil', colSpan: 9, styles: { halign: 'center' as const, fontStyle: 'italic' as const, textColor: C.slate500 } }]]
      : data.topDiseases.map((item, idx) => [
          String(idx + 1),
          item.icdName,
          item.icdCode,
          String(item.totalL ?? 0),
          String(item.totalP ?? 0),
          item.kasusBaru > 0 ? String(item.kasusBaru) : '-',
          item.kasusLama > 0 ? String(item.kasusLama) : '-',
          String(item.kasusBaru + item.kasusLama),
          `${item.percentage ?? 0}%`,
        ])

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 15 },
    head: [['No', 'Jenis Penyakit', 'ICD-10', 'L', 'P', 'Baru', 'Lama', 'Total', '% Kasus']],
    body,
    theme: 'grid',
    styles: {
      font: FONT,
      fontSize: 7.5,
      cellPadding: { top: 2.5, bottom: 2.5, left: 3, right: 3 },
      textColor: C.slate900,
      lineColor: C.slate200,
      lineWidth: 0.25,
    },
    headStyles: { font: FONT, fillColor: C.navyMid, textColor: C.white, fontStyle: 'bold', halign: 'center' },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10, fontStyle: 'bold', textColor: C.slate500 },
      1: { cellWidth: 118 },
      2: { halign: 'center', cellWidth: 20, fontStyle: 'bold', textColor: C.navyMid },
      3: { halign: 'center', cellWidth: 16, textColor: C.blue, fontStyle: 'bold' },
      4: { halign: 'center', cellWidth: 16, textColor: C.pink, fontStyle: 'bold' },
      5: { halign: 'center', cellWidth: 18, textColor: C.emerald, fontStyle: 'bold' },
      6: { halign: 'center', cellWidth: 18, textColor: C.amber, fontStyle: 'bold' },
      7: { halign: 'center', cellWidth: 20, fontStyle: 'bold', textColor: C.navy },
      8: { halign: 'center', cellWidth: 37 },
    },
    didDrawCell: (hook) => {
      if (hook.section === 'body' && hook.column.index === 8 && data.topDiseases[hook.row.index]) {
        const item = data.topDiseases[hook.row.index]
        const total = item.kasusBaru + item.kasusLama
        const ratio = Math.min(1, total / maxTotal)
        const barX = hook.cell.x + 2.5
        const barW = 20
        const barH = 2.4
        const barY = hook.cell.y + hook.cell.height / 2 - barH / 2
        doc.setFillColor(...C.slate200)
        doc.roundedRect(barX, barY, barW, barH, 0.8, 0.8, 'F')
        doc.setFillColor(...C.teal)
        doc.roundedRect(barX, barY, Math.max(1, barW * ratio), barH, 0.8, 0.8, 'F')
      }
    },
    didParseCell: (hook) => {
      if (hook.section === 'body' && hook.column.index === 8 && data.topDiseases.length > 0) {
        hook.cell.styles.halign = 'right'
        hook.cell.styles.fontStyle = 'bold'
        hook.cell.styles.textColor = C.navy
      }
    },
  })

  return (doc as any).lastAutoTable.finalY + 5
}

// ─── Section E: Pelayanan Kesehatan (E.1 – E.4) ────────────────────────────────
function drawSectionE(doc: jsPDF, y: number, data: LbkData): number {
  y = ensureSpace(doc, y, 60)
  y = drawSectionHeader(doc, y, 'E', 'Data Pelayanan Kesehatan Klinik (E.1 – E.4)')

  // E.1 Kunjungan & L/P
  doc.setFontSize(8)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text('E.1  Rekapitulasi Kunjungan Pasien & Rujukan', MARGIN, y + 3)
  y += 5

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 15 },
    head: [['Kegiatan', 'Baru (L)', 'Baru (P)', 'Lama (L)', 'Lama (P)', 'Total (L)', 'Total (P)', 'Total']],
    body: [
      [
        'Jumlah Kunjungan Pasien ke Klinik',
        String(data.visits.baruL ?? 0),
        String(data.visits.baruP ?? 0),
        String(data.visits.lamaL ?? 0),
        String(data.visits.lamaP ?? 0),
        String(data.visits.totalL ?? 0),
        String(data.visits.totalP ?? 0),
        String(data.visits.total),
      ],
      [
        'Rujukan Internal / Antar Poli & Cabang',
        { content: `${data.visits.rujukanInternal ?? 0} rujukan`, colSpan: 7, styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
      ],
      [
        'Rujukan Eksternal (FKRTL / RS / Puskesmas)',
        { content: `${data.visits.rujukanExternal ?? 0} rujukan (Total seluruh rujukan: ${data.visits.rujukan})`, colSpan: 7, styles: { halign: 'center' as const, fontStyle: 'bold' as const, textColor: C.amber } },
      ],
    ],
    theme: 'grid',
    styles: {
      font: FONT,
      fontSize: 7.2,
      cellPadding: { top: 2.2, bottom: 2.2, left: 3, right: 3 },
      textColor: C.slate900,
      lineColor: C.slate200,
      lineWidth: 0.25,
    },
    headStyles: { font: FONT, fillColor: C.navyMid, textColor: C.white, fontStyle: 'bold', halign: 'center' },
    columnStyles: {
      0: { cellWidth: 92, fontStyle: 'bold' },
      1: { halign: 'center', textColor: C.blue },
      2: { halign: 'center', textColor: C.pink },
      3: { halign: 'center', textColor: C.blue },
      4: { halign: 'center', textColor: C.pink },
      5: { halign: 'center', textColor: C.blue, fontStyle: 'bold', fillColor: C.blueBg },
      6: { halign: 'center', textColor: C.pink, fontStyle: 'bold', fillColor: C.pinkBg },
      7: { halign: 'center', fontStyle: 'bold', textColor: C.navy, fillColor: C.slate100 },
    },
  })
  y = (doc as any).lastAutoTable.finalY + 4

  // E.1b Kunjungan per Poli
  const depts = data.visits.byDepartment || []
  if (depts.length > 0) {
    y = ensureSpace(doc, y, 28)
    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN, bottom: 15 },
      head: [['No', 'Kunjungan per Poli / Unit Layanan', 'Baru', 'Lama', 'L', 'P', 'Total']],
      body: depts.map((d, i) => [
        String(i + 1),
        d.name,
        String(d.baru),
        String(d.lama),
        String(d.L),
        String(d.P),
        String(d.total),
      ]),
      theme: 'grid',
      styles: {
        font: FONT,
        fontSize: 7,
        cellPadding: { top: 1.9, bottom: 1.9, left: 2.5, right: 2.5 },
        textColor: C.slate900,
        lineColor: C.slate200,
        lineWidth: 0.25,
      },
      headStyles: { font: FONT, fillColor: C.slate700, textColor: C.white, fontStyle: 'bold', halign: 'center' },
      alternateRowStyles: { fillColor: C.slate50 },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        2: { halign: 'center', cellWidth: 22, textColor: C.emerald, fontStyle: 'bold' },
        3: { halign: 'center', cellWidth: 22, textColor: C.amber, fontStyle: 'bold' },
        4: { halign: 'center', cellWidth: 18, textColor: C.blue, fontStyle: 'bold' },
        5: { halign: 'center', cellWidth: 18, textColor: C.pink, fontStyle: 'bold' },
        6: { halign: 'center', cellWidth: 22, fontStyle: 'bold', textColor: C.navy },
      },
    })
    y = (doc as any).lastAutoTable.finalY + 5
  }

  // E.2, E.3, E.4 Side-by-side summary table
  y = ensureSpace(doc, y, 40)
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - MARGIN * 2
  const colW = (usableW - 6) / 3

  // E.2 Dental
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: pageW - MARGIN - colW, bottom: 15 },
    tableWidth: colW,
    head: [[{ content: 'E.2  PELAYANAN GIGI', colSpan: 2 }]],
    body: [
      ['Kunjungan Poli Gigi', String(data.dentalServices?.totalVisits ?? 0)],
      ['Total Tindakan Gigi', String(data.dentalServices?.totalProcedures ?? 0)],
      ...((data.dentalServices?.topProcedures || []).slice(0, 4).map((p) => [p.name, String(p.count)])),
    ],
    theme: 'grid',
    styles: { font: FONT, fontSize: 6.8, cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 }, lineColor: C.slate200, lineWidth: 0.25 },
    headStyles: { font: FONT, fillColor: C.navyMid, textColor: C.white, fontStyle: 'bold', halign: 'left' },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: { 1: { halign: 'center', cellWidth: 16, fontStyle: 'bold', textColor: C.navy } },
  })
  const yAfterE2 = (doc as any).lastAutoTable.finalY

  // E.3 Lab
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN + colW + 3, right: MARGIN + colW + 3, bottom: 15 },
    tableWidth: colW,
    head: [[{ content: 'E.3  PELAYANAN LABORATORIUM', colSpan: 2 }]],
    body: [
      ['Total Order Lab', String(data.labServices?.totalOrders ?? 0)],
      ['Selesai / Terverifikasi', String(data.labServices?.completedOrders ?? 0)],
      ['Belum Selesai / Proses', String(data.labServices?.pendingOrders ?? 0)],
      ['Total Parameter Tes', String(data.labServices?.totalTests ?? 0)],
      ...((data.labServices?.topTests || []).slice(0, 2).map((t) => [t.name, String(t.count)])),
    ],
    theme: 'grid',
    styles: { font: FONT, fontSize: 6.8, cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 }, lineColor: C.slate200, lineWidth: 0.25 },
    headStyles: { font: FONT, fillColor: C.teal, textColor: C.white, fontStyle: 'bold', halign: 'left' },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: { 1: { halign: 'center', cellWidth: 16, fontStyle: 'bold', textColor: C.navy } },
  })
  const yAfterE3 = (doc as any).lastAutoTable.finalY

  // E.4 Pharmacy
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN + (colW + 3) * 2, right: MARGIN, bottom: 15 },
    tableWidth: colW,
    head: [[{ content: 'E.4  PELAYANAN KEFARMASIAN', colSpan: 2 }]],
    body: [
      ['Total Lembar Resep', String(data.pharmacyServices?.totalPrescriptions ?? 0)],
      ['Resep Diserahkan', String(data.pharmacyServices?.dispensed ?? 0)],
      ['Resep Belum Selesai', String(data.pharmacyServices?.pending ?? 0)],
      ['Item Non-Racikan', String(data.pharmacyServices?.nonRacikanItems ?? 0)],
      ['Item Obat Racikan', String(data.pharmacyServices?.racikanItems ?? 0)],
      ['Item Tebus Apotek Luar', String(data.pharmacyServices?.externalItems ?? 0)],
    ],
    theme: 'grid',
    styles: { font: FONT, fontSize: 6.8, cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 }, lineColor: C.slate200, lineWidth: 0.25 },
    headStyles: { font: FONT, fillColor: C.navy, textColor: C.white, fontStyle: 'bold', halign: 'left' },
    alternateRowStyles: { fillColor: C.slate50 },
    columnStyles: { 1: { halign: 'center', cellWidth: 16, fontStyle: 'bold', textColor: C.navy } },
  })
  const yAfterE4 = (doc as any).lastAutoTable.finalY

  return Math.max(yAfterE2, yAfterE3, yAfterE4) + 5
}

// ─── Methodology Note & Formal Signature Block ─────────────────────────────────
function drawNotesAndSignature(doc: jsPDF, y: number, data: LbkData): void {
  const pageW = doc.internal.pageSize.getWidth()
  const usableW = pageW - MARGIN * 2

  // Ensure both note + signature stay cleanly together on the same page
  y = ensureSpace(doc, y, 56)

  // Methodology & Data Quality Note
  const hasUnknown = (data.summary.unknownDobCount || 0) > 0
  const noteH = hasUnknown ? 18 : 14
  doc.setFillColor(...C.slate50)
  doc.setDrawColor(...C.teal)
  doc.setLineWidth(0.35)
  doc.roundedRect(MARGIN, y, usableW, noteH, 1.5, 1.5, 'FD')
  doc.setFillColor(...C.teal)
  doc.rect(MARGIN, y, 2, noteH, 'F')

  doc.setFontSize(6.5)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text('CATATAN METODOLOGI PELAPORAN:', MARGIN + 4.5, y + 4.5)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate700)
  doc.text(
    '• Kasus Baru = pertama kali pasien tercatat/terdiagnosa di klinik dalam periode laporan.   • Kasus Lama = pasien sudah pernah tercatat/terdiagnosa sebelum periode laporan.',
    MARGIN + 4.5,
    y + 8.5
  )
  doc.text(
    '• Rujukan hanya menghitung surat rujukan yang telah berstatus terkirim/selesai.   • Seluruh data dihimpun otomatis secara real-time dari Rekam Medis Elektronik (EMR).',
    MARGIN + 4.5,
    y + 12
  )
  if (hasUnknown) {
    doc.setFont(FONT, 'bold')
    doc.setTextColor(...C.amber)
    doc.text(
      `• Perhatian Kualitas Data: Terdapat ${data.summary.unknownDobCount} pasien tanpa tanggal lahir (masuk kolom "Tdk Dik" pada Tabel D.1). Mohon lengkapi di Master Pasien.`,
      MARGIN + 4.5,
      y + 15.6
    )
  }

  // Formal Signature Block (2-column hospital standard)
  const sigY = y + noteH + 8
  const todayFormatted = fmtDateId(new Date().toISOString())
  const city = data.clinic.city || 'Bogor'

  const leftCenterX = MARGIN + 46
  const rightCenterX = pageW - MARGIN - 46

  // Left: Prepared by
  doc.setFontSize(7.5)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate700)
  doc.text('Penanggung Jawab Pelaporan / Rekam Medis,', leftCenterX, sigY + 4.5, { align: 'center' })

  doc.setDrawColor(...C.slate500)
  doc.setLineWidth(0.3)
  doc.line(leftCenterX - 28, sigY + 24, leftCenterX + 28, sigY + 24)
  doc.setFontSize(7.5)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text('(                                                    )', leftCenterX, sigY + 23.2, { align: 'center' })
  doc.setFontSize(6.5)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate500)
  doc.text('Petugas Rekam Medis / Admin Klinik', leftCenterX, sigY + 28, { align: 'center' })

  // Right: Approved by Clinic Director
  doc.setFontSize(7.5)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate700)
  doc.text(`${city}, ${todayFormatted}`, rightCenterX, sigY, { align: 'center' })
  doc.text('Mengetahui, Pimpinan Klinik', rightCenterX, sigY + 4.5, { align: 'center' })

  doc.setDrawColor(...C.slate500)
  doc.setLineWidth(0.3)
  doc.line(rightCenterX - 28, sigY + 24, rightCenterX + 28, sigY + 24)
  doc.setFontSize(8)
  doc.setFont(FONT, 'bold')
  doc.setTextColor(...C.navy)
  doc.text(data.clinic.leaderName || 'Pimpinan Klinik', rightCenterX, sigY + 22.8, { align: 'center' })
  doc.setFontSize(6.5)
  doc.setFont(FONT, 'normal')
  doc.setTextColor(...C.slate500)
  doc.text(`Pimpinan ${data.clinic.name}`, rightCenterX, sigY + 28, { align: 'center' })
}

// ─── Running Header (Pages 2+) & Footer (All Pages) ────────────────────────────
function decorateAllPages(doc: jsPDF, data: LbkData, startDate: string, endDate: string) {
  const totalPages = (doc.internal as any).getNumberOfPages()
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const periodStr =
    startDate && endDate ? `${fmtDateId(startDate)} s/d ${fmtDateId(endDate)}` : '-'
  const printedAt = new Date().toLocaleString('id-ID')

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)

    // Continuation header for pages >= 2
    if (i > 1) {
      doc.setFillColor(...C.navy)
      doc.rect(0, 0, pageW, 2, 'F')
      doc.setFontSize(6.8)
      doc.setFont(FONT, 'bold')
      doc.setTextColor(...C.navy)
      doc.text(`LAPORAN BULANAN KLINIK (LBK) — ${data.clinic.name.toUpperCase()}`, MARGIN, 9)
      doc.setFont(FONT, 'normal')
      doc.setTextColor(...C.slate500)
      doc.text(`Periode: ${periodStr}`, pageW - MARGIN, 9, { align: 'right' })
      doc.setDrawColor(...C.teal)
      doc.setLineWidth(0.35)
      doc.line(MARGIN, 11, pageW - MARGIN, 11)
    }

    // Running Footer
    doc.setFillColor(...C.slate50)
    doc.rect(0, pageH - 9.5, pageW, 9.5, 'F')
    doc.setDrawColor(...C.slate300)
    doc.setLineWidth(0.25)
    doc.line(MARGIN, pageH - 9.5, pageW - MARGIN, pageH - 9.5)

    doc.setFontSize(6.2)
    doc.setFont(FONT, 'normal')
    doc.setTextColor(...C.slate500)
    doc.text(`LBK – ${data.clinic.name}  |  Dicetak: ${printedAt}`, MARGIN, pageH - 3.8)
    doc.setFont(FONT, 'italic')
    doc.text('Dokumen Resmi Pelaporan Dinas Kesehatan', pageW / 2, pageH - 3.8, { align: 'center' })
    doc.setFont(FONT, 'bold')
    doc.setTextColor(...C.navy)
    doc.text(`Halaman ${i} dari ${totalPages}`, pageW - MARGIN, pageH - 3.8, { align: 'right' })
  }
}

// ─── Shared Builder ────────────────────────────────────────────────────────────
async function buildLbkDoc(data: LbkData, startDate: string, endDate: string): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const [logo, fontName] = await Promise.all([
    loadClinicLogo(),
    registerPlusJakartaSans(doc),
  ])
  FONT = fontName
  doc.setFont(FONT, 'normal')

  let y = drawLetterhead(doc, data, startDate, endDate, logo)
  y = drawSummaryCards(doc, y, data)
  y = drawSectionA(doc, y, data, startDate, endDate)
  y = drawSectionB(doc, y, data)
  y = drawSectionC(doc, y, data)
  y = drawSectionD1(doc, y, data)
  y = drawSectionD2(doc, y, data)
  y = drawSectionE(doc, y, data)
  drawNotesAndSignature(doc, y, data)

  decorateAllPages(doc, data, startDate, endDate)
  return doc
}

// ─── Public API ────────────────────────────────────────────────────────────────
export async function generateLbkPdf(data: LbkData, startDate: string, endDate: string): Promise<void> {
  const doc = await buildLbkDoc(data, startDate, endDate)
  const periodStr =
    startDate && endDate
      ? `${startDate.replace(/-/g, '')}_${endDate.replace(/-/g, '')}`
      : new Date().toISOString().split('T')[0].replace(/-/g, '')
  doc.save(`LBK_${data.clinic.name.replace(/\s+/g, '_')}_${periodStr}.pdf`)
}

export async function previewLbkPdf(data: LbkData, startDate: string, endDate: string): Promise<void> {
  const doc = await buildLbkDoc(data, startDate, endDate)
  const blob = doc.output('blob')
  const url = URL.createObjectURL(blob)

  const win = window.open(url, '_blank')
  if (!win) {
    doc.autoPrint()
    doc.output('dataurlnewwindow')
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
