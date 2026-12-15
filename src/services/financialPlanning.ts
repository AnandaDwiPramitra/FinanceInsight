// Mesin perhitungan perencanaan keuangan (deterministik, bisa diuji).
// Dipakai Smart Budget Planner, Income Tracker, Emergency Fund Planner,
// dan anggaran harian/mingguan/bulanan. Semua fungsi murni: tidak membaca
// localStorage, tidak memanggil Supabase — data masuk lewat parameter.
// Semua nominal dalam Rupiah (bilangan bulat). TIDAK ADA angka rekomendasi
// tetap: alokasi menyesuaikan pendapatan, kewajiban, tanggungan, dan riwayat
// pengeluaran pengguna.
import type { Transaction } from '../types/finance';
import { isSavingsTransaction } from '../utils/calculations';
import { classifyAccountKind } from '../utils/forecast';

export type IncomeFrequency =
  | 'daily'
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'yearly'
  | 'irregular';

export const INCOME_FREQUENCY_LABELS: Record<IncomeFrequency, string> = {
  daily: 'Harian',
  weekly: 'Mingguan',
  biweekly: 'Dua mingguan',
  monthly: 'Bulanan',
  yearly: 'Tahunan',
  irregular: 'Tidak rutin',
};

export const INCOME_SOURCE_CATEGORIES = [
  'Gaji Bulanan',
  'Gaji Mingguan',
  'Pendapatan Harian',
  'Freelance',
  'Bisnis',
  'Komisi',
  'Bonus',
  'Uang Saku',
  'Tunjangan',
  'Pendapatan Pasif',
  'Lainnya',
] as const;

export interface IncomeSource {
  id: string;
  name: string;
  amount: number; // nominal per penerimaan
  frequency: IncomeFrequency;
  receiveDate?: string; // YYYY-MM-DD tanggal penerimaan berikutnya
  isFixed: boolean; // tetap (pasti) atau perkiraan
  isRoutine: boolean; // rutin atau tidak rutin
  category: string;
  note?: string;
  createdAt: string;
}

export interface IncomeProjection {
  daily: number;
  weekly: number;
  monthly: number;
  yearly: number;
  routineDaily: number;
  routineWeekly: number;
  routineMonthly: number;
  nonRoutineMonthly: number;
  routineYearly: number;
  nonRoutineYearly: number;
  count: number;
  routineCount: number;
}

// Pengali ke setara bulanan. Harian/mingguan dihitung dari kalender
// (365 hari / 52 minggu per tahun dibagi 12 bulan).
export function monthlyMultiplier(frequency: IncomeFrequency): number {
  switch (frequency) {
    case 'daily':
      return 365 / 12;
    case 'weekly':
      return 52 / 12;
    case 'biweekly':
      return 26 / 12;
    case 'monthly':
      return 1;
    case 'yearly':
      return 1 / 12;
    case 'irregular':
      // Tidak rutin TIDAK dihitung sebagai pendapatan pasti.
      return 0;
    default:
      return 0;
  }
}

/**
 * Petakan jarak antar penerimaan yang terdeteksi dari transaksi ke frekuensi
 * sumber pendapatan. Nominal per periode disesuaikan supaya setara bulanannya
 * tetap sama dengan pola aslinya (misal: cair tiap 3–4 hari → mingguan
 * dengan nominal 7/interval × nominal per cair). Dipakai tombol
 * "Deteksi otomatis dari transaksi" di halaman Perencanaan.
 */
export function mapIntervalToFrequency(intervalDays: number): {
  frequency: IncomeFrequency;
  multiplier: number;
} {
  // JANGAN dibulatkan dulu: pengali harus memakai interval aslinya supaya
  // setara bulanannya tetap tepat (3,5 hari -> 7/3,5 = 2, bukan 7/4).
  const iv = Math.max(1, intervalDays);
  if (iv <= 2) return { frequency: 'daily', multiplier: 1 / iv };
  if (iv <= 10) return { frequency: 'weekly', multiplier: 7 / iv };
  if (iv <= 21) return { frequency: 'biweekly', multiplier: 14 / iv };
  return { frequency: 'monthly', multiplier: 30.44 / iv };
}

export function roundRupiah(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

function toMonthly(source: IncomeSource): number {
  return roundRupiah(source.amount * monthlyMultiplier(source.frequency));
}

export function projectIncome(sources: IncomeSource[]): IncomeProjection {
  let routineMonthly = 0;
  let nonRoutineMonthly = 0;
  let routineCount = 0;
  for (const s of sources) {
    const m = toMonthly(s);
    if (s.isRoutine) {
      routineMonthly += m;
      routineCount += 1;
    } else {
      nonRoutineMonthly += m;
    }
  }
  const monthly = routineMonthly + nonRoutineMonthly;
  const yearly = monthly * 12;
  return {
    daily: roundRupiah((monthly * 12) / 365),
    weekly: roundRupiah((monthly * 12) / 52),
    monthly,
    yearly,
    // Kartu proyeksi di tab Pendapatan memakai angka RUTIN saja — itulah
    // uang yang bisa diandalkan untuk anggaran. Pemasukan tidak rutin tidak
    // ikut, supaya tidak tercampur dengan angka aktual bulan ini.
    routineDaily: roundRupiah((routineMonthly * 12) / 365),
    routineWeekly: roundRupiah((routineMonthly * 12) / 52),
    routineMonthly,
    nonRoutineMonthly,
    routineYearly: routineMonthly * 12,
    nonRoutineYearly: nonRoutineMonthly * 12,
    count: sources.length,
    routineCount,
  };
}

// ---------------------------------------------------------------------------
// Riwayat pengeluaran (untuk dasar rekomendasi)
// ---------------------------------------------------------------------------

const MANDATORY_BILL_CATEGORIES = ['Tagihan', 'Internet'];

// Rata-rata pengeluaran bulanan per kategori dari N bulan terakhir
// (tidak termasuk transfer antar akun dan setor tabungan).
export function averageMonthlySpendingByCategory(
  transactions: Transaction[],
  monthsBack: number,
  referenceDate: Date = new Date()
): Record<string, number> {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();
  const totals: Record<string, number> = {};
  const monthsSeen = new Set<string>();
  for (const tx of transactions) {
    if (tx.tipe !== 'Pengeluaran') continue;
    if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
    if (!tx.tanggal || tx.tanggal.length < 7) continue;
    const y = Number(tx.tanggal.slice(0, 4));
    const m = Number(tx.tanggal.slice(5, 7)) - 1;
    const diff = (refYear - y) * 12 + (refMonth - m);
    if (diff < 1 || diff > monthsBack) continue;
    monthsSeen.add(`${y}-${m}`);
    const amt = Number(tx.keluar) || 0;
    if (amt <= 0) continue;
    totals[tx.kategori] = (totals[tx.kategori] || 0) + amt;
  }
  const divisor = Math.max(1, monthsSeen.size);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(totals)) out[k] = roundRupiah(v / divisor);
  return out;
}

