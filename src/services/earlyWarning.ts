// Mesin peringatan dini & rekomendasi otomatis (deterministik, bisa diuji).
// Satu tempat untuk semua aturan: anggaran, kas, tabungan, dana darurat,
// rencana, dan pemasukan. Halaman Peringatan + strip Dashboard memakai
// fungsi yang sama, jadi angkanya tidak pernah berbeda antar halaman.
// Semua nominal dalam Rupiah. TIDAK ADA angka yang di-hardcode dari data
// satu pengguna: ambang batas di bawah berlaku sama untuk semua akun.
import type { Transaction } from '../types/finance';
import { isOpeningBalanceTransaction } from '../utils/calculations';
import { formatMoney } from '../utils/formatMoney';
import {
  averageMonthlyNeedsByCategory,
  averageMonthlyWantsByCategory,
  canonicalCategoryName,
  compareBudgetVsActual,
  isSpendingBudgetLimit,
} from './financialPlanning';

export type WarningSeverity = 'kritis' | 'waspada' | 'info';

export interface FinancialWarning {
  id: string;
  severity: WarningSeverity;
  category: 'Anggaran' | 'Kas' | 'Tabungan' | 'Dana Darurat' | 'Rencana' | 'Pemasukan';
  title: string;
  message: string;
  amount?: number;
  action: string;
  actionLink: string;
  actionLabel: string;
}

export interface WarningInput {
  transactions: Transaction[];
  budgets: { category: string; monthlyLimit: number }[];
  savingsGoals: { periodKey: string; targetAmount: number; collectedAmount: number }[];
  emergencyTarget: number;
  emergencyCurrent: number;
  essentialMonthly: number;
  liquidBalance: number;
  planTotal?: number;
  planIncome?: number;
  referenceDate?: Date;
}

// Ambang batas (sama untuk semua pengguna):
const BUDGET_ALMOST = 75; // % anggaran terpakai -> hampir habis
const PACE_MARGIN = 10; // selisih poin % terpakai vs % bulan berjalan -> terlalu cepat
const RUNWAY_WASPADA_DAYS = 14; // kas cukup < 14 hari -> waspada
const RUNWAY_KRITIS_DAYS = 7; // kas cukup < 7 hari -> kritis
const SAVINGS_LAG = 20; // ketertinggalan tabungan vs waktu berjalan (poin %)
const SPIKE_RATIO = 1.5; // belanja bulan ini > 1,5x rata-rata 3 bulan
const SPIKE_MIN = 50000; // selisih minimal supaya dianggap lonjakan
const INCOME_DROP = 0.8; // pemasukan bulan lalu < 80% rata-rata 3 bulan sebelumnya

const SEVERITY_RANK: Record<WarningSeverity, number> = { kritis: 0, waspada: 1, info: 2 };

function isConsumption(tx: Transaction): boolean {
  return tx.tipe === 'Pengeluaran' && tx.jenisPengeluaran !== 'Transfer' && tx.jenisPengeluaran !== 'Tabungan';
}

