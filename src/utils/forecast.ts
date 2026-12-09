import { MonthlySummary, Transaction } from '../types/finance';
import { computeMonthlySummaries, isDayOneFixedExpense, linearRegression } from './prediction';
import {
  isSavingsTransaction,
  isTransferTransaction,
  resolveTransactionPeriodKey,
} from './calculations';
import { getMonthLabel } from './formatMoney';

/**
 * SINGLE SOURCE OF TRUTH untuk semua angka prediksi di aplikasi.
 *
 * Satu fungsi — computeSharedForecast — dipakai bersama oleh:
 * - Halaman Prediksi (tab Akhir Bulan Ini & Bulan Depan)
 * - Halaman Optimasi (Dasar Prediksi + baseline LP per kategori)
 * - Halaman Adaptif (MPC, lewat LP)
 * - Halaman Analisis / Overview (kartu Predictive, lewat FinanceContext)
 *
 * Jadi "Prediksi Pemasukan", "Prediksi Pengeluaran", dan "Baseline per
 * Kategori" selalu sama di semua halaman, karena berasal dari perhitungan
 * yang sama. Jangan menghitung ulang angka-angka ini di halaman.
 */

// ---------------------------------------------------------------------------
// Util tanggal & statistik kecil
// ---------------------------------------------------------------------------

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isoMonthOf(d: Date): string {
  return toIsoDate(d).slice(0, 7);
}

