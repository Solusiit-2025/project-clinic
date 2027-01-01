import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'

export interface AnnualReportData {
  year: number
  isClosed: boolean
  closingJournal: { id: string; referenceNo: string; date: string } | null
  generatedAt: string
  clinic: {
    name: string
    address: string
    phone: string
    email: string
    leaderName: string
    city: string
    code: string
  }
  profitLoss: {
    revenues: { code: string; name: string; amount: number; prevAmount: number }[]
    expenses: { code: string; name: string; amount: number; prevAmount: number }[]
    totalRevenue: number
    totalExpense: number
    netProfit: number
    netMargin: number
    expenseRatio: number
    prevTotalRevenue: number
    prevTotalExpense: number
    prevNetProfit: number
  }
  balanceSheet: {
    asOf: string
    assets: { code: string; name: string; balance: number }[]
    totalAssets: number
    currentAssets: number
    liabilities: { code: string; name: string; balance: number }[]
    totalLiabilities: number
    equity: { code: string; name: string; balance: number }[]
    equityBeforeEarnings: number
    currentYearEarnings: number
    totalEquity: number
    totalPasiva: number
    diff: number
  }
  ratios: {
    netMargin: number
    expenseRatio: number
    currentRatio: number | null
    debtToEquity: number
    roe: number
    assetTurnover: number
  }
  operations: {
    totalVisits: number
    uniquePatients: number
    newPatients: number
    totalPrescriptions: number
    totalLabOrders: number
    arpv: number
    costPerPatient: number
  }
  monthly: {
    month: number
    label: string
    revenue: number
    expense: number
    profit: number
    margin: number
    visits: number
    arpv: number
  }[]
  topDoctors: {
    name: string
    specialization: string
    patients: number
    revenue: number
    commission: number
    commissionRatio: number
  }[]
}

const FONT = 'PlusJakartaSans'
const NAVY = '#0F2942'
const SLATE_900 = '#0F172A'
const SLATE_600 = '#475569'
const SLATE_400 = '#94A3B8'
const BORDER = '#CBD5E1'
const BG_SOFT = '#F8FAFC'
const GREEN = '#166534'
const RED = '#991B1B'

function ab2b64(buffer: ArrayBuffer): string {
  let binary = ''
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

async function loadFonts(doc: jsPDF): Promise<boolean> {
  try {
    const [reg, bold, italic] = await Promise.all([
      fetch('/fonts/PlusJakartaSans-Regular.ttf'),
      fetch('/fonts/PlusJakartaSans-Bold.ttf'),
      fetch('/fonts/PlusJakartaSans-Italic.ttf'),
    ])
    if (!reg.ok || !bold.ok) return false
    doc.addFileToVFS('PlusJakartaSans-Regular.ttf', ab2b64(await reg.arrayBuffer()))
    doc.addFont('PlusJakartaSans-Regular.ttf', FONT, 'normal')
    doc.addFileToVFS('PlusJakartaSans-Bold.ttf', ab2b64(await bold.arrayBuffer()))
    doc.addFont('PlusJakartaSans-Bold.ttf', FONT, 'bold')
    if (italic.ok) {
      doc.addFileToVFS('PlusJakartaSans-Italic.ttf', ab2b64(await italic.arrayBuffer()))
      doc.addFont('PlusJakartaSans-Italic.ttf', FONT, 'italic')
    }
    return true
  } catch {
    return false
  }
}

async function loadCroppedLogo(src: string): Promise<{ dataUrl: string; ratio: number } | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = img.width
        c.height = img.height
        const ctx = c.getContext('2d')
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0)
        const { data, width, height } = ctx.getImageData(0, 0, width0(img), height0(img))
        let top = height, left = width, right = 0, bottom = 0
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] > 15) {
              if (y < top) top = y
              if (y > bottom) bottom = y
              if (x < left) left = x
              if (x > right) right = x
            }
          }
        }
        if (bottom <= top || right <= left) return resolve({ dataUrl: c.toDataURL('image/png'), ratio: width / height })
        const cw = right - left + 1
        const ch = bottom - top + 1
        const out = document.createElement('canvas')
        out.width = cw
        out.height = ch
        out.getContext('2d')?.drawImage(c, left, top, cw, ch, 0, 0, cw, ch)
        resolve({ dataUrl: out.toDataURL('image/png'), ratio: cw / ch })
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}
const width0 = (i: HTMLImageElement) => i.width
const height0 = (i: HTMLImageElement) => i.height