function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function evaluateWarnings(input: WarningInput): FinancialWarning[] {
  const {
    transactions,
    budgets,
    savingsGoals,
    emergencyTarget,
    emergencyCurrent,
    essentialMonthly,
    liquidBalance,
    planTotal = 0,
    planIncome = 0,
  } = input;
  const now = input.referenceDate ?? new Date();
  const period = monthKeyOf(now);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const elapsedPct = (now.getDate() / daysInMonth) * 100;
  const out: FinancialWarning[] = [];
  if (transactions.length === 0) return out;

  // 1. Anggaran: habis / hampir habis / terlalu cepat. Pakai agregasi yang
  // sama dengan halaman Perencanaan, jadi tidak pernah beda angka.
  const rows = compareBudgetVsActual(budgets, transactions, period).filter((r) =>
    isSpendingBudgetLimit(r.category, r.limit)
  );
  for (const r of rows) {
    if (r.percent >= 100) {
      out.push({
        id: `anggaran-habis:${r.category}`,
        severity: 'kritis',
        category: 'Anggaran',
        title: `Anggaran ${r.category} sudah habis`,
        message: `Sudah terpakai ${formatMoney(r.actual)} dari ${formatMoney(r.limit)} bulan ini.`,
        amount: r.actual,
        action: 'Kurangi belanja kategori ini sampai akhir bulan, atau naikkan batasnya kalau memang perlu.',
        actionLink: '/planning',
        actionLabel: 'Lihat Anggaran',
      });
    } else if (r.percent >= BUDGET_ALMOST) {
      out.push({
        id: `anggaran-hampir-habis:${r.category}`,
        severity: 'waspada',
        category: 'Anggaran',
        title: `Anggaran ${r.category} hampir habis`,
        message: `Sudah terpakai ${formatMoney(r.actual)} dari ${formatMoney(r.limit)} (${r.percent}%) bulan ini.`,
        amount: r.actual,
        action: 'Tahan belanja kategori ini sampai akhir bulan.',
        actionLink: '/planning',
        actionLabel: 'Lihat Anggaran',
      });
    } else if (r.percent - elapsedPct >= PACE_MARGIN) {
      out.push({
        id: `anggaran-cepat:${r.category}`,
        severity: 'waspada',
        category: 'Anggaran',
        title: `Belanja ${r.category} lebih cepat dari jadwal`,
        message: `Sudah ${r.percent}% dari anggaran, padahal bulan baru berjalan ${Math.round(elapsedPct)}%.`,
        amount: r.actual,
        action: 'Pelankan belanja kategori ini supaya cukup sampai akhir bulan.',
        actionLink: '/planning',
        actionLabel: 'Lihat Anggaran',
      });
    }
  }

  // 2. Kas: berapa hari lagi uang tunai + digital cukup, dihitung dari
  // rata-rata belanja 30 hari terakhir.
  const from30 = new Date(now);
  from30.setDate(from30.getDate() - 30);
  const spent30 = transactions
    .filter((t) => isConsumption(t) && t.tanggal >= isoOf(from30) && t.tanggal <= isoOf(now))
    .reduce((s, t) => s + (Number(t.keluar) || 0), 0);
  const dailyRate = spent30 / 30;
  if (dailyRate > 0 && liquidBalance > 0) {
    const runwayDays = Math.floor(liquidBalance / dailyRate);
    if (runwayDays < RUNWAY_KRITIS_DAYS) {
      out.push({
        id: 'kas-kritis',
        severity: 'kritis',
        category: 'Kas',
        title: `Uang tunai + digital hanya cukup ±${runwayDays} hari`,
        message: `Sisa ${formatMoney(liquidBalance)}, sedangkan rata-rata belanja ${formatMoney(Math.round(dailyRate))}/hari.`,
        amount: liquidBalance,
        action: 'Cek batas aman harianmu dan tahan belanja yang tidak wajib.',
        actionLink: '/adaptive',
        actionLabel: 'Lihat Batas Harian',
      });
    } else if (runwayDays < RUNWAY_WASPADA_DAYS) {
      out.push({
        id: 'kas-menipis',
        severity: 'waspada',
        category: 'Kas',
        title: `Uang tunai + digital tinggal cukup ±${runwayDays} hari`,
        message: `Sisa ${formatMoney(liquidBalance)}, sedangkan rata-rata belanja ${formatMoney(Math.round(dailyRate))}/hari.`,
        amount: liquidBalance,
        action: 'Cek batas aman harianmu dan tahan belanja yang tidak wajib.',
        actionLink: '/adaptive',
        actionLabel: 'Lihat Batas Harian',
      });
    }
  }

  // 3. Tabungan: target bulan ini tertinggal dari waktu yang sudah berjalan.
  const goal = savingsGoals.find((g) => g.periodKey === period);
  if (goal && goal.targetAmount > 0) {
    const progress = (goal.collectedAmount / goal.targetAmount) * 100;
    if (progress < elapsedPct - SAVINGS_LAG) {
      out.push({
        id: 'tabungan-tertinggal',
        severity: 'waspada',
        category: 'Tabungan',
        title: 'Tabungan bulan ini tertinggal',
        message: `Baru terkumpul ${formatMoney(goal.collectedAmount)} dari ${formatMoney(goal.targetAmount)} (${Math.round(progress)}%), padahal bulan sudah berjalan ${Math.round(elapsedPct)}%.`,
        amount: goal.targetAmount - goal.collectedAmount,
        action: 'Sisihkan tabungan sekarang, sebelum uangnya terpakai untuk yang lain.',
        actionLink: '/savings',
        actionLabel: 'Lihat Tabungan',
      });
    }
  }

  // 4. Dana darurat: belum ada isinya, atau belum cukup 1 bulan pengeluaran wajib.
  if (emergencyTarget > 0) {
    const coverage = essentialMonthly > 0 ? emergencyCurrent / essentialMonthly : emergencyCurrent > 0 ? Infinity : 0;
    if (emergencyCurrent <= 0) {
      out.push({
        id: 'dana-darurat-kosong',
        severity: 'waspada',
        category: 'Dana Darurat',
        title: 'Dana darurat belum dimulai',
        message: `Target dana daruratmu ${formatMoney(emergencyTarget)}, tapi belum ada yang terkumpul.`,
        amount: emergencyTarget,
        action: 'Isi dana darurat sedikit demi sedikit dari tabunganmu.',
        actionLink: '/planning',
        actionLabel: 'Atur Dana Darurat',
      });
    } else if (coverage < 1) {
      out.push({
        id: 'dana-darurat-tipis',
        severity: 'waspada',
        category: 'Dana Darurat',
        title: `Dana darurat baru cukup ${coverage.toFixed(1)} bulan`,
        message: `Terkumpul ${formatMoney(emergencyCurrent)} dari target ${formatMoney(emergencyTarget)}.`,
        amount: emergencyCurrent,
        action: 'Tambah dana darurat sampai cukup minimal 1 bulan pengeluaran wajib.',
        actionLink: '/planning',
        actionLabel: 'Atur Dana Darurat',
      });
    }
  }

  // 5. Lonjakan belanja: bulan ini sudah jauh di atas rata-rata 3 bulan.
  // Rata-rata dihitung dari Kebutuhan + Keinginan per kategori (nama
  // dinormalisasi), supaya "Makanan dan Minuman" dan "Makanan & Minuman"
  // tidak terhitung sebagai dua kategori berbeda.
  const needsAvg = averageMonthlyNeedsByCategory(transactions, 3, now);
  const wantsAvg = averageMonthlyWantsByCategory(transactions, 3, now);
  const avgByCat: Record<string, number> = {};
  for (const [k, v] of Object.entries(needsAvg)) avgByCat[canonicalCategoryName(k)] = (avgByCat[canonicalCategoryName(k)] || 0) + v;
  for (const [k, v] of Object.entries(wantsAvg)) avgByCat[canonicalCategoryName(k)] = (avgByCat[canonicalCategoryName(k)] || 0) + v;
  const mtdByCat: Record<string, number> = {};
  for (const t of transactions) {
    if (!isConsumption(t) || !t.tanggal || t.tanggal.slice(0, 7) !== period) continue;
    const cat = canonicalCategoryName(t.kategori);
    mtdByCat[cat] = (mtdByCat[cat] || 0) + (Number(t.keluar) || 0);
  }
  for (const [cat, mtd] of Object.entries(mtdByCat)) {
    const avg = avgByCat[cat] || 0;
    if (avg > 0 && mtd > avg * SPIKE_RATIO && mtd - avg >= SPIKE_MIN) {
      out.push({
        id: `lonjakan:${cat}`,
        severity: 'waspada',
        category: 'Anggaran',
        title: `Belanja ${cat} melonjak`,
        message: `Bulan ini sudah ${formatMoney(mtd)}, padahal biasanya ${formatMoney(avg)}/bulan.`,
        amount: mtd,
        action: 'Cek apa yang membuat kategori ini membengkak bulan ini.',
        actionLink: '/analysis',
        actionLabel: 'Lihat Analisis',
      });
    }
  }

  // 6. Rencana anggaran melebihi pemasukan (pakai rencana yang tersimpan).
  if (planTotal > 0 && planIncome > 0 && planTotal > planIncome) {
    out.push({
      id: 'rencana-melebihi',
      severity: 'kritis',
      category: 'Rencana',
      title: 'Rencana anggaran melebihi pemasukan',
      message: `Rencana anggaranmu ${formatMoney(planTotal)}, melebihi pemasukan ${formatMoney(planIncome)} — selisih ${formatMoney(planTotal - planIncome)}.`,
      amount: planTotal - planIncome,
      action: 'Sesuaikan rencana: tambah pemasukan, atau turunkan target yang masih bisa ditunda.',
      actionLink: '/planning',
      actionLabel: 'Sesuaikan Rencana',
    });
  } else if (planTotal > 0 && planIncome > 0 && planIncome > planTotal * 1.1) {
    out.push({
      id: 'uang-belum-dialokasikan',
      severity: 'info',
      category: 'Rencana',
      title: 'Ada pemasukan yang belum dialokasikan',
      message: `${formatMoney(Math.round(planIncome - planTotal))} dari pemasukanmu belum masuk ke rencana anggaran.`,
      amount: Math.round(planIncome - planTotal),
      action: 'Alokasikan sisanya ke tabungan atau dana darurat.',
      actionLink: '/planning',
      actionLabel: 'Alokasikan',
    });
  }

  // 7. Pemasukan bulan lalu turun dari biasanya. Saldo Awal tidak dihitung
  // sebagai pemasukan (itu uang yang sudah ada, bukan uang masuk baru).
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastKey = monthKeyOf(lastMonth);
  const incomeByMonth: Record<string, number> = {};
  for (const t of transactions) {
    if (t.tipe !== 'Pemasukan') continue;
    if (t.jenisPengeluaran === 'Transfer' || t.jenisPengeluaran === 'Tabungan') continue;
    if (isOpeningBalanceTransaction(t)) continue;
    if (!t.tanggal || t.tanggal.length < 7) continue;
    const amt = Number(t.masuk) || 0;
    if (amt <= 0) continue;
    incomeByMonth[t.tanggal.slice(0, 7)] = (incomeByMonth[t.tanggal.slice(0, 7)] || 0) + amt;
  }
  const prevMonths: number[] = [];
  for (let i = 2; i <= 4; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const v = incomeByMonth[monthKeyOf(d)];
    if (v && v > 0) prevMonths.push(v);
  }
  const incomeLast = incomeByMonth[lastKey] || 0;
  if (prevMonths.length >= 2 && incomeLast > 0) {
    const avgPrev = prevMonths.reduce((s, v) => s + v, 0) / prevMonths.length;
    if (incomeLast < avgPrev * INCOME_DROP) {
      out.push({
        id: 'pemasukan-turun',
        severity: 'waspada',
        category: 'Pemasukan',
        title: 'Pemasukan bulan lalu turun',
        message: `Pemasukan bulan lalu ${formatMoney(incomeLast)}, turun dari biasanya ${formatMoney(Math.round(avgPrev))}/bulan.`,
        amount: incomeLast,
        action: 'Cek sumber pemasukanmu — ada yang berhenti atau telat cair?',
        actionLink: '/planning',
        actionLabel: 'Cek Pemasukan',
      });
    }
  }

  out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (b.amount ?? 0) - (a.amount ?? 0));
  return out;
}