export function daysInMonthOf(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

export function dayDiffIso(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00`).getTime();
  const db = new Date(`${b}T00:00:00`).getTime();
  return Math.round((db - da) / 86400000);
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Batasi lonjakan ekstrem (outlier) supaya garis regresi tidak bias. */
export function winsorizeSeries(values: number[]): number[] {
  if (values.length < 3) return values;
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = sorted[Math.floor((sorted.length - 1) * 0.25)];
  const q3 = sorted[Math.floor((sorted.length - 1) * 0.75)];
  const iqr = Math.max(0, q3 - q1);
  const cap = q3 + 1.5 * iqr;
  const med = median(values);
  const hardCap = med > 0 ? med * 2 : cap;
  const finalCap = Math.min(cap, hardCap);
  return values.map((v) => Math.min(v, finalCap));
}

interface RegressionOutcome {
  value: number;
  r2: number;
  method: 'regression' | 'average';
}

/**
 * Regresi Linear kalau data cukup (>= 2 titik), kalau tidak pakai
 * rata-rata berjalan sebagai baseline — tidak pernah NaN.
 */
export function regressionOrAverage(values: number[]): RegressionOutcome {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return { value: 0, r2: 0, method: 'average' };
  if (clean.length === 1) return { value: Math.round(clean[0]), r2: 0, method: 'average' };
  const reg = linearRegression(winsorizeSeries(clean));
  return { value: Math.max(0, reg.nextVal), r2: reg.r2, method: 'regression' };
}

// ---------------------------------------------------------------------------
// Auto-tracking pemasukan rutin
// ---------------------------------------------------------------------------

export function recurringIncomeKey(keterangan: string, kategori: string): string {
  const norm = (keterangan || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${norm}|${(kategori || '').toLowerCase().trim()}`;
}

export type RecurringStatus = 'received' | 'pending' | 'overdue';

// --- Klasifikasi akun untuk proyeksi saldo per kantong ---
// Tunai = uang kertas/koin. Digital = e-wallet & rekening yang bisa
// langsung dipakai belanja (ShopeePay, DANA, GoPay, ...). Tabungan =
// rekening simpanan (SeaBank, ...) — tidak dihitung sebagai uang belanja.
export type AccountKind = 'cash' | 'digital' | 'savings';
export function classifyAccountKind(akun: string): AccountKind {
  const a = (akun || '').toLowerCase().replace(/\s+/g, '');
  if (a === 'cash' || a === 'tunai') return 'cash';
  if (a.includes('seabank') || a.includes('tabungan')) return 'savings';
  return 'digital';
}

/**
 * Tunai tidak boleh minus (batas bawah 0): kalau proyeksi tunai akan minus,
 * kekurangannya diambil dari saldo digital. Jumlah total (tunai + digital)
 * tidak berubah — hanya pindah kantong. Tabungan tidak ikut.
 */
export function applyCashFloor(cash: number, digital: number): { cash: number; digital: number } {
  if (cash >= 0) return { cash, digital };
  return { cash: 0, digital: digital + cash };
}

export interface RecurringIncomeSchedule {
  id: string;
  key: string;
  label: string;
  category: string;
  account: string;
  method: string;
  typicalAmount: number;
  /** Rata-rata nominal per tanggal cair, dipisah per jenis akun (tunai/digital/tabungan). */
  typicalAmountByKind: Record<AccountKind, number>;
  typicalIntervalDays: number;
  occurrences: number;
  months: string[];
  lastDate: string;
  nextExpectedDate: string;
  status: RecurringStatus;
  receivedAmountThisMonth: number;
  /** Jumlah tanggal cair yang belum ada catatannya s.d. akhir bulan ini. */
  pendingCountThisMonth: number;
  pendingAmountThisMonth: number;
  /** Tanggal cair yang diharapkan s.d. akhir bulan ini (ISO), yang belum ada catatannya. */
  pendingDatesThisMonth: string[];
  expectedCountNextMonth: number;
  expectedTotalNextMonth: number;
}

const MIN_RECURRING_AMOUNT = 10000;

/**
 * Deteksi pemasukan berulang dari data historis: dikelompokkan berdasarkan
 * kemiripan keterangan + kategori, lalu dicek keteraturan jarak antar
 * tanggal cair dan konsistensi nominal. Nominal per tanggal diagregasi
 * dulu (dua baris 50rb di tanggal yang sama = satu kali cair 100rb).
 */
export function detectRecurringIncome(
  transactions: Transaction[],
  asOf: Date
): RecurringIncomeSchedule[] {
  const currentPeriod = isoMonthOf(asOf);
  const todayIso = toIsoDate(asOf);
  const [cy, cm] = currentPeriod.split('-').map(Number);
  const endOfMonthIso = `${currentPeriod}-${String(daysInMonthOf(cy, cm)).padStart(2, '0')}`;

  interface Group {
    label: string;
    category: string;
    byDate: Map<string, number>;
    byDateKind: Map<string, Record<AccountKind, number>>;
    lastTx?: Transaction;
  }
  const groups = new Map<string, Group>();

  for (const t of transactions) {
    if (t.tipe !== 'Pemasukan') continue;
    if ((Number(t.masuk) || 0) <= 0) continue;
    if (isTransferTransaction(t) || isSavingsTransaction(t)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.tanggal)) continue;
    const key = recurringIncomeKey(t.keterangan, t.kategori);
    let g = groups.get(key);
    if (!g) {
      g = {
        label: (t.keterangan || '').trim(),
        category: (t.kategori || '').trim() || 'Pemasukan',
        byDate: new Map(),
        byDateKind: new Map(),
      };
      groups.set(key, g);
    }
    g.byDate.set(t.tanggal, (g.byDate.get(t.tanggal) || 0) + (Number(t.masuk) || 0));
    const kind = classifyAccountKind(t.akun);
    const dk = g.byDateKind.get(t.tanggal) || { cash: 0, digital: 0, savings: 0 };
    dk[kind] += Number(t.masuk) || 0;
    g.byDateKind.set(t.tanggal, dk);
    if (!g.lastTx || t.tanggal >= g.lastTx.tanggal) g.lastTx = t;
  }

  const schedules: RecurringIncomeSchedule[] = [];

  for (const [key, g] of groups) {
    const dates = [...g.byDate.keys()].sort();
    if (dates.length < 3) continue;
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))].sort();
    if (months.length < 2) continue;

    const amounts = dates.map((d) => g.byDate.get(d) || 0);
    const medAmount = Math.round(median(amounts));
    if (medAmount < MIN_RECURRING_AMOUNT) continue;
    const withinAmount = amounts.filter((a) => Math.abs(a - medAmount) <= medAmount * 0.2).length;
    if (withinAmount / amounts.length < 0.7) continue;

    const intervals: number[] = [];
    for (let i = 1; i < dates.length; i += 1) {
      intervals.push(dayDiffIso(dates[i - 1], dates[i]));
    }
    const medInterval = median(intervals);
    // Interval 1 hari (cair tiap hari) ikut terdeteksi; batas atas 35 hari
    // tetap untuk pola bulanan.
    if (medInterval < 1 || medInterval > 35) continue;
    const withinInterval = intervals.filter(
      (iv) => Math.abs(iv - medInterval) <= Math.max(2, medInterval * 0.5)
    ).length;
    if (intervals.length > 0 && withinInterval / intervals.length < 0.6) continue;

    const step = Math.max(1, Math.round(medInterval));
    const lastDate = dates[dates.length - 1];
    const nextExpectedDate = addDaysIso(lastDate, step);

    const receivedAmountThisMonth = dates
      .filter((d) => d.slice(0, 7) === currentPeriod)
      .reduce((s, d) => s + (g.byDate.get(d) || 0), 0);

    // Tanggal cair yang diharapkan s.d. akhir bulan ini (mulai dari
    // terakhir cair + interval), yang belum ada catatannya.
    let pendingCountThisMonth = 0;
    const pendingDatesThisMonth: string[] = [];
    let cursor = addDaysIso(lastDate, step);
    while (cursor <= endOfMonthIso) {
      const covered = dates.some((d) => Math.abs(dayDiffIso(d, cursor)) <= 2);
      if (!covered) {
        pendingCountThisMonth += 1;
        pendingDatesThisMonth.push(cursor);
      }
      cursor = addDaysIso(cursor, step);
    }
    const pendingAmountThisMonth = pendingCountThisMonth * medAmount;

    // Status bulan berjalan.
    let status: RecurringStatus;
    if (
      nextExpectedDate <= todayIso &&
      !dates.some((d) => Math.abs(dayDiffIso(d, nextExpectedDate)) <= 2)
    ) {
      status = 'overdue';
    } else if (receivedAmountThisMonth > 0) {
      status = 'received';
    } else {
      status = 'pending';
    }

    const [ty, tm] = currentPeriod.split('-').map(Number);
    const nextPeriodKey =
      tm === 12
        ? `${ty + 1}-01`
        : `${ty}-${String(tm + 1).padStart(2, '0')}`;
    const daysNext = daysInMonthOf(
      Number(nextPeriodKey.slice(0, 4)),
      Number(nextPeriodKey.slice(5, 7))
    );
    // Perkiraan jumlah kali cair bulan depan = hari di bulan depan
    // dibagi interval cair (jadwal berlanjut, apa pun tanggal cair
    // berikutnya — bukan hanya kalau tanggal itu jatuh bulan depan).
    const expectedCountNextMonth = Math.max(0, Math.round(daysNext / medInterval));

    // Rata-rata nominal per tanggal cair, dipisah per jenis akun — untuk
    // membagi pemasukan rutin yang akan datang ke tunai / digital.
    // Dipakai 5 tanggal cair TERAKHIR, karena kantong pencairannya bisa
    // berubah (mis. dulu semua ke tunai, belakangan dibagi ke e-wallet).
    const recentDates = dates.slice(-5);
    const kindTotals: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
    recentDates.forEach((d) => {
      const v = g.byDateKind.get(d) || { cash: 0, digital: 0, savings: 0 };
      kindTotals.cash += v.cash;
      kindTotals.digital += v.digital;
      kindTotals.savings += v.savings;
    });
    const recentCount = Math.max(1, recentDates.length);
    const typicalAmountByKind: Record<AccountKind, number> = {
      cash: Math.round(kindTotals.cash / recentCount),
      digital: Math.round(kindTotals.digital / recentCount),
      savings: Math.round(kindTotals.savings / recentCount),
    };

    schedules.push({
      id: key,
      key,
      label: g.label,
      category: g.category,
      account: g.lastTx?.akun || 'Cash',
      method: g.lastTx?.metode || 'Tunai',
      typicalAmount: medAmount,
      typicalAmountByKind,
      typicalIntervalDays: medInterval,
      occurrences: dates.length,
      months,
      lastDate,
      nextExpectedDate,
      status,
      receivedAmountThisMonth,
      pendingCountThisMonth,
      pendingAmountThisMonth,
      pendingDatesThisMonth,
      expectedCountNextMonth,
      expectedTotalNextMonth: expectedCountNextMonth * medAmount,
    });
  }

  return schedules.sort((a, b) => b.typicalAmount - a.typicalAmount);
}