const fmtRp = (v: number) => {
  const n = Math.round(Number(v) || 0)
  return n < 0 ? `(Rp ${Math.abs(n).toLocaleString('id-ID')})` : `Rp ${n.toLocaleString('id-ID')}`
}

const fmtRpDec = (v: number) => {
  const n = Number(v) || 0
  const abs = Math.abs(n).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n < 0 ? `(Rp ${abs})` : `Rp ${abs}`
}

export async function generateAnnualReportPdf(report: AnnualReportData, mode: 'download' | 'preview' = 'download') {
  const doc = new jsPDF('p', 'mm', 'a4')
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const M = 14
  const contentW = pageW - M * 2

  const hasFont = await loadFonts(doc)
  const F = hasFont ? FONT : 'helvetica'
  const logo = await loadCroppedLogo('/logo-yasfina.png')

  const drawSectionHeading = (num: string, title: string, y: number) => {
    doc.setFont(F, 'bold')
    doc.setFontSize(9.5)
    doc.setTextColor(NAVY)
    doc.text(`${num}.  ${title.toUpperCase()}`, M, y)
    doc.setDrawColor(NAVY)
    doc.setLineWidth(0.45)
    doc.line(M, y + 1.8, pageW - M, y + 1.8)
    return y + 6.5
  }

  // ════════════════════════════════════════════════════════════════
  // PAGE 1 — OFFICIAL LETTERHEAD & EXECUTIVE BOARD SUMMARY
  // ════════════════════════════════════════════════════════════════
  doc.setFillColor(NAVY)
  doc.rect(0, 0, pageW, 2.5, 'F')

  let textX = M
  if (logo) {
    const lh = 15
    const lw = Math.min(24, lh * logo.ratio)
    doc.addImage(logo.dataUrl, 'PNG', M, 8, lw, lh)
    textX = M + lw + 4
  }

  doc.setFont(F, 'bold')
  doc.setFontSize(12.5)
  doc.setTextColor(NAVY)
  doc.text((report.clinic.name || 'KLINIK PRATAMA YASFINA').toUpperCase(), textX, 13.5)

  doc.setFont(F, 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(SLATE_600)
  const addrLines = doc.splitTextToSize(report.clinic.address || '-', 108)
  let hy = 18
  doc.text(addrLines, textX, hy)
  hy += addrLines.length * 3.4 + 0.5
  const contactLine = [
    report.clinic.phone && report.clinic.phone !== '-' ? `Telp: ${report.clinic.phone}` : '',
    report.clinic.email && report.clinic.email !== '-' ? `Email: ${report.clinic.email}` : '',
  ].filter(Boolean).join('  |  ')
  if (contactLine) {
    doc.text(contactLine, textX, hy)
    hy += 3.5
  }

  doc.setFont(F, 'bold')
  doc.setFontSize(11)
  doc.setTextColor(NAVY)
  doc.text(`TAHUN BUKU ${report.year}`, pageW - M, 13.5, { align: 'right' })
  doc.setFont(F, 'normal')
  doc.setFontSize(7.2)
  doc.setTextColor(report.isClosed ? GREEN : '#B45309')
  doc.text(
    report.isClosed ? `STATUS: CLOSED (${report.closingJournal?.referenceNo || ''})` : 'STATUS: OPEN / PRA-PENUTUPAN',
    pageW - M,
    18,
    { align: 'right' }
  )

  const divY = Math.max(27, hy + 2)
  doc.setDrawColor(NAVY)
  doc.setLineWidth(0.7)
  doc.line(M, divY, pageW - M, divY)
  doc.setLineWidth(0.2)
  doc.line(M, divY + 1.1, pageW - M, divY + 1.1)

  // Title Block
  let y = divY + 10
  doc.setFont(F, 'bold')
  doc.setFontSize(15)
  doc.setTextColor(SLATE_900)
  doc.text('LAPORAN KEUANGAN & KINERJA TAHUNAN', M, y)
  doc.setFont(F, 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(SLATE_600)
  doc.text(`Periode 1 Januari ${report.year} s.d. 31 Desember ${report.year}  ·  Disajikan dalam Rupiah (IDR)`, M, y + 5)

  // Summary Table (Executive Key Figures)
  y = drawSectionHeading('I', 'Ikhtisar Keuangan Utama', y + 14)

  const boxW = (contentW - 9) / 4
  const kpis = [
    { label: 'TOTAL PENDAPATAN', value: fmtRp(report.profitLoss.totalRevenue), sub: `Rasio Beban ${report.profitLoss.expenseRatio.toFixed(1)}%` },
    { label: 'TOTAL BEBAN OPERASIONAL', value: fmtRp(report.profitLoss.totalExpense), sub: `Termasuk HPP & Penyusutan` },
    { label: 'LABA BERSIH TAHUNAN', value: fmtRp(report.profitLoss.netProfit), sub: `Net Margin ${report.profitLoss.netMargin.toFixed(2)}%`, accent: report.profitLoss.netProfit >= 0 ? GREEN : RED },
    { label: 'TOTAL ASET (31 DES)', value: fmtRp(report.balanceSheet.totalAssets), sub: `Ekuitas ${fmtRp(report.balanceSheet.totalEquity)}` },
  ]
  kpis.forEach((k, i) => {
    const x = M + i * (boxW + 3)
    doc.setFillColor(BG_SOFT)
    doc.setDrawColor(BORDER)
    doc.setLineWidth(0.25)
    doc.rect(x, y, boxW, 20, 'FD')
    doc.setFont(F, 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(SLATE_600)
    doc.text(k.label, x + 3, y + 5)
    doc.setFontSize(9.5)
    doc.setTextColor(k.accent || NAVY)
    doc.text(k.value, x + 3, y + 12)
    doc.setFont(F, 'normal')
    doc.setFontSize(6.5)
    doc.setTextColor(SLATE_400)
    doc.text(k.sub, x + 3, y + 16.5)
  })
  y += 28

  // Financial Ratios & Operational Metrics side-by-side
  y = drawSectionHeading('II', 'Rasio Keuangan & Indikator Operasional', y)

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: pageW / 2 + 2 },
    head: [['Rasio Keuangan', 'Capaian', 'Keterangan']],
    body: [
      ['Net Profit Margin', `${report.ratios.netMargin.toFixed(2)}%`, 'Laba / Pendapatan'],
      ['Expense Ratio', `${report.ratios.expenseRatio.toFixed(2)}%`, 'Beban / Pendapatan'],
      ['Current Ratio', report.ratios.currentRatio !== null ? `${report.ratios.currentRatio.toFixed(2)}x` : 'N/A', 'Aset Lancar / Hutang'],
      ['Debt to Equity (DER)', `${report.ratios.debtToEquity.toFixed(2)}%`, 'Hutang / Ekuitas'],
      ['Return on Equity (ROE)', `${report.ratios.roe.toFixed(2)}%`, 'Laba / Ekuitas'],
      ['Asset Turnover', `${report.ratios.assetTurnover.toFixed(2)}x`, 'Pendapatan / Aset'],
    ],
    theme: 'grid',
    headStyles: { fillColor: NAVY, textColor: '#fff', font: F, fontSize: 7.2, cellPadding: 2.6 },
    styles: { font: F, fontSize: 7.2, cellPadding: 2.6, textColor: SLATE_900, lineColor: '#E2E8F0' },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' }, 2: { textColor: SLATE_600, fontSize: 6.5 } },
  })

  const leftEndY = (doc as any).lastAutoTable.finalY

  autoTable(doc, {
    startY: y,
    margin: { left: pageW / 2 + 2, right: M },
    head: [['Indikator Operasional', 'Jumlah / Nilai']],
    body: [
      ['Total Kunjungan Pasien', `${report.operations.totalVisits.toLocaleString('id-ID')} kunjungan`],
      ['Pasien Unik Dilayani', `${report.operations.uniquePatients.toLocaleString('id-ID')} pasien`],
      ['Registrasi Pasien Baru', `${report.operations.newPatients.toLocaleString('id-ID')} pasien`],
      ['Total Resep Farmasi', `${report.operations.totalPrescriptions.toLocaleString('id-ID')} resep`],
      ['Total Pemeriksaan Lab', `${report.operations.totalLabOrders.toLocaleString('id-ID')} order`],
      ['ARPV (Pendapatan / Kunjungan)', fmtRp(report.operations.arpv)],
    ],
    theme: 'grid',
    headStyles: { fillColor: NAVY, textColor: '#fff', font: F, fontSize: 7.2, cellPadding: 2.6 },
    styles: { font: F, fontSize: 7.2, cellPadding: 2.6, textColor: SLATE_900, lineColor: '#E2E8F0' },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
  })

  y = Math.max(leftEndY, (doc as any).lastAutoTable.finalY) + 10

  // Balance Check Strip
  y = drawSectionHeading('III', 'Ringkasan Kinerja Bulanan (Januari – Desember)', y)

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    head: [['Bulan', 'Kunjungan', 'Pendapatan', 'Beban Operasional', 'Laba / Rugi Bersih', 'Margin']],
    body: [
      ...report.monthly.map(m => [
        m.label,
        m.visits.toLocaleString('id-ID'),
        fmtRp(m.revenue),
        fmtRp(m.expense),
        fmtRp(m.profit),
        `${m.margin.toFixed(1)}%`,
      ]),
      [
        'TOTAL',
        report.operations.totalVisits.toLocaleString('id-ID'),
        fmtRp(report.profitLoss.totalRevenue),
        fmtRp(report.profitLoss.totalExpense),
        fmtRp(report.profitLoss.netProfit),
        `${report.profitLoss.netMargin.toFixed(1)}%`,
      ],
    ],
    theme: 'striped',
    headStyles: { fillColor: NAVY, textColor: '#fff', font: F, fontSize: 7.2, cellPadding: 2.4 },
    styles: { font: F, fontSize: 7.2, cellPadding: 2.2, textColor: SLATE_900, lineColor: '#E2E8F0' },
    alternateRowStyles: { fillColor: '#F8FAFC' },
    columnStyles: {
      0: { cellWidth: 20, fontStyle: 'bold' },
      1: { halign: 'right', cellWidth: 22 },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
      5: { halign: 'right', cellWidth: 20 },
    },
    didParseCell: (hook) => {
      if (hook.section === 'body' && hook.row.index === report.monthly.length) {
        hook.cell.styles.fontStyle = 'bold'
        hook.cell.styles.fillColor = '#E2E8F0'
      }
    },
  })

  // ════════════════════════════════════════════════════════════════
  // PAGE 2 — FULL PROFIT & LOSS STATEMENT
  // ════════════════════════════════════════════════════════════════
  doc.addPage()
  y = drawSectionHeading('IV', `Laporan Laba Rugi Tahun Buku ${report.year} (Rincian Akun)`, 18)

  const plBody: any[] = [
    [{ content: 'PENDAPATAN OPERASIONAL', colSpan: 3, styles: { fillColor: '#F1F5F9', fontStyle: 'bold', textColor: NAVY } }],
    ...report.profitLoss.revenues.map(r => [r.code, r.name, fmtRpDec(r.amount)]),
    [
      { content: '', styles: { fontStyle: 'bold', fillColor: '#E2E8F0' } },
      { content: 'JUMLAH PENDAPATAN', styles: { fontStyle: 'bold', fillColor: '#E2E8F0', textColor: NAVY } },
      { content: fmtRpDec(report.profitLoss.totalRevenue), styles: { fontStyle: 'bold', halign: 'right', fillColor: '#E2E8F0', textColor: NAVY } },
    ],
    [{ content: 'BEBAN OPERASIONAL & HPP', colSpan: 3, styles: { fillColor: '#F1F5F9', fontStyle: 'bold', textColor: NAVY } }],
    ...report.profitLoss.expenses.map(e => [e.code, e.name, fmtRpDec(e.amount)]),
    [
      { content: '', styles: { fontStyle: 'bold', fillColor: '#E2E8F0' } },
      { content: 'JUMLAH BEBAN OPERASIONAL', styles: { fontStyle: 'bold', fillColor: '#E2E8F0', textColor: NAVY } },
      { content: fmtRpDec(report.profitLoss.totalExpense), styles: { fontStyle: 'bold', halign: 'right', fillColor: '#E2E8F0', textColor: NAVY } },
    ],
    [
      { content: '', styles: { fillColor: NAVY } },
      { content: 'LABA (RUGI) BERSIH TAHUN BERJALAN', styles: { fontStyle: 'bold', fillColor: NAVY, textColor: '#FFFFFF' } },
      { content: fmtRpDec(report.profitLoss.netProfit), styles: { fontStyle: 'bold', halign: 'right', fillColor: NAVY, textColor: '#FFFFFF' } },
    ],
  ]

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    head: [['Kode Akun', 'Nama Akun', `Tahun ${report.year} (IDR)`]],
    body: plBody,
    theme: 'grid',
    headStyles: { fillColor: NAVY, textColor: '#fff', font: F, fontSize: 7.8, cellPadding: 3 },
    styles: { font: F, fontSize: 7.6, cellPadding: 2.6, textColor: SLATE_900, lineColor: '#CBD5E1', lineWidth: 0.15 },
    columnStyles: {
      0: { cellWidth: 30, textColor: SLATE_600 },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 46, halign: 'right' },
    },
  })

  // ════════════════════════════════════════════════════════════════
  // PAGE 3 — BALANCE SHEET (PER 31 DESEMBER)
  // ════════════════════════════════════════════════════════════════
  doc.addPage()
  y = drawSectionHeading('V', `Laporan Posisi Keuangan (Neraca) Per 31 Desember ${report.year}`, 18)

  const bsBody: any[] = [
    [{ content: 'ASET (AKTIVA)', colSpan: 3, styles: { fillColor: '#F1F5F9', fontStyle: 'bold', textColor: NAVY } }],
    ...report.balanceSheet.assets.map(a => [a.code, a.name, fmtRpDec(a.balance)]),
    [
      { content: '', styles: { fillColor: '#E2E8F0' } },
      { content: 'TOTAL ASET (AKTIVA)', styles: { fontStyle: 'bold', fillColor: '#E2E8F0', textColor: NAVY } },
      { content: fmtRpDec(report.balanceSheet.totalAssets), styles: { fontStyle: 'bold', halign: 'right', fillColor: '#E2E8F0', textColor: NAVY } },
    ],
    [{ content: 'KEWAJIBAN (LIABILITIES)', colSpan: 3, styles: { fillColor: '#F1F5F9', fontStyle: 'bold', textColor: NAVY } }],
    ...(report.balanceSheet.liabilities.length > 0
      ? report.balanceSheet.liabilities.map(l => [l.code, l.name, fmtRpDec(l.balance)])
      : [['—', 'Tidak ada saldo kewajiban', fmtRpDec(0)]]),
    [
      { content: '', styles: { fillColor: '#E2E8F0' } },
      { content: 'TOTAL KEWAJIBAN', styles: { fontStyle: 'bold', fillColor: '#E2E8F0', textColor: NAVY } },
      { content: fmtRpDec(report.balanceSheet.totalLiabilities), styles: { fontStyle: 'bold', halign: 'right', fillColor: '#E2E8F0', textColor: NAVY } },
    ],
    [{ content: 'EKUITAS (MODAL)', colSpan: 3, styles: { fillColor: '#F1F5F9', fontStyle: 'bold', textColor: NAVY } }],
    ...report.balanceSheet.equity.map(e => [e.code, e.name, fmtRpDec(e.balance)]),
    ...(!report.isClosed
      ? [['3-9999', `Laba (Rugi) Tahun Berjalan ${report.year}`, fmtRpDec(report.balanceSheet.currentYearEarnings)]]
      : []),
    [
      { content: '', styles: { fillColor: '#E2E8F0' } },
      { content: 'TOTAL EKUITAS', styles: { fontStyle: 'bold', fillColor: '#E2E8F0', textColor: NAVY } },
      { content: fmtRpDec(report.balanceSheet.totalEquity), styles: { fontStyle: 'bold', halign: 'right', fillColor: '#E2E8F0', textColor: NAVY } },
    ],
    [
      { content: '', styles: { fillColor: NAVY } },
      { content: 'TOTAL KEWAJIBAN & EKUITAS (PASIVA)', styles: { fontStyle: 'bold', fillColor: NAVY, textColor: '#FFFFFF' } },
      { content: fmtRpDec(report.balanceSheet.totalPasiva), styles: { fontStyle: 'bold', halign: 'right', fillColor: NAVY, textColor: '#FFFFFF' } },
    ],
  ]

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    head: [['Kode Akun', 'Nama Akun', `Saldo 31 Des ${report.year} (IDR)`]],
    body: bsBody,
    theme: 'grid',
    headStyles: { fillColor: NAVY, textColor: '#fff', font: F, fontSize: 7.8, cellPadding: 3 },
    styles: { font: F, fontSize: 7.6, cellPadding: 2.7, textColor: SLATE_900, lineColor: '#CBD5E1', lineWidth: 0.15 },
    columnStyles: {
      0: { cellWidth: 30, textColor: SLATE_600 },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 46, halign: 'right' },
    },
  })

  y = (doc as any).lastAutoTable.finalY + 5
  doc.setFont(F, 'normal')
  doc.setFontSize(7.5)
  doc.setTextColor(Math.abs(report.balanceSheet.diff) < 1 ? GREEN : RED)
  doc.text(
    `Validasi Keseimbangan Neraca — Selisih (Aktiva − Pasiva): ${fmtRpDec(report.balanceSheet.diff)} ${Math.abs(report.balanceSheet.diff) < 1 ? '(SEIMBANG)' : '(PERLU PERIKSA)'}`,
    M,
    y
  )

  // ════════════════════════════════════════════════════════════════
  // PAGE 4 — TOP DOCTORS & SIGN-OFF BLOCK
  // ════════════════════════════════════════════════════════════════
  doc.addPage()
  y = drawSectionHeading('VI', `Kontribusi & Jasa Medik Dokter Terbesar (${report.year})`, 18)

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    head: [['No', 'Nama Dokter', 'Spesialisasi', 'Pasien', 'Jasa Medik (IDR)']],
    body: report.topDoctors.length > 0
      ? report.topDoctors.map((d, i) => [
          i + 1,
          d.name,
          d.specialization || 'Dokter Umum',
          d.patients.toLocaleString('id-ID'),
          fmtRp(d.commission),
        ])
      : [['—', 'Tidak ada data jasa medik pada tahun ini', '', '', '']],
    theme: 'striped',
    headStyles: { fillColor: NAVY, textColor: '#fff', font: F, fontSize: 7.5, cellPadding: 2.8 },
    styles: { font: F, fontSize: 7.5, cellPadding: 2.6, textColor: SLATE_900, lineColor: '#E2E8F0' },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 22, halign: 'right' },
      4: { cellWidth: 42, halign: 'right', fontStyle: 'bold' },
    },
  })

  // Official Approval & Signature Block
  y = Math.max((doc as any).lastAutoTable.finalY + 24, 185)
  y = drawSectionHeading('VII', 'Lembar Pengesahan Manajemen', y)

  doc.setFont(F, 'normal')
  doc.setFontSize(7.8)
  doc.setTextColor(SLATE_600)
  doc.text(
    `Laporan Keuangan Tahunan ${report.year} ini disusun berdasarkan catatan transaksi dan General Ledger ${report.clinic.name}.`,
    M,
    y + 2
  )

  const sigY = y + 14
  const leftCx = M + 40
  const rightCx = pageW - M - 40
  const dateStr = format(new Date(), 'dd MMMM yyyy', { locale: localeId })

  doc.setFontSize(8)
  doc.setTextColor(SLATE_900)
  doc.text('Disusun Oleh,', leftCx, sigY, { align: 'center' })
  doc.text(`${report.clinic.city || 'Bogor'}, ${dateStr}`, rightCx, sigY - 4.5, { align: 'center' })
  doc.text('Mengetahui / Disetujui Oleh,', rightCx, sigY, { align: 'center' })

  doc.setDrawColor(SLATE_900)
  doc.setLineWidth(0.35)
  doc.line(leftCx - 28, sigY + 26, leftCx + 28, sigY + 26)
  doc.line(rightCx - 28, sigY + 26, rightCx + 28, sigY + 26)

  doc.setFont(F, 'bold')
  doc.text('Bagian Keuangan & Akuntansi', leftCx, sigY + 30.5, { align: 'center' })
  doc.text(report.clinic.leaderName || 'Direktur', rightCx, sigY + 30.5, { align: 'center' })
  doc.setFont(F, 'normal')
  doc.setFontSize(7.2)
  doc.setTextColor(SLATE_600)
  doc.text('Finance & Accounting Department', leftCx, sigY + 34.5, { align: 'center' })
  doc.text(`Pimpinan / Direktur ${report.clinic.name}`, rightCx, sigY + 34.5, { align: 'center' })

  // ── Running Header & Footer on every page ──
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    if (i > 1) {
      doc.setFont(F, 'bold')
      doc.setFontSize(7)
      doc.setTextColor(NAVY)
      doc.text(`${report.clinic.name.toUpperCase()}  —  LAPORAN KEUANGAN TAHUNAN ${report.year}`, M, 9)
      doc.setDrawColor(BORDER)
      doc.setLineWidth(0.2)
      doc.line(M, 11, pageW - M, 11)
    }
    doc.setDrawColor('#E2E8F0')
    doc.setLineWidth(0.2)
    doc.line(M, pageH - 12, pageW - M, pageH - 12)
    doc.setFont(F, 'normal')
    doc.setFontSize(6.6)
    doc.setTextColor(SLATE_400)
    doc.text(
      `Dokumen Resmi Manajemen  ·  Dicetak: ${format(new Date(), 'dd MMM yyyy HH:mm', { locale: localeId })} WIB`,
      M,
      pageH - 7.8
    )
    doc.text(`Halaman ${i} dari ${totalPages}`, pageW - M, pageH - 7.8, { align: 'right' })
  }

  if (mode === 'preview') {
    window.open(URL.createObjectURL(doc.output('blob')), '_blank')
  } else {
    doc.save(`Laporan-Tahunan-${report.clinic.code || 'Klinik'}-${report.year}.pdf`)
  }
}
