import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { format } from 'date-fns'
import { id as localeId } from 'date-fns/locale'

interface PatientInvoice {
  id: string
  invoiceNo: string
  invoiceDate: string
  total: number
  corporateCoverageAmount: number
  patient?: {
    name: string
    medicalRecordNo: string
  }
}

export interface ClinicHeaderInfo {
  name?: string
  address?: string
  phone?: string
  email?: string
  leaderName?: string
  city?: string
}

const FONT_NAME = 'PlusJakartaSans'

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = ''
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function loadFonts(doc: jsPDF): Promise<boolean> {
  try {
    const [regRes, boldRes, italicRes] = await Promise.all([
      fetch('/fonts/PlusJakartaSans-Regular.ttf'),
      fetch('/fonts/PlusJakartaSans-Bold.ttf'),
      fetch('/fonts/PlusJakartaSans-Italic.ttf'),
    ])
    if (!regRes.ok || !boldRes.ok) return false

    const regB64 = arrayBufferToBase64(await regRes.arrayBuffer())
    const boldB64 = arrayBufferToBase64(await boldRes.arrayBuffer())

    doc.addFileToVFS('PlusJakartaSans-Regular.ttf', regB64)
    doc.addFont('PlusJakartaSans-Regular.ttf', FONT_NAME, 'normal')

    doc.addFileToVFS('PlusJakartaSans-Bold.ttf', boldB64)
    doc.addFont('PlusJakartaSans-Bold.ttf', FONT_NAME, 'bold')

    if (italicRes.ok) {
      const italicB64 = arrayBufferToBase64(await italicRes.arrayBuffer())
      doc.addFileToVFS('PlusJakartaSans-Italic.ttf', italicB64)
      doc.addFont('PlusJakartaSans-Italic.ttf', FONT_NAME, 'italic')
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
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0)
        const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)

        let top = height, left = width, right = 0, bottom = 0
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const alpha = data[(y * width + x) * 4 + 3]
            if (alpha > 15) {
              if (y < top) top = y
              if (y > bottom) bottom = y
              if (x < left) left = x
              if (x > right) right = x
            }
          }
        }
        if (bottom <= top || right <= left) {
          return resolve({ dataUrl: canvas.toDataURL('image/png'), ratio: width / height })
        }
        const cw = right - left + 1
        const ch = bottom - top + 1
        const crop = document.createElement('canvas')
        crop.width = cw
        crop.height = ch
        const cctx = crop.getContext('2d')
        if (!cctx) return resolve(null)
        cctx.drawImage(canvas, left, top, cw, ch, 0, 0, cw, ch)
        resolve({ dataUrl: crop.toDataURL('image/png'), ratio: cw / ch })
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}

const fmtIDR = (val: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
  }).format(Math.round(Number(val) || 0))