// ---------------------------------------------------------------------------
// Perkiraan per kategori (Regresi Linear + fallback rata-rata)
// ---------------------------------------------------------------------------

export interface CategoryForecast {
  category: string;
  baseline: number;
  predicted: number;
  /** Rata-rata bulanan kategori ini (dipakai sebagai baseline Real bulan depan). */
  average: number;
  /** R² regresi kategori ini (0 kalau metodenya rata-rata). */
  r2: number;
  trend: 'Naik' | 'Turun' | 'Stabil';
  method: 'regression' | 'average';
}

export function computeCategoryForecasts(
  transactions: Transaction[],
  history: MonthlySummary[]
): CategoryForecast[] {
  const fullMonths = history.filter((m) => !m.isPartial);
  const useMonths = fullMonths.length >= 2 ? fullMonths : history;
  if (useMonths.length === 0) return [];

  const cats = new Set<string>();
  useMonths.forEach((m) => {
    transactions
      .filter(
        (t) =>
          resolveTransactionPeriodKey(t) === m.periodKey &&
          t.tipe === 'Pengeluaran' &&
          !isTransferTransaction(t) &&
          !isSavingsTransaction(t)
      )
      .forEach((t) => cats.add((t.kategori || '').trim() || 'Lainnya'));
  });

  const out: CategoryForecast[] = [];
  cats.forEach((cat) => {
    const vals = useMonths.map((m) =>
      transactions
        .filter(
          (t) =>
            resolveTransactionPeriodKey(t) === m.periodKey &&
            (t.kategori || '').trim() === cat &&
            t.tipe === 'Pengeluaran' &&
            !isTransferTransaction(t) &&
            !isSavingsTransaction(t)
        )
        .reduce((s, t) => s + (Number(t.keluar) || 0), 0)
    );
    const outcome = regressionOrAverage(vals);
    const lastVal = vals[vals.length - 1] || 0;
    const average =
      vals.length > 0
        ? Math.round(vals.reduce((s, v) => s + v, 0) / vals.length)
        : 0;
    const diff = outcome.value - lastVal;
    const threshold = Math.max(10000, lastVal * 0.05);
    const trend: CategoryForecast['trend'] =
      diff > threshold ? 'Naik' : diff < -threshold ? 'Turun' : 'Stabil';
    out.push({
      category: cat,
      baseline: lastVal,
      predicted: outcome.value,
      average,
      r2: outcome.r2,
      trend,
      method: outcome.method,
    });
  });

  return out.sort((a, b) => b.predicted - a.predicted);
}

// ---------------------------------------------------------------------------
// Perkiraan akhir bulan berjalan (real-time)
// ---------------------------------------------------------------------------

export interface EndOfMonthForecast {
  period: string;
  periodLabel: string;
  elapsedDays: number;
  remainingDays: number;
  daysInMonth: number;
  incomeRecorded: number;
  incomeRoutinePending: number;
  incomeVariableProjected: number;
  incomeTotal: number;
  expenseRecorded: number;
  expenseDailyAverage: number;
  expenseFixed: number;
  expenseVariableDailyAverage: number;
  expenseProjected: number;
  expenseTotal: number;
  balanceProjected: number;
}

// ---------------------------------------------------------------------------
// Perbandingan Prediksi Real & AI (Hybrid)
// ---------------------------------------------------------------------------

export interface RealVsAiTriple {
  income: number;
  expense: number;
  balance: number;
}

/**
 * Dua cara memprediksi, berdampingan:
 * - Real: fakta berjalan — realisasi + run-rate harian + jadwal rutin
 *   yang sudah terkunci. Untuk bulan depan: baseline rutin + rata-rata.
 * - AI: model statistik — Regresi Linear atas histori multi-bulan
 *   (pemasukan Hybrid + regresi per kategori untuk pengeluaran).
 */
export interface RealVsAiComparison {
  eomReal: RealVsAiTriple;
  eomAi: RealVsAiTriple;
  nextReal: RealVsAiTriple;
  nextAi: RealVsAiTriple;
  /** Bulan penuh terakhir sebelum bulan berjalan (pembanding MoM). */
  lastMonth: {
    periodKey: string;
    periodLabel: string;
    income: number;
    expense: number;
    balance: number;
  } | null;
}