// Rentang hari kunjungan per kategori per bulan (3 bulan terakhir) —
// dipakai untuk frekuensi di rincian jatah bulanan. Yang dihitung HARI
// kunjungan (tanggal berbeda), BUKAN jumlah baris: sekali ke kantin dicatat
// 2 baris (Ricebox/Ayam + Tirta), jadi hitung baris memberi ±19x/bulan
// padahal kunjungan sebenarnya 9–10 hari/bulan. Untuk tiap kategori, kumpul
// tanggal berbeda per bulan, lalu ambil min–max jumlah harinya.
export function visitDaysRangeByCategory(
  transactions: Transaction[],
  monthsBack: number,
  referenceDate: Date = new Date(),
  natureFilter?: 'Kebutuhan' | 'Keinginan'
): Record<string, { min: number; max: number }> {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();
  const daysByMonth: Record<string, Record<string, Set<string>>> = {};
  for (const tx of transactions) {
    if (tx.tipe !== 'Pengeluaran') continue;
    if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
    if (natureFilter === 'Keinginan' && !isWantsRow(tx)) continue;
    if (natureFilter === 'Kebutuhan' && !isNeedsRow(tx)) continue;
    if (!tx.tanggal || tx.tanggal.length < 10) continue;
    const y = Number(tx.tanggal.slice(0, 4));
    const m = Number(tx.tanggal.slice(5, 7)) - 1;
    const diff = (refYear - y) * 12 + (refMonth - m);
    if (diff < 1 || diff > monthsBack) continue;
    const mKey = `${y}-${String(m + 1).padStart(2, '0')}`;
    const cat = canonicalCategoryName(tx.kategori);
    const perCat = (daysByMonth[cat] ||= {});
    const set = (perCat[mKey] ||= new Set<string>());
    set.add(tx.tanggal.slice(0, 10));
  }
  const out: Record<string, { min: number; max: number }> = {};
  for (const [cat, perMonth] of Object.entries(daysByMonth)) {
    const counts = Object.values(perMonth).map((s) => s.size);
    if (counts.length === 0) continue;
    out[cat] = { min: Math.min(...counts), max: Math.max(...counts) };
  }
  return out;
}

// Label frekuensi dari rentang hari kunjungan: "±9x/bulan" kalau tetap,
// "±9–10x/bulan" kalau bervariasi.
export function formatVisitFrequency(range: { min: number; max: number } | null): string {
  if (!range) return '';
  return range.min === range.max ? `±${range.min}x/bulan` : `±${range.min}–${range.max}x/bulan`;
}

// Nama kategori makanan dinormalisasi seperti saat import ("Makanan dan
// Minuman" di file -> "Makanan & Minuman" di aplikasi), supaya file lain
// yang belum dinormalisasi tetap terbaca.
export function canonicalCategoryName(cat: string): string {
  return /^makanan\s*(dan|&)\s*minuman$/i.test((cat || '').trim())
    ? 'Makanan & Minuman'
    : cat;
}

// Sifat pengeluaran suatu baris: 'Kebutuhan', 'Keinginan', atau '' (tidak
// tercatat). Baris yang sifatnya tidak tercatat dianggap Kebutuhan —
// fallback aman: Jajan hanya diisi baris yang JELAS Keinginan, tidak pernah
// dari baris yang sifatnya tidak diketahui.
export function expenseNatureOf(tx: Pick<Transaction, 'jenisPengeluaran'>): string {
  return (tx.jenisPengeluaran || '').trim();
}

function isWantsRow(tx: Pick<Transaction, 'jenisPengeluaran'>): boolean {
  return expenseNatureOf(tx).toLowerCase() === 'keinginan';
}

function isNeedsRow(tx: Pick<Transaction, 'jenisPengeluaran'>): boolean {
  return !isWantsRow(tx);
}

// Rata-rata bulanan per kategori HANYA untuk belanja Kebutuhan (baris
// Keinginan tidak ikut — mis. Kopi/Roti/Wafer di "Makanan & Minuman" tidak
// masuk ke pos Makan). Baris yang sifatnya tidak tercatat ikut sebagai
// Kebutuhan (fallback aman, lihat expenseNatureOf).
export function averageMonthlyNeedsByCategory(
  transactions: Transaction[],
  monthsBack: number,
  referenceDate: Date = new Date()
): Record<string, number> {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();
  const totals: Record<string, number> = {};
  const monthsSeen = new Set<string>();
  for (const tx of transactions) {
    if (tx.tipe !== 'Pengeluaran') continue;
    if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
    if (!isNeedsRow(tx)) continue;
    if (!tx.tanggal || tx.tanggal.length < 7) continue;
    const y = Number(tx.tanggal.slice(0, 4));
    const m = Number(tx.tanggal.slice(5, 7)) - 1;
    const diff = (refYear - y) * 12 + (refMonth - m);
    if (diff < 1 || diff > monthsBack) continue;
    monthsSeen.add(`${y}-${m}`);
    const amt = Number(tx.keluar) || 0;
    if (amt <= 0) continue;
    const cat = canonicalCategoryName(tx.kategori);
    totals[cat] = (totals[cat] || 0) + amt;
  }
  const divisor = Math.max(1, monthsSeen.size);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(totals)) out[k] = roundRupiah(v / divisor);
  return out;
}

// Rata-rata bulanan + rentang hari kunjungan untuk Jajan: SEMUA belanja
// dengan sifat Keinginan, dari kategori apa pun (kopi/roti/wafer di Makanan
// & Minuman, bioskop/turnamen di Hiburan, parkir nongkrong di Transportasi).
// Generik — tidak ada nama item/tempat yang di-hardcode.
export function averageMonthlyWants(
  transactions: Transaction[],
  monthsBack: number,
  referenceDate: Date = new Date()
): { amount: number; visits: { min: number; max: number } | null } {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();
  let total = 0;
  const daysByMonth: Record<string, Set<string>> = {};
  const monthsSeen = new Set<string>();
  for (const tx of transactions) {
    if (tx.tipe !== 'Pengeluaran') continue;
    if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
    if (!tx.tanggal || tx.tanggal.length < 10) continue;
    const y = Number(tx.tanggal.slice(0, 4));
    const m = Number(tx.tanggal.slice(5, 7)) - 1;
    const diff = (refYear - y) * 12 + (refMonth - m);
    if (diff < 1 || diff > monthsBack) continue;
    monthsSeen.add(`${y}-${m}`);
    if (!isWantsRow(tx)) continue;
    const mKey = `${y}-${String(m + 1).padStart(2, '0')}`;
    const amt = Number(tx.keluar) || 0;
    if (amt <= 0) continue;
    total += amt;
    const set = (daysByMonth[mKey] ||= new Set<string>());
    set.add(tx.tanggal.slice(0, 10));
  }
  // Pembagi = bulan yang ada pengeluarannya (sama seperti helper rata-rata
  // lain), bukan cuma bulan yang ada jajannya — supaya bulan tanpa jajan
  // ikut menurunkan rata-rata, bukan menghilang dari hitungan.
  const divisor = Math.max(1, monthsSeen.size);
  const counts = Object.values(daysByMonth).map((s) => s.size);
  return {
    amount: roundRupiah(total / divisor),
    visits: counts.length === 0 ? null : { min: Math.min(...counts), max: Math.max(...counts) },
  };
}

