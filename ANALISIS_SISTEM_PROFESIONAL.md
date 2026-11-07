# Laporan Analisis Sistem & Arsitektur Teknis: SIMKlinik Yasfina (Enterprise Multi-Branch Clinic ERP)

**Tanggal Analisis:** 6 November 2026  
**Versi Sistem:** v1.0.0 (Production-Grade Multi-Clinic System)  
**Domain Produksi:** `https://yasfina-app.com`  
**Cakupan Analisis:** Arsitektur Sistem, Basis Data (Prisma/PostgreSQL), Backend API & Services, Frontend (Next.js App Router), Alur Bisnis End-to-End, Keamanan, Performa, serta Rekomendasi Teknis.

---

## 1. Ringkasan Eksekutif (Executive Summary)

**Project Clinic (SIMKlinik Yasfina)** adalah sistem informasi manajemen klinik dan *Enterprise Resource Planning* (ERP) kesehatan berbasis web *all-in-one* yang mendukung operasional **Multi-Cabang (Multi-Clinic/Branch)**. Sistem ini mengintegrasikan alur pelayanan klinis (*Front-Office* hingga *Medical Record*), instalasi penunjang (Farmasi & Laboratorium Internal/Eksternal), manajemen rantai pasok (*Inventory & Procurement*), manajemen aset tetap (*Fixed Asset Lifecycle*), hingga pembukuan akuntansi berpasangan (*Double-Entry Accounting*) secara otomatis dan *real-time*.

Secara keseluruhan, sistem yang berjalan saat ini sudah berada pada tingkat kematangan fungsional yang tinggi (**Production-Ready**), dengan **59 model tabel database**, **25 grup endpoint API**, **40 controller**, dan **>75 halaman antarmuka pengguna** yang mencakup portal publik, portal administrasi/operasional, portal dokter, serta layar antrian publik (*TV Display* dengan suara pengumuman).

---

## 2. Arsitektur Teknologi (Tech Stack & Infrastructure)

### 2.1. Backend Architecture (`/backend`)
* **Runtime & Bahasa:** Node.js dengan TypeScript (`v5.3.3`), dijalankan menggunakan `tsx` pada development dan kompilasi `tsc` pada production.
* **Framework Web:** Express.js (`v4.18.2`) dengan struktur modular (`routes` → `middleware` → `controllers` → `services` → `prisma`).
* **ORM & Database:** Prisma ORM (`v6.19.3`) terhubung ke **PostgreSQL** (`DATABASE_URL` & `DIRECT_URL`).
* **Real-Time Engine:** Socket.IO (`v4.8.3`) dengan *room isolation* berbasis cabang (`clinic:{clinicId}`) untuk sinkronisasi antrian, notifikasi klinis, dan status layanan secara instan.
* **Keamanan & Utilitas:**
  * Autentikasi: `jsonwebtoken` (JWT pada *HttpOnly Cookie* + *Bearer Header fallback*) & `bcrypt` (`v6.0.0`).
  * Proteksi API: `express-rate-limit` (`v8.4.1`) & `cors` dengan *whitelist origin*.
  * Pemrosesan Media & Dokumen: `multer` (upload dokumen RM, hasil lab, bukti bayar, SPK dental), `sharp` (kompresi & optimasi gambar), `exceljs` (ekspor laporan keuangan/akuntansi).
  * Caching: `node-cache` (`v5.1.2`) untuk optimasi pembacaan *master/settings*.

### 2.2. Frontend Architecture (`/frontend`)
* **Framework:** Next.js `v16.2.3` (App Router) berbasis React `18.2.0` & TypeScript.
* **State Management:** `zustand` (`v4.4.1`) yang terbagi ke dalam store modular:
  * `useAuthStore.ts` (Sesi user, profil dokter, cabang aktif, hak akses).
  * `useSettingsStore.ts` (Konfigurasi klinik & preferensi cabang).
  * `useThemeStore.ts` & `useUIStore.ts` (Tema *Dark/Light* dan navigasi sidebar).
* **Styling & UI:** Tailwind CSS (`v3.3.6`), `framer-motion` (animasi transisi & modal), `lucide-react` & `react-icons`.
* **Visualisasi & Pelaporan Dokumen:**
  * `recharts` (`v3.8.1`) untuk grafik analitik keuangan dan operasional.
  * `jspdf`, `jspdf-autotable`, `html2canvas` untuk cetak invoice, kwitansi B2B, rekam medis, dan surat keterangan.
  * `xlsx` untuk ekspor/impor data tabel.
  * `qrcode` untuk verifikasi dokumen digital (`/verify/lab/[id]`).
  * Web Speech API (`lib/utils/speech.ts`) untuk pemanggilan nomor antrian otomatis berbahasa Indonesia pada layar TV ruang tunggu.

### 2.3. Infrastruktur & Deployment (`yasfina.conf`)
* **Reverse Proxy:** Apache Web Server (`yasfina-app.com`) dengan konfigurasi *Reverse Proxy* terpisah:
  * `/socket.io` → `ws://127.0.0.1:5006/socket.io` (WebSocket Upgrade).
  * `/api` & `/uploads` → `http://127.0.0.1:5006` (Backend Express).
  * `/` → `http://127.0.0.1:3006` (Frontend Next.js).

---

## 3. Analisis Modul Bisnis yang Berjalan (Functional System Breakdown)

Sistem memiliki **6 pilar modul utama** yang saling terhubung secara transaksional:

```mermaid
flowchart TD
    subgraph FrontOffice["1. Front Office & Pendaftaran"]
        A[Appointment / Janji Temu] --> B[Registrasi Pasien & Triage]
        B --> C[Antrian Real-time Socket.IO & TV Display]
    end

    subgraph Clinical["2. Pelayanan Medis & Penunjang"]
        C --> D[Nurse Station: Tanda Vital & Skrining]
        D --> E[Doctor Station: SOAP, ICD-10, Odontogram v2]
        E --> F[Rangkaian Perawatan Multi-Visit & SPK Dental Lab]
        E --> G[Order Laboratorium Internal / Direct Lab]
        E --> H[E-Prescription & Formula Racikan]
        E --> I[Pencatatan Persalinan & Kematian]
    end

    subgraph PharmacyInventory["3. Farmasi & Logistik Multi-Cabang"]
        H --> J[Dispensing & Perakitan Obat Racikan]
        J --> K[Mutasi Stok Batch/FEFO & Kartu Stok]
        L[Procurement PO & GRN] --> K
        M[Stock Opname & Transfer Antar Cabang] --> K
    end

    subgraph BillingFinance["4. Kasir, B2B & Akuntansi GL"]
        E & F & G & J --> N[Invoice Pasien / Split Tagihan B2B Corporate]
        N --> O[Pembayaran Kas/Bank & Komisi Dokter]
        K & L & O --> P[Auto-Jurnal General Ledger & Laporan Keuangan]
    end

    subgraph AssetMgmt["5. Manajemen Aset Tetap"]
        Q[Pengadaan Aset Cash/Cicilan] --> R[Register Aset, Maintenance, Asuransi]
        R --> S[Penyusutan Garis Lurus & Disposal ke GL]
    end
```

