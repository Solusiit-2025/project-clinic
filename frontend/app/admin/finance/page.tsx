'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { 
  FiDollarSign, FiFileText, FiSearch, FiFilter, 
  FiClock, FiCheckCircle, FiMoreVertical, FiEye, 
  FiCreditCard, FiCalendar, FiArrowRight, FiActivity, FiShare2, FiZap, FiSend, FiPlus, FiBriefcase, FiEdit2, FiX,
  FiRefreshCw, FiRepeat, FiShield,
  FiUser, FiAlertTriangle, FiTrash2
} from 'react-icons/fi'
import { toast } from 'react-hot-toast'
import { useAuthStore } from '@/lib/store/useAuthStore'
import api from '@/lib/api'

interface InvoiceItem {
  id: string
  description: string
  quantity: number
  price: number
  subtotal: number
  serviceId?: string | null
  service?: {
    id: string
    serviceCode: string
    serviceName: string
  }
}

interface Payment {
  id: string
  paymentNo: string
  amount: number
  paymentMethod: string
  paymentDate: string
}

interface Bank {
  id: string
  bankName: string
  accountNumber: string
  accountHolder: string
  isActive?: boolean
  coa?: {
    code: string
    name: string
  }
}

interface ClinicProfile {
  id: string
  name: string
  code: string
  address?: string
  phone?: string
  email?: string
}

interface Invoice {
  id: string
  invoiceNo: string
  invoiceDate: string
  subtotal: number
  discount: number
  total: number
  amountPaid: number
  status: 'paid' | 'unpaid' | 'partial' | 'cancelled' | 'pending_corporate'
  patient: {
    name: string
    medicalRecordNo: string
    phone: string
    corporatePartnerId?: string | null
  }
  items: InvoiceItem[]
  payments: Payment[]
  bankId?: string | null
  bank?: Bank | null
  isPosted: boolean
  postedAt?: string
  isLabDeposit?: boolean
  registration?: {
    coverageType?: string
    queueNumbers: Array<{
      status: string
      queueDate: string
    }>
  }
  corporateCoverageAmount?: number
  personalAmount?: number
}

const getExamStatusBadge = (status?: string) => {
  if (!status) return null;
  switch (status) {
    case 'waiting':
      return <span className="px-2 py-0.5 bg-amber-50 text-amber-600 rounded text-[8px] font-black uppercase border border-amber-100 flex items-center gap-1"><FiActivity className="w-2 h-2"/> Antrian</span>
    case 'ongoing':
      return <span className="px-2 py-0.5 bg-sky-50 text-sky-600 rounded text-[8px] font-black uppercase border border-sky-100 flex items-center gap-1 animate-pulse"><FiActivity className="w-2 h-2"/> Diperiksa</span>
    case 'finished':
    case 'completed':
      return <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 rounded text-[8px] font-black uppercase border border-emerald-100 flex items-center gap-1"><FiCheckCircle className="w-2 h-2"/> Selesai</span>
    default:
      return null;
  }
}

interface ReceiptPreviewData {
  clinicName: string
  clinicCode: string
  clinicAddress: string
  clinicPhone: string
  clinicEmail: string
  invoiceNo: string
  patientName: string
  medicalRecordNo: string
  paymentNo: string
  paymentDate: string
  paymentMethod: string
  subtotal: number
  discount: number
  total: number
  corporateCoverageAmount: number
  amountPaid: number
  status: string
  amount: number
  cashierName: string
  items: InvoiceItem[]
}