// Rata-rata bulanan per kategori HANYA untuk belanja Keinginan (cermin
// averageMonthlyNeedsByCategory) — dipakai untuk menentukan prioritas dan
// lantai kebutuhan tiap kategori di tabel Rencana Anggaran.
export function averageMonthlyWantsByCategory(
  transactions: Transaction[],
  monthsBack: number,
  referenceDate: Date = new Date()
): Record<string, number> {
  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();
  const totals: Record<string, number> = {};
  const monthsSeen = new Set<string>();
  for (const tx of transactions) {
    if (tx.tipe !== 'Pengeluaran') continue;
    if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
    if (!isWantsRow(tx)) continue;
    if (!tx.tanggal || tx.tanggal.length < 7) continue;
    const y = Number(tx.tanggal.slice(0, 4));
    const m = Number(tx.tanggal.slice(5, 7)) - 1;
    const diff = (refYear - y) * 12 + (refMonth - m);
    if (diff < 1 || diff > monthsBack) continue;
    monthsSeen.add(`${y}-${m}`);
    const amt = Number(tx.keluar) || 0;
    if (amt <= 0) continue;
    const cat = canonicalCategoryName(tx.kategori);
    totals[cat] = (totals[cat] || 0) + amt;
  }
  const divisor = Math.max(1, monthsSeen.size);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(totals)) out[k] = roundRupiah(v / divisor);
  return out;
}

// Definisi kategori perencanaan yang DIBANGUN DARI RIWAYAT TRANSAKSI
// pengguna, bukan dari daftar template tetap. id = nama kategori transaksi
// (sudah dinormalisasi), jadi "Terapkan sebagai batas anggaran" tidak perlu
// pemetaan nama lagi. Prioritas dari sifat belanjanya: murni Kebutuhan -> 1
// (Wajib), campuran -> 2, murni Keinginan -> 3. needsFloor = bagian
// Kebutuhan — tidak pernah dipangkas saat total melebihi pendapatan.
export interface PlanningCategoryDef {
  id: string;
  label: string;
  priority: 1 | 2 | 3;
  fromHistory?: boolean;
  historyAmount?: number;
  needsFloor?: number;
}

export function planningCategoryDefsFromHistory(
  needsAvg: Record<string, number>,
  wantsAvg: Record<string, number>
): PlanningCategoryDef[] {
  const merged = new Map<string, { n: number; w: number }>();
  const add = (rec: Record<string, number> | undefined, isNeeds: boolean) => {
    for (const [k, v] of Object.entries(rec || {})) {
      const canon = canonicalCategoryName(k);
      const e = merged.get(canon) || { n: 0, w: 0 };
      if (isNeeds) e.n += v || 0;
      else e.w += v || 0;
      merged.set(canon, e);
    }
  };
  add(needsAvg, true);
  add(wantsAvg, false);
  const defs: PlanningCategoryDef[] = [];
  for (const [label, { n, w }] of merged) {
    const total = n + w;
    if (total <= 0) continue;
    defs.push({
      id: label,
      label,
      priority: w <= 0 ? 1 : n <= 0 ? 3 : 2,
      fromHistory: true,
      historyAmount: total,
      needsFloor: n,
    });
  }
  defs.sort((a, b) => a.priority - b.priority || (b.historyAmount || 0) - (a.historyAmount || 0));
  return defs;
}

// Perkiraan pengeluaran wajib bulanan dari riwayat tagihan + internet.
// Dipakai tab Anggaran sebagai "Kewajiban" (tagihan tetap yang harus dibayar).
export function estimateMandatoryMonthly(
  transactions: Transaction[],
  monthsBack = 3,
  referenceDate: Date = new Date()
): number {
  const avg = averageMonthlySpendingByCategory(transactions, monthsBack, referenceDate);
  let sum = 0;
  for (const c of MANDATORY_BILL_CATEGORIES) sum += avg[c] || 0;
  return sum;
}

// Perkiraan SELURUH kebutuhan esensial bulanan dari riwayat: jumlah
// rata-rata semua belanja Kebutuhan dari kategori apa pun (makan, transport,
// tagihan, internet, skincare, kesehatan, pendidikan, ...). Dipakai tab Dana
// Darurat sebagai "Pengeluaran wajib" — target dana darurat harus menutup
// biaya hidup, bukan cuma tagihan. Jajan (Keinginan), transfer, dan setor
// tabungan TIDAK ikut, jadi tidak ada penghitungan ganda. Kalau tidak ada
// riwayat, hasilnya 0 — pemanggil harus menampilkan catatan, bukan angka
// asumsi.
export function estimateEssentialMonthly(
  transactions: Transaction[],
  monthsBack = 3,
  referenceDate: Date = new Date()
): number {
  const needsAvg = averageMonthlyNeedsByCategory(transactions, monthsBack, referenceDate);
  return Object.values(needsAvg).reduce((s, v) => s + v, 0);
}

/**
 * Deteksi setoran tabungan bulanan dari riwayat transaksi (median 3 bulan
 * terakhir). Hanya sisi MASUK ke rekening tabungan yang dihitung — pasangan
 * keluar dari Cash di bulan yang sama tidak dihitung supaya tidak saling
 * meniadakan (satu setoran 300rb tercatat sebagai 2 baris: Cash keluar 300rb
 * + SeaBank masuk 300rb; yang dihitung hanya yang masuk ke SeaBank).
 * Penarikan dari tabungan (masuk ke Cash) tidak ikut dihitung.
 */
export function detectMonthlySavings(
  transactions: Transaction[],
  monthsBack = 3,
  referenceDate: Date = new Date()
): number {
  const monthly = new Map<string, number>();
  const asOfMonth = referenceDate.toISOString().slice(0, 7);
  for (const t of transactions) {
    if (!isSavingsTransaction(t)) continue;
    const masuk = Number(t.masuk) || 0;
    if (masuk <= 0) continue;
    if (classifyAccountKind(t.akun) !== 'savings') continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.tanggal)) continue;
    const m = t.tanggal.slice(0, 7);
    if (m > asOfMonth) continue;
    monthly.set(m, (monthly.get(m) || 0) + masuk);
  }
  const months = [...monthly.keys()].sort().slice(-monthsBack);
  if (months.length === 0) return 0;
  const values = months.map((m) => monthly.get(m) || 0).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 === 1
    ? values[mid]
    : Math.round((values[mid - 1] + values[mid]) / 2);
}