export interface DailyProjectionPoint {
  day: number;
  label: string;
  incomeActual: number | null;
  expenseActual: number | null;
  incomeReal: number | null;
  expenseReal: number | null;
  incomeAi: number | null;
  expenseAi: number | null;
  /** Ada tanggal cair rutin yang diharapkan di hari ini. */
  routineSpike: boolean;
}

export interface EomCategoryRow {
  category: string;
  realized: number;
  additionalReal: number;
  totalReal: number;
  totalAi: number;
  baseline: number;
  status: 'Aman' | 'Waspada';
}

/**
 * Proyeksi kategori akhir bulan berjalan (run-rate per kategori).
 * Jumlah additionalReal per kategori = additionalReal total pengeluaran,
 * karena rumusnya linear (realisasi / hari berlalu × sisa hari).
 */
export function computeEndOfMonthCategoryTable(
  transactions: Transaction[],
  currentPeriod: string,
  elapsedDays: number,
  remainingDays: number,
  categoryForecasts: CategoryForecast[],
  expectedAdditionalTotal: number
): EomCategoryRow[] {
  const byForecast = new Map(categoryForecasts.map((c) => [c.category, c]));
  const cats = new Set<string>();
  transactions
    .filter(
      (t) =>
        resolveTransactionPeriodKey(t) === currentPeriod &&
        t.tipe === 'Pengeluaran' &&
        !isTransferTransaction(t) &&
        !isSavingsTransaction(t)
    )
    .forEach((t) => cats.add((t.kategori || '').trim() || 'Lainnya'));
  categoryForecasts.forEach((c) => cats.add(c.category));

  const rows: EomCategoryRow[] = [];
  cats.forEach((cat) => {
    const realized = transactions
      .filter(
        (t) =>
          resolveTransactionPeriodKey(t) === currentPeriod &&
          (t.kategori || '').trim() === cat &&
          t.tipe === 'Pengeluaran' &&
          !isTransferTransaction(t) &&
          !isSavingsTransaction(t)
      )
      .reduce((s, t) => s + (Number(t.keluar) || 0), 0);
    // Sama seperti total akhir bulan: biaya tetap awal bulan di kategori
    // ini (mis. Skincare/Kuota tgl 1) hanya dihitung sekali, tidak
    // diekstrapolasi per hari — hanya bagian variabel yang di-run-rate.
    const fixedInCat = transactions
      .filter(
        (t) =>
          resolveTransactionPeriodKey(t) === currentPeriod &&
          (t.kategori || '').trim() === cat &&
          t.tipe === 'Pengeluaran' &&
          !isTransferTransaction(t) &&
          !isSavingsTransaction(t) &&
          isDayOneFixedExpense(t)
      )
      .reduce((s, t) => s + (Number(t.keluar) || 0), 0);
    const variableInCat = Math.max(0, realized - fixedInCat);
    const additionalReal = Math.round((variableInCat / Math.max(1, elapsedDays)) * remainingDays);
    const totalReal = realized + additionalReal;
    const fc = byForecast.get(cat);
    const totalAi = fc ? fc.predicted : 0;
    const baseline = fc ? fc.baseline : 0;
    rows.push({
      category: cat,
      realized,
      additionalReal,
      totalReal,
      totalAi,
      baseline,
      status: baseline > 0 && totalReal > baseline * 1.1 ? 'Waspada' : 'Aman',
    });
  });
  // Samakan jumlah kolom tambahan dengan total proyeksi pengeluaran:
  // pembulatan per kategori bisa selisih beberapa rupiah — selisihnya
  // ditaruh di baris terbesar supaya total tabel = angka kartu.
  const totalAdditional = rows.reduce((s, r) => s + r.additionalReal, 0);
  const residual = expectedAdditionalTotal - totalAdditional;
  if (residual !== 0 && rows.length > 0) {
    const biggest = rows.reduce((a, b) => (b.totalReal > a.totalReal ? b : a));
    biggest.additionalReal += residual;
    biggest.totalReal += residual;
  }
  return rows.sort((a, b) => b.totalReal - a.totalReal);
}

// ---------------------------------------------------------------------------
// Proyeksi saldo per kantong (tunai & digital di luar tabungan)
// ---------------------------------------------------------------------------

export interface AccountBalanceProjection {
  /** Proyeksi saldo tunai di akhir periode. */
  cash: number;
  /** Proyeksi saldo digital (di luar tabungan) di akhir periode. */
  digital: number;
}

export interface AccountProjection {
  /** Saldo saat ini (tunai & digital di luar tabungan). */
  current: AccountBalanceProjection;
  /** Proyeksi akhir bulan ini. */
  eom: AccountBalanceProjection;
  /** Proyeksi akhir bulan depan. */
  next: AccountBalanceProjection;
}

// ---------------------------------------------------------------------------
// Hasil gabungan (single source of truth)
// ---------------------------------------------------------------------------

export interface SharedForecast {
  available: boolean;
  asOf: string;
  currentPeriod: string;
  nextPeriod: string;
  nextPeriodLabel: string;
  history: MonthlySummary[];
  fullMonthsCount: number;
  nextMonthIncomeRoutine: number;
  nextMonthIncomeVariable: number;
  nextMonthIncome: number;
  nextMonthExpense: number;
  nextMonthBalance: number;
  r2Income: number;
  r2Expense: number;
  confidenceLevel: 'Tinggi' | 'Sedang' | 'Rendah';
  confidenceReason: string;
  categoryForecasts: CategoryForecast[];
  recurring: RecurringIncomeSchedule[];
  endOfMonth: EndOfMonthForecast;
  accountProjection: AccountProjection;
  realVsAi: RealVsAiComparison;
  dailyProjection: DailyProjectionPoint[];
  eomCategories: EomCategoryRow[];
}