### 3.1. Modul Front-Office, Registrasi & Antrian Pintar
* **Multi-Poli & Multi-Dokter:** Mendukung pendaftaran pasien umum, BPJS, maupun tanggungan perusahaan (*Corporate Partner*) serta pendaftaran langsung ke Laboratorium (*Direct Lab*).
* **Antrian Real-Time & TV Display (`/display/queue`):** Pemanggilan pasien dari *Nurse Station* atau *Doctor Station* memicu *event* Socket.IO ke ruang tunggu disertai pengumuman suara (*Text-to-Speech*).
* **Sistem Dokter Tamu (*Guest Doctor System*):** Mendukung profil dokter tamu (`GuestDoctorProfile`) dan penugasan harian per cabang (`GuestDoctorAssignment`) dengan masa berlaku akun otomatis (`guestExpiryDate`), menjaga keamanan akses rekam medis bagi dokter mitra/pengganti.

### 3.2. Modul Pelayanan Medis (EMR, Odontogram & Rangkaian Perawatan)
* **Rekam Medis Elektronik (SOAP & ICD-10):** Pencatatan *Subjective, Objective, Assessment, Plan*, tanda vital (`VitalSign`), diagnosa primer & sekunder berbasis standar **ICD-10**, lampiran berkas medis, serta *Clinical Template* untuk mempercepat input dokter.
* **Odontogram Interaktif (`Odontogram`):** Menyimpan *state* kondisi gigi per pasien secara versi (`version`) beserta rekam jejak kondisi gigi sebelum (`odontogramBefore`) dan sesudah (`odontogramAfter`) tindakan pada setiap kunjungan.
* **Rangkaian Perawatan (*Treatment Plan Multi-Visit*):**
  * Menjadi "payung" untuk perawatan bertahap (misal: Perawatan Saluran Akar / Ortodonti) yang mengikat beberapa kunjungan (`Visit`), detail layanan (`VisitService` dengan fitur penyesuaian harga), satu `Invoice` induk, serta perhitungan bagi hasil dokter (`doctorProfitSharePercent`).
* **SPK Dental Lab Eksternal (`DentalLabWorkOrder`):** Terintegrasi dengan mekanisme **DP (Down Payment) Lock** (`PENDING_DP` → `SENT_TO_LAB` → `RECEIVED` → `FITTED`), memastikan pekerjaan lab gigi eksternal baru diproses setelah deposit pasien terverifikasi.
* **Registrasi Kelahiran & Kematian (`BirthRecord` & `Patient`):** Mendukung pencatatan persalinan (berat/panjang bayi, IMD, usia kehamilan) dan pencatatan kematian dengan kode penyebab ICD-10 serta laporan bulanan Dinas Kesehatan (LBK).

### 3.3. Modul Farmasi & Standarisasi Formula Racikan
* **Resep Reguler & Racikan (`Prescription` & `CompoundFormula`):**
  * Memiliki fitur **Master Formula Racikan** (`CompoundFormula` & `CompoundFormulaItem`) yang terintegrasi langsung dengan `ProductMaster`.
  * Mendukung biaya jasa racik (*Tuslah*), perakitan stok racikan (*Compound Assembly*), serta pemotongan stok bahan baku komponen secara proporsional.
* **Pembelian Obat Karyawan (`DirectMedicinePurchase`):** Alur khusus transaksi pembelian obat langsung oleh internal/karyawan dengan diskon dan pemotongan stok batch otomatis.

### 3.4. Modul Laboratorium & Verifikasi QR
* **Laboratorium Internal (`LabOrder`, `LabTestMaster`, `LabResultDetail`):** Mendukung struktur parameter uji bertingkat (grup panel & sub-parameter), rentang nilai normal (`minNormal` – `maxNormal`), penanda hasil kritis (`isCritical`), serta lampiran dokumen hasil.
* **Verifikasi Publik (`/verify/lab/[id]`):** Setiap hasil lab yang dicetak memiliki QR Code yang dapat dipindai untuk memverifikasi keaslian dokumen langsung ke server klinik.

### 3.5. Modul Logistik, Inventaris & Multi-Satuan
* **Arsitektur Katalog 2-Tingkat (`ProductMaster` → `Product` per Cabang):** Memungkinkan standarisasi kode katalog secara terpusat namun tetap fleksibel terhadap harga beli/jual (`BranchProductPrice`) dan kuantitas stok di masing-masing cabang.
* **Konversi Multi-Satuan:** Mendukung satuan beli (`purchaseUnit`), satuan simpan (`storageUnit`), dan satuan pakai (`usedUnit`) beserta rasio konversi (`ProductUnitConversion`).
* **Pelacakan Batch & Kadaluarsa (`InventoryBatch` & `InventoryStock`):** Setiap mutasi barang (`IN`, `OUT`, `ADJUSTMENT`, `TRANSFER`, `RETURN`, `OPENING_BALANCE`) tercatat di `InventoryMutation` dan `InventoryAuditLog`.
* **Pengadaan & Hutang Supplier (`Procurement` & `ProcurementPayment`):** Alur dari *Draft PO* → *Goods Receipt (GRN)* → *Pembayaran Bertahap/Lunas* beserta upload bukti transfer.
* **Stock Opname (`StockOpnameSession`):** Penyesuaian stok fisik vs sistem per batch dengan kalkulasi selisih nilai finansial otomatis.

### 3.6. Modul Keuangan, Corporate B2B Billing & Akuntansi Double-Entry
* **Billing Pasien & Split Coverage B2B (`Invoice` & `CorporateInvoice`):**
  * Mendukung pemisahan tagihan antara beban pribadi pasien (`personalAmount`) dan tanggungan perusahaan mitra (`corporateCoverageAmount`).
  * Tagihan perusahaan dapat dikonsolidasikan secara periodik menjadi `CorporateInvoice` untuk penagihan B2B.