// ---------------------------------------------------------------------------
// Pola setoran tabungan bulanan — dipakai sebagai target bulan yang setorannya
// belum masuk (mis. bulan berjalan). Median setoran 3 bulan terakhir SEBELUM
// monthKey yang ada setorannya; bulan yang setorannya belum masuk tidak ikut
// dihitung. Jadi target bulan Desember yang setorannya belum masuk mengikuti
// pola Sep–Nov (300rb), bukan cuma bunga yang terkumpul sejauh ini (930).
// ---------------------------------------------------------------------------
export function patternMonthlySavingsFromDeposits(
  depositTotalsByMonth: Map<string, number> | Record<string, number>,
  monthKey: string,
  monthsBack = 3
): number {
  const entries =
    (depositTotalsByMonth instanceof Map
      ? [...depositTotalsByMonth.entries()]
      : Object.entries(depositTotalsByMonth)
    )
      .filter(([k, v]) => k < monthKey && v > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-monthsBack)
      .map(([, v]) => v)
      .sort((a, b) => a - b);
  if (entries.length === 0) return 0;
  const mid = Math.floor(entries.length / 2);
  return entries.length % 2 === 1
    ? entries[mid]
    : Math.round((entries[mid - 1] + entries[mid]) / 2);
}

// ---------------------------------------------------------------------------
// Smart Budget Planner — 12 kategori
// ---------------------------------------------------------------------------

export interface PlanningCategory {
  id: string;
  label: string;
  amount: number;
  priority: 1 | 2 | 3; // 1 = wajib, 2 = penting, 3 = fleksibel
  isCustom: boolean;
}

export const PLANNING_CATEGORY_DEFS: { id: string; label: string; priority: 1 | 2 | 3 }[] = [
  { id: 'kebutuhan-pokok', label: 'Kebutuhan Pokok', priority: 1 },
  { id: 'makanan', label: 'Makanan & Minuman', priority: 1 },
  { id: 'transportasi', label: 'Transportasi', priority: 1 },
  { id: 'tagihan', label: 'Tagihan & Kewajiban', priority: 1 },
  { id: 'tabungan', label: 'Tabungan', priority: 1 },
  { id: 'dana-darurat', label: 'Dana Darurat', priority: 1 },
  { id: 'hiburan', label: 'Hiburan', priority: 3 },
  { id: 'belanja-pribadi', label: 'Belanja Pribadi', priority: 3 },
  { id: 'pendidikan', label: 'Pendidikan & Pengembangan Diri', priority: 2 },
  { id: 'kesehatan', label: 'Kesehatan', priority: 2 },
  { id: 'keluarga', label: 'Kebutuhan Keluarga', priority: 2 },
  { id: 'lainnya', label: 'Pengeluaran Lainnya', priority: 3 },
];

export interface BudgetRecommendationInput {
  routineMonthlyIncome: number;
  mandatoryMonthly: number; // tagihan + cicilan + kewajiban tetap
  dependents: number; // jumlah tanggungan (0 bila tidak ada)
  savingsTargetMonthly: number; // target tabungan per bulan (0 bila tidak ada)
  emergencyMonthlyContribution: number; // kontribusi dana darurat per bulan (0 bila tidak ada)
  historyAvg: Record<string, number>; // rata-rata bulanan per kategori transaksi
  monthsOfHistory: number; // 0 bila belum ada riwayat
  // Kalau diisi (dari planningCategoryDefsFromHistory), tabel dibangun dari
  // kategori transaksi pengguna sendiri. Kalau kosong, pakai template tetap
  // (untuk pengguna baru tanpa riwayat).
  categoryDefs?: PlanningCategoryDef[];
}

export interface BudgetRecommendation {
  categories: PlanningCategory[];
  totalAllocated: number;
  incomeUsed: number;
  remaining: number;
  overBudget: boolean;
  overBy: number;
  reducedCategories: string[];
  notes: string[];
  basis: string;
}

function roundToThousand(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n / 1000) * 1000;
}

// Pangsa kebutuhan menyesuaikan tingkat pendapatan (bukan persentase tetap):
// pendapatan kecil -> pangsa kebutuhan lebih besar; pendapatan besar ->
// pangsa kebutuhan mengecil dan ruang tabungan/hiburan membesar.
function needShare(income: number, low: number, mid: number, high: number): number {
  if (income <= 0) return mid;
  if (income <= 3_000_000) return low;
  if (income <= 7_000_000) return mid;
  return high;
}