export function computeSharedForecast(
  transactions: Transaction[],
  asOf: Date = new Date()
): SharedForecast {
  const asOfIso = toIsoDate(asOf);
  const currentPeriod = isoMonthOf(asOf);
  const [cy, cm] = currentPeriod.split('-').map(Number);
  const nextPeriod =
    cm === 12 ? `${cy + 1}-01` : `${cy}-${String(cm + 1).padStart(2, '0')}`;
  const daysInMonth = daysInMonthOf(cy, cm);
  const elapsedDays = Math.max(1, Math.min(daysInMonth, asOf.getDate()));
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);

  const history = computeMonthlySummaries(transactions);
  const fullMonths = history.filter((m) => !m.isPartial);
  const fullMonthsCount = fullMonths.length;

  const recurring = detectRecurringIncome(transactions, asOf);
  const recurringKeys = new Set(recurring.map((s) => s.key));

  // --- Pemasukan bulan depan (Hybrid) ---
  const nextMonthIncomeRoutine = recurring.reduce(
    (s, r) => s + r.expectedTotalNextMonth,
    0
  );

  const variableByMonth = fullMonths.map((m) => {
    const routineThisMonth = transactions
      .filter(
        (t) =>
          resolveTransactionPeriodKey(t) === m.periodKey &&
          t.tipe === 'Pemasukan' &&
          recurringKeys.has(recurringIncomeKey(t.keterangan, t.kategori))
      )
      .reduce((s, t) => s + (Number(t.masuk) || 0), 0);
    return Math.max(0, m.income - routineThisMonth);
  });
  const variableOutcome = regressionOrAverage(variableByMonth);
  const nextMonthIncomeVariable = variableOutcome.value;
  const nextMonthIncome = nextMonthIncomeRoutine + nextMonthIncomeVariable;

  // --- Pengeluaran bulan depan (Regresi per kategori, dijumlah) ---
  const categoryForecasts = computeCategoryForecasts(transactions, history);
  const nextMonthExpense = categoryForecasts.reduce((s, c) => s + c.predicted, 0);

  // R² dari regresi total (untuk label keyakinan).
  const incomeOutcome = regressionOrAverage(fullMonths.map((m) => m.income));
  const expenseOutcome = regressionOrAverage(fullMonths.map((m) => m.expense));

  const nextMonthBalance = nextMonthIncome - nextMonthExpense;

  const confidenceLevel: SharedForecast['confidenceLevel'] =
    fullMonthsCount >= 4 ? 'Tinggi' : fullMonthsCount >= 2 ? 'Sedang' : 'Rendah';
  const confidenceReason =
    history.length === 0
      ? 'Belum ada data transaksi sama sekali.'
      : fullMonthsCount >= 2
        ? `Dihitung dari ${fullMonthsCount} bulan penuh historis (${fullMonths.map((m) => m.periodLabel).join(', ')}).${
            fullMonthsCount < 4 ? ' Keyakinan naik ke Tinggi setelah tersedia 4 bulan penuh.' : ''
          }`
        : `Data baru ${history.length} bulan — memakai rata-rata berjalan sebagai baseline.`;

  // --- Akhir bulan ini (real-time) ---
  const monthTx = transactions.filter(
    (t) => resolveTransactionPeriodKey(t) === currentPeriod
  );
  const incomeRecorded = monthTx
    .filter((t) => t.tipe === 'Pemasukan' && !isTransferTransaction(t) && !isSavingsTransaction(t))
    .reduce((s, t) => s + (Number(t.masuk) || 0), 0);
  const routineReceivedThisMonth = recurring.reduce(
    (s, r) => s + r.receivedAmountThisMonth,
    0
  );
  const incomeRoutinePending = recurring.reduce(
    (s, r) => s + r.pendingAmountThisMonth,
    0
  );
  const variableRecordedThisMonth = Math.max(0, incomeRecorded - routineReceivedThisMonth);
  const variableDailyAvg = variableRecordedThisMonth / elapsedDays;
  // Proyeksi variabel konservatif: tidak melebihi rata-rata bulanan historis.
  const variableMonthlyAvg =
    variableByMonth.length > 0
      ? variableByMonth.reduce((s, v) => s + v, 0) / variableByMonth.length
      : 0;
  const incomeVariableProjected = Math.round(
    Math.min(variableDailyAvg * remainingDays, variableMonthlyAvg)
  );
  const incomeTotal = incomeRecorded + incomeRoutinePending + incomeVariableProjected;

  const expenseRecorded = monthTx
    .filter(
      (t) =>
        t.tipe === 'Pengeluaran' &&
        !isTransferTransaction(t) &&
        !isSavingsTransaction(t)
    )
    .reduce((s, t) => s + (Number(t.keluar) || 0), 0);
  const expenseDailyAverage = Math.round(expenseRecorded / elapsedDays);
  // Biaya tetap awal bulan (tgl 1: kuota, skincare, dll.) hanya terjadi
  // sekali sebulan — JANGAN diekstrapolasi linear per hari, karena akan
  // membengkak seolah-olah dibeli tiap hari. Hanya pengeluaran variabel
  // (makan, bensin, jajan, ...) yang di-run-rate ke sisa hari.
  // Pola yang sama sudah dipakai computeMovingAveragePrediction
  // (isDayOneFixedExpense di prediction.ts).
  const expenseFixed = monthTx
    .filter(
      (t) =>
        t.tipe === 'Pengeluaran' &&
        !isTransferTransaction(t) &&
        !isSavingsTransaction(t) &&
        isDayOneFixedExpense(t)
    )
    .reduce((s, t) => s + (Number(t.keluar) || 0), 0);
  const expenseVariable = Math.max(0, expenseRecorded - expenseFixed);
  const expenseVariableDailyAverage = Math.round(expenseVariable / elapsedDays);
  const expenseProjected = Math.round(expenseVariableDailyAverage * remainingDays);
  const expenseTotal = expenseRecorded + expenseProjected;

  const endOfMonth: EndOfMonthForecast = {
    period: currentPeriod,
    periodLabel: getMonthLabel(currentPeriod),
    elapsedDays,
    remainingDays,
    daysInMonth,
    incomeRecorded,
    incomeRoutinePending,
    incomeVariableProjected,
    incomeTotal,
    expenseRecorded,
    expenseDailyAverage,
    expenseFixed,
    expenseVariableDailyAverage,
    expenseProjected,
    expenseTotal,
    balanceProjected: incomeTotal - expenseTotal,
  };

  // --- Prediksi Real & AI (Hybrid) ---
  // AI akhir bulan: regresi atas total bulanan bulan-bulan penuh,
  // dievaluasi untuk bulan berjalan; tidak boleh di bawah realisasi.
  const aiIncomeFull = regressionOrAverage(fullMonths.map((m) => m.income)).value;
  const aiExpenseFull = regressionOrAverage(fullMonths.map((m) => m.expense)).value;
  const eomAi: RealVsAiTriple = {
    income: Math.max(incomeRecorded, aiIncomeFull),
    expense: Math.max(expenseRecorded, aiExpenseFull),
    balance: 0,
  };
  eomAi.balance = eomAi.income - eomAi.expense;

  // Real bulan depan: baseline rutin (jadwal terkunci) + rata-rata
  // bulanan non-rutin; pengeluaran = jumlah rata-rata tiap kategori.
  const nextRealIncome = nextMonthIncomeRoutine + Math.round(variableMonthlyAvg);
  const nextRealExpense = categoryForecasts.reduce((s, c) => s + c.average, 0);
  const nextReal: RealVsAiTriple = {
    income: nextRealIncome,
    expense: nextRealExpense,
    balance: nextRealIncome - nextRealExpense,
  };
  const nextAi: RealVsAiTriple = {
    income: nextMonthIncome,
    expense: nextMonthExpense,
    balance: nextMonthBalance,
  };

  const lastFull = fullMonths.length > 0 ? fullMonths[fullMonths.length - 1] : null;
  const realVsAi: RealVsAiComparison = {
    eomReal: {
      income: incomeTotal,
      expense: expenseTotal,
      balance: incomeTotal - expenseTotal,
    },
    eomAi,
    nextReal,
    nextAi,
    lastMonth: lastFull
      ? {
          periodKey: lastFull.periodKey,
          periodLabel: lastFull.periodLabel,
          income: lastFull.income,
          expense: lastFull.expense,
          balance: lastFull.balance,
        }
      : null,
  };

  // --- Proyeksi harian bulan berjalan (grafik akumulasi) ---
  // Aktual: garis solid tgl 1 s.d. hari ini. Proyeksi Real & AI: garis
  // putus-putus besok s.d. akhir bulan, mulai dari angka tercatat hari ini.
  const dailyIncome: number[] = new Array(daysInMonth).fill(0);
  const dailyExpense: number[] = new Array(daysInMonth).fill(0);
  monthTx.forEach((t) => {
    const d = Number(String(t.tanggal).slice(8, 10));
    if (d >= 1 && d <= daysInMonth) {
      if (t.tipe === 'Pemasukan' && !isTransferTransaction(t) && !isSavingsTransaction(t)) {
        dailyIncome[d - 1] += Number(t.masuk) || 0;
      }
      if (t.tipe === 'Pengeluaran' && !isTransferTransaction(t) && !isSavingsTransaction(t)) {
        dailyExpense[d - 1] += Number(t.keluar) || 0;
      }
    }
  });
  const pendingDates = new Set(
    recurring.flatMap((r) => r.pendingDatesThisMonth)
  );
  // Tanggal cair rutin yang diharapkan, beserta nominalnya, per tanggal.
  const routineByDate = new Map<string, number>();
  recurring.forEach((r) => {
    r.pendingDatesThisMonth.forEach((d) => {
      routineByDate.set(d, (routineByDate.get(d) || 0) + r.typicalAmount);
    });
  });
  const variablePerDay =
    remainingDays > 0 ? incomeVariableProjected / remainingDays : 0;
  const dailyProjection: DailyProjectionPoint[] = [];
  let cumIncome = 0;
  let cumExpense = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    cumIncome += dailyIncome[day - 1];
    cumExpense += dailyExpense[day - 1];
    const iso = `${currentPeriod}-${String(day).padStart(2, '0')}`;
    const daysAfterToday = Math.max(0, day - elapsedDays);
    const routineUpTo = [...routineByDate.entries()]
      .filter(([d]) => d <= iso)
      .reduce((s, [, v]) => s + v, 0);
    const point: DailyProjectionPoint = {
      day,
      label: `${day} ${getMonthLabel(currentPeriod).split(' ')[0].slice(0, 3)}`,
      incomeActual: day <= elapsedDays ? cumIncome : null,
      expenseActual: day <= elapsedDays ? cumExpense : null,
      incomeReal:
        day >= elapsedDays
          ? Math.round(
              incomeRecorded + routineUpTo + variablePerDay * daysAfterToday
            )
          : null,
      expenseReal:
        day >= elapsedDays
          ? Math.round(
              expenseRecorded +
                expenseVariableDailyAverage * daysAfterToday
            )
          : null,
      incomeAi:
        day >= elapsedDays
          ? Math.round(
              incomeRecorded +
                ((eomAi.income - incomeRecorded) * daysAfterToday) /
                  Math.max(1, remainingDays)
            )
          : null,
      expenseAi:
        day >= elapsedDays
          ? Math.round(
              expenseRecorded +
                ((eomAi.expense - expenseRecorded) * daysAfterToday) /
                  Math.max(1, remainingDays)
            )
          : null,
      routineSpike: day > elapsedDays && pendingDates.has(iso),
    };
    // Ujung akhir bulan harus sama persis dengan angka kartu.
    if (day === daysInMonth) {
      point.incomeReal = incomeTotal;
      point.expenseReal = expenseTotal;
      point.incomeAi = eomAi.income;
      point.expenseAi = eomAi.expense;
    }
    dailyProjection.push(point);
  }

  const eomCategories = computeEndOfMonthCategoryTable(
    transactions,
    currentPeriod,
    elapsedDays,
    remainingDays,
    categoryForecasts,
    expenseProjected
  );

  // --- Proyeksi saldo per kantong (tunai & digital di luar tabungan) ---
  // Saldo saat ini = jumlah (masuk − keluar) semua transaksi per jenis akun.
  // Transfer & setoran tabungan ikut tercatat sebagai pindah kantong, jadi
  // saldonya sama dengan yang tampil di Dashboard.
  const currentByKind: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
  transactions.forEach((t) => {
    currentByKind[classifyAccountKind(t.akun)] += (Number(t.masuk) || 0) - (Number(t.keluar) || 0);
  });

  // Bagi sebuah nominal ke tunai/digital mengikuti campuran (mix) yang
  // diberikan; bagian tabungan tidak masuk ke kantong belanja.
  const spendableSplit = (
    total: number,
    mix: Record<AccountKind, number>
  ): { cash: number; digital: number } => {
    const totalMix = mix.cash + mix.digital + mix.savings;
    if (total <= 0 || totalMix <= 0) return { cash: 0, digital: 0 };
    const savingsPart = Math.round((total * mix.savings) / totalMix);
    const spendableTotal = total - savingsPart;
    const spendableMix = mix.cash + mix.digital;
    if (spendableMix <= 0) return { cash: 0, digital: 0 };
    const cash = Math.round((spendableTotal * mix.cash) / spendableMix);
    return { cash, digital: spendableTotal - cash };
  };

  // Campuran pemasukan rutin per jenis akun (dari rata-rata tiap jadwal).
  const routineTypicalByKind: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
  recurring.forEach((r) => {
    routineTypicalByKind.cash += r.typicalAmountByKind.cash;
    routineTypicalByKind.digital += r.typicalAmountByKind.digital;
    routineTypicalByKind.savings += r.typicalAmountByKind.savings;
  });
  const routinePendingSplit = spendableSplit(incomeRoutinePending, routineTypicalByKind);
  const routineNextSplit = spendableSplit(nextMonthIncomeRoutine, routineTypicalByKind);

  // Campuran pemasukan non-rutin bulan ini per jenis akun (untuk proyeksi
  // variabel sisa bulan ini) dan bulan-bulan penuh (untuk bulan depan).
  // Bunga tabungan masuk ke tabungan, jadi tidak menambah tunai/digital.
  const varIncomeMixThisMonth: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
  monthTx.forEach((t) => {
    if (t.tipe !== 'Pemasukan') return;
    if (isTransferTransaction(t) || isSavingsTransaction(t)) return;
    if (recurringKeys.has(recurringIncomeKey(t.keterangan, t.kategori))) return;
    varIncomeMixThisMonth[classifyAccountKind(t.akun)] += Number(t.masuk) || 0;
  });
  const varIncomeSplitEom = spendableSplit(incomeVariableProjected, varIncomeMixThisMonth);
  const varIncomeMixFull: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
  transactions.forEach((t) => {
    const key = resolveTransactionPeriodKey(t);
    if (!fullMonths.some((m) => m.periodKey === key)) return;
    if (t.tipe !== 'Pemasukan') return;
    if (isTransferTransaction(t) || isSavingsTransaction(t)) return;
    if (recurringKeys.has(recurringIncomeKey(t.keterangan, t.kategori))) return;
    varIncomeMixFull[classifyAccountKind(t.akun)] += Number(t.masuk) || 0;
  });
  const varIncomeSplitNext = spendableSplit(nextMonthIncomeVariable, varIncomeMixFull);

  // Campuran pengeluaran variabel bulan ini per jenis akun (untuk proyeksi
  // pengeluaran sisa bulan ini — biaya tetap tgl 1 tidak ikut) dan
  // campuran pengeluaran bulan-bulan penuh (untuk bulan depan).
  const varExpenseMixThisMonth: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
  monthTx.forEach((t) => {
    if (t.tipe !== 'Pengeluaran') return;
    if (isTransferTransaction(t) || isSavingsTransaction(t)) return;
    if (isDayOneFixedExpense(t)) return;
    varExpenseMixThisMonth[classifyAccountKind(t.akun)] += Number(t.keluar) || 0;
  });
  const varExpenseSplitEom = spendableSplit(expenseProjected, varExpenseMixThisMonth);
  const expenseMixFull: Record<AccountKind, number> = { cash: 0, digital: 0, savings: 0 };
  transactions.forEach((t) => {
    const key = resolveTransactionPeriodKey(t);
    if (!fullMonths.some((m) => m.periodKey === key)) return;
    if (t.tipe !== 'Pengeluaran') return;
    if (isTransferTransaction(t) || isSavingsTransaction(t)) return;
    expenseMixFull[classifyAccountKind(t.akun)] += Number(t.keluar) || 0;
  });
  const expenseSplitNext = spendableSplit(nextMonthExpense, expenseMixFull);

  const eomCashRaw =
    currentByKind.cash + routinePendingSplit.cash + varIncomeSplitEom.cash - varExpenseSplitEom.cash;
  const eomDigitalRaw =
    currentByKind.digital +
    routinePendingSplit.digital +
    varIncomeSplitEom.digital -
    varExpenseSplitEom.digital;
  // Uang tunai tidak boleh minus (batas bawah 0): kalau proyeksi tunai
  // akan minus, kekurangannya diambil dari saldo digital — karena
  // kenyataannya belanja tunai yang tidak cukup akan dibayar dari digital.
  // Tabungan tidak ikut menutup kekurangan dan tidak masuk ke digital.
  const eomFloored = applyCashFloor(eomCashRaw, eomDigitalRaw);
  const eomCash = eomFloored.cash;
  const eomDigital = eomFloored.digital;
  const nextFloored = applyCashFloor(
    eomCash + routineNextSplit.cash + varIncomeSplitNext.cash - expenseSplitNext.cash,
    eomDigital + routineNextSplit.digital + varIncomeSplitNext.digital - expenseSplitNext.digital
  );
  const nextCash = nextFloored.cash;
  const nextDigital = nextFloored.digital;
  const accountProjection: AccountProjection = {
    current: { cash: currentByKind.cash, digital: currentByKind.digital },
    eom: { cash: eomCash, digital: eomDigital },
    next: { cash: nextCash, digital: nextDigital },
  };

  return {
    available: history.length > 0,
    asOf: asOfIso,
    currentPeriod,
    nextPeriod,
    nextPeriodLabel: getMonthLabel(nextPeriod),
    history,
    fullMonthsCount,
    nextMonthIncomeRoutine,
    nextMonthIncomeVariable,
    nextMonthIncome,
    nextMonthExpense,
    nextMonthBalance,
    r2Income: incomeOutcome.r2,
    r2Expense: expenseOutcome.r2,
    confidenceLevel,
    confidenceReason,
    categoryForecasts,
    recurring,
    endOfMonth,
    accountProjection,
    realVsAi,
    dailyProjection,
    eomCategories,
  };
}