export const printCorporateInvoice = async (
  invoice: any,
  bankInfo?: any,
  clinicInfo?: ClinicHeaderInfo
) => {
  const doc = new jsPDF('p', 'mm', 'a4')
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 14

  const hasCustomFont = await loadFonts(doc)
  const F = hasCustomFont ? FONT_NAME : 'helvetica'
  doc.setFont(F, 'normal')

  // Hospital Executive Color Palette
  const NAVY = '#0F2942'
  const TEAL = '#059669'
  const SLATE_900 = '#0F172A'
  const SLATE_600 = '#475569'
  const SLATE_400 = '#94A3B8'
  const BORDER = '#CBD5E1'
  const BG_SOFT = '#F8FAFC'
  const ROSE = '#DC2626'
  const AMBER = '#D97706'

  // ── 1. Top Accent Bar ──
  doc.setFillColor(NAVY)
  doc.rect(0, 0, pageWidth * 0.72, 3.5, 'F')
  doc.setFillColor(TEAL)
  doc.rect(pageWidth * 0.72, 0, pageWidth * 0.28, 3.5, 'F')

  // ── 2. Letterhead ──
  const logo = await loadCroppedLogo('/logo-yasfina.png')
  let textStartX = margin
  if (logo) {
    const logoH = 16
    const logoW = Math.min(26, logoH * logo.ratio)
    doc.addImage(logo.dataUrl, 'PNG', margin, 10, logoW, logoH)
    textStartX = margin + logoW + 4
  }

  const clinicName = (clinicInfo?.name || 'KLINIK PRATAMA YASFINA').toUpperCase()
  const clinicAddress = clinicInfo?.address || ''
  const clinicContacts = [
    clinicInfo?.phone ? `Telp: ${clinicInfo.phone}` : '',
    clinicInfo?.email ? `Email: ${clinicInfo.email}` : '',
  ]
    .filter(Boolean)
    .join('  |  ')

  doc.setFont(F, 'bold')
  doc.setFontSize(13)
  doc.setTextColor(NAVY)
  doc.text(clinicName, textStartX, 15.5)

  doc.setFont(F, 'normal')
  doc.setFontSize(7.6)
  doc.setTextColor(SLATE_600)
  const addrMaxW = 104
  const addressLines = clinicAddress ? doc.splitTextToSize(clinicAddress, addrMaxW) : []
  let headerY = 20.2
  if (addressLines.length > 0) {
    doc.text(addressLines, textStartX, headerY)
    headerY += addressLines.length * 3.5 + 0.8
  }
  if (clinicContacts) {
    doc.text(clinicContacts, textStartX, headerY, { maxWidth: addrMaxW })
    headerY += 4
  }

  // Right Document Title
  doc.setFont(F, 'bold')
  doc.setFontSize(22)
  doc.setTextColor(NAVY)
  doc.text('INVOICE', pageWidth - margin, 17, { align: 'right' })

  doc.setFont(F, 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(TEAL)
  doc.text('TAGIHAN KORPORAT / B2B', pageWidth - margin, 22, { align: 'right' })

  // Divider line (dynamic so it never overlaps wrapped address)
  const dividerY = Math.max(31, headerY + 2)
  doc.setDrawColor(NAVY)
  doc.setLineWidth(0.5)
  doc.line(margin, dividerY, pageWidth - margin, dividerY)
  doc.setDrawColor(BORDER)
  doc.setLineWidth(0.2)
  doc.line(margin, dividerY + 1.2, pageWidth - margin, dividerY + 1.2)

  // ── 3. Info Cards (Bill To + Invoice Meta) ──
  const cardY = dividerY + 6
  const cardH = 30
  const leftW = (pageWidth - margin * 2 - 6) * 0.56
  const rightX = margin + leftW + 6
  const rightW = (pageWidth - margin * 2 - 6) * 0.44

  // Bill To Card
  doc.setFillColor(BG_SOFT)
  doc.setDrawColor(BORDER)
  doc.setLineWidth(0.2)
  doc.roundedRect(margin, cardY, leftW, cardH, 2, 2, 'FD')

  doc.setFont(F, 'bold')
  doc.setFontSize(7)
  doc.setTextColor(TEAL)
  doc.text('TAGIHAN KEPADA', margin + 4, cardY + 6)

  doc.setFont(F, 'bold')
  doc.setFontSize(10.5)
  doc.setTextColor(SLATE_900)
  doc.text(invoice.partner?.name || 'Perusahaan Mitra', margin + 4, cardY + 12, { maxWidth: leftW - 8 })

  doc.setFont(F, 'normal')
  doc.setFontSize(7.8)
  doc.setTextColor(SLATE_600)
  let billY = cardY + 17
  if (invoice.partner?.companyCode) {
    doc.text(`Kode Mitra: ${invoice.partner.companyCode}`, margin + 4, billY)
    billY += 4
  }
  if (invoice.partner?.address) {
    doc.text(invoice.partner.address, margin + 4, billY, { maxWidth: leftW - 8 })
    billY += 4
  }
  const partnerContact = [
    invoice.partner?.contactPerson ? `UP: ${invoice.partner.contactPerson}` : '',
    invoice.partner?.phone ? `Telp: ${invoice.partner.phone}` : '',
  ]
    .filter(Boolean)
    .join('  •  ')
  if (partnerContact && billY < cardY + cardH - 1) {
    doc.text(partnerContact, margin + 4, billY, { maxWidth: leftW - 8 })
  }

  // Invoice Meta Card
  doc.setFillColor(BG_SOFT)
  doc.setDrawColor(BORDER)
  doc.roundedRect(rightX, cardY, rightW, cardH, 2, 2, 'FD')

  const statusText =
    invoice.status === 'paid' ? 'LUNAS' : invoice.status === 'partial' ? 'CICILAN' : 'BELUM BAYAR'
  const statusColor =
    invoice.status === 'paid' ? TEAL : invoice.status === 'partial' ? AMBER : ROSE

  const metaRows = [
    ['No. Invoice', invoice.invoiceNo || '-'],
    ['Tanggal Terbit', format(new Date(invoice.invoiceDate), 'dd MMM yyyy', { locale: localeId })],
    ['Jatuh Tempo', format(new Date(invoice.dueDate), 'dd MMM yyyy', { locale: localeId })],
    ['Jml. Pasien', `${invoice.patientInvoices?.length || 0} pasien`],
    ['Status', statusText],
  ]

  let my = cardY + 6.5
  metaRows.forEach(([label, val], idx) => {
    doc.setFont(F, 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(SLATE_600)
    doc.text(label, rightX + 4, my)

    doc.setFont(F, 'bold')
    doc.setFontSize(idx === 4 ? 7.5 : 8)
    doc.setTextColor(idx === 4 ? statusColor : SLATE_900)
    doc.text(String(val), rightX + rightW - 4, my, { align: 'right' })
    my += 5.2
  })

  // ── 4. Patient Invoices Table ──
  const tableData = (invoice.patientInvoices || []).map((inv: PatientInvoice, index: number) => [
    index + 1,
    inv.patient?.medicalRecordNo || '-',
    inv.patient?.name || '-',
    inv.invoiceDate ? format(new Date(inv.invoiceDate), 'dd/MM/yyyy') : '-',
    inv.invoiceNo || '-',
    fmtIDR(inv.corporateCoverageAmount),
  ])

  autoTable(doc, {
    startY: cardY + cardH + 7,
    margin: { left: margin, right: margin },
    head: [['No', 'No. RM', 'Nama Pasien', 'Tgl. Berobat', 'No. Referensi', 'Tanggungan']],
    body: tableData,
    theme: 'striped',
    headStyles: {
      fillColor: NAVY,
      textColor: '#FFFFFF',
      font: F,
      fontStyle: 'bold',
      fontSize: 8,
      cellPadding: 3.5,
      halign: 'left',
    },
    styles: {
      font: F,
      fontSize: 7.8,
      cellPadding: 3.2,
      textColor: SLATE_900,
      lineColor: '#E2E8F0',
      lineWidth: 0.15,
    },
    alternateRowStyles: { fillColor: '#F8FAFC' },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      1: { cellWidth: 32, halign: 'center', textColor: SLATE_600 },
      2: { cellWidth: 'auto', fontStyle: 'bold' },
      3: { cellWidth: 25, halign: 'center' },
      4: { cellWidth: 40, halign: 'center', textColor: SLATE_600 },
      5: { cellWidth: 29, halign: 'right', fontStyle: 'bold' },
    },
  })

  // ── 5. Totals Summary & Payment Instructions ──
  let afterTableY = ((doc as any).lastAutoTable?.finalY || 120) + 8
  if (afterTableY > pageHeight - 85) {
    doc.addPage()
    afterTableY = 20
  }

  const sumX = pageWidth - margin - 74
  const sumW = 74
  const hasDiscount = Number(invoice.discount || 0) > 0
  const hasTax = Number(invoice.tax || 0) > 0
  const amountPaid = Number(invoice.amountPaid || 0)
  const remaining = Math.max(0, Number(invoice.total || 0) - amountPaid)

  let lineCount = 1 // subtotal
  if (hasDiscount) lineCount += 1
  if (hasTax) lineCount += 1
  const boxH = lineCount * 6 + 15 + (amountPaid > 0 && remaining > 0 ? 12 : 0)

  // Summary box
  doc.setFillColor(BG_SOFT)
  doc.setDrawColor(BORDER)
  doc.setLineWidth(0.2)
  doc.roundedRect(sumX, afterTableY, sumW, boxH, 2, 2, 'FD')

  let sy = afterTableY + 6.5
  const drawSumRow = (label: string, val: string, color = SLATE_900, bold = false) => {
    doc.setFont(F, bold ? 'bold' : 'normal')
    doc.setFontSize(8.2)
    doc.setTextColor(bold ? color : SLATE_600)
    doc.text(label, sumX + 4, sy)
    doc.setFont(F, 'bold')
    doc.setTextColor(color)
    doc.text(val, sumX + sumW - 4, sy, { align: 'right' })
    sy += 6
  }

  drawSumRow('Subtotal', fmtIDR(invoice.subtotal))
  if (hasDiscount) drawSumRow('Diskon Kontrak', `- ${fmtIDR(invoice.discount)}`, ROSE)
  if (hasTax) drawSumRow('Pajak (PPN)', fmtIDR(invoice.tax))

  // Grand total band
  doc.setFillColor(NAVY)
  doc.rect(sumX, sy - 3, sumW, 9.5, 'F')
  doc.setFont(F, 'bold')
  doc.setFontSize(9)
  doc.setTextColor('#FFFFFF')
  doc.text('TOTAL TAGIHAN', sumX + 4, sy + 3)
  doc.text(fmtIDR(invoice.total), sumX + sumW - 4, sy + 3, { align: 'right' })
  sy += 11.5

  if (amountPaid > 0 && remaining > 0) {
    drawSumRow('Sudah Dibayar', fmtIDR(amountPaid), TEAL)
    drawSumRow('Sisa Tagihan', fmtIDR(remaining), ROSE, true)
  }

  // ── Left Side: Payment Instructions OR Tilted LUNAS Stamp ──
  const leftBoxW = pageWidth - margin * 2 - sumW - 8
  if (invoice.status === 'paid') {
    const cx = margin + 32
    const cy = afterTableY + 18
    doc.saveGraphicsState()
    doc.setDrawColor(TEAL)
    doc.setLineWidth(0.9)
    doc.roundedRect(cx - 24, cy - 9, 48, 18, 2, 2, 'S')
    doc.setLineWidth(0.3)
    doc.roundedRect(cx - 22.5, cy - 7.5, 45, 15, 1.5, 1.5, 'S')
    doc.setTextColor(TEAL)
    doc.setFont(F, 'bold')
    doc.setFontSize(14)
    doc.text('LUNAS', cx, cy + 0.5, { align: 'center' })
    doc.setFontSize(6.5)
    doc.text(
      `TGL: ${format(new Date(invoice.invoiceDate), 'dd MMM yyyy', { locale: localeId }).toUpperCase()}`,
      cx,
      cy + 5.2,
      { align: 'center' }
    )
    doc.restoreGraphicsState()
  } else {
    doc.setFillColor('#F0FDF4')
    doc.setDrawColor('#BBF7D0')
    doc.setLineWidth(0.25)
    doc.roundedRect(margin, afterTableY, leftBoxW, 28, 2, 2, 'FD')

    doc.setFont(F, 'bold')
    doc.setFontSize(8)
    doc.setTextColor(TEAL)
    doc.text('INSTRUKSI PEMBAYARAN', margin + 4, afterTableY + 6.5)

    doc.setFont(F, 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(SLATE_600)
    doc.text('Mohon melakukan transfer pembayaran ke rekening berikut:', margin + 4, afterTableY + 11.5)

    doc.setFont(F, 'bold')
    doc.setFontSize(8.5)
    doc.setTextColor(SLATE_900)
    const accHolder = bankInfo?.accountName || bankInfo?.accountHolder || clinicName
    const bankLine = bankInfo
      ? `${bankInfo.bankName}  —  ${bankInfo.accountNumber}`
      : 'Silakan hubungi Bagian Keuangan untuk nomor rekening resmi'
    doc.text(bankLine, margin + 4, afterTableY + 17)
    if (bankInfo) {
      doc.setFont(F, 'normal')
      doc.setFontSize(7.5)
      doc.text(`a.n. ${accHolder}`, margin + 4, afterTableY + 21)
    }

    doc.setFont(F, 'italic')
    doc.setFontSize(7)
    doc.setTextColor(SLATE_600)
    doc.text(`Cantumkan No. Invoice (${invoice.invoiceNo}) pada berita transfer.`, margin + 4, afterTableY + 25.5)
  }

  // Notes if present
  if (invoice.notes) {
    const notesY = afterTableY + Math.max(boxH, 30) + 4
    doc.setFont(F, 'bold')
    doc.setFontSize(7.5)
    doc.setTextColor(SLATE_600)
    doc.text('Catatan:', margin, notesY)
    doc.setFont(F, 'normal')
    doc.text(String(invoice.notes), margin + 15, notesY, { maxWidth: pageWidth - margin * 2 - 15 })
  }

  // ── 6. Signature Block ──
  const sigY = Math.max(afterTableY + boxH + 14, pageHeight - 62)
  if (sigY > pageHeight - 25) {
    doc.addPage()
  }
  const finalSigY = sigY > pageHeight - 25 ? 25 : sigY
  const sigCenterX = pageWidth - margin - 32
  const cityLabel = clinicInfo?.city || 'Bogor'

  doc.setFont(F, 'normal')
  doc.setFontSize(8)
  doc.setTextColor(SLATE_600)
  doc.text(
    `${cityLabel}, ${format(new Date(), 'dd MMMM yyyy', { locale: localeId })}`,
    sigCenterX,
    finalSigY,
    { align: 'center' }
  )
  doc.text('Hormat Kami,', sigCenterX, finalSigY + 4.5, { align: 'center' })

  doc.setDrawColor(SLATE_900)
  doc.setLineWidth(0.3)
  doc.line(sigCenterX - 24, finalSigY + 27, sigCenterX + 24, finalSigY + 27)

  doc.setFont(F, 'bold')
  doc.setFontSize(8.2)
  doc.setTextColor(SLATE_900)
  doc.text(clinicInfo?.leaderName || 'Finance Department', sigCenterX, finalSigY + 31.5, { align: 'center' })
  doc.setFont(F, 'normal')
  doc.setFontSize(7.2)
  doc.setTextColor(SLATE_600)
  doc.text('Bagian Keuangan & Penagihan', sigCenterX, finalSigY + 35.5, { align: 'center' })

  // ── 7. Footer on every page ──
  const totalPages = doc.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    doc.setDrawColor('#E2E8F0')
    doc.setLineWidth(0.2)
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13)
    doc.setFont(F, 'normal')
    doc.setFontSize(6.8)
    doc.setTextColor(SLATE_400)
    doc.text(
      'Dokumen ini diterbitkan secara elektronik oleh sistem penagihan dan sah tanpa tanda tangan basah setelah pembayaran diverifikasi.',
      margin,
      pageHeight - 8.5
    )
    doc.text(`Halaman ${i} dari ${totalPages}`, pageWidth - margin, pageHeight - 8.5, { align: 'right' })
  }

  const pdfBlob = doc.output('blob')
  const pdfUrl = URL.createObjectURL(pdfBlob)
  window.open(pdfUrl, '_blank')
}