export function recommendBudgetAllocation(
  input: BudgetRecommendationInput
): BudgetRecommendation {
  const income = Math.max(0, Math.floor(input.routineMonthlyIncome));
  const mandatory = Math.max(0, Math.floor(input.mandatoryMonthly));
  const dependents = Math.max(0, Math.floor(input.dependents));
  const notes: string[] = [];
  const history = input.historyAvg || {};
  const hasHistory = (input.monthsOfHistory || 0) >= 1;

  const depBump = Math.min(0.12, dependents * 0.03); // tiap tanggungan +3% kebutuhan, maks +12%

  // Daftar kategori yang dipakai: dari riwayat pengguna kalau diberikan,
  // kalau tidak template tetap (pengguna baru tanpa riwayat).
  const defs: PlanningCategoryDef[] = input.categoryDefs ?? PLANNING_CATEGORY_DEFS;
  const defById = new Map(defs.map((d) => [d.id, d]));

  const get = (id: string): number => {
    // Kategori dari riwayat: jumlahnya = rata-rata bulanan kategori itu
    // sendiri, tanpa rumus perkiraan apa pun.
    const def = defById.get(id);
    if (def?.fromHistory) return def.historyAmount || 0;
    switch (id) {
      case 'kebutuhan-pokok': {
        const h = history['Kebutuhan Harian'] || 0;
        if (hasHistory && h > 0) return h;
        return income * (needShare(income, 0.18, 0.14, 0.1) + depBump);
      }
      case 'makanan': {
        const h = history['Makanan & Minuman'] || 0;
        if (hasHistory && h > 0) return h;
        return income * (needShare(income, 0.3, 0.25, 0.2) + depBump);
      }
      case 'transportasi': {
        const h = history['Transportasi'] || 0;
        if (hasHistory && h > 0) return h;
        return income * needShare(income, 0.1, 0.08, 0.06);
      }
      case 'tagihan':
        return mandatory;
      case 'tabungan':
        return Math.max(input.savingsTargetMonthly || 0, income * 0.1);
      case 'dana-darurat':
        return input.emergencyMonthlyContribution || 0;
      case 'hiburan': {
        const h = history['Hiburan'] || 0;
        if (hasHistory && h > 0) return h;
        return income * needShare(income, 0.03, 0.05, 0.08);
      }
      case 'belanja-pribadi': {
        const h = history['Skincare'] || 0;
        if (hasHistory && h > 0) return h;
        return income * needShare(income, 0.03, 0.05, 0.06);
      }
      case 'pendidikan': {
        const h = history['Pendidikan'] || 0;
        if (hasHistory && h > 0) return h;
        return income * 0.03;
      }
      case 'kesehatan': {
        const h = history['Kesehatan'] || 0;
        if (hasHistory && h > 0) return h;
        return income * 0.03;
      }
      case 'keluarga':
        return dependents > 0 ? income * (0.05 + 0.02 * Math.min(dependents, 3)) : 0;
      case 'lainnya': {
        const h = history['Lainnya'] || 0;
        if (hasHistory && h > 0) return h;
        return income * 0.02;
      }
      default:
        return 0;
    }
  };

  let categories: PlanningCategory[] = defs.map((d) => ({
    id: d.id,
    label: d.label,
    amount: roundToThousand(get(d.id)),
    priority: d.priority,
    isCustom: false,
  }));

  // Tabungan + Dana Darurat selalu ada sebagai baris khusus (bukan kategori
  // belanja), di akhir daftar — kalau belum ada di defs, tambahkan.
  for (const special of [
    { id: 'tabungan', label: 'Tabungan' },
    { id: 'dana-darurat', label: 'Dana Darurat' },
  ] as const) {
    if (!categories.some((c) => c.id === special.id)) {
      categories.push({
        id: special.id,
        label: special.label,
        amount: roundToThousand(get(special.id)),
        priority: 1,
        isCustom: false,
      });
    }
  }

  const totalOf = (cats: PlanningCategory[]) => cats.reduce((s, c) => s + c.amount, 0);
  let total = totalOf(categories);
  const reducedCategories: string[] = [];

  // Tabungan dan dana darurat TIDAK BOLEH disentuh sama sekali — bukan cuma
  // kebutuhan wajib (prioritas 1). Kalau total masih melebihi pendapatan
  // setelah semua kategori fleksibel dipangkas, laporkan over-budget dengan
  // jujur, jangan korbankan tabungan.
  const PROTECTED_IDS = new Set(['tabungan', 'dana-darurat']);
  if (income > 0 && total > income) {
    for (const prio of [3, 2] as const) {
      for (const c of categories) {
        if (total <= income) break;
        if (c.priority !== prio || c.amount <= 0) continue;
        if (PROTECTED_IDS.has(c.id)) continue;
        // Lantai kebutuhan: bagian Kebutuhan sebuah kategori tidak pernah
        // dipangkas — hanya bagian Keinginannya yang boleh turun (untuk
        // kategori template, lantainya 0 seperti sebelumnya).
        const floor = defById.get(c.id)?.needsFloor || 0;
        const cuttable = Math.max(0, c.amount - floor);
        const cut = Math.min(cuttable, total - income);
        if (cut <= 0) continue;
        c.amount -= cut;
        total -= cut;
        if (!reducedCategories.includes(c.label)) reducedCategories.push(c.label);
      }
      if (total <= income) break;
    }
  }

  // Sisa pembulatan: sesuaikan di "Pengeluaran Lainnya" supaya total pas.
  const roundedTotal = totalOf(categories);
  if (roundedTotal !== total) {
    const diff = total - roundedTotal;
    const other = categories.find((c) => c.id === 'lainnya');
    if (other) other.amount = Math.max(0, other.amount + diff);
    total = totalOf(categories);
  }

  const overBudget = income > 0 && total > income;
  const overBy = overBudget ? total - income : 0;
  const remaining = Math.max(0, income - total);

  if (income <= 0) {
    notes.push('Pendapatan rutin belum terisi. Isi sumber pendapatan di tab Pendapatan.');
  } else if (overBudget) {
    notes.push(
      `Total melebihi pendapatan sebesar ${overBy.toLocaleString('id-ID')}. ` +
        'Tabungan dan dana darurat tidak disentuh.'
    );
  }
  if (reducedCategories.length > 0) {
    notes.push(`Diturunkan: ${reducedCategories.join(', ')}.`);
  }
  if (!hasHistory) {
    notes.push('Belum ada riwayat. Rekomendasi memakai perkiraan.');
  }
  if (dependents > 0) {
    notes.push(`Tanggungan ${dependents} orang sudah diperhitungkan.`);
  }
  if (remaining > 0) {
    notes.push(`Sisa ${remaining.toLocaleString('id-ID')} belum dialokasikan.`);
  }

  const basis =
    `Pendapatan Rp${income.toLocaleString('id-ID')}/bulan` +
    ` · kewajiban Rp${mandatory.toLocaleString('id-ID')}/bulan` +
    ` · ${dependents} tanggungan` +
    (hasHistory ? ` · riwayat ${input.monthsOfHistory} bulan.` : ' · tanpa riwayat.') +
    (input.categoryDefs ? ' Kategori dari riwayat transaksimu.' : '');

  return {
    categories,
    totalAllocated: total,
    incomeUsed: income,
    remaining,
    overBudget,
    overBy,
    reducedCategories,
    notes,
    basis,
  };
}

// ---------------------------------------------------------------------------
// Emergency Fund Planner
// ---------------------------------------------------------------------------

export interface EmergencyFundEntry {
  id: string;
  date: string; // YYYY-MM-DD
  type: 'deposit' | 'withdraw';
  amount: number;
  note: string;
  isEmergency: boolean; // penarikan darurat (true) atau bukan
  // Dari mana uang penarikan diambil (auto-balancing tunai & digital),
  // mis. "Tunai Rp52.500 + Digital Rp47.500". Hanya untuk penarikan.
  source?: string;
}

export interface EmergencyFundState {
  targetMonths: number; // 3, 6, 9, 12, atau khusus
  mandatoryMonthly: number;
  currentAmount: number;
  monthlyContribution: number;
  history: EmergencyFundEntry[];
  updatedAt: string;
}

export interface EmergencyFundPlan {
  targetMonths: number;
  mandatoryMonthly: number;
  targetAmount: number;
  currentAmount: number;
  remaining: number;
  percent: number;
  monthlyContribution: number;
  monthsToTarget: number; // -1 bila kontribusi 0 dan belum tercapai
  etaDate: string | null;
  status: 'Tercapai' | 'Berjalan' | 'Belum Dimulai';
}

export function planEmergencyFund(
  state: EmergencyFundState,
  today: Date = new Date()
): EmergencyFundPlan {
  const mandatory = Math.max(0, Math.floor(state.mandatoryMonthly));
  const months = Math.max(1, Math.floor(state.targetMonths) || 3);
  const targetAmount = mandatory * months;
  const current = Math.max(0, Math.floor(state.currentAmount));
  const remaining = Math.max(0, targetAmount - current);
  const percent = targetAmount > 0 ? Math.min(100, Math.round((current / targetAmount) * 100)) : 0;
  const contribution = Math.max(0, Math.floor(state.monthlyContribution));
  let monthsToTarget = -1;
  let etaDate: string | null = null;
  if (remaining <= 0) {
    monthsToTarget = 0;
    etaDate = today.toISOString().slice(0, 10);
  } else if (contribution > 0) {
    monthsToTarget = Math.ceil(remaining / contribution);
    const eta = new Date(today.getFullYear(), today.getMonth() + monthsToTarget, today.getDate());
    etaDate = eta.toISOString().slice(0, 10);
  }
  return {
    targetMonths: months,
    mandatoryMonthly: mandatory,
    targetAmount,
    currentAmount: current,
    remaining,
    percent,
    monthlyContribution: contribution,
    monthsToTarget,
    etaDate,
    status: remaining <= 0 ? 'Tercapai' : current > 0 ? 'Berjalan' : 'Belum Dimulai',
  };
}