// ---------------------------------------------------------------------------
// Kontrol Harian Adaptif (MPC) — SATU sumber untuk halaman Adaptif & PDF
// ---------------------------------------------------------------------------

export interface AdaptiveQuotaAllocation {
  category: string;
  isEssential: boolean;
  optimalAllocation: number;
}

export interface AdaptiveDailyQuotas {
  /** Pos wajib yang belum dibayar — dicadangkan dari sisa anggaran. */
  unrealizedEssential: number;
  /** Sisa anggaran setelah pos wajib dicadangkan. */
  dailyPool: number;
  /** Batas Aman Harian di kartu atas. */
  adaptiveDailyLimit: number;
  /** Sisa tagihan tiap pos wajib (bulanan, bukan harian). */
  wajibRemainingByCategory: Map<string, number>;
  /** Kuota harian tiap pos fleksibel; jumlahnya = adaptiveDailyLimit. */
  dailyQuotaByCategory: Map<string, number>;
}

/**
 * Hitung kuota harian adaptif dari SATU pool yang sama dengan kartu
 * "Batas Aman Harian": sisa anggaran dikurangi pos wajib yang belum
 * dibayar, lalu dibagi ke tiap kategori fleksibel sebanding dengan
 * sisa kuotanya dan dibulatkan dengan sisa terbesar (largest remainder)
 * supaya jumlah Kuota/hari SAMA PERSIS dengan Batas Aman Harian.
 * Dipakai halaman Kontrol Harian Adaptif dan Bagian 6 laporan PDF —
 * jangan menghitung ulang angka ini di tempat lain.
 */