export default function FinanceDashboard() {
  const { user, activeClinicId } = useAuthStore()
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [banks, setBanks] = useState<Bank[]>([])
  const [activeClinicProfile, setActiveClinicProfile] = useState<ClinicProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [summary, setSummary] = useState({ todayRevenue: 0, pendingRevenue: 0, unpostedPaidCount: 0, unpostedInvoices: [] as { id: string, invoiceNo: string, invoiceDate: string, total: number, patientName: string }[] })
  
  const cashBanks = useMemo(() => banks.filter(b => 
    b.bankName.toLowerCase().includes('cash') || 
    b.bankName.toLowerCase().includes('kas') ||
    b.bankName.toLowerCase().includes('petty')
  ), [banks])

  const transferBanks = useMemo(() => banks.filter(b => 
    !b.bankName.toLowerCase().includes('cash') && 
    !b.bankName.toLowerCase().includes('kas') &&
    !b.bankName.toLowerCase().includes('petty')
  ), [banks])
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [paymentData, setPaymentData] = useState({
      method: 'cash',
      amount: 0,
      transactionRef: '',
      bankId: '',
      insuranceNo: '',
      insuranceProvider: '',
      notes: '',
      discount: 0,
      discountType: 'amount' as 'amount' | 'percent',
      discountInput: 0 as number | string,
      corporateCoverageAmount: 0
   })
  const [processing, setProcessing] = useState(false)
  const [receivedAmount, setReceivedAmount] = useState<number>(0)
  const [showReceiptPreviewModal, setShowReceiptPreviewModal] = useState(false)
  const [receiptPreviewData, setReceiptPreviewData] = useState<ReceiptPreviewData | null>(null)
  
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [totalItems, setTotalItems] = useState(0)
  
  const [showPostConfirmModal, setShowPostConfirmModal] = useState(false)
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [invoiceToPost, setInvoiceToPost] = useState<Invoice | null>(null)

  // Reset page to 1 when filters change
  useEffect(() => {
    setPage(1)
  }, [search, statusFilter, startDate, endDate])

  const pageNumbers = useMemo(() => {
    const range = []
    const start = Math.max(1, page - 2)
    const end = Math.min(totalPages, page + 2)
    for (let i = start; i <= end; i++) {
      range.push(i)
    }
    return range
  }, [page, totalPages])

  const fetchData = useCallback(async () => {
    if (!activeClinicId) return
    try {
      setLoading(true)
      const [invRes, sumRes, clinicRes] = await Promise.all([
        api.get('/finance/invoices', {
          params: { 
            search: search || undefined,
            status: statusFilter === 'all' ? undefined : statusFilter,
            startDate: startDate || undefined,
            endDate: endDate || undefined,
            page: page,
            limit: 10
          }
        }),
        api.get('/finance/summary'),
        api.get('/master/clinics')
      ])
      
      const invoiceData = invRes.data?.data || (Array.isArray(invRes.data) ? invRes.data : [])
      setInvoices(invoiceData)
      
      if (invRes.data?.meta) {
        setTotalPages(invRes.data.meta.totalPages || 1)
        setTotalItems(invRes.data.meta.total || invoiceData.length)
      } else {
        setTotalPages(1)
        setTotalItems(invoiceData.length)
      }
      
      setSummary(sumRes.data || { todayRevenue: 0, pendingRevenue: 0, unpostedPaidCount: 0 })
      const clinics = Array.isArray(clinicRes.data) ? clinicRes.data : []
      const activeClinic = clinics.find((c: ClinicProfile) => c.id === activeClinicId) || null
      setActiveClinicProfile(activeClinic)
    } catch (error) {
      console.error('Fetch Finance Error:', error)
      toast.error('Gagal mengambil data keuangan')
    } finally {
      setLoading(false)
    }
  }, [search, statusFilter, page, startDate, endDate, activeClinicId])

  useEffect(() => {
    fetchData()
    fetchBanks()
  }, [])

  const fetchBanks = async () => {
    try {
        const res = await api.get('/master/banks')
        setBanks(Array.isArray(res.data) ? res.data.filter((b: Bank) => b.isActive) : [])
    } catch (error) {
        console.error('Failed to fetch banks')
    }
  }

  useEffect(() => {
    if (activeClinicId) fetchData()
  }, [fetchData, activeClinicId])

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      minimumFractionDigits: 0
    }).format(amount)
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'paid':
        return <span className="px-3 py-1 bg-emerald-50 text-emerald-600 rounded-lg text-[9px] font-black uppercase tracking-widest border border-emerald-100">Lunas</span>
      case 'partial':
        return <span className="px-3 py-1 bg-amber-50 text-amber-600 rounded-lg text-[9px] font-black uppercase tracking-widest border border-amber-100">Cicilan</span>
      case 'unpaid':
        return <span className="px-3 py-1 bg-rose-50 text-rose-600 rounded-lg text-[9px] font-black uppercase tracking-widest border border-rose-100">Belum Bayar</span>
      default:
        return <span className="px-3 py-1 bg-slate-50 text-slate-500 rounded-lg text-[9px] font-black uppercase tracking-widest border border-slate-100">{status}</span>
    }
  }

  const handleProcessPayment = async () => {
    if (!selectedInvoice) return
    try {
        setProcessing(true)
        await api.post('/finance/payments', {
          invoiceId: selectedInvoice.id,
          amount: paymentData.amount,
          paymentMethod: paymentData.method,
          transactionRef: paymentData.transactionRef || paymentData.insuranceNo || '',
          bankId: paymentData.bankId || null,
          notes: paymentData.notes,
          discount: paymentData.discount,
          discountType: paymentData.discountType,
          corporateCoverageAmount: paymentData.corporateCoverageAmount
        })
        toast.success('Pembayaran berhasil diproses')
        setShowPaymentModal(false)
        setSelectedInvoice(null)
        setPaymentData({
           method: 'cash',
           amount: 0,
           transactionRef: '',
           bankId: paymentData.bankId || '',
           insuranceNo: '',
           insuranceProvider: '',
           notes: '',
           discount: 0,
           discountType: 'amount',
           discountInput: 0,
           corporateCoverageAmount: 0
        })
        fetchData()
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Gagal memproses pembayaran')
    } finally {
      setProcessing(false)
    }
  }

  const handleReprintFromInvoice = (inv: Invoice) => {
    const latestPayment = [...(inv.payments || [])].sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime())[0]
    if (!latestPayment) return toast.error('Belum ada data pembayaran.')
    const itemsList = inv.items || []
    const itemsSubtotal = itemsList.reduce((sum, item) => sum + Number(item.subtotal || 0), 0)
    const subtotalVal = Number(inv.subtotal || 0) > 0 ? Number(inv.subtotal) : itemsSubtotal
    const discountVal = Number(inv.discount || 0)
    const totalVal = Number(inv.total || 0) > 0 ? Number(inv.total) : Math.max(0, subtotalVal - discountVal)
    const methodLabelMap: Record<string, string> = {
      cash: 'Tunai (Cash)',
      transfer: 'Transfer Bank',
      qris: 'QRIS',
      debit: 'Kartu Debit',
      credit: 'Kartu Kredit',
      insurance: 'Asuransi',
      corporate: 'Corporate / Perusahaan',
    }
    const rawMethod = (latestPayment.paymentMethod || '').toLowerCase()
    setReceiptPreviewData({
      clinicName: activeClinicProfile?.name || 'Klinik',
      clinicCode: activeClinicProfile?.code || '-',
      clinicAddress: activeClinicProfile?.address || '-',
      clinicPhone: activeClinicProfile?.phone || '-',
      clinicEmail: activeClinicProfile?.email || '-',
      invoiceNo: inv.invoiceNo,
      patientName: inv.patient.name,
      medicalRecordNo: inv.patient.medicalRecordNo,
      paymentNo: latestPayment.paymentNo,
      paymentDate: latestPayment.paymentDate,
      paymentMethod: methodLabelMap[rawMethod] || latestPayment.paymentMethod || '-',
      subtotal: subtotalVal,
      discount: discountVal,
      total: totalVal,
      corporateCoverageAmount: Number(inv.corporateCoverageAmount || 0),
      amountPaid: Number(inv.amountPaid || latestPayment.amount || 0),
      status: inv.status,
      amount: Number(latestPayment.amount || 0),
      cashierName: user?.name || 'Admin Klinik',
      items: itemsList,
    })
    setShowReceiptPreviewModal(true)
  }

  const handlePostToGL = async (invoiceId: string) => {
    try {
        setProcessing(true)
        // Fixed: Match backend route /invoices/post-to-ledger and send invoiceId in body
        await api.post(`/finance/invoices/post-to-ledger`, { invoiceId })
        toast.success('Invoice berhasil diposting ke GL')
        setShowPostConfirmModal(false)
        setInvoiceToPost(null)
        fetchData()
    } catch (error: any) {
        toast.error(error?.response?.data?.message || 'Gagal memposting invoice')
    } finally {
        setProcessing(false)
    }
  }

  const handleDeleteInvoice = async (invoiceId: string) => {
    if (!confirm('Apakah Anda yakin ingin menghapus invoice ini?')) return;
    try {
        setProcessing(true)
        await api.delete(`/finance/invoices/${invoiceId}`)
        toast.success('Invoice berhasil dihapus')
        fetchData()
    } catch (error: any) {
        toast.error(error?.response?.data?.message || 'Gagal menghapus invoice')
    } finally {
        setProcessing(false)
    }
  }

  const handlePrintReceipt = () => {
    if (!receiptPreviewData) return
    const printWindow = window.open('', '_blank', 'width=420,height=900')
    if (!printWindow) return toast.error('Popup diblokir browser.')

    // 1. Separate Medicine Items
    const medicineItems = receiptPreviewData.items.filter(item => {
      const desc = (item.description || '').toLowerCase();
      const sName = (item.service?.serviceName || '').toLowerCase();
      const sCode = (item.service?.serviceCode || '').toUpperCase();

      const isExplicitMed = sCode === 'MED-GEN' || sName.includes('obat');
      if (isExplicitMed) return true;

      const isNonMedService = 
        desc.includes('pendaftaran') || desc.includes('registrasi') || desc.includes('pemeriksaan') || 
        desc.includes('konsultasi') || desc.includes('admin') || desc.includes('kartu') || 
        desc.includes('lab') || desc.includes('darah') || desc.includes('urin') || desc.includes('feses') || 
        desc.includes('rontgen') || desc.includes('usg') || desc.includes('ekg') || 
        desc.includes('nebulizer') || desc.includes('injeksi') || desc.includes('suntik') || desc.includes('infus') ||
        desc.includes('tindakan') || desc.includes('rawat') || desc.includes('jahit') || desc.includes('bedah');

      const hasMedKeywords = desc.includes('obat') || desc.includes('kapsul') || desc.includes('tablet') || 
                             desc.includes('sirup') || desc.includes('puyer') || desc.includes('salep') || 
                             desc.includes('drop') || desc.includes('racikan') ||
                             /\d+\s*(mg|ml|gr|tab|cap|btl|tablet|botol|pcs|tablet|strip)/.test(desc);
      const hasParentheses = /\(.*\)/.test(desc);

      return !isNonMedService && (hasMedKeywords || hasParentheses || !item.serviceId);
    })

    // 2. Separate Tindakan Items (Procedures)
    const tindakanItems = receiptPreviewData.items.filter(item => {
       if (medicineItems.some(med => med.id === item.id)) return false;
       const desc = (item.description || '').toLowerCase();
       return desc.includes('tindakan') || desc.includes('injeksi') || desc.includes('suntik') || 
              desc.includes('infus') || desc.includes('nebulizer') || desc.includes('jahit') || 
              desc.includes('bedah') || desc.includes('uap') || desc.includes('rawat luka') ||
              desc.includes('khitan') || desc.includes('sirkumsisi');
    })
    
    // 3. Remaining Items (Admin, Consultations, Lab, etc.)
    const otherItems = receiptPreviewData.items.filter(item => 
      !medicineItems.some(med => med.id === item.id) &&
      !tindakanItems.some(tin => tin.id === item.id)
    )
    
    const totalMedicineSubtotal = medicineItems.reduce((sum, item) => sum + (item.subtotal || 0), 0)
    const totalTindakanSubtotal = tindakanItems.reduce((sum, item) => sum + (item.subtotal || 0), 0)

    const itemRowsHtml = `
      ${otherItems.map((item) => `
        <div class="item-row">
          <div class="item-top">
            <span class="item-name">${item.description}</span>
            <span class="item-subtotal">${formatCurrency(item.subtotal)}</span>
          </div>
          <div class="item-meta">${item.quantity} × ${formatCurrency(item.price)}</div>
        </div>
      `).join('')}

      ${totalTindakanSubtotal > 0 ? `
        <div class="item-row">
          <div class="item-top">
            <span class="item-name">Tindakan Medis</span>
            <span class="item-subtotal">${formatCurrency(totalTindakanSubtotal)}</span>
          </div>
          <div class="item-meta">${tindakanItems.length} item tindakan</div>
        </div>
      ` : ''}

      ${totalMedicineSubtotal > 0 ? `
        <div class="item-row">
          <div class="item-top">
            <span class="item-name">Obat-obatan / Farmasi</span>
            <span class="item-subtotal">${formatCurrency(totalMedicineSubtotal)}</span>
          </div>
          <div class="item-meta">${medicineItems.length} item obat</div>
        </div>
      ` : ''}
    `

    const remainingVal = Math.max(0, receiptPreviewData.total - receiptPreviewData.corporateCoverageAmount - receiptPreviewData.amountPaid)
    const statusText = receiptPreviewData.status === 'paid' ? 'LUNAS' : receiptPreviewData.status === 'partial' ? 'CICILAN / SEBAGIAN' : receiptPreviewData.status.toUpperCase()

    const receiptHtml = `
      <html>
        <head>
          <title>Kwitansi ${receiptPreviewData.invoiceNo}</title>
          <style>
            @page { size: 80mm auto; margin: 2mm; }
            * { box-sizing: border-box; }
            body {
              font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Arial, sans-serif;
              margin: 0;
              padding: 4mm 3mm;
              width: 76mm;
              color: #0f172a;
              font-size: 10px;
              line-height: 1.4;
            }
            .header { text-align: center; padding-bottom: 6px; border-bottom: 1.5px solid #0f172a; }
            .clinic-name { font-size: 13px; font-weight: 800; letter-spacing: 0.3px; text-transform: uppercase; margin: 0; }
            .clinic-sub { font-size: 8.5px; color: #475569; margin: 2px 0 0; }
            .doc-title {
              text-align: center;
              font-size: 10px;
              font-weight: 800;
              letter-spacing: 1.2px;
              text-transform: uppercase;
              padding: 5px 0;
              margin: 6px 0;
              background: #f1f5f9;
              border-radius: 3px;
            }
            .meta { margin: 6px 0; }
            .meta-row { display: flex; justify-content: space-between; gap: 8px; padding: 1.5px 0; font-size: 9.5px; }
            .meta-label { color: #64748b; }
            .meta-val { font-weight: 700; text-align: right; color: #0f172a; }
            .divider { border-top: 1px dashed #94a3b8; margin: 7px 0; }
            .divider-solid { border-top: 1px solid #0f172a; margin: 7px 0; }
            .section-label { font-size: 8.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; color: #475569; margin-bottom: 4px; }
            .item-row { padding: 3.5px 0; border-bottom: 1px dotted #e2e8f0; }
            .item-row:last-child { border-bottom: none; }
            .item-top { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
            .item-name { font-weight: 600; font-size: 9.5px; color: #0f172a; flex: 1; }
            .item-subtotal { font-weight: 700; font-size: 9.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
            .item-meta { font-size: 8.5px; color: #64748b; margin-top: 1px; }
            .sum-row { display: flex; justify-content: space-between; padding: 2px 0; font-size: 9.5px; font-variant-numeric: tabular-nums; }
            .sum-discount { color: #dc2626; font-weight: 700; }
            .sum-total { font-size: 12px; font-weight: 900; padding: 4px 0; border-top: 1.5px solid #0f172a; border-bottom: 1.5px solid #0f172a; margin: 5px 0; }
            .status-wrap { text-align: center; margin: 14px 0 8px; }
            .stamp {
              display: inline-block;
              padding: 5px 16px;
              font-size: 15px;
              font-weight: 900;
              letter-spacing: 3px;
              text-transform: uppercase;
              color: rgba(5, 150, 105, 0.85);
              border: 3px double rgba(5, 150, 105, 0.85);
              border-radius: 6px;
              transform: rotate(-11deg);
              box-shadow: inset 0 0 0 1px rgba(5, 150, 105, 0.28);
              opacity: 0.9;
              position: relative;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .stamp::before {
              content: '';
              position: absolute;
              inset: -2px;
              border: 1.5px dashed rgba(255, 255, 255, 0.55);
              border-radius: 4px;
              pointer-events: none;
              transform: rotate(1.5deg);
            }
            .stamp.partial {
              color: rgba(217, 119, 6, 0.88);
              border-color: rgba(217, 119, 6, 0.88);
              box-shadow: inset 0 0 0 1px rgba(217, 119, 6, 0.28);
              font-size: 12px;
              letter-spacing: 2px;
            }
            .stamp-sub {
              display: block;
              font-size: 6.5px;
              font-weight: 700;
              letter-spacing: 1.5px;
              margin-top: 1px;
              border-top: 1px solid currentColor;
              padding-top: 1px;
            }
            .footer { text-align: center; font-size: 8.5px; color: #64748b; margin-top: 10px; padding-top: 6px; border-top: 1px dashed #cbd5e1; }
            .footer strong { color: #0f172a; display: block; margin-bottom: 2px; font-size: 9px; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="clinic-name">${receiptPreviewData.clinicName}</div>
            ${receiptPreviewData.clinicAddress && receiptPreviewData.clinicAddress !== '-' ? `<div class="clinic-sub">${receiptPreviewData.clinicAddress}</div>` : ''}
            ${receiptPreviewData.clinicPhone && receiptPreviewData.clinicPhone !== '-' ? `<div class="clinic-sub">Telp: ${receiptPreviewData.clinicPhone}</div>` : ''}
          </div>

          <div class="doc-title">Kwitansi Pembayaran</div>

          <div class="meta">
            <div class="meta-row"><span class="meta-label">No. Invoice</span><span class="meta-val">${receiptPreviewData.invoiceNo}</span></div>
            <div class="meta-row"><span class="meta-label">No. Kwitansi</span><span class="meta-val">${receiptPreviewData.paymentNo}</span></div>
            <div class="meta-row"><span class="meta-label">Tanggal</span><span class="meta-val">${new Date(receiptPreviewData.paymentDate).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></div>
            <div class="meta-row"><span class="meta-label">Pasien</span><span class="meta-val">${receiptPreviewData.patientName}</span></div>
            <div class="meta-row"><span class="meta-label">No. RM</span><span class="meta-val">${receiptPreviewData.medicalRecordNo}</span></div>
            <div class="meta-row"><span class="meta-label">Metode</span><span class="meta-val">${receiptPreviewData.paymentMethod}</span></div>
            <div class="meta-row"><span class="meta-label">Kasir</span><span class="meta-val">${receiptPreviewData.cashierName}</span></div>
          </div>

          <div class="divider"></div>
          <div class="section-label">Rincian Layanan</div>
          ${itemRowsHtml}
          <div class="divider"></div>

          <div class="sum-row"><span>Subtotal</span><span>${formatCurrency(receiptPreviewData.subtotal)}</span></div>
          ${receiptPreviewData.discount > 0 ? `<div class="sum-row sum-discount"><span>Diskon</span><span>- ${formatCurrency(receiptPreviewData.discount)}</span></div>` : ''}
          <div class="sum-row sum-total"><span>TOTAL TAGIHAN</span><span>${formatCurrency(receiptPreviewData.total)}</span></div>
          ${receiptPreviewData.corporateCoverageAmount > 0 ? `<div class="sum-row"><span>Tanggungan Perusahaan</span><span>${formatCurrency(receiptPreviewData.corporateCoverageAmount)}</span></div>` : ''}
          <div class="sum-row" style="font-weight: 700;"><span>Dibayar (${receiptPreviewData.paymentMethod})</span><span>${formatCurrency(receiptPreviewData.amount)}</span></div>
          ${remainingVal > 0 ? `<div class="sum-row sum-discount"><span>Sisa Tagihan</span><span>${formatCurrency(remainingVal)}</span></div>` : ''}

          <div class="status-wrap">
            <span class="stamp ${receiptPreviewData.status === 'paid' ? '' : 'partial'}">
              ${statusText}
              <span class="stamp-sub">${new Date(receiptPreviewData.paymentDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
            </span>
          </div>

          <div class="footer">
            <strong>Terima Kasih atas Kepercayaan Anda</strong>
            Simpan kwitansi ini sebagai bukti pembayaran yang sah.<br/>
            Semoga lekas sembuh.
          </div>
        </body>
      </html>
    `
    printWindow.document.write(receiptHtml); printWindow.document.close(); printWindow.print()
  }

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-5 space-y-5 min-h-screen pb-32">

      {/* ── EXECUTIVE HEADER (Full-Width Hospital Billing Center) ── */}
      <header className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4">
            <div className="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center text-white shadow-sm shadow-indigo-200 flex-shrink-0">
              <FiDollarSign className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-0.5">
                <h1 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
                  Billing &amp; Kasir
                </h1>
                {activeClinicProfile?.name && (
                  <span className="px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded-full text-[11px] font-bold">
                    {activeClinicProfile.name}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Pusat penagihan pasien, penerimaan pembayaran, cetak kwitansi, dan sinkronisasi jurnal Buku Besar (GL).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href="/admin/finance/reports/executive-summary"
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
            >
              <FiActivity className="w-3.5 h-3.5" />
              <span>Executive Summary</span>
            </a>
            <button
              onClick={() => fetchData()}
              disabled={loading}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-slate-700 text-xs font-bold transition-all shadow-sm disabled:opacity-60"
              title="Refresh Data Keuangan"
            >
              <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-indigo-600' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </header>

      {/* ── WARNING BANNER: INVOICE BELUM DIPOSTING KE GL ── */}
      {summary.unpostedPaidCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-rose-50 border border-rose-200 rounded-2xl p-5 space-y-4 shadow-sm"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 bg-rose-100 border border-rose-200 rounded-xl flex items-center justify-center text-rose-600 flex-shrink-0">
                <FiAlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-black text-rose-900">
                  Peringatan Akuntansi: {summary.unpostedPaidCount} Invoice Belum Diposting ke Buku Besar (GL)
                </h4>
                <p className="text-xs text-rose-800 mt-1 leading-relaxed">
                  Invoice berikut sudah berstatus terbayar namun belum tersinkronisasi dengan Jurnal Akuntansi. Segera lakukan posting agar laporan keuangan tetap akurat.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
              <button
                onClick={() => { navigator.clipboard.writeText(summary.unpostedInvoices.map(i => i.invoiceNo).join(', ')); toast.success('Semua no invoice tersalin!') }}
                className="px-3.5 py-2 bg-white hover:bg-rose-100 border border-rose-200 text-rose-800 rounded-xl text-xs font-bold transition-all"
              >
                Salin Semua Ref
              </button>
              <button
                onClick={() => { setStatusFilter('paid'); setSearch(''); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
              >
                <FiFilter className="w-3.5 h-3.5" />
                <span>Filter Invoice Lunas</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {summary.unpostedInvoices.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between bg-white rounded-xl px-3.5 py-2.5 border border-rose-200/80"
              >
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-900 font-mono truncate">{inv.invoiceNo}</p>
                  <p className="text-[11px] text-slate-500 truncate">{inv.patientName}</p>
                </div>
                <button
                  onClick={() => { navigator.clipboard.writeText(inv.invoiceNo); toast.success('Tersalin: ' + inv.invoiceNo) }}
                  className="ml-2 p-1.5 bg-slate-50 hover:bg-rose-50 border border-slate-200 rounded-lg text-slate-500 hover:text-rose-600 transition-colors flex-shrink-0"
                  title="Salin No. Invoice"
                >
                  <FiFileText className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </motion.div>
      )}

      {/* ── KPI SUMMARY GRID (4 Balanced Cards) ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-11 h-11 bg-emerald-50 border border-emerald-100 rounded-xl flex items-center justify-center text-emerald-600 shrink-0">
            <FiZap className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Pendapatan Hari Ini</p>
            <h3 className="text-xl font-black text-slate-900 tracking-tight tabular-nums truncate mt-0.5">
              {formatCurrency(summary.todayRevenue)}
            </h3>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-11 h-11 bg-rose-50 border border-rose-100 rounded-xl flex items-center justify-center text-rose-600 shrink-0">
            <FiClock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Tagihan Belum Lunas</p>
            <h3 className="text-xl font-black text-rose-600 tracking-tight tabular-nums truncate mt-0.5">
              {formatCurrency(summary.pendingRevenue)}
            </h3>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
            summary.unpostedPaidCount > 0
              ? 'bg-amber-50 border-amber-200 text-amber-600'
              : 'bg-emerald-50 border-emerald-100 text-emerald-600'
          }`}>
            {summary.unpostedPaidCount > 0 ? <FiAlertTriangle className="w-5 h-5" /> : <FiCheckCircle className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Belum Posting GL</p>
            <h3 className={`text-xl font-black tracking-tight tabular-nums mt-0.5 ${
              summary.unpostedPaidCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}>
              {summary.unpostedPaidCount} Invoice
            </h3>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex items-center gap-4">
          <div className="w-11 h-11 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-center text-indigo-600 shrink-0">
            <FiFileText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Transaksi</p>
            <h3 className="text-xl font-black text-slate-900 tracking-tight tabular-nums mt-0.5">
              {totalItems.toLocaleString('id-ID')}
            </h3>
          </div>
        </div>
      </div>

      {/* ── FILTER & SEARCH BAR ── */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="flex items-center gap-2.5 bg-slate-50 border border-slate-200/80 px-4 py-2.5 rounded-xl flex-1 min-w-0 focus-within:ring-2 focus-within:ring-indigo-100 focus-within:border-indigo-400 transition-all">
            <FiSearch className="text-slate-400 w-4 h-4 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nomor invoice atau nama pasien..."
              className="bg-transparent border-none focus:outline-none text-xs font-semibold text-slate-800 w-full placeholder:text-slate-400"
            />
            {search && (
              <button onClick={() => setSearch('')} className="text-slate-400 hover:text-slate-700">
                <FiX className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200/70 overflow-x-auto self-start lg:self-auto">
            {[
              { key: 'all', label: 'Semua' },
              { key: 'paid', label: 'Lunas' },
              { key: 'unpaid', label: 'Belum Bayar' },
              { key: 'partial', label: 'Cicilan' },
            ].map((s) => (
              <button
                key={s.key}
                onClick={() => setStatusFilter(s.key)}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  statusFilter === s.key
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-slate-100 pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/80 text-xs">
              <FiCalendar className="text-slate-400 w-3.5 h-3.5 shrink-0" />
              <span className="font-bold text-slate-500">Dari</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="bg-transparent border-none outline-none text-xs font-bold text-slate-800 cursor-pointer"
              />
            </label>

            <label className="flex items-center gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/80 text-xs">
              <FiCalendar className="text-slate-400 w-3.5 h-3.5 shrink-0" />
              <span className="font-bold text-slate-500">Sampai</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="bg-transparent border-none outline-none text-xs font-bold text-slate-800 cursor-pointer"
              />
            </label>

            {(startDate || endDate) && (
              <button
                onClick={() => { setStartDate(''); setEndDate(''); }}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-xl border border-rose-200 transition-colors"
              >
                <FiX className="w-3.5 h-3.5" />
                Reset Tanggal
              </button>
            )}
          </div>

          <p className="text-xs font-semibold text-slate-500">
            Menampilkan <span className="font-black text-slate-800 tabular-nums">{invoices.length}</span> dari{' '}
            <span className="font-black text-slate-800 tabular-nums">{totalItems.toLocaleString('id-ID')}</span> transaksi
          </p>
        </div>
      </div>

      {/* ── FULL-WIDTH BILLING TABLE (Desktop) + CARDS (Mobile) ── */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-24 text-center flex flex-col items-center gap-3">
            <div className="w-9 h-9 border-[3px] border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Memuat data billing...</p>
          </div>
        ) : invoices.length === 0 ? (
          <div className="py-20 text-center flex flex-col items-center gap-3">
            <div className="w-14 h-14 bg-slate-50 border border-slate-100 rounded-2xl flex items-center justify-center text-slate-300">
              <FiDollarSign className="w-7 h-7" />
            </div>
            <p className="text-sm font-bold text-slate-500">Belum ada transaksi sesuai filter</p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Pasien &amp; No. RM</th>
                    <th className="px-4 py-3.5">No. Invoice &amp; Tanggal</th>
                    <th className="px-4 py-3.5 text-right">Total Tagihan</th>
                    <th className="px-4 py-3.5 text-center">Status Bayar</th>
                    <th className="px-4 py-3.5 text-center">Jurnal GL</th>
                    <th className="px-6 py-3.5 text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {invoices.map((inv) => {
                    const queueStatus = inv.registration?.queueNumbers?.[0]?.status || ''
                    const isQueueActive = ['waiting', 'ongoing', 'triage', 'ready', 'called'].includes(queueStatus)
                    const remaining = inv.total - (inv.amountPaid || 0) - (inv.corporateCoverageAmount || 0)

                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-center text-indigo-600 font-black text-xs shrink-0">
                              {inv.patient.name?.[0] || 'P'}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{inv.patient.name}</p>
                              <p className="text-[11px] font-mono text-slate-500">{inv.patient.medicalRecordNo}</p>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-4">
                          <p className="text-xs font-bold text-slate-800 font-mono">{inv.invoiceNo}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {new Date(inv.invoiceDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </p>
                        </td>

                        <td className="px-4 py-4 text-right">
                          <p className="text-sm font-black text-slate-900 tabular-nums">{formatCurrency(inv.total)}</p>
                          {inv.discount > 0 && (
                            <p className="text-[11px] text-rose-600 font-semibold tabular-nums">
                              Diskon -{formatCurrency(inv.discount)}
                            </p>
                          )}
                          {inv.amountPaid > 0 && inv.status !== 'paid' && (
                            <p className="text-[11px] text-emerald-700 font-semibold tabular-nums">
                              Dibayar {formatCurrency(inv.amountPaid)}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-4">
                          <div className="flex flex-col items-center gap-1.5">
                            {getStatusBadge(inv.status)}
                            {inv.isLabDeposit && (
                              <span className="px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-md text-[10px] font-bold whitespace-nowrap">
                                Titipan DP Lab
                              </span>
                            )}
                            {getExamStatusBadge(queueStatus)}
                          </div>
                        </td>

                        <td className="px-4 py-4 text-center">
                          {inv.isPosted ? (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[11px] font-bold"
                              title="Sudah diposting ke Buku Besar"
                            >
                              <FiCheckCircle className="w-3.5 h-3.5" /> Posted
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded-full text-[11px] font-bold"
                              title="Belum diposting ke Buku Besar"
                            >
                              <FiClock className="w-3.5 h-3.5" /> Draft
                            </span>
                          )}
                        </td>

                        <td className="px-6 py-4">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              onClick={() => { setSelectedInvoice(inv); setShowDetailModal(true); }}
                              className="p-2 bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 text-slate-600 hover:text-indigo-700 rounded-lg transition-colors"
                              title="Lihat Detail Invoice"
                            >
                              <FiEye className="w-4 h-4" />
                            </button>

                            {user?.role === 'SUPER_ADMIN' && inv.status === 'unpaid' && (
                              <button
                                onClick={() => handleDeleteInvoice(inv.id)}
                                className="p-2 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 rounded-lg transition-colors"
                                title="Hapus Invoice"
                              >
                                <FiTrash2 className="w-4 h-4" />
                              </button>
                            )}

                            {!inv.isPosted && ['paid', 'pending_corporate'].includes(inv.status) && (
                              <button
                                onClick={() => { setInvoiceToPost(inv); setShowPostConfirmModal(true); }}
                                className="p-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded-lg transition-colors"
                                title="Posting ke Jurnal GL"
                              >
                                <FiShare2 className="w-4 h-4" />
                              </button>
                            )}

                            {['unpaid', 'partial', 'pending'].includes(inv.status) ? (
                              <button
                                disabled={isQueueActive}
                                onClick={() => {
                                  setSelectedInvoice(inv);
                                  setReceivedAmount(remaining);
                                  setPaymentData({
                                    ...paymentData,
                                    amount: remaining,
                                    method: 'cash',
                                    discount: 0,
                                    discountInput: 0,
                                    discountType: 'amount',
                                    corporateCoverageAmount: inv.registration?.coverageType === 'CORPORATE' ? remaining : 0,
                                  });
                                  setShowPaymentModal(true);
                                }}
                                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                                  isQueueActive
                                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                    : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
                                }`}
                                title={isQueueActive ? 'Selesaikan antrian pemeriksaan terlebih dahulu' : 'Proses Pembayaran'}
                              >
                                {isQueueActive ? 'Antrian' : 'Bayar'}
                              </button>
                            ) : (
                              <button
                                onClick={() => handleReprintFromInvoice(inv)}
                                className="inline-flex items-center gap-1.5 px-3 py-2 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 rounded-lg text-xs font-bold transition-colors"
                                title="Cetak Ulang Kwitansi"
                              >
                                <FiFileText className="w-3.5 h-3.5" />
                                <span>Kwitansi</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Cards */}
            <div className="lg:hidden divide-y divide-slate-100">
              {invoices.map((inv) => {
                const queueStatus = inv.registration?.queueNumbers?.[0]?.status || ''
                const isQueueActive = ['waiting', 'ongoing', 'triage', 'ready', 'called'].includes(queueStatus)
                const remaining = inv.total - (inv.amountPaid || 0) - (inv.corporateCoverageAmount || 0)

                return (
                  <div key={inv.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{inv.patient.name}</p>
                        <p className="text-[11px] font-mono text-slate-500">{inv.patient.medicalRecordNo} · {inv.invoiceNo}</p>
                      </div>
                      {getStatusBadge(inv.status)}
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">
                        {new Date(inv.invoiceDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </span>
                      <span className="text-base font-black text-slate-900 tabular-nums">{formatCurrency(inv.total)}</span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1.5">
                        {inv.isPosted ? (
                          <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            GL Posted
                          </span>
                        ) : (
                          <span className="text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                            GL Draft
                          </span>
                        )}
                        {getExamStatusBadge(queueStatus)}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => { setSelectedInvoice(inv); setShowDetailModal(true); }}
                          className="p-2 bg-slate-50 border border-slate-200 text-slate-600 rounded-lg"
                        >
                          <FiEye className="w-4 h-4" />
                        </button>
                        {['unpaid', 'partial', 'pending'].includes(inv.status) ? (
                          <button
                            disabled={isQueueActive}
                            onClick={() => {
                              setSelectedInvoice(inv);
                              setReceivedAmount(remaining);
                              setPaymentData({
                                ...paymentData,
                                amount: remaining,
                                method: 'cash',
                                discount: 0,
                                discountInput: 0,
                                discountType: 'amount',
                                corporateCoverageAmount: inv.registration?.coverageType === 'CORPORATE' ? remaining : 0,
                              });
                              setShowPaymentModal(true);
                            }}
                            className={`px-3.5 py-2 rounded-lg text-xs font-bold ${
                              isQueueActive ? 'bg-slate-100 text-slate-400' : 'bg-indigo-600 text-white'
                            }`}
                          >
                            {isQueueActive ? 'Antrian' : 'Bayar'}
                          </button>
                        ) : (
                          <button
                            onClick={() => handleReprintFromInvoice(inv)}
                            className="px-3 py-2 bg-sky-50 border border-sky-200 text-sky-700 rounded-lg text-xs font-bold"
                          >
                            Kwitansi
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-4 bg-slate-50/60 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500">
              Menampilkan {Math.min((page - 1) * 10 + 1, totalItems)}–{Math.min(page * 10, totalItems)} dari {totalItems} transaksi
            </p>
            <div className="flex items-center gap-1.5">
              <button
                disabled={page === 1}
                onClick={() => setPage(prev => Math.max(prev - 1, 1))}
                className={`px-3.5 py-2 bg-white border border-slate-200 text-xs font-bold rounded-lg transition-all ${
                  page === 1 ? 'opacity-40 cursor-not-allowed' : 'hover:bg-slate-100 text-slate-700'
                }`}
              >
                Sebelumnya
              </button>

              {pageNumbers[0] > 1 && (
                <>
                  <button
                    onClick={() => setPage(1)}
                    className={`w-8 h-8 rounded-lg text-xs font-bold border ${
                      page === 1 ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    1
                  </button>
                  {pageNumbers[0] > 2 && <span className="text-xs text-slate-400 px-1">…</span>}
                </>
              )}

              {pageNumbers.map(p => (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  className={`w-8 h-8 rounded-lg text-xs font-bold border transition-all ${
                    page === p
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {p}
                </button>
              ))}

              {pageNumbers[pageNumbers.length - 1] < totalPages && (
                <>
                  {pageNumbers[pageNumbers.length - 1] < totalPages - 1 && <span className="text-xs text-slate-400 px-1">…</span>}
                  <button
                    onClick={() => setPage(totalPages)}
                    className={`w-8 h-8 rounded-lg text-xs font-bold border ${
                      page === totalPages ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {totalPages}
                  </button>
                </>
              )}

              <button
                disabled={page === totalPages}
                onClick={() => setPage(prev => Math.min(prev + 1, totalPages))}
                className={`px-3.5 py-2 bg-white border border-slate-200 text-xs font-bold rounded-lg transition-all ${
                  page === totalPages ? 'opacity-40 cursor-not-allowed' : 'hover:bg-slate-100 text-slate-700'
                }`}
              >
                Selanjutnya
              </button>
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
         {showPaymentModal && selectedInvoice && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 lg:p-6">
               <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => !processing && setShowPaymentModal(false)} className="absolute inset-0 bg-gray-950/80 backdrop-blur-md" />
               <motion.div initial={{ scale: 0.9, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.9, opacity: 0, y: 20 }} className="relative w-full max-w-4xl bg-white rounded-[3rem] shadow-2xl overflow-hidden flex flex-col lg:flex-row max-h-[90vh]">
                  
                  <div className="w-full lg:w-[380px] bg-gray-50 p-8 lg:p-10 border-r border-gray-100 overflow-y-auto">
                     <div className="flex items-center gap-4 mb-8">
                        <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary">
                           <FiFileText className="w-6 h-6" />
                        </div>
                        <div>
                           <h3 className="text-lg font-black uppercase tracking-tight leading-none">Rincian Tagihan</h3>
                           <p className="text-[10px] font-bold text-gray-400 mt-1 uppercase tracking-widest">{selectedInvoice.invoiceNo}</p>
                        </div>
                     </div>

                     <div className="space-y-6">
                        <div className="p-6 bg-white rounded-3xl border border-gray-100 shadow-sm">
                           <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Pasien</p>
                           <p className="text-sm font-black text-gray-900 uppercase truncate">{selectedInvoice.patient.name}</p>
                           <p className="text-[9px] font-bold text-gray-400 mt-0.5 font-mono">{selectedInvoice.patient.medicalRecordNo}</p>
                        </div>

                        <div className="space-y-3">
                           {selectedInvoice.items.map((item: any, idx: number) => (
                              <div key={idx} className="flex justify-between items-start gap-4">
                                 <div className="min-w-0">
                                    <p className="text-[10px] font-black text-gray-700 uppercase truncate leading-tight">{item.description}</p>
                                    <p className="text-[9px] font-bold text-gray-400">{item.quantity}x {formatCurrency(item.price)}</p>
                                 </div>
                                 <p className="text-[10px] font-black text-gray-900">{formatCurrency(item.subtotal)}</p>
                              </div>
                           ))}
                        </div>

                        <div className="pt-6 border-t border-dashed border-gray-200 space-y-2">
                           <div className="flex justify-between text-[10px] font-bold text-gray-400 uppercase">
                              <span>Subtotal</span>
                              <span>{formatCurrency(selectedInvoice.total)}</span>
                           </div>
                           {selectedInvoice.amountPaid > 0 && (
                              <div className="flex justify-between text-[10px] font-bold text-emerald-500 uppercase">
                                 <span>Sudah Dibayar</span>
                                 <span>-{formatCurrency(selectedInvoice.amountPaid)}</span>
                              </div>
                           )}
                           {(selectedInvoice.corporateCoverageAmount || 0) > 0 && (
                                <div className="flex justify-between text-[10px] font-bold text-blue-500 uppercase">
                                   <span>Ditanggung Perusahaan</span>
                                   <span>-{formatCurrency(selectedInvoice.corporateCoverageAmount || 0)}</span>
                                </div>
                             )}
                            <div className="flex justify-between pt-2">
                                <span className="text-xs font-black text-gray-900 uppercase">Subtotal Sisa</span>
                                <span className="text-sm font-black text-gray-900">{formatCurrency(selectedInvoice.total - (selectedInvoice.amountPaid || 0) - (selectedInvoice.corporateCoverageAmount || 0))}</span>
                             </div>

                             { (selectedInvoice.registration?.coverageType === 'CORPORATE' || selectedInvoice.patient?.corporatePartnerId) && (
                                <div className="pt-4 space-y-3">
                                   <div className="flex justify-between items-center bg-blue-50 p-2 rounded">
                                      <label className="text-[10px] font-black text-blue-500 uppercase tracking-widest block">Split Billing Perusahaan</label>
                                      <button
                                         onClick={() => {
                                            const maxCorp = selectedInvoice.total - (selectedInvoice.amountPaid || 0) - paymentData.discount;
                                            setPaymentData({ ...paymentData, corporateCoverageAmount: maxCorp, amount: 0 });
                                            setReceivedAmount(0);
                                         }}
                                         className="text-[9px] font-black bg-blue-600 text-white px-3 py-1 rounded hover:bg-blue-700 uppercase"
                                      >
                                         Tanggung Full
                                      </button>
                                   </div>
                                   <div className="relative">
                                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xs font-black text-gray-400">Rp</span>
                                      <input 
                                         type="text" 
                                         value={paymentData.corporateCoverageAmount ? new Intl.NumberFormat('id-ID').format(paymentData.corporateCoverageAmount) : ''}
                                         onChange={(e) => {
                                            const val = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                                            const maxCorp = selectedInvoice.total - (selectedInvoice.amountPaid || 0) - paymentData.discount;
                                            const finalCorp = Math.min(val, maxCorp);
                                            const remaining = maxCorp - finalCorp;
                                            setPaymentData({ ...paymentData, corporateCoverageAmount: finalCorp, amount: remaining });
                                            setReceivedAmount(remaining);
                                         }}
                                         placeholder="0"
                                         className="w-full pl-10 pr-4 py-3 bg-white border border-blue-200 rounded-xl text-xs font-black focus:border-blue-500 outline-none transition-all"
                                         onFocus={(e) => e.target.select()}
                                      />
                                   </div>
                                </div>
                             )}

                             <div className="pt-4 space-y-4">
                               <div className="flex items-center justify-between">
                                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Tipe Diskon</label>
                                  <div className="flex bg-gray-100 p-1 rounded-xl">
                                     <button 
                                        type="button"
                                        onClick={() => {
                                           const remaining = selectedInvoice.total - (selectedInvoice.amountPaid || 0);
                                           setPaymentData({ ...paymentData, discountType: 'percent', discount: 0, discountInput: 0, amount: remaining });
                                           setReceivedAmount(remaining);
                                        }}
                                        className={`px-3 py-1.5 rounded-lg text-[9px] font-black transition-all ${paymentData.discountType === 'percent' ? 'bg-white text-primary shadow-sm' : 'text-gray-400'}`}
                                     >
                                        %
                                     </button>
                                     <button 
                                        type="button"
                                        onClick={() => {
                                           const remaining = selectedInvoice.total - (selectedInvoice.amountPaid || 0);
                                           setPaymentData({ ...paymentData, discountType: 'amount', discount: 0, discountInput: 0, amount: remaining });
                                           setReceivedAmount(remaining);
                                        }}
                                        className={`px-3 py-1.5 rounded-lg text-[9px] font-black transition-all ${paymentData.discountType === 'amount' ? 'bg-white text-primary shadow-sm' : 'text-gray-400'}`}
                                     >
                                        Rp
                                     </button>
                                  </div>
                               </div>

                               <div className="relative">
                                  <input 
                                     type="text" 
                                     value={paymentData.discountInput === '-' ? '-' : (paymentData.discountInput ? (paymentData.discountType === 'percent' ? paymentData.discountInput : new Intl.NumberFormat('id-ID').format(Number(paymentData.discountInput))) : '')}
                                     onChange={(e) => {
                                        let valStr = e.target.value;
                                        let val: any = 0;
                                        if (paymentData.discountType === 'percent') {
                                           valStr = valStr.replace(/[^\d.-]/g, '');
                                           val = parseFloat(valStr) || 0;
                                        } else {
                                           // Allow negative sign for Pembulatan
                                           if (valStr === '-') {
                                              val = '-';
                                           } else {
                                              valStr = valStr.replace(/[^\d.-]/g, '');
                                              val = parseInt(valStr.replace(/\./g, ''), 10) || 0;
                                           }
                                        }
                                        
                                        const baseRemaining = selectedInvoice.total - (selectedInvoice.amountPaid || 0) - (selectedInvoice.corporateCoverageAmount || 0);
                                        let discAmount = 0;
                                        if (paymentData.discountType === 'percent') {
                                           let numVal = typeof val === 'number' ? val : 0;
                                           numVal = Math.min(numVal, 100);
                                           if (typeof val === 'number') val = numVal;
                                           discAmount = (numVal / 100) * baseRemaining;
                                        } else {
                                           // We don't cap negative discount (rounding up)
                                           let numVal = typeof val === 'number' ? val : 0;
                                           if (numVal > 0) numVal = Math.min(numVal, baseRemaining);
                                           if (typeof val === 'number') val = numVal;
                                           discAmount = numVal;
                                        }
                                        const corpCov = paymentData.corporateCoverageAmount || 0;
                                        const finalAmount = Math.max(0, baseRemaining - discAmount - corpCov);
                                        setPaymentData({ ...paymentData, discountInput: val, discount: discAmount, amount: finalAmount });
                                        setReceivedAmount(finalAmount);
                                     }}
                                     placeholder={paymentData.discountType === 'percent' ? "0%" : "0 (Gunakan - untuk Pembulatan Naik)"}
                                     className="w-full px-4 py-3 bg-white border border-gray-100 rounded-xl text-xs font-black focus:border-primary outline-none transition-all"
                                     onFocus={(e) => e.target.select()}
                                  />
                               </div>

                               {paymentData.discount !== 0 && (
                                  <div className={`flex justify-between text-[10px] font-bold uppercase ${paymentData.discount > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
                                     <span>{paymentData.discount > 0 ? 'Potongan / Diskon' : 'Pembulatan Ke Atas'}</span>
                                     <span>{paymentData.discount > 0 ? '-' : '+'}{formatCurrency(Math.abs(paymentData.discount))}</span>
                                  </div>
                               )}
                            </div>

                             <div className="pt-4 border-t border-dashed border-gray-200">
                                <div className="flex flex-col gap-2">
                                   <label className="text-xs font-black text-gray-900 uppercase">Jumlah Yang Dibayar (Partial Payment)</label>
                                   <div className="relative">
                                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-black text-primary">Rp</span>
                                      <input 
                                         type="text" 
                                         value={paymentData.amount ? new Intl.NumberFormat('id-ID').format(paymentData.amount) : ''}
                                         onChange={(e) => {
                                            const val = parseInt(e.target.value.replace(/\D/g, ''), 10) || 0;
                                            const baseRemaining = selectedInvoice.total - (selectedInvoice.amountPaid || 0) - paymentData.discount - (paymentData.corporateCoverageAmount || 0);
                                            const finalAmount = Math.min(val, baseRemaining);
                                            setPaymentData({ ...paymentData, amount: finalAmount });
                                            setReceivedAmount(finalAmount);
                                         }}
                                         className="w-full pl-12 pr-4 py-3 bg-primary/5 border border-primary/20 rounded-xl text-xl font-black text-primary focus:border-primary outline-none transition-all"
                                         placeholder="0"
                                         onFocus={(e) => e.target.select()}
                                      />
                                   </div>
                                   <p className="text-[9px] font-bold text-gray-500 uppercase">Ubah nominal di atas jika pasien hanya membayar sebagian (dicicil)</p>
                                </div>
                             </div>
                        </div>
                     </div>
                  </div>

                  <div className="flex-1 p-8 lg:p-12 overflow-y-auto">
                     <div className="flex justify-between items-center mb-10">
                        <h2 className="text-2xl font-black uppercase tracking-tight">Proses Pembayaran</h2>
                        <button onClick={() => !processing && setShowPaymentModal(false)} className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors">
                           <FiX className="w-5 h-5 text-gray-400" />
                        </button>
                     </div>

                     <div className="space-y-8">
                        <div>
                           <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-4 block ml-1">Metode Pembayaran</label>
                           <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                              {[
                                 { id: 'cash', label: 'Tunai', icon: <FiDollarSign /> },
                                 { id: 'transfer', label: 'Transfer', icon: <FiRepeat /> },
                                 { id: 'card', label: 'Kartu', icon: <FiCreditCard /> },
                                 { id: 'insurance', label: 'Asuransi', icon: <FiShield /> },
                              ].map(m => (
                                 <button 
                                    key={m.id} 
                                    onClick={() => { setPaymentData({ ...paymentData, method: m.id, bankId: '', transactionRef: '', insuranceProvider: '', insuranceNo: '' }); if (m.id === 'cash' && cashBanks.length === 1) setPaymentData(prev => ({ ...prev, bankId: cashBanks[0].id })); }} 
                                    className={`flex flex-col items-center gap-2 py-5 rounded-[2rem] border-2 transition-all ${
                                       paymentData.method === m.id 
                                       ? 'bg-gray-900 border-gray-900 text-white shadow-xl shadow-gray-900/20 scale-[1.02]' 
                                       : 'bg-white border-gray-100 text-gray-400 hover:border-gray-200'
                                    }`}
                                 >
                                    <span className="text-lg">{m.icon}</span>
                                    <span className="text-[9px] font-black uppercase tracking-widest">{m.label}</span>
                                 </button>
                              ))}
                           </div>
                        </div>

                        <motion.div layout className="space-y-6">
                           {paymentData.method === 'cash' && (
                              <div className="space-y-6">
                                 <div className="bg-gray-50 p-8 rounded-[2.5rem] space-y-4">
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block text-center">Jumlah Uang Diterima</label>
                                    <div className="relative">
                                       <span className="absolute left-6 top-1/2 -translate-y-1/2 text-lg font-black text-gray-400">Rp</span>
                                       <input 
                                          type="text" 
                                          value={receivedAmount ? new Intl.NumberFormat('id-ID').format(receivedAmount) : ''} 
                                          onChange={(e) => setReceivedAmount(parseInt(e.target.value.replace(/\D/g, ''), 10) || 0)} 
                                          className="w-full pl-16 pr-6 py-6 bg-white border-none rounded-3xl font-black text-3xl text-gray-900 focus:ring-4 focus:ring-primary/10 transition-all text-center shadow-inner"
                                          placeholder="0"
                                          onFocus={(e) => e.target.select()}
                                          autoFocus
                                       />
                                    </div>
                                    
                                    {cashBanks.length > 0 && (
                                       <div className="pt-4 border-t border-dashed border-gray-200 mt-4">
                                          <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-4 ml-1 text-center">Setor ke Akun Kas/Petty Cash</label>
                                          <div className="grid grid-cols-1 gap-2">
                                             {cashBanks.map(bank => (
                                                <button 
                                                   key={bank.id}
                                                   onClick={() => setPaymentData({ ...paymentData, bankId: bank.id })}
                                                   className={`p-5 rounded-3xl border-2 text-left transition-all ${
                                                      paymentData.bankId === bank.id ? 'bg-emerald-50 border-emerald-200 shadow-lg shadow-emerald-100 scale-[1.01]' : 'bg-white border-gray-100 text-gray-400 hover:border-gray-200'
                                                   }`}
                                                >
                                                   <div className="flex justify-between items-center">
                                                      <div>
                                                         <div className="flex items-center gap-2">
                                                            <p className={`text-[10px] font-black uppercase tracking-widest ${paymentData.bankId === bank.id ? 'text-emerald-600' : 'text-gray-400'}`}>{bank.bankName}</p>
                                                            {bank.coa?.code && (
                                                              <span className="px-2 py-0.5 bg-gray-900 text-white text-[8px] font-black rounded uppercase">
                                                                 {bank.coa.code}
                                                              </span>
                                                            )}
                                                         </div>
                                                         <p className={`text-xs font-black mt-1 ${paymentData.bankId === bank.id ? 'text-emerald-900' : 'text-gray-500'}`}>a.n. {bank.accountHolder}</p>
                                                      </div>
                                                      {paymentData.bankId === bank.id && <FiCheckCircle className="w-6 h-6 text-emerald-500" />}
                                                   </div>
                                                </button>
                                             ))}
                                          </div>
                                       </div>
                                    )}

                                    <div className="flex flex-wrap justify-center gap-2 pt-2">
                                       {[50000, 100000, 150000, 200000].map(val => (
                                          <button key={val} onClick={() => setReceivedAmount(val)} className="px-4 py-2 bg-white border border-gray-200 rounded-full text-[10px] font-black text-gray-500 hover:border-primary hover:text-primary transition-all uppercase">{formatCurrency(val)}</button>
                                       ))}
                                       <button onClick={() => setReceivedAmount(paymentData.amount)} className="px-4 py-2 bg-primary/10 border border-primary/20 rounded-full text-[10px] font-black text-primary hover:bg-primary hover:text-white transition-all uppercase">Uang Pas</button>
                                    </div>
                                 </div>

                                 <div className={`p-8 rounded-[2.5rem] border-2 text-center transition-all ${
                                    receivedAmount - paymentData.amount >= 0 
                                    ? 'bg-emerald-50 border-emerald-100' 
                                    : 'bg-rose-50 border-rose-100'
                                 }`}>
                                    <p className={`text-[10px] font-black uppercase tracking-widest mb-1 ${
                                       receivedAmount - paymentData.amount >= 0 ? 'text-emerald-500' : 'text-rose-500'
                                    }`}>
                                       {receivedAmount - paymentData.amount >= 0 ? 'Kembalian' : 'Kurang'}
                                    </p>
                                    <p className={`text-4xl font-black ${
                                       receivedAmount - paymentData.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                    }`}>
                                       {formatCurrency(Math.abs(receivedAmount - paymentData.amount))}
                                    </p>
                                 </div>
                              </div>
                           )}

                           {paymentData.method === 'transfer' && (
                              <div className="space-y-5">
                                 <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2 ml-1">Pilih Bank Klinik</label>
                                    <div className="grid grid-cols-1 gap-2">
                                       {transferBanks.length > 0 ? transferBanks.map(bank => (
                                          <button 
                                             key={bank.id}
                                             onClick={() => setPaymentData({ ...paymentData, bankId: bank.id })}
                                             className={`p-5 rounded-3xl border-2 text-left transition-all ${
                                                paymentData.bankId === bank.id ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-gray-100 hover:border-gray-200'
                                             }`}
                                          >
                                             <div className="flex justify-between items-center">
                                                <div>
                                                   <div className="flex items-center gap-2">
                                                      <p className="text-[10px] font-black text-indigo-600 uppercase tracking-widest">{bank.bankName}</p>
                                                      {bank.coa?.code && (
                                                        <span className="px-2 py-0.5 bg-gray-900 text-white text-[8px] font-black rounded uppercase tracking-tighter">
                                                           Code: {bank.coa.code}
                                                        </span>
                                                      )}
                                                   </div>
                                                   <p className="text-sm font-black text-gray-900 mt-0.5">{bank.accountNumber}</p>
                                                   <p className="text-[9px] font-bold text-gray-400 uppercase mt-0.5">a.n. {bank.accountHolder}</p>
                                                </div>
                                                {paymentData.bankId === bank.id && <FiCheckCircle className="w-6 h-6 text-indigo-500" />}
                                             </div>
                                          </button>
                                       )) : (
                                          <div className="p-8 text-center bg-gray-50 rounded-3xl border border-dashed border-gray-200">
                                             <p className="text-[10px] font-black text-gray-400 uppercase">Belum ada bank terdaftar</p>
                                          </div>
                                       )}
                                    </div>
                                 </div>
                                 <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2 ml-1">Nomor Referensi Transfer</label>
                                    <input 
                                       type="text" 
                                       placeholder="Contoh: TRX-123456789"
                                       value={paymentData.transactionRef}
                                       onChange={(e) => setPaymentData({ ...paymentData, transactionRef: e.target.value })}
                                       className="w-full px-6 py-4 bg-gray-50 border-none rounded-2xl font-black text-gray-900 focus:ring-4 focus:ring-primary/10 transition-all uppercase placeholder:text-gray-300" 
                                    />
                                 </div>
                              </div>
                           )}

                           {paymentData.method === 'card' && (
                              <div className="space-y-5">
                                 <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2 ml-1">Nomor Referensi EDC</label>
                                    <input 
                                       type="text" 
                                       placeholder="Contoh: 987654"
                                       value={paymentData.transactionRef}
                                       onChange={(e) => setPaymentData({ ...paymentData, transactionRef: e.target.value })}
                                       className="w-full px-6 py-4 bg-gray-50 border-none rounded-2xl font-black text-gray-900 focus:ring-4 focus:ring-primary/10 transition-all uppercase placeholder:text-gray-300" 
                                    />
                                 </div>
                                 <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2 ml-1">Jenis Kartu</label>
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                       {['DEBIT', 'VISA', 'MASTERCARD', 'AMEX'].map(type => (
                                          <button 
                                             key={type} 
                                             onClick={() => setPaymentData({ ...paymentData, notes: type })} 
                                             className={`py-3 rounded-xl border-2 text-[9px] font-black transition-all ${
                                                paymentData.notes === type ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-100 text-gray-400 hover:border-gray-200'
                                             }`}
                                          >
                                             {type}
                                          </button>
                                       ))}
                                    </div>
                                 </div>
                              </div>
                           )}

                           {paymentData.method === 'insurance' && (
                              <div className="space-y-5">
                                 <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2 ml-1">Provider Asuransi</label>
                                    <select 
                                       value={paymentData.insuranceProvider}
                                       onChange={(e) => setPaymentData({ ...paymentData, insuranceProvider: e.target.value })}
                                       className="w-full px-6 py-4 bg-gray-50 border-none rounded-2xl font-black text-gray-900 focus:ring-4 focus:ring-primary/10 transition-all uppercase"
                                    >
                                       <option value="">Pilih Provider</option>
                                       <option value="BPJS">BPJS Kesehatan</option>
                                       <option value="PRUDENTIAL">Prudential</option>
                                       <option value="MANULIFE">Manulife</option>
                                       <option value="ALLIANZ">Allianz</option>
                                       <option value="LAINNYA">Lainnya</option>
                                    </select>
                                 </div>
                                 <div>
                                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2 ml-1">Nomor Kartu / Polis</label>
                                    <input 
                                       type="text" 
                                       placeholder="Contoh: 000123456789"
                                       value={paymentData.insuranceNo}
                                       onChange={(e) => setPaymentData({ ...paymentData, insuranceNo: e.target.value })}
                                       className="w-full px-6 py-4 bg-gray-50 border-none rounded-2xl font-black text-gray-900 focus:ring-4 focus:ring-primary/10 transition-all uppercase placeholder:text-gray-300" 
                                    />
                                 </div>
                              </div>
                           )}
                        </motion.div>

                        <div className="pt-8 border-t border-gray-100">
                           <button 
                               onClick={handleProcessPayment} 
                               disabled={processing || (paymentData.method === 'cash' && (receivedAmount < paymentData.amount || (cashBanks.length > 0 && !paymentData.bankId))) || (paymentData.method === 'transfer' && !paymentData.bankId)} 
                               className={`w-full py-6 rounded-[2.5rem] text-sm font-black uppercase tracking-[0.2em] shadow-2xl transition-all active:scale-95 flex items-center justify-center gap-3 ${
                                  processing || (paymentData.method === 'cash' && (receivedAmount < paymentData.amount || (cashBanks.length > 0 && !paymentData.bankId))) || (paymentData.method === 'transfer' && !paymentData.bankId)
                                  ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                                  : 'bg-primary text-white shadow-primary/30'
                               }`}
                           >
                              {processing ? (
                                 <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1 }} className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full" />
                              ) : (
                                 <>
                                    <FiCheckCircle className="w-5 h-5" />
                                    <span>Konfirmasi & Selesaikan</span>
                                 </>
                              )}
                           </button>
                           <p className="text-[9px] font-bold text-gray-400 text-center mt-4 uppercase tracking-widest italic">* Pastikan semua data sudah sesuai sebelum menekan tombol konfirmasi</p>
                        </div>
                     </div>
                  </div>
               </motion.div>
            </div>
         )}
      </AnimatePresence>

      <AnimatePresence>
        {showReceiptPreviewModal && receiptPreviewData && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowReceiptPreviewModal(false)}
              className="absolute inset-0 bg-slate-900/75 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden text-left flex flex-col max-h-[90vh]"
            >
              <div className="flex justify-between items-center px-6 py-4 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-black text-slate-900 tracking-tight">Preview Kwitansi Pembayaran</h3>
                  <p className="text-[11px] text-slate-500">Format Struk Thermal 80mm Standar RS</p>
                </div>
                <button
                  onClick={() => setShowReceiptPreviewModal(false)}
                  className="p-2 hover:bg-slate-100 rounded-xl text-slate-500 transition-colors"
                >
                  <FiX className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto flex-1 bg-slate-50/70">
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3.5">
                  <div className="text-center pb-3 border-b border-slate-900">
                    <p className="text-sm font-black uppercase text-slate-900 tracking-tight">{receiptPreviewData.clinicName}</p>
                    {receiptPreviewData.clinicAddress && receiptPreviewData.clinicAddress !== '-' && (
                      <p className="text-[11px] text-slate-500 mt-0.5">{receiptPreviewData.clinicAddress}</p>
                    )}
                    {receiptPreviewData.clinicPhone && receiptPreviewData.clinicPhone !== '-' && (
                      <p className="text-[11px] text-slate-500">Telp: {receiptPreviewData.clinicPhone}</p>
                    )}
                  </div>

                  <div className="text-center py-1 bg-slate-100 rounded-lg text-[10px] font-black uppercase tracking-widest text-slate-700">
                    Kwitansi Pembayaran
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-4"><span className="text-slate-500">No. Invoice</span><span className="font-mono font-bold text-slate-900">{receiptPreviewData.invoiceNo}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-slate-500">No. Kwitansi</span><span className="font-mono font-bold text-slate-900">{receiptPreviewData.paymentNo}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-slate-500">Tanggal</span><span className="font-semibold text-slate-800">{new Date(receiptPreviewData.paymentDate).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-slate-500">Pasien</span><span className="font-bold text-slate-900 text-right">{receiptPreviewData.patientName}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-slate-500">No. RM</span><span className="font-mono font-bold text-slate-700">{receiptPreviewData.medicalRecordNo}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-slate-500">Metode Bayar</span><span className="font-bold text-slate-800">{receiptPreviewData.paymentMethod}</span></div>
                    <div className="flex justify-between gap-4"><span className="text-slate-500">Kasir</span><span className="font-semibold text-slate-700">{receiptPreviewData.cashierName}</span></div>
                  </div>

                  <div className="border-t border-dashed border-slate-300 pt-3">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">Rincian Layanan</p>
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                      {receiptPreviewData.items.map((item, idx) => (
                        <div key={item.id || idx} className="flex justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 truncate">{item.description}</p>
                            <p className="text-[10px] text-slate-500">{item.quantity} × {formatCurrency(item.price)}</p>
                          </div>
                          <span className="font-bold text-slate-900 tabular-nums shrink-0">{formatCurrency(item.subtotal)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-dashed border-slate-300 pt-3 space-y-1.5 text-xs tabular-nums">
                    <div className="flex justify-between text-slate-600">
                      <span>Subtotal</span>
                      <span className="font-semibold">{formatCurrency(receiptPreviewData.subtotal)}</span>
                    </div>
                    {receiptPreviewData.discount > 0 && (
                      <div className="flex justify-between text-rose-600 font-bold">
                        <span>Diskon</span>
                        <span>- {formatCurrency(receiptPreviewData.discount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-black text-slate-900 pt-2 border-t border-slate-900">
                      <span>TOTAL TAGIHAN</span>
                      <span>{formatCurrency(receiptPreviewData.total)}</span>
                    </div>
                    {receiptPreviewData.corporateCoverageAmount > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>Tanggungan Perusahaan</span>
                        <span className="font-semibold">{formatCurrency(receiptPreviewData.corporateCoverageAmount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-900 font-bold">
                      <span>Dibayar ({receiptPreviewData.paymentMethod})</span>
                      <span>{formatCurrency(receiptPreviewData.amount)}</span>
                    </div>
                  </div>

                  <div className="text-center pt-5 pb-2">
                    <span
                      className={`relative inline-block px-5 py-1.5 border-[3px] border-double rounded-md font-black tracking-[0.2em] uppercase select-none -rotate-[11deg] opacity-90 ${
                        receiptPreviewData.status === 'paid'
                          ? 'border-emerald-600/85 text-emerald-700/85 shadow-[inset_0_0_0_1px_rgba(5,150,105,0.2)]'
                          : 'border-amber-600/85 text-amber-700/85 shadow-[inset_0_0_0_1px_rgba(217,119,6,0.2)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -inset-[2px] border border-dashed border-white/60 rounded rotate-[1.5deg]"
                      />
                      <span className="block text-base leading-none">
                        {receiptPreviewData.status === 'paid' ? 'LUNAS' : receiptPreviewData.status === 'partial' ? 'CICILAN' : receiptPreviewData.status.toUpperCase()}
                      </span>
                      <span className="block text-[8px] font-bold tracking-[0.18em] border-t border-current mt-1 pt-0.5 leading-none">
                        {new Date(receiptPreviewData.paymentDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-4 border-t border-slate-100 bg-white flex items-center gap-2.5">
                <button
                  onClick={() => setShowReceiptPreviewModal(false)}
                  className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
                >
                  Tutup
                </button>
                <button
                  onClick={handlePrintReceipt}
                  className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black tracking-wider uppercase shadow-sm transition-all flex items-center justify-center gap-2"
                >
                  <FiFileText className="w-4 h-4" />
                  Cetak Kwitansi
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
         {showDetailModal && selectedInvoice && (
            <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
               <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowDetailModal(false)} className="absolute inset-0 bg-gray-950/80 backdrop-blur-md" />
               <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }} className="relative w-full max-w-2xl bg-white rounded-[3rem] shadow-2xl overflow-hidden flex flex-col">
                  <div className="p-8 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                     <div className="flex items-center gap-4">
                        <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary"><FiFileText className="w-6 h-6" /></div>
                        <div>
                           <h3 className="text-xl font-black uppercase tracking-tight leading-none">Invoice Detail</h3>
                           <p className="text-[10px] font-bold text-gray-400 mt-1 uppercase tracking-widest">{selectedInvoice.invoiceNo}</p>
                        </div>
                     </div>
                     <button onClick={() => setShowDetailModal(false)} className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors"><FiX className="w-5 h-5 text-gray-400" /></button>
                  </div>
                  
                  <div className="p-8 overflow-y-auto max-h-[60vh] space-y-8">
                     <div className="grid grid-cols-2 gap-8">
                        <div>
                           <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Informasi Pasien</p>
                           <p className="text-sm font-black text-gray-900 uppercase">{selectedInvoice.patient.name}</p>
                           <p className="text-[11px] font-bold text-gray-400 mt-0.5 font-mono uppercase">{selectedInvoice.patient.medicalRecordNo}</p>
                           <p className="text-[11px] font-bold text-gray-500 mt-1">{selectedInvoice.patient.phone}</p>
                        </div>
                        <div className="text-right">
                           <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Status Pembayaran</p>
                           {getStatusBadge(selectedInvoice.status)}
                           <p className="text-[11px] font-bold text-gray-400 mt-2">Tanggal: {new Date(selectedInvoice.invoiceDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
                        </div>
                     </div>

                     <div className="space-y-4">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest border-b border-gray-50 pb-2">Item Tagihan</p>
                        <div className="space-y-3">
                           {selectedInvoice.items.map((item, idx) => (
                              <div key={idx} className="flex justify-between items-center p-4 bg-gray-50 rounded-2xl border border-gray-100">
                                 <div>
                                    <p className="text-xs font-black text-gray-800 uppercase">{item.description}</p>
                                    <p className="text-[10px] font-bold text-gray-400 uppercase">{item.quantity} x {formatCurrency(item.price)}</p>
                                 </div>
                                 <p className="text-sm font-black text-gray-900">{formatCurrency(item.subtotal)}</p>
                              </div>
                           ))}
                        </div>
                     </div>

                     {selectedInvoice.payments && selectedInvoice.payments.length > 0 && (
                        <div className="space-y-4">
                           <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest border-b border-gray-50 pb-2">Riwayat Pembayaran</p>
                           <div className="space-y-2">
                              {selectedInvoice.payments.map((p, idx) => (
                                 <div key={idx} className="flex justify-between items-center text-[10px] px-2">
                                    <div className="flex items-center gap-3">
                                       <FiCheckCircle className="text-emerald-500" />
                                       <span className="font-bold text-gray-600">{new Date(p.paymentDate).toLocaleString('id-ID')}</span>
                                       <span className="px-2 py-0.5 bg-gray-100 text-gray-500 rounded font-black uppercase text-[8px]">{p.paymentMethod}</span>
                                    </div>
                                    <span className="font-black text-emerald-600">{formatCurrency(p.amount)}</span>
                                 </div>
                              ))}
                           </div>
                        </div>
                     )}
                  </div>

                  <div className="px-8 py-6 bg-gray-50 border-t border-gray-100">
                     <div className="space-y-2 max-w-xs ml-auto">
                        <div className="flex justify-between text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                           <span>Subtotal</span>
                           <span>{formatCurrency(selectedInvoice.subtotal)}</span>
                        </div>
                        {selectedInvoice.discount > 0 && (
                           <div className="flex justify-between text-[10px] font-black text-rose-500 uppercase tracking-widest">
                              <span>Diskon</span>
                              <span>-{formatCurrency(selectedInvoice.discount)}</span>
                           </div>
                        )}
                        <div className="flex justify-between text-xs font-black text-gray-900 uppercase tracking-widest pt-2 border-t border-gray-200">
                           <span>Total Akhir</span>
                           <span>{formatCurrency(selectedInvoice.total)}</span>
                        </div>
                        {selectedInvoice.amountPaid > 0 && (
                           <div className="flex justify-between text-[10px] font-black text-emerald-600 uppercase tracking-widest pt-1">
                              <span>Telah Dibayar</span>
                              <span>{formatCurrency(selectedInvoice.amountPaid)}</span>
                           </div>
                        )}
                     </div>
                  </div>

                  <div className="p-8 bg-gray-900 text-white flex justify-between items-center">
                     <div>
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Sisa Tagihan (AR)</p>
                        <p className="text-2xl font-black">{formatCurrency(Math.max(0, selectedInvoice.total - (selectedInvoice.amountPaid || 0)))}</p>
                     </div>
                     <div className="text-right">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Total Tagihan</p>
                        <p className="text-lg font-bold text-gray-300">{formatCurrency(selectedInvoice.total)}</p>
                     </div>
                  </div>
               </motion.div>
            </div>
         )}
      </AnimatePresence>

      <AnimatePresence>
         {showPostConfirmModal && invoiceToPost && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
               <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowPostConfirmModal(false)} className="absolute inset-0 bg-gray-950/80 backdrop-blur-md" />
               <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }} className="relative w-full max-w-md bg-white rounded-[3rem] shadow-2xl p-10 text-center">
                  <div className="w-20 h-20 bg-emerald-50 text-emerald-600 rounded-[2rem] flex items-center justify-center mx-auto mb-6">
                     <FiShare2 className="w-10 h-10" />
                  </div>
                  <h3 className="text-2xl font-black uppercase tracking-tight text-gray-900 mb-2">Posting ke Jurnal?</h3>
                  <p className="text-xs font-bold text-gray-400 uppercase tracking-widest leading-relaxed mb-8 px-4">
                     Invoice <span className="text-gray-900">{invoiceToPost.invoiceNo}</span> akan diposting ke Buku Besar. Tindakan ini tidak dapat dibatalkan.
                  </p>
                  <div className="grid grid-cols-2 gap-4">
                     <button onClick={() => setShowPostConfirmModal(false)} className="py-4 rounded-2xl text-[10px] font-black uppercase tracking-widest text-gray-400 hover:bg-gray-50 transition-all">Batal</button>
                     <button 
                        onClick={() => handlePostToGL(invoiceToPost.id)} 
                        disabled={processing}
                        className="py-4 bg-emerald-600 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-emerald-200 active:scale-95 transition-all flex items-center justify-center gap-2"
                     >
                        {processing ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <><FiCheckCircle className="w-4 h-4" /> <span>Ya, Posting</span></>}
                     </button>
                  </div>
               </motion.div>
            </div>
         )}
      </AnimatePresence>

      <style jsx global>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        
        .tooltip { position: relative; }
        .tooltip::after {
          content: attr(data-tip);
          position: absolute;
          bottom: 125%;
          left: 50%;
          transform: translateX(-50%) scale(0.9);
          padding: 6px 12px;
          background: rgba(15, 23, 42, 0.9);
          color: white;
          font-size: 9px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.1em;
          border-radius: 8px;
          white-space: nowrap;
          opacity: 0;
          pointer-events: none;
          transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
          box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
          z-index: 200;
        }
        .tooltip:hover::after {
          opacity: 1;
          transform: translateX(-50%) scale(1);
        }
      `}</style>
    </div>
  )
}