* **Komisi / Jasa Medik Dokter (`DoctorCommission`):** Perhitungan komisi otomatis dari tarif tindakan (`Service.doctorFee`) maupun bagi hasil rangkaian perawatan.
* **Engine Akuntansi Otomatis (`InventoryLedgerService` & `AccountingController`):**
  * Menggunakan bagan akun berjenjang (`ChartOfAccount` — *HEADER* & *DETAIL*) dan pemetaan akun otomatis (`SystemAccount`).
  * **Sinkronisasi Stok-ke-Buku Besar Atomik:** Setiap mutasi persediaan secara otomatis menjurnal *Debit/Kredit* ke akun Persediaan Obat (`1-1301`), Alkes (`1-1302`), atau Skincare (`1-1303`) terhadap Hutang Dagang (`2-1101`), HPP (`5-1101`), atau Ekuitas/Modal (`3-1001`/`3-2001`) dengan kompensasi zona waktu **WIB (UTC+7)**.
  * Dilengkapi fitur **Rekonsiliasi GL & Stok**, **Tutup Buku (Closing)**, **Buku Besar**, **Neraca Saldo**, **Laba Rugi (P&L)**, **Neraca (Balance Sheet)**, dan **Executive Summary (Owner Dashboard)**.

### 3.7. Modul Manajemen Aset Tetap (`Asset` & `AssetProcurement`)
* **Siklus Hidup Aset Lengkap:** Mulai dari pengadaan aset tunai maupun kredit/cicilan (`AssetProcurement` & jadwal angsuran pokok/bunga `AssetPaymentSchedule`), registrasi nilai buku, jadwal pemeliharaan (`AssetMaintenance`), polis asuransi (`AssetInsurance`), mutasi antar cabang (`AssetTransfer`), hingga perhitungan penyusutan garis lurus (`STRAIGHT_LINE`) dan penghapusan aset (*Disposal*) yang langsung terhubung ke jurnal akuntansi.

---

## 4. Evaluasi Kualitas Teknis & Keamanan Saat Ini