// Saran kontribusi dana darurat: 5% dari total pemasukan per bulan
// (pilihan pengguna, 2026-12-15), dibatasi sisa target — kalau sisa
// tinggal sedikit, sarannya sebesar sisanya saja supaya tidak melebihi
// target. Bukan 20% dari sisa uang lagi: aturan lama itu bikin iurannya
// Rp109.333/bulan, dan ditambah tabungan Rp300.000 berarti 47% pemasukan
// disisihkan — itu yang bikin rencana anggaran jebol.
export const EMERGENCY_CONTRIBUTION_INCOME_SHARE = 0.05;

export function suggestEmergencyContribution(
  remaining: number,
  routineMonthlyIncome: number
): number {
  if (remaining <= 0 || routineMonthlyIncome <= 0) return 0;
  return Math.min(
    Math.floor(routineMonthlyIncome * EMERGENCY_CONTRIBUTION_INCOME_SHARE),
    Math.floor(remaining)
  );
}

// Penyeimbang saat rencana anggaran melebihi pemasukan: jeda kontribusi
// dana darurat PENUH ke 0 dulu, sebelum menyentuh yang lain. Bukan
// dipangkas sebagian: sisanya tetap di kas/digital pengguna (pilihan
// pengguna 2026-12-15), bukan dialihkan ke dana darurat. Tabungan TIDAK
// PERNAH dipangkas di sini — itu pilihan pengguna sendiri, bukan
// pemangkasan otomatis. Kebutuhan wajib juga tidak disentuh. Kalau dana
// darurat sudah 0 tapi rencana masih melebihi, sisanya dilaporkan apa
// adanya lewat remainingOverBy.
export function balancePlanByPausingEmergencyFund<T extends { id: string; amount: number }>(
  categories: T[],
  income: number
): { categories: T[]; pausedAmount: number; remainingOverBy: number } {
  const total = categories.reduce((s, c) => s + c.amount, 0);
  const overBy = total - income;
  if (overBy <= 0 || income <= 0) {
    return { categories, pausedAmount: 0, remainingOverBy: 0 };
  }
  const ef = categories.find((c) => c.id === 'dana-darurat');
  if (!ef || ef.amount <= 0) {
    return { categories, pausedAmount: 0, remainingOverBy: overBy };
  }
  const next = categories.map((c) =>
    c.id === 'dana-darurat' ? { ...c, amount: 0 } : c
  );
  return {
    categories: next,
    pausedAmount: ef.amount,
    remainingOverBy: Math.max(0, overBy - ef.amount),
  };
}

// Target tabungan bulanan otomatis: pilihan pengguna yang tersimpan menang
// atas deteksi riwayat; kalau belum pernah diatur, pakai deteksi setoran.
export function resolveAutoSavingsTarget(
  storedPreference: number | null,
  detected: number
): number {
  if (
    storedPreference !== null &&
    Number.isFinite(storedPreference) &&
    storedPreference >= 0
  ) {
    return Math.floor(storedPreference);
  }
  return Math.max(0, Math.floor(detected));
}

// Rencana penarikan dana darurat dengan auto-balancing tunai & digital.
// Dana darurat itu label di atas uang yang sama (tunai + digital di luar
// tabungan), jadi penarikan tidak boleh mentok hanya karena catatannya masih
// Rp0: selama uang tunai + digital mencukupi, penarikan bisa — tunai dipakai
// dulu, kekurangannya dari digital. Tabungan (SeaBank) tidak pernah dipakai.
// Yang berkurang dari catatan dana daruratnya mentok di 0 (tidak negatif).
export function planEmergencyWithdrawal(
  amount: number,
  currentAmount: number,
  cashBalance: number,
  spendableDigital: number
): {
  allowed: boolean;
  cashPart: number;
  digitalPart: number;
  newCurrentAmount: number;
  available: number;
} {
  const cash = Math.max(0, cashBalance);
  const digital = Math.max(0, spendableDigital);
  const available = cash + digital;
  const current = Math.max(0, currentAmount);
  if (amount <= 0 || amount > available) {
    return { allowed: false, cashPart: 0, digitalPart: 0, newCurrentAmount: current, available };
  }
  const cashPart = Math.min(amount, cash);
  const digitalPart = amount - cashPart;
  return { allowed: true, cashPart, digitalPart, newCurrentAmount: Math.max(0, current - amount), available };
}