export function computeAdaptiveDailyQuotas(
  allocations: AdaptiveQuotaAllocation[],
  spentByCategory: Map<string, number>,
  remainingBudget: number,
  remainingDays: number
): AdaptiveDailyQuotas {
  const days = Math.max(1, remainingDays);
  const wajibRemainingByCategory = new Map<string, number>();
  let unrealizedEssential = 0;
  for (const a of allocations) {
    if (!a.isEssential) continue;
    const remaining = Math.max(0, a.optimalAllocation - (spentByCategory.get(a.category) || 0));
    wajibRemainingByCategory.set(a.category, remaining);
    unrealizedEssential += remaining;
  }
  const dailyPool = Math.max(0, remainingBudget - unrealizedEssential);
  const adaptiveDailyLimit = Math.round(dailyPool / days);

  const flexAllocs = allocations.filter((a) => !a.isEssential);
  const weights = flexAllocs.map((a) =>
    Math.max(0, a.optimalAllocation - (spentByCategory.get(a.category) || 0))
  );
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  const rawDaily = flexAllocs.map((_, i) =>
    totalWeight > 0 ? (dailyPool * weights[i]) / totalWeight / days : 0
  );
  const floors = rawDaily.map((r) => Math.floor(r));
  let leftover = adaptiveDailyLimit - floors.reduce((s, f) => s + f, 0);
  const order = rawDaily
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  const dailyQuotaByCategory = new Map<string, number>();
  flexAllocs.forEach((a, i) => dailyQuotaByCategory.set(a.category, floors[i]));
  for (const { i } of order) {
    if (leftover <= 0) break;
    const cat = flexAllocs[i].category;
    dailyQuotaByCategory.set(cat, (dailyQuotaByCategory.get(cat) || 0) + 1);
    leftover -= 1;
  }
  return {
    unrealizedEssential,
    dailyPool,
    adaptiveDailyLimit,
    wajibRemainingByCategory,
    dailyQuotaByCategory,
  };
}