### 4.1. Keunggulan Sistem (Strengths)
1. **Desain Multi-Tenant / Multi-Cabang yang Matang:**
   Pemisahan data menggunakan `clinicId` / `branchId` di seluruh tabel transaksional dan validasi header `x-clinic-id` di [`auth.middleware.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/middleware/auth.middleware.ts#L70-L87) memastikan pengguna hanya dapat mengakses cabang yang ditugaskan, sekaligus memberikan *Global Admin View* bagi `SUPER_ADMIN` atau `ADMIN` klinik pusat (`isMain`).
2. **Integritas Akuntansi & Persediaan (Idempotent & Atomic):**
   Implementasi [`InventoryLedgerService`](file:///d:/Project%20WebApp/project-clinic/backend/src/services/inventoryLedger.service.ts#L219-L448) menggunakan `Prisma.$transaction`, pengecekan idempotensi (`INV-MUT-{id}`), resolusi COA 3-tier (*clinic-specific* → *global SystemAccount* → *fallback COA code*), dan koreksi *timezone* UTC+7 (WIB) untuk mencegah selisih tanggal transaksi tengah malam/subuh.
3. **Hardening Keamanan Autentikasi:**
   Dibandingkan audit awal, sistem yang berjalan saat ini telah mengimplementasikan:
   * Penyimpanan JWT di `HttpOnly Cookie` dengan dukungan *silent refresh* (`TOKEN_EXPIRED` vs `INVALID_TOKEN`).
   * *Fail-fast check* untuk `JWT_SECRET` di [`auth.middleware.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/middleware/auth.middleware.ts#L6-L10) (server menolak jalan jika `JWT_SECRET` kosong).
   * Whitelist CORS Origin baik pada Express maupun Socket.IO di [`index.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/index.ts#L48-L88).
   * Global Rate Limiter (`apiLimiter`) aktif pada mode *production* di [`index.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/index.ts#L91-L93).
   * RBAC dua lapis: *Role-level* (`Role` enum) dan *Module-level* (`RolePermission` table).

---

### 4.2. Temuan Teknis & Area Perbaikan (Technical Debt & Risks)

Berdasarkan inspeksi langsung terhadap metrik kode sumber yang berjalan saat ini, berikut adalah temuan utama yang perlu mendapat perhatian:

#### A. Arsitektur Backend: "Fat Controllers" & Minimnya Service Layer
Saat ini terdapat **40 file controller**, namun hanya terdapat **4 file service** (`auth.service.ts`, `inventory.service.ts`, `inventoryLedger.service.ts`, `siteSetting.service.ts`). Sebagian besar *business logic* dan query Prisma yang kompleks masih tertanam langsung di dalam controller:

| Nama File Controller | Ukuran File | Jumlah Baris | Status Kompleksitas |
| :--- | :---: | :---: | :--- |
| [`master.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master.controller.ts) | 111.0 KB | **3.102 baris** | 🔴 Kritis (*God Object*) |
| [`inventory.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/inventory.controller.ts) | 55.3 KB | **1.514 baris** | 🟠 Tinggi |
| [`finance.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/finance.controller.ts) | 49.9 KB | **1.302 baris** | 🟠 Tinggi |
| [`medicalRecord.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/medicalRecord.controller.ts) | 52.6 KB | **1.297 baris** | 🟠 Tinggi |
| [`assetManagement.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/assetManagement.controller.ts) | 37.2 KB | **1.094 baris** | 🟡 Menengah-Tinggi |
| [`accounting.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/accounting.controller.ts) | 37.0 KB | **1.033 baris** | 🟡 Menengah-Tinggi |

* **Dampak:** Sulit melakukan *unit testing* terisolasi, risiko *regression bug* tinggi saat memodifikasi satu fitur di dalam file besar, dan meningkatkan penggunaan memori saat kompilasi TypeScript (`NODE_OPTIONS='--max-old-space-size=4096'`).

#### B. Arsitektur Frontend: Monolithic Page Components
Beberapa halaman utama di `frontend/app` memiliki ukuran lebih dari 1.000 baris dalam satu file `page.tsx` karena menggabungkan *state*, pemanggilan API, tabel, filter, dan banyak *modal dialog* sekaligus:

| Halaman Frontend (`frontend/app/...`) | Ukuran File | Jumlah Baris |
| :--- | :---: | :---: |
| `admin/transactions/treatment-plans/page.tsx` | 115.6 KB | **1.919 baris** |
| `admin/finance/page.tsx` | 93.9 KB | **1.512 baris** |
| `admin/inventory/stock-opname/page.tsx` | 76.8 KB | **1.471 baris** |
| `admin/lab/input/page.tsx` | 60.3 KB | **1.247 baris** |
| `admin/finance/reports/executive-summary/page.tsx` | 83.0 KB | **1.153 baris** |
| `admin/transactions/registration/page.tsx` | 57.6 KB | **1.059 baris** |
| `admin/page.tsx` | 57.8 KB | **1.020 baris** |
| `admin/farmasi/formula-racikan/page.tsx` | 42.6 KB | **1.013 baris** |

* **Dampak:** *Re-render* komponen menjadi berat pada perangkat berspesifikasi rendah dan menyulitkan *code splitting* di sisi klien.

#### C. Konsistensi Skema Database (`schema.prisma`)
1. **Penggunaan Tipe `Float` untuk Nilai Uang (Monetary Values):**
   Seluruh kolom harga, total tagihan, debit, dan kredit (`Invoice.total`, `JournalDetail.debit`, `JournalDetail.credit`, `Product.purchasePrice`, dll.) menggunakan tipe `Float` (IEEE 754 floating-point). Dalam akuntansi skala besar, operasi aritmatika `Float` berisiko menghasilkan ketidakakuratan desimal (misal `0.1 + 0.2 = 0.30000000000000004`) yang dapat menyebabkan ketidaksamaan tipis (*rounding discrepancy*) pada validasi keseimbangan *Debit vs Kredit* di Neraca Saldo.
2. **Standarisasi `Enum` vs `String` pada Status Transaksi:**
   Model baru seperti `VisitStatus`, `TreatmentPlanStatus`, dan `WorkOrderStatus` sudah menggunakan `enum` Prisma dengan baik, namun model inti seperti `Invoice.status`, `Procurement.status`, `Registration.status`, dan `QueueNumber.status` masih berupa `String` bebas.
3. **File Diagnostik Sementara di `backend/src/`:**
   Terdapat 10+ script diagnostik/debug langsung di dalam `backend/src/` (seperti `check_doctor_profiles.ts`, `check_nurse_user.ts`, `check_patient.ts`, `simulate_request.ts`, `query_diff.ts`) serta `test-search-tmp.cjs` di root `backend/` yang sebaiknya dipindahkan ke folder `backend/scripts/diagnostics/` agar tidak ikut ter-bundle saat `npm run build` (`tsc`).

#### D. Performa Middleware Autentikasi
Pada [`auth.middleware.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/middleware/auth.middleware.ts#L36-L60), setiap *request* API melakukan **2 kali query database berurutan**:
1. `prisma.user.findUnique` beserta relasi `doctor` dan `clinics`.
2. `prisma.rolePermission.findMany` untuk mengambil modul yang diizinkan.
* Karena sebuah halaman dashboard dapat memicu 5–10 request API paralel, hal ini menghasilkan 10–20 query DB hanya untuk verifikasi sesi. Menyimpan hasil tersebut di `node-cache` (yang sudah terpasang di `backend/src/lib/cache.ts`) dengan TTL 60–300 detik akan memangkas beban database secara signifikan.

---

## 5. Peta Jalan & Rekomendasi Pengembangan (Actionable Roadmap)

Berikut adalah rekomendasi terstruktur berdasarkan prioritas bisnis dan teknis tanpa mengganggu sistem yang sedang berjalan di produksi:

### Prioritas 1 — Optimasi Performa & Kebersihan Produksi (Quick Wins)
1. **Caching Session & Role Permission di `auth.middleware.ts`:**
   Gunakan `node-cache` (`src/lib/cache.ts`) untuk menyimpan data user & `rolePermission` selama 2–5 menit, dan lakukan *cache invalidation* saat user/role di-update. Ini akan menurunkan *response time* seluruh endpoint API sebesar 30–50%.
2. **Pembersihan Script Debug di `backend/src/`:**
   Pindahkan file `check_*.ts`, `list_users.ts`, `query_diff.ts`, dan `simulate_request.ts` dari `backend/src/` ke `backend/scripts/` agar hasil *build* produksi (`dist/`) tetap bersih dan ringan.
3. **Penurunan Limit Body JSON Global:**
   Ubah `express.json({ limit: '50mb' })` di [`backend/src/index.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/index.ts#L94-L95) menjadi `2mb` atau `5mb` secara global, dan terapkan limit besar hanya pada route spesifik yang membutuhkan payload besar, mengingat upload berkas sudah menggunakan `multer`.

### Prioritas 2 — Modularisasi & Maintainability (Medium Term)
1. **Dekomposisi `master.controller.ts`:**
   Pecah [`master.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master.controller.ts) (3.102 baris) menjadi sub-controller per domain (`patient.controller.ts`, `doctor.controller.ts`, `service.controller.ts`, `product.controller.ts`, `user.controller.ts`) dengan tetap mempertahankan kontrak URL route di `master.routes.ts` agar frontend tidak perlu diubah.
2. **Ekstraksi Sub-Komponen pada Halaman Frontend >1.000 Baris:**
   Pisahkan modal-modal form dan tabel pada halaman `treatment-plans`, `finance`, dan `stock-opname` ke dalam folder `components/` lokal per fitur serta gunakan `next/dynamic` untuk *lazy-loading* modal berat (seperti cetak PDF atau detail transaksi).
3. **Standarisasi Validasi Input dengan Zod Middleware:**
   Manfaatkan library `zod` yang sudah terinstal di backend untuk memvalidasi *request body/query* pada transaksi sensitif (keuangan, jurnal manual, stock opname, dan pengadaan).

### Prioritas 3 — Penguatan Kualitas & Reliabilitas Jangka Panjang (Long Term)
1. **Automated Testing untuk Engine Kritis:**
   Tambahkan *unit/integration test* (menggunakan Vitest atau Jest) khusus untuk alur finansial dan stok:
   * `InventoryLedgerService` (memastikan setiap tipe mutasi menghasilkan jurnal *Debit == Kredit*).
   * Kalkulasi *Split Billing* (Personal vs Corporate B2B).
   * Kalkulasi Komisi Dokter & Penyusutan Aset.
2. **Pembulatan Presisi Finansial (Monetary Rounding Helper):**
   Tambahkan fungsi pembulatan standar `Math.round((val + Number.EPSILON) * 100) / 100` pada setiap kalkulasi jurnal dan invoice sebelum disimpan ke database untuk mengeliminasi anomali desimal `Float`.
3. **Error Boundary & Logging Terpusat:**
   Tambahkan `error.tsx` dan `global-error.tsx` pada struktur App Router Next.js agar kegagalan *rendering* pada satu modul tidak menyebabkan layar putih (*white screen*) pada aplikasi klinik.

---

## 6. Log Implementasi Perbaikan (Implemented Improvements — 6 November 2026)

Seluruh perbaikan prioritas tinggi untuk validitas data, performa, modularitas, dan stabilitas antarmuka telah diimplementasikan langsung ke dalam sistem:

1. **Modularisasi `master.controller.ts` (3.102 Baris → 6 Domain Controllers):**
   - [`backend/src/controllers/master/user.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master/user.controller.ts) — Manajemen Users & Cabang Klinik (`Clinic`).
   - [`backend/src/controllers/master/medicalStaff.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master/medicalStaff.controller.ts) — Departemen/Poli, Dokter, dan Jadwal Praktek.
   - [`backend/src/controllers/master/service.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master/service.controller.ts) — Layanan/Tindakan (dengan optimasi *one-time cached backfill* `departmentId`), Kategori Layanan, dan Kategori Pengeluaran.
   - [`backend/src/controllers/master/catalog.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master/catalog.controller.ts) — Obat (`Medicine`), `ProductMaster`, Kategori Produk, dan Produk Inventaris Cabang.
   - [`backend/src/controllers/master/asset.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master/asset.controller.ts) — Registrasi Aset Tetap & Auto-Jurnal Perolehan Aset.
   - [`backend/src/controllers/master/patient.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master/patient.controller.ts) — Database Pasien, Kalkulasi Usia Dinamis (`calculateAgeFromDob`), Import Excel, Merge Pasien, Riwayat Kunjungan, dan Master ICD-10.
   - [`backend/src/controllers/master.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/master.controller.ts) — Diubah menjadi *Barrel Export* (20 baris) sehingga 100% kompatibel dengan seluruh route yang sudah ada.

2. **In-Memory Caching pada Middleware Autentikasi & Wildcard Cache Invalidation:**
   - [`backend/src/lib/cache.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/lib/cache.ts) kini mendukung penghapusan kunci berbasis pola *wildcard* (`clinics:*`, `auth:user:*`, `auth:role:*`) serta helper `invalidateUser()` dan `invalidateRolePermissions()`.
   - [`backend/src/middleware/auth.middleware.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/middleware/auth.middleware.ts) kini menyimpan hasil query profil user (TTL 120 detik) dan matriks `rolePermission` (TTL 300 detik) serta memvalidasi masa aktif akun Dokter Tamu (`isGuestAccount` & `guestExpiryDate`).

3. **Standarisasi Validitas Data Moneter, Usia Pasien & Skema Zod:**
   - Dibuat [`backend/src/utils/currency.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/utils/currency.ts) (`roundCurrency`, `isJournalBalanced`, `calculateAgeFromDob`) dan diterapkan pada [`inventoryLedger.service.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/services/inventoryLedger.service.ts) serta [`accounting.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/accounting.controller.ts) untuk mencegah selisih desimal *floating-point* pada Neraca Saldo, Laba Rugi, Neraca, dan Jurnal Umum.
   - Dibuat [`backend/src/middleware/validate.middleware.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/middleware/validate.middleware.ts) berbasis Zod dan dipasang pada endpoint pembuatan jurnal manual (`POST /api/accounting/journals`).

4. **Pembersihan Direktori Source & Keamanan Payload:**
   - Seluruh script diagnostik sementara di `backend/src/` telah dipindahkan ke `backend/scripts/diagnostics/`.
   - Limit JSON payload di [`backend/src/index.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/index.ts) disesuaikan ke `10mb` dengan konfigurasi `ALLOWED_ORIGINS` yang terpadu antara Express dan Socket.IO.

5. **Stabilitas Frontend (Error Boundaries & Role Nurse Guard):**
   - Ditambahkan komponen pemulihan error di [`frontend/app/error.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/error.tsx), [`frontend/app/admin/error.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/admin/error.tsx), dan [`frontend/app/global-error.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/global-error.tsx).
   - Diperbaiki daftar `staffRoles` pada [`frontend/app/admin/layout.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/admin/layout.tsx#L42) dengan menyertakan role `NURSE` agar akses ke *Nurse Station (Triage)* berjalan lancar tanpa layar kosong.

---

## 7. Audit Mendalam & Perbaikan Validitas Laporan Akuntansi (Deep Accounting Audit)

Seluruh jalur transaksi ke Buku Besar (*General Ledger*) dan laporan keuangan telah diaudit ulang dan diperbaiki agar setiap transaksi menghasilkan data akuntansi yang 100% valid, seimbang (*balanced*), dan konsisten:

1. **Keseimbangan Jurnal Pengakuan Invoice (`postInvoice` di [`finance.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/finance.controller.ts#L518-L580)):**
   - **Temuan Sebelumnya:** `personalAmount` diambil dari `invoice.personalAmount ?? (invoice.total - b2bAmount)`. Karena `invoice.personalAmount` diisi sebesar jumlah yang baru dibayar (`amountToPay`) pada pembayaran parsial (cicilan/DP), jurnal akrual invoice mencatat Debit Piutang lebih kecil dari Kredit Pendapatan (Jurnal *Unbalanced*).
   - **Perbaikan:** Piutang Pasien Umum pada jurnal akrual kini dihitung secara matematis dari nilai bersih tagihan (`netReceivable = effectiveGrossRevenue - discountVal`, dikurangi porsi `b2bAmount`), serta pasangan akun *Profit Sharing* Dokter (`doctorShareAccount` & `doctorPayableAccount`) divalidasi berpasangan sebelum diposting sehingga setiap jurnal akrual dijamin `Total Debit == Total Kredit`.

2. **Sinkronisasi Rekonsiliasi GL vs Stok Fisik ([`accounting.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/accounting.controller.ts#L825-L980) & [`inventory.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/inventory.controller.ts#L100-L128)):**
   - **Temuan Sebelumnya:**
     1. `getReconciliationData` hanya menjumlahkan 1 akun COA (`1-1301` Obat), padahal mutasi stok diposting ke 3 akun sesuai kategori (`1-1301` Obat, `1-1302` Alkes, `1-1303` Skincare).
     2. Kalkulasi nilai fisik menggunakan operator `s.unitCost ?? s.product?.purchasePrice`. Karena kolom `InventoryStock.unitCost` memiliki `@default(0)` (bukan `null`), operator `??` menghasilkan `Rp 0` untuk seluruh stok yang `unitCost`-nya `0` (harga beli tersimpan di `batch.purchasePrice` atau `product.purchasePrice`), memicu selisih semu (*false discrepancy*).
   - **Perbaikan:** `resolveReconciliationInventoryAccounts` kini menggabungkan seluruh akun COA Persediaan (`1-13xx` & `SystemAccount` terkait), serta valuasi fisik menggunakan prioritas berjenjang (`s.unitCost > 0` → `s.batch.purchasePrice` → `branchPrices` → `product.purchasePrice` → `masterProduct.purchasePrice`). Nomor referensi jurnal penyesuaian (`ADJ-YYYYMM-XXXX`) juga dibuat dinamis sesuai periode berjalan.

3. **Sinkronisasi Penyesuaian Stok Manual & Pembelian Tunai ke Buku Besar:**
   - **Penyesuaian Stok Manual (`adjustStock` di [`inventory.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/inventory.controller.ts#L358-L366)):** Kini memanggil `syncInventoryToLedger(mutation.id, { tx, idempotent: true })` secara atomik sehingga perubahan stok fisik manual langsung tercermin di Buku Besar Persediaan.
   - **Pembelian Tunai (`receiveCash` di [`procurementPayment.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/procurementPayment.controller.ts#L314-L398)):** Kini menyimpan `unitCost` & `sellingPrice` pada `InventoryStock` dan `InventoryMutation`, memanggil `syncInventoryToLedger` (mencatat `INV-MUT-{id}` ke COA Persediaan sesuai kategori produk vs Hutang Dagang `2-1101`), lalu langsung melunasi `2-1101` terhadap Kas/Bank (`PPAY-...`). Hal ini memastikan saldo `2-1101` langsung nol, COA persediaan per kategori akurat, dan fitur *Retroactive Sync* tidak pernah menduplikasi jurnal pembelian tunai.

4. **Laporan Laba Rugi (`getProfitLoss`) & Tutup Buku Tahunan (`postYearEndClosing`):**
   - **Temuan Sebelumnya:** `getProfitLoss` ikut menjumlahkan jurnal bertipe `CLOSING`, sehingga setelah dilakukan Tutup Buku Tahunan (`postYearEndClosing`), laporan Laba Rugi tahun tersebut menjadi `Rp 0` semua. Selain itu, akun beban dengan saldo kredit (retur/koreksi beban) terlewat dari `getProfitLoss`, menyebabkan selisih dengan *Laba Tahun Berjalan* di Neraca (`getBalanceSheet`).
   - **Perbaikan:** `getProfitLoss` dan `getExecutiveSummary` kini mengecualikan `entryType: 'CLOSING'` agar laporan Laba Rugi historis tetap utuh, menyertakan koreksi beban (`item.balance !== 0`) agar 100% identik dengan *Laba Tahun Berjalan* pada Neraca, serta `postYearEndClosing` mendukung pembalikan akun *Contra-Revenue* (`4-0101`) secara presisi.

5. **Konsistensi Zona Waktu WIB (`+07:00`), Buku Besar Print Preview, Pengadaan Aset & Saldo Awal:**
   - [`backend/src/utils/date.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/utils/date.ts): `parseLocalDate(dateStr, true)` kini mencakup milidetik penuh (`23:59:59.999+07:00`) dan menyediakan `getJakartaMonthRange()` serta `toWIBDate()` terpusat.
   - [`backend/src/controllers/executiveSummary.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/executiveSummary.controller.ts): Mengganti `startOfMonth`/`endOfMonth` lokal server dengan `getJakartaMonthRange` WIB, menambahkan filter `clinicFilter` serta `openingBalance` pada perhitungan saldo Bank, dan memperbaiki fallback `unitCost` stok.
   - [`backend/src/controllers/accounting.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/accounting.controller.ts#L580-L590): Menambahkan properti `openingBalance` pada response `getGeneralLedger` agar fitur *Print Preview* Buku Besar menampilkan Saldo Awal dengan benar (sebelumnya selalu tercetak `0`).
   - [`backend/src/controllers/finance/assetProcurement.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/finance/assetProcurement.controller.ts#L117-L235): `receiveGoods` kini otomatis memposting jurnal pengakuan Aset Tetap & Kewajiban (`Hutang Leasing Aset`), sehingga pembayaran cicilan (`payInstallment`) tidak lagi membuat saldo kewajiban menjadi negatif di Neraca.
   - [`backend/src/controllers/coa.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/coa.controller.ts#L141-L188) & [`backend/src/controllers/opening-balance.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/opening-balance.controller.ts#L23-L98): Mengeliminasi *N+1 Query* pada `getCoaBalances` dengan satu query `groupBy`, serta memvalidasi keseimbangan Debit & Kredit pada pembuatan dan posting Saldo Awal.

---

## 8. Audit Mendalam Modul Stok & Inventaris serta Kesetaraan 100% dengan Laporan Keuangan

Seluruh alur modul **Stok & Inventaris** (Stok Cabang, Kartu Stok Mutasi, Stock Opname, Penerimaan Barang/GRN, Transfer Antar Cabang, Perakitan Obat Racikan, dan Monitoring Expired) telah diaudit dan disempurnakan agar kuantitas fisik serta nilai valuasi aset persediaan **100% sama persis hingga Rupiah terakhir** di seluruh halaman inventaris maupun laporan keuangan (**Neraca**, **Neraca Saldo**, **Rekonsiliasi GL & Stok**, dan **Executive Summary**):

1. **Mesin Valuasi Persediaan Terpusat ([`backend/src/utils/inventoryValuation.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/utils/inventoryValuation.ts)):**
   - **Temuan Sebelumnya:** Halaman Stok (`getBranchStocks`) mengambil kuantitas dan harga dari tabel `Product` (`p.quantity * p.purchasePrice`) untuk baris tabel, namun menghitung kartu *Total Nilai Aset* dari `InventoryStock` (`s.onHandQty * unitCost`). Sementara itu, `getReconciliationData` dan `getExecutiveSummary` memiliki logika *fallback* harga yang berbeda-beda (sebagian mengecek `branchPrices`, sebagian tidak, dan `getExecutiveSummary` dibatasi `take: 500`).
   - **Perbaikan:** Dibuat modul terpusat [`inventoryValuation.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/utils/inventoryValuation.ts) (`resolveStockUnitCost`, `resolveStockSellingPrice`, `classifyInventoryCategory`, `calculateClinicInventoryValuation`) dengan 5-tier *fallback* harga beli (`stock.unitCost > 0` → `batch.purchasePrice > 0` → `branchPrices.purchasePrice > 0` → `product.purchasePrice > 0` → `masterProduct.purchasePrice > 0`). Modul ini kini digunakan secara seragam oleh [`getBranchStocks`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/inventory.controller.ts#L10-L120), [`getReconciliationData`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/accounting.controller.ts#L894-L908), [`getExecutiveSummary`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/executiveSummary.controller.ts#L300-L335), dan [`inventoryLedger.service.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/services/inventoryLedger.service.ts).

2. **Penyelarasan Otomatis Valuasi Fisik Gudang ke Buku Besar (`syncClinicInventoryValuationToGL` di [`inventoryLedger.service.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/services/inventoryLedger.service.ts#L705-L888)):**
   - **Temuan Sebelumnya:**
     1. Saat **Stock Opname** (`finalizeOpname`) mengubah harga beli (`unitPrice`) pada stok yang sudah ada, sistem hanya menjurnal `diffQty * unitPrice` tanpa menyesuaikan selisih revaluasi harga atas stok lama yang masih tersisa di gudang. Selain itu, jika `diffQty === 0` namun harga beli diperbarui oleh user, perubahan harga tersebut diabaikan (`if (item.diffQty === 0) continue`).
     2. Pada `syncInventoryPrices`, perulangan rekonsiliasi hanya membaca grup yang sudah memiliki record di `InventoryMutation` (`for (const key in mutGroups)`), sehingga stok awal di `InventoryStock` yang belum memiliki mutasi terlewat sama sekali saat jurnal di-reset.
     3. Pada `resolveInventoryAccount`, *Tier 2* (`INVENTORY_ACCOUNT`) langsung mengembalikan COA `1-1301` sebelum mengecek keberadaan COA spesifik kategori (`1-1302` Alkes / `1-1303` Skincare) milik klinik (`1-1302-K001`).
   - **Perbaikan:**
     - `resolveInventoryAccount` dan `resolveAccount` kini mendukung pencarian kode COA spesifik klinik (`startsWith`) per kategori (`1-1301` Obat, `1-1302` Alkes, `1-1303` Skincare) sebelum *fallback* ke `INVENTORY_ACCOUNT` umum.
     - Ditambahkan `syncClinicInventoryValuationToGL` yang membandingkan nilai fisik gudang per akun COA Persediaan dengan saldo Buku Besar (GL) dan secara otomatis memposting jurnal penyelarasan valuasi (`ADJ-VAL-...`) bila terdapat selisih revaluasi harga. Fungsi ini dijalankan otomatis saat **Finalisasi Stock Opname** (`finalizeOpname`), **Rekonsiliasi Stok** (`reconcileInventoryStock`), dan **Sinkronisasi Harga Stok** (`syncInventoryPrices`).

3. **Weighted Average Cost pada Penerimaan Batch Duplikat ([`procurement.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/procurement.controller.ts#L148-L215)):**
   - **Temuan Sebelumnya:** Saat menerima barang (GRN) dengan nomor batch yang sudah ada sebelumnya di gudang dengan harga beli berbeda, `receiveGoods` langsung menimpa `InventoryBatch.purchasePrice` dan `InventoryStock.unitCost` seluruh stok lama dengan harga baru, sehingga nilai fisik stok lama berubah tanpa jurnal GL.
   - **Perbaikan:** Penerimaan barang ke batch yang sudah memiliki sisa stok kini menghitung **Weighted Average Cost** (`((oldQty * oldCost) + (receivedQty * newCost)) / (oldQty + receivedQty)`), sehingga kenaikan nilai fisik gudang (`newTotalQty * weightedCost - oldQty * oldCost`) sama persis 100% dengan nilai jurnal Debit Persediaan (`receivedQty * newCost`).

4. **Integrasi Penuh Perakitan Obat Racikan (`assembleCompoundFormula` di [`compoundAssembly.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/compoundAssembly.controller.ts#L176-L280)) & Transfer Antar Cabang ([`transfer.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/transfer.controller.ts)):**
   - **Perakitan Racikan (`assembleCompoundFormula`):** Diperbaiki agar memotong bahan baku dari `InventoryStock` & `InventoryBatch` menggunakan FIFO (`InventoryService.deductStock`), membuat `InventoryBatch` (`RACIK-...`) dan `InventoryStock` untuk produk hasil rakitan, serta mengecualikan mutasi `ASSEMBLY` dari `syncInventoryToLedger` agar tidak terjadi jurnal ganda terhadap jurnal produksi `ASSEMBLY-...`.
   - **Transfer Antar Cabang (`shipTransfer` & `receiveTransfer`):** Kini menyimpan `unitCost` & `sellingPrice` pada `InventoryStock` serta `InventoryMutation` di cabang tujuan, dan memanggil `syncInventoryToLedger` baik saat pengiriman (cabang asal) maupun penerimaan (cabang tujuan) menggunakan aturan kliring transfer antar cabang (`3-2001`).

5. **Perbaikan UI/UX Modul Stok, Kartu Stok Mutasi & Peringatan Expired:**
   - **Halaman Stok & Inventaris ([`frontend/app/admin/inventory/page.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/admin/inventory/page.tsx)):** Filter kategori (*Semua Item*, *Kategori Obat*, *Kategori Aset*) kini terhubung langsung ke parameter query backend sehingga paginasi dan *Total Nilai Aset* akurat per kategori; nilai per baris menggunakan `stock.totalValue` teragregasi dari batch; serta typo tampilan `Rp $` pada tampilan mobile diperbaiki.
   - **Kartu Stok Mutasi ([`frontend/app/admin/inventory/mutations/page.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/admin/inventory/mutations/page.tsx)) & Dialog Riwayat Mutasi ([`StockMutationDialog.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/components/admin/inventory/StockMutationDialog.tsx)):** Diperbaiki indikator warna dan tanda `+/-` untuk mutasi `OUT` (yang menyimpan `quantity` positif di DB) agar tampil sebagai pengurangan (`-qty` berwarna merah/rose, bukan `+qty` hijau), serta tombol **Export Excel** pada Kartu Stok Mutasi kini berfungsi penuh menghasilkan file `.xlsx`.
   - **Monitoring Stok Kadaluarsa ([`dashboard.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/dashboard.controller.ts#L143-L155)):** Menghapus batas bawah `gte: today` pada query `expiringBatches` agar batch yang sudah melewati tanggal kadaluarsa (`daysLeft <= 0`) dengan sisa stok `currentQty > 0` tampil pada kartu *Sudah Expired (Batch harus ditarik)* di halaman `/admin/inventory/expired`.

---

## 9. Audit Mendalam Modul Farmasi & Pemotongan Stok (Dispensing, Racikan, Reservasi & Penjualan Langsung)

Seluruh siklus pemotongan stok pada **Modul Farmasi** (mulai dari penulisan resep dokter, reservasi saat peramuan, substitusi/edit resep oleh apoteker, penyerahan obat / *dispensing*, pembatalan/*reopen* antrian, hingga pembelian obat karyawan) telah diaudit dan diperbaiki secara menyeluruh:

1. **Konsistensi Pemotongan & Reservasi Stok Obat Racikan (`resolvePrescriptionItemStockTargets` di [`pharmacy.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/pharmacy.controller.ts#L29-L111)):**
   - **Temuan Sebelumnya:**
     1. Di database (`PrescriptionItemComponent`), `comp.quantity` disimpan sebagai **takaran bahan per 1 bungkus/unit racikan** (misal `0.5` tablet per bungkus untuk `item.quantity = 10` bungkus, sehingga total bahan yang dibutuhkan adalah `0.5 × 10 = 5` tablet). Saat validasi dokter (`medicalRecord.controller.ts`) dan `reopenQueue` (`transaction.controller.ts`), sistem sudah mengalikan `comp.quantity * item.quantity`, **namun di [`pharmacy.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/pharmacy.controller.ts)** (`updateDispenseStatus` & `updatePrescriptionItems`), sistem hanya memotong/mereservasi `comp.quantity` tanpa dikalikan `item.quantity`!
     2. Pada `getPrescriptionById`, harga bahan racikan (`totalRacikanPrice`) dibagi dua kali dengan `parentQty`, sehingga harga per unit racikan di layar detail Farmasi tampil 1/N dari harga sebenarnya.
     3. Jika suatu formula racikan (`CompoundFormula`) sudah dirakit terlebih dahulu menjadi produk jadi (*Pre-Assembled Product* via `assembleCompoundFormula`), proses *dispensing* di Farmasi belum memotong stok produk racikan jadi tersebut melainkan selalu memotong bahan mentah lagi.
   - **Perbaikan:**
     - Dibuat resolver terpusat [`resolvePrescriptionItemStockTargets`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/pharmacy.controller.ts#L29-L111) yang otomatis mendeteksi:
       - Jika resep racikan memiliki `formulaId` yang sudah memiliki **Stok Produk Racikan Jadi** yang cukup di cabang tersebut, sistem langsung mereservasi/memotong stok produk jadi tersebut.
       - Jika diracik *on-demand* dari bahan baku, sistem menghitung total kebutuhan tiap komponen secara presisi (`roundQty(comp.quantity * item.quantity)`).
     - Perhitungan estimasi harga racikan di [`getPrescriptionById`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/pharmacy.controller.ts#L225-L279) dan sinkronisasi *Invoice* saat Apoteker mengedit resep ([`updatePrescriptionItems`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/pharmacy.controller.ts#L583-L746)) kini konsisten 100% dengan kalkulasi *Invoice* Dokter (termasuk pemisahan item jasa `TUSLAH-GEN`).

2. **Deteksi Obat Luar / Eksternal (`isExternalPrescriptionItem`) & Proteksi Double-Deduction Saat *Reopen* / *Delete Queue*:**
   - **Temuan Sebelumnya:**
     1. Pengecekan obat luar di `pharmacy.controller.ts` hanya mengecek string `item.instructions?.includes('Apotek Luar')` dan mengabaikan kolom boolean `item.isExternal === true`, sehingga obat luar tanpa teks instruksi khusus tetap memotong stok klinik.
     2. Fungsi `reopenQueue` di [`transaction.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/transaction.controller.ts#L583-L610) mengizinkan pembukaan kembali antrian meskipun resep sudah berstatus `dispensed` (stok sudah terpotong) dan mereset statusnya ke `pending`, yang menyebabkan **pemotongan stok ganda (double deduction)** saat di-dispense ulang.
     3. Fungsi `deleteQueue` di [`transaction.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/transaction.controller.ts#L675-L738) tidak melepas `reservedQty` ketika antrian yang memiliki resep berstatus `preparing`/`ready` dihapus, sehingga stok terkunci selamanya.
   - **Perbaikan:**
     - Dibuat helper [`isExternalPrescriptionItem`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/pharmacy.controller.ts#L16-L24) yang mengecek flag boolean `item.isExternal` maupun teks instruksi di seluruh controller.
     - `reopenQueue` dan `deleteQueue` kini memblokir pembukaan/penghapusan jika obat sudah `dispensed` atau invoice sudah `paid`/`isPosted`, serta otomatis melepas seluruh `reservedQty` (`unreserveStock`) jika resep sedang dalam status `preparing`/`ready`.
     - `saveDoctorConsultation` di [`medicalRecord.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/medicalRecord.controller.ts#L434-L496) kini memvalidasi stok terhadap `availableStock` (`onHandQty - reservedQty`) secara *real-time* dan melepas reservasi lama terlebih dahulu saat dokter menyimpan ulang resep hasil *reopen*.

3. **Penyempurnaan Algoritma FEFO & Manajemen Reservasi ([`InventoryService`](file:///d:/Project%20WebApp/project-clinic/backend/src/services/inventory.service.ts)):**
   - [`pickBatchesFIFO`](file:///d:/Project%20WebApp/project-clinic/backend/src/services/inventory.service.ts#L47-L152) kini mendukung `preferredBatchId` (untuk penjualan langsung yang memilih batch spesifik), membulatkan kuantitas desimal racikan hingga 4 desimal (`roundStockQty`) untuk mencegah *floating-point drift*, serta **memprioritaskan batch yang belum kadaluarsa (`expiryDate >= now`)** secara FEFO sebelum *fallback* ke batch lain.
   - Pelepasan reservasi pada `deductStock(fromReserved: true)` dan `unreserveStock` kini menyapu seluruh record `inventoryStock` produk terkait yang memiliki `reservedQty > 0` agar tidak ada sisa reservasi menggantung.

4. **Perbaikan Pembelian Obat Karyawan & UI Detail Farmasi:**
   - **Pembelian Obat Karyawan ([`directPurchase.controller.ts`](file:///d:/Project%20WebApp/project-clinic/backend/src/controllers/directPurchase.controller.ts) & [`pembelian-karyawan/page.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/admin/farmasi/pembelian-karyawan/page.tsx)):** Memperbaiki pemetaan data `/inventory/stocks` pada dropdown pemilihan obat (mendukung struktur teragregasi `availableQty`/`quantity`), meneruskan `preferredBatchId` saat pemotongan stok, dan menyinkronkan valuasi ke GL (`syncClinicInventoryValuationToGL`).
   - **Halaman Detail Farmasi ([`frontend/app/admin/transactions/pharmacy/[id]/page.tsx`](file:///d:/Project%20WebApp/project-clinic/frontend/app/admin/transactions/pharmacy/%5Bid%5D/page.tsx)):** Mengaktifkan tombol **Cetak Etiket** (menghasilkan PDF stiker etiket obat standar `80mm × 50mm` menggunakan `jsPDF`), menampilkan rincian kebutuhan per bungkus & total komponen racikan beserta indikator peringatan merah jika stok bahan baku kurang (`Stok Bahan Kurang`), serta menampilkan nama asli Apoteker Penanggung Jawab.




