/**
 * Utility to handle dates in Jakarta/Indonesia (WIB) format in the backend
 * This is implemented using explicit GMT+7 offset to avoid timezone fallback 
 * issues on production servers without full-icu or tzdata.
 */

export const getJakartaDate = (date: Date = new Date()): Date => {
  // Returns a Date object where its UTC time matches the Jakarta local time.
  // This allows us to use getUTCFullYear(), getUTCMonth(), etc. safely.
  return new Date(date.getTime() + 7 * 60 * 60 * 1000);
}

export const getJakartaDateString = (date: Date = new Date()): string => {
  const jkt = getJakartaDate(date);
  const yyyy = jkt.getUTCFullYear();
  const mm = String(jkt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(jkt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export const parseLocalDate = (dateStr: string, isEnd: boolean = false): Date => {
  if (!dateStr || dateStr.trim() === '') {
     const jakartaToday = getJakartaDateString();
     const time = isEnd ? '23:59:59.999+07:00' : '00:00:00.000+07:00';
     return new Date(`${jakartaToday}T${time}`);
  }
  
  if (dateStr.includes('T') && (dateStr.includes('Z') || dateStr.includes('+'))) {
    return new Date(dateStr);
  }

  const cleanDate = dateStr.trim().slice(0, 10);
  const time = isEnd ? '23:59:59.999+07:00' : '00:00:00.000+07:00';
  return new Date(`${cleanDate}T${time}`);
};

/**
 * Konversi timestamp ke tanggal kalender WIB (disimpan sebagai UTC midnight dari tanggal WIB tersebut)
 * sehingga selalu berada di dalam rentang [00:00:00.000+07:00, 23:59:59.999+07:00] pada hari yang sama.
 */
export const toWIBDate = (utcDate: Date = new Date()): Date => {
  const jkt = getJakartaDate(utcDate);
  return new Date(Date.UTC(jkt.getUTCFullYear(), jkt.getUTCMonth(), jkt.getUTCDate()));
};

/**
 * Menghasilkan rentang awal dan akhir bulan dalam zona waktu WIB (+07:00)
 */
export const getJakartaMonthRange = (year: number, monthZeroIndexed: number): { start: Date; end: Date } => {
  const yyyy = String(year);
  const mm = String(monthZeroIndexed + 1).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, monthZeroIndexed + 1, 0)).getUTCDate();
  const dd = String(lastDay).padStart(2, '0');
  return {
    start: new Date(`${yyyy}-${mm}-01T00:00:00.000+07:00`),
    end: new Date(`${yyyy}-${mm}-${dd}T23:59:59.999+07:00`),
  };
};

export const getJakartaDateRef = (date: Date = new Date()): string => {
  return getJakartaDateString(date).replace(/-/g, '');
};

export const getJakartaTimeString = (date: Date = new Date()): string => {
  const jkt = getJakartaDate(date);
  const hh = String(jkt.getUTCHours()).padStart(2, '0');
  const mm = String(jkt.getUTCMinutes()).padStart(2, '0');
  const ss = String(jkt.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
};

export const getJakartaDayName = (date: Date = new Date()): string => {
  const jkt = getJakartaDate(date);
  const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  return days[jkt.getUTCDay()];
};