// Saran penyesuaian yang realistis saat total anggaran melebihi pendapatan.
// Target tabungan pengguna DIPERTAHANKAN sebagai preferensi awal — saran
// tidak pernah menganggap target boleh dikurangi begitu saja. Yang ditampilkan:
// konsekuensi mempertahankan target (perlu tambahan pemasukan sebesar
// selisihnya) + alternatif kalau pengguna MEMILIH mengubahnya. Kebutuhan
// wajib TIDAK PERNAH disarankan untuk dipangkas (sesuai prioritas 1 dan
// tabungan/dana darurat yang dilindungi). Ini PILIHAN untuk pengguna —
// bukan pemangkasan otomatis. Generik: semua nominal dari parameter,
// tidak ada angka yang di-hardcode.
export function overBudgetSuggestions(
  categories: { id: string; amount: number }[],
  income: number
): string[] {
  const total = categories.reduce((s, c) => s + c.amount, 0);
  const overBy = total - income;
  if (overBy <= 0 || income <= 0) return [];
  const savings = categories.find((c) => c.id === 'tabungan')?.amount ?? 0;
  const ef = categories.find((c) => c.id === 'dana-darurat')?.amount ?? 0;
  const fmt = (n: number) => n.toLocaleString('id-ID');
  if (savings + ef < overBy) {
    return [
      `Kebutuhan wajib saja sudah melebihi pendapatan sebesar Rp${fmt(overBy - savings - ef)} — perlu tambahan pemasukan.`,
    ];
  }
  const out: string[] = [];
  if (savings > 0) {
    out.push(
      `Pertahankan target tabungan Rp${fmt(savings)}/bulan — perlu tambahan pemasukan Rp${fmt(overBy)}/bulan.`
    );
  }
  if (savings >= overBy) {
    out.push(`Atau turunkan target tabungan menjadi Rp${fmt(savings - overBy)}/bulan.`);
  } else if (savings > 0) {
    out.push(
      `Atau tunda kontribusi dana darurat Rp${fmt(ef)}/bulan dan turunkan target tabungan menjadi Rp${fmt(savings + ef - overBy)}/bulan.`
    );
  } else {
    out.push(
      `Atau turunkan kontribusi dana darurat menjadi Rp${fmt(ef - overBy)}/bulan (dari Rp${fmt(ef)}).`
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Anggaran harian / mingguan / bulanan
// ---------------------------------------------------------------------------

export interface MonthlyBreakdownItem {
  label: string;
  monthly: number; // jatah bulan itu untuk kategori ini
  usual: number; // rata-rata bulanannya dari riwayat (0 kalau belum ada riwayat)
  visits: { min: number; max: number } | null; // rentang hari kunjungan/bulan
  perVisit: number | null; // jatah per hari belanja (jatah bulanan dibagi hari kunjungan)
  corrected?: boolean; // hari belanja dikoreksi manual (ada yang lupa dicatat)
  recordedVisits?: { min: number; max: number } | null; // rentang tercatat sebelum koreksi
}

export interface PeriodBudgets {
  flexibleMonthly: number;
  daily: number;
  weekly: number;
  monthly: number;
  daysInMonth: number;
  monthlyBreakdown: MonthlyBreakdownItem[];
  allowanceTotal: number; // jumlah semua jatah (bisa melebihi fleksibel)
}

export function daysInMonth(year: number, monthZeroBased: number): number {
  return new Date(year, monthZeroBased + 1, 0).getDate();
}

// Cadangan jatah: tiap pos dilebihkan 25% dari biasanya supaya tidak mepet,
// lalu dibulatkan KE ATAS ke kelipatan Rp5.000 supaya gampang dibaca.
// Contoh: makan biasanya Rp142.667 -> 142.667 x 1,25 = 178.334 -> Rp180.000.
export const ALLOWANCE_BUFFER = 1.25;
export const ALLOWANCE_ROUND = 5000;

export function roundUpAllowance(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.ceil(n / ALLOWANCE_ROUND) * ALLOWANCE_ROUND;
}

// Anggaran fleksibel bulanan -> harian (pakai jumlah hari aktual bulan itu)
// dan mingguan. Rincian jatah bulanan per kategori mengikuti riwayat.
// Riwayat yang dipakai rincian jatah bulanan. Aturannya generik (berbasis
// kategori + sifat Kebutuhan/Keinginan dari kolom Jenis), tanpa nama item
// atau tempat tertentu:
// - needsAvg: rata-rata/bulan per kategori, HANYA belanja Kebutuhan.
// - wantsAvg: rata-rata/bulan SEMUA belanja Keinginan (dari kategori apa
//   pun) — inilah Jajan.
// - needsVisits: rentang hari kunjungan/bulan per kategori (Kebutuhan).
// - wantsVisits: rentang hari kunjungan/bulan semua Keinginan.
export interface BreakdownHistory {
  needsAvg: Record<string, number>;
  wantsAvg: number;
  needsVisits: Record<string, { min: number; max: number }>;
  wantsVisits: { min: number; max: number } | null;
}

export const EMPTY_BREAKDOWN_HISTORY: BreakdownHistory = {
  needsAvg: {},
  wantsAvg: 0,
  needsVisits: {},
  wantsVisits: null,
};

export function computePeriodBudgets(
  flexibleMonthly: number,
  year: number,
  monthZeroBased: number,
  history: BreakdownHistory = EMPTY_BREAKDOWN_HISTORY,
  dailyShares: { label: string; share: number }[] = [
    { label: 'Makan & Minuman', share: 0.45 },
    { label: 'Transportasi', share: 0.2 },
    { label: 'Jajan', share: 0.25 },
    { label: 'Harian lain', share: 0.1 },
  ],
  // Koreksi jumlah hari belanja/bulan per kategori (label -> hari). Dipakai
  // kalau ada belanja yang lupa dicatat: pengeluaran per kali belanja di
  // riwayat sudah benar, yang kurang hanya jumlah harinya. Contoh: makan
  // tercatat ±8–9 hari/bulan padahal sebenarnya 12 hari/bulan (3x seminggu)
  // -> biasanya dikoreksi dari Rp142.667 menjadi Rp201.412, jatahnya
  // Rp255.000/bulan (bukan Rp180.000). Tanpa koreksi, pakai data tercatat.
  visitDayOverrides: Record<string, number> = {}
): PeriodBudgets {
  const flex = Math.max(0, Math.floor(flexibleMonthly));
  const days = daysInMonth(year, monthZeroBased);
  // Pembagian harian HANYA untuk total uang fleksibel bulanan (Rp536.667/31
  // = Rp17.312/hari). Per kategori TIDAK dibagi hari — rinciannya per bulan.
  const daily = roundRupiah(flex / days);
  const weekly = roundRupiah((flex * 7) / days);
  // Rincian jatah BULANAN per kategori: ikuti kebiasaan belanja pengguna
  // dari riwayat 3 bulan terakhir — BUKAN pembagian tetap dan BUKAN per hari.
  // Per hari tidak masuk akal untuk belanja yang sifatnya per sekali beli
  // (sekali makan 12–15rb, sekali isi bensin 30–38rb): dibagi 31 hari jadi
  // Rp4.853/hari, padahal tidak ada makanan seharga itu.
  // - Makan & Minuman: HANYA kategori Makanan & Minuman dengan sifat
  //   Kebutuhan (kantin rutin). Item Keinginan (kopi, roti, wafer) tidak
  //   ikut ke sini.
  // - Jajan: SEMUA belanja dengan sifat Keinginan, dari kategori apa pun
  //   (kopi/roti/wafer, bioskop, turnamen, parkir nongkrong).
  // - Hiburan tidak lagi punya baris sendiri: isinya sudah termasuk di
  //   Jajan (bioskop & turnamen sifatnya Keinginan).
  // - Tiap kategori kebutuhan lain (internet, skincare, kesehatan, ...)
  //   jadi baris SENDIRI — tidak lagi digabung jadi "Harian lain".
  // - Jatah tiap pos = biasanya + cadangan 25%, dibulatkan ke atas ke
  //   kelipatan Rp5.000 (supaya longgar dan gampang dibaca). Total jatah
  //   BOLEH melebihi uang fleksibel — ditampilkan apa adanya di halaman
  //   (total jatah vs uang fleksibel + selisihnya), bukan dipaksa pas
  //   dengan mengecilkan jatah di bawah biasanya.
  // Frekuensi (±Nx/bulan) adalah rentang hari kunjungan per bulan, bukan
  // jumlah baris. Kalau belum ada riwayat, pakai pembagian tetap.
  const { needsAvg, wantsAvg, needsVisits, wantsVisits } = history;
  // Kategori kebutuhan di luar Makan & Transportasi, urut dari yang terbesar.
  const otherCats = Object.entries(needsAvg)
    .filter(([cat, v]) => cat !== 'Makanan & Minuman' && cat !== 'Transportasi' && v > 0)
    .sort((a, b) => b[1] - a[1]);
  const historyRows = [
    { label: 'Makan & Minuman', value: needsAvg['Makanan & Minuman'] || 0, visits: needsVisits['Makanan & Minuman'] || null },
    { label: 'Transportasi', value: needsAvg['Transportasi'] || 0, visits: needsVisits['Transportasi'] || null },
    { label: 'Jajan', value: wantsAvg || 0, visits: wantsVisits },
    ...otherCats.map(([cat, v]) => ({ label: cat, value: v, visits: needsVisits[cat] || null })),
  ];
  const historyTotal = historyRows.reduce((s, r) => s + r.value, 0);
  // Jatah per hari belanja: jatah bulanan dibagi rata-rata hari kunjungan
  // bulan itu. Ini angka yang dibandingkan dengan pengeluaran per hari
  // pengguna — BUKAN jatah bulanan dibagi 30. Contoh: makan Rp180.000/bulan
  // untuk ±8–9 hari kantin = ±Rp21.000 per kali makan (sekali makan kantin
  // 12–15rb + air 4rb = 16–19rb), bukan Rp6.000/hari.
  const perVisitOf = (monthly: number, visits: { min: number; max: number } | null): number | null => {
    if (!visits || monthly <= 0) return null;
    const avgVisits = (visits.min + visits.max) / 2;
    if (avgVisits <= 0) return null;
    return roundToThousand(monthly / avgVisits);
  };
  let monthlyBreakdown: MonthlyBreakdownItem[];
  if (historyTotal > 0) {
    monthlyBreakdown = historyRows.map((r) => {
      // Koreksi hari belanja (kalau ada yang lupa dicatat): pengeluaran per
      // kali di riwayat dianggap benar, jadi biasanya bulanan diskalakan
      // sebanding dengan harinya (biasanya_baru = biasanya_lama x hari_baru
      // / hari_tercatat). Tanpa koreksi, pakai angka tercatat apa adanya.
      const recordedAvg = r.visits ? (r.visits.min + r.visits.max) / 2 : 0;
      const overrideDays = visitDayOverrides[r.label];
      const corrected =
        typeof overrideDays === 'number' &&
        Number.isFinite(overrideDays) &&
        overrideDays > 0 &&
        overrideDays <= 31 &&
        recordedAvg > 0;
      const usualValue = corrected ? (r.value / recordedAvg) * overrideDays : r.value;
      const monthly = roundUpAllowance(usualValue * ALLOWANCE_BUFFER);
      const visits = corrected ? { min: overrideDays, max: overrideDays } : r.visits;
      return {
        label: r.label,
        monthly,
        usual: roundRupiah(usualValue),
        visits,
        perVisit: perVisitOf(monthly, visits),
        corrected,
        recordedVisits: corrected ? r.visits : undefined,
      };
    });
  } else {
    const totalShare = dailyShares.reduce((s, x) => s + x.share, 0) || 1;
    monthlyBreakdown = dailyShares.map((x) => ({
      label: x.label,
      monthly: roundRupiah((flex * x.share) / totalShare),
      usual: 0,
      visits: null,
      perVisit: null,
    }));
  }
  const allowanceTotal = monthlyBreakdown.reduce((s, b) => s + b.monthly, 0);
  return { flexibleMonthly: flex, daily, weekly, monthly: flex, daysInMonth: days, monthlyBreakdown, allowanceTotal };
}

// ---------------------------------------------------------------------------
// Budget vs Actual — perbandingan anggaran dan realisasi
// ---------------------------------------------------------------------------

export interface BudgetActualRow {
  category: string;
  limit: number;
  actual: number;
  remaining: number;
  percent: number; // 0..n (bisa >100)
  status: 'Aman' | 'Hampir Habis' | 'Melebihi';
  overBy: number;
}

// Pemetaan kategori transaksi -> pos batas anggaran (untuk realisasi).
// Sebagian kategori transaksi adalah rincian dari satu pos anggaran, bukan
// posnya sendiri: Skincare bagian dari Kebutuhan Pokok (batasnya bernama
// 'Kebutuhan Harian'), Internet bagian dari Tagihan & Kewajiban (batasnya
// 'Tagihan'). Tanpa pemetaan ini realisasinya terbaca Rp0 — bukan karena
// tidak ada belanja, tapi karena nama kategorinya tidak sama persis dengan
// nama batasnya (mis. belanja Skincare Rp59.000 di Desember tidak masuk ke
// baris 'Kebutuhan Harian', Kuota Internet Rp20.000 tidak masuk ke 'Tagihan').
export const BUDGET_ROLLUP: Record<string, string> = {
  Skincare: 'Kebutuhan Harian',
  Internet: 'Tagihan',
};

export function budgetCategoryOf(txCategory: string): string {
  const canonical = canonicalCategoryName(txCategory);
  return BUDGET_ROLLUP[canonical] ?? canonical;
}

// Batas anggaran hanya untuk POS BELANJA: Tabungan dan Dana Darurat bukan
// pengeluaran (uangnya tidak habis dibelanjakan), dan batas 0 tidak ada
// gunanya dilacak — keduanya cuma menghasilkan bar kosong di Anggaran vs
// Realisasi. Dipakai saat "Terapkan sebagai batas anggaran" dan saat
// menampilkan bar, supaya batas lama yang telanjur tersimpan juga hilang.
export function isSpendingBudgetLimit(category: string, monthlyLimit: number): boolean {
  if (!(monthlyLimit > 0)) return false;
  const c = (category || '').trim().toLowerCase();
  return c !== 'tabungan' && c !== 'dana-darurat' && c !== 'dana darurat';
}

export function compareBudgetVsActual(
  limits: { category: string; monthlyLimit: number }[],
  transactions: Transaction[],
  periodKey: string, // 'YYYY-MM'
  warnAt = 75,
  almostAt = 90
): BudgetActualRow[] {
  // Realisasi dikumpulkan dua arah: per nama kategori mentah (untuk batas
  // yang kuncinya nama kategori asli — rencana baru dari riwayat) DAN per
  // pos anggaran rollup (Skincare -> Kebutuhan Harian, Internet -> Tagihan —
  // untuk batas lama dari template). Baris memakai yang terbesar dari
  // keduanya, supaya tidak ada yang terlewat dan tidak ada yang dihitung
  // ganda (rollup sudah mencakup mentahnya).
  const rawActualByCat: Record<string, number> = {};
  const rolledActualByCat: Record<string, number> = {};
  for (const tx of transactions) {
    if (tx.tipe !== 'Pengeluaran') continue;
    if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
    if (!tx.tanggal || tx.tanggal.slice(0, 7) !== periodKey) continue;
    const amt = Number(tx.keluar) || 0;
    if (amt <= 0) continue;
    const cat = canonicalCategoryName(tx.kategori);
    rawActualByCat[cat] = (rawActualByCat[cat] || 0) + amt;
    const bucket = budgetCategoryOf(tx.kategori);
    rolledActualByCat[bucket] = (rolledActualByCat[bucket] || 0) + amt;
  }
  return limits.map((l) => {
    const actual = Math.max(rawActualByCat[l.category] || 0, rolledActualByCat[l.category] || 0);
    const limit = Math.max(0, l.monthlyLimit);
    const percent = limit > 0 ? Math.round((actual / limit) * 100) : actual > 0 ? 100 : 0;
    const status: BudgetActualRow['status'] =
      actual > limit ? 'Melebihi' : percent >= almostAt ? 'Hampir Habis' : 'Aman';
    void warnAt;
    return {
      category: l.category,
      limit,
      actual,
      remaining: limit - actual,
      percent,
      status,
      overBy: Math.max(0, actual - limit),
    };
  });
}
