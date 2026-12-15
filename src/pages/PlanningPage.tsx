// Halaman Perencanaan Keuangan — Prioritas 1 (Supabase + cadangan lokal).
// Empat tab: Anggaran Cerdas (Smart Budget Planner), Pendapatan (Income
// Tracker), Dana Darurat (Emergency Fund Planner), Harian/Mingguan/Bulanan.
// Data perencanaan tersimpan di Supabase per pengguna; localStorage hanya
// cadangan kalau tabel belum ada / tidak ada internet. Rekomendasi dihitung
// dari seluruh transaksi pengguna: rata-rata pengeluaran per kategori,
// kewajiban dari riwayat tagihan, dan deteksi pemasukan rutin.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { InfoHelp } from '../components/InfoHelp';
import {
  Banknote,
  CalendarDays,
  Calculator,
  PiggyBank,
  Plus,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatThousands, parseRawNumber, useFinance } from '../context/FinanceContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatMoney } from '../utils/formatMoney';
import {
  averageMonthlySpendingByCategory,
  averageMonthlyNeedsByCategory,
  averageMonthlyWants,
  averageMonthlyWantsByCategory,
  visitDaysRangeByCategory,
  formatVisitFrequency,
  compareBudgetVsActual,
  isSpendingBudgetLimit,
  computePeriodBudgets,
  detectMonthlySavings,
  estimateEssentialMonthly,
  estimateMandatoryMonthly,
  INCOME_FREQUENCY_LABELS,
  INCOME_SOURCE_CATEGORIES,
  mapIntervalToFrequency,
  monthlyMultiplier,
  planEmergencyFund,
  planEmergencyWithdrawal,
  PLANNING_CATEGORY_DEFS,
  planningCategoryDefsFromHistory,
  projectIncome,
  recommendBudgetAllocation,
  suggestEmergencyContribution,
  balancePlanByPausingEmergencyFund,
  resolveAutoSavingsTarget,
  overBudgetSuggestions,
  type EmergencyFundEntry,
  type EmergencyFundState,
  type IncomeFrequency,
  type IncomeSource,
  type PlanningCategory,
} from '../services/financialPlanning';
import { detectRecurringIncome } from '../utils/forecast';
import {
  deleteBudgetPlanFromSupabase,
  fetchBudgetPlanFromSupabase,
  fetchEmergencyFundFromSupabase,
  fetchIncomeSourcesFromSupabase,
  saveBudgetPlanToSupabase,
  saveEmergencyFundToSupabase,
  saveIncomeSourcesToSupabase,
} from '../services/supabaseService';
import {
  loadBreakdownDayOverrides,
  loadSavingsTarget,
  newId,
  saveBreakdownDayOverrides,
  saveSavingsTarget,
  type SavedBudgetPlan,
} from '../services/planningStorage';

type TabId = 'anggaran' | 'pendapatan' | 'darurat' | 'periode';

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'anggaran', label: 'Anggaran', icon: Calculator },
  { id: 'pendapatan', label: 'Pendapatan', icon: Wallet },
  { id: 'darurat', label: 'Dana Darurat', icon: ShieldCheck },
  { id: 'periode', label: 'Harian / Mingguan / Bulanan', icon: CalendarDays },
];

// Pemetaan kategori rencana -> kategori transaksi (untuk "Terapkan sebagai
// batas anggaran"). Tabungan dan dana darurat bukan batas pengeluaran,
// jadi tidak diterapkan.
const CATEGORY_TO_TX: Record<string, string> = {
  makanan: 'Makanan & Minuman',
  transportasi: 'Transportasi',
  'kebutuhan-pokok': 'Kebutuhan Harian',
  tagihan: 'Tagihan',
  hiburan: 'Hiburan',
  kesehatan: 'Kesehatan',
  pendidikan: 'Pendidikan',
  lainnya: 'Lainnya',
};

// Kebalikan pemetaan di atas (untuk "Anggaran vs Realisasi"): dari nama batas
// anggaran ke id kategori rencana, supaya label dan urutannya sama 1:1 dengan
// tabel "Rencana Anggaran" (Kebutuhan Pokok, Tagihan & Kewajiban, dst).
const TX_TO_PLANNING_ID: Record<string, string> = Object.fromEntries(
  Object.entries(CATEGORY_TO_TX).map(([id, tx]) => [tx, id])
);

// Penjelasan singkat tiap pos rincian jatah bulanan (tampil lewat ikon ?).
// Bahasanya dibuat sederhana supaya mudah dipahami muda maupun tua.
// Jatah tiap pos = biasanya + cadangan 25%, dibulatkan ke atas ke kelipatan
// Rp5.000. Baris "Harian lain" hanya muncul kalau belum ada riwayat
// (pembagian tetap); kalau ada riwayat, tiap kategori jadi baris sendiri.
const BREAKDOWN_HELP: Record<string, { title: string; text: string }> = {
  'Makan & Minuman': {
    title: 'Makan & Minuman',
    text: 'Jatah = biasanya + cadangan 25%, dibulatkan ke atas ke kelipatan Rp5.000. Hanya makanan dan minuman yang Kebutuhan; kopi, roti, dan camilan masuk ke Jajan.',
  },
  Transportasi: {
    title: 'Transportasi',
    text: 'Jatah = biasanya + cadangan 25%, dibulatkan ke atas ke kelipatan Rp5.000. Hanya bensin dan biaya kendaraan yang Kebutuhan.',
  },
  Jajan: {
    title: 'Jajan',
    text: 'Jatah = biasanya + cadangan 25%, dibulatkan ke atas ke kelipatan Rp5.000. Semua belanja Keinginan, dari kategori apa pun.',
  },
  'Harian lain': {
    title: 'Harian lain',
    text: 'Bagian uang fleksibel untuk kebutuhan lain, seperti skincare dan kuota internet.',
  },
};

function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// Tanggal pendek "19 Des 2026" untuk daftar sumber pendapatan.
function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${d} ${months[m - 1]} ${y}`;
}

export const PlanningPage: React.FC = () => {
  const finance = useFinance();
  const { user } = useAuth();
  const { showToast } = useToast();
  const userId = user?.id ?? 'anonymous';
  const { transactions, budgets, setBudgetLimit, deleteBudgetLimit, availablePeriods, cashBalance, digitalBalance, seaBankBalance } = finance;

  const [tab, setTab] = useState<TabId>('anggaran');
  const now = useMemo(() => new Date(), []);
  const currentPeriod = monthKeyOf(now);

  // ---------- Data perencanaan (localStorage) ----------
  const [incomeSources, setIncomeSources] = useState<IncomeSource[]>([]);
  const [emergency, setEmergency] = useState<EmergencyFundState>({
    targetMonths: 6,
    mandatoryMonthly: 0,
    currentAmount: 0,
    monthlyContribution: 0,
    history: [],
    updatedAt: todayIso(),
  });
  const [savedPlan, setSavedPlan] = useState<SavedBudgetPlan | null>(null);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const autoDetectedRef = useRef(false);

  // Koreksi jumlah hari belanja/bulan per kategori rincian (label -> hari),
  // untuk belanja yang lupa dicatat. Disimpan di perangkat ini.
  const [dayOverrides, setDayOverrides] = useState<Record<string, number>>({});
  const [editingDaysFor, setEditingDaysFor] = useState<string | null>(null);
  const [editingDaysValue, setEditingDaysValue] = useState('');
  useEffect(() => {
    setDayOverrides(loadBreakdownDayOverrides(userId));
  }, [userId]);
  const persistDayOverrides = (next: Record<string, number>) => {
    setDayOverrides(next);
    saveBreakdownDayOverrides(userId, next);
  };

  // Target tabungan bulanan pilihan pengguna (Rp/bulan). Disimpan di
  // perangkat ini — deteksi dari riwayat setoran hanya dipakai kalau
  // pengguna belum pernah mengaturnya sendiri.
  const [storedSavingsTarget, setStoredSavingsTarget] = useState<number | null>(null);
  useEffect(() => {
    setStoredSavingsTarget(loadSavingsTarget(userId));
  }, [userId]);
  const persistSavingsTarget = (next: number | null) => {
    setStoredSavingsTarget(next);
    saveSavingsTarget(userId, next);
  };
  const saveDaysEdit = (label: string) => {
    const n = parseInt(editingDaysValue, 10);
    const next = { ...dayOverrides };
    if (Number.isFinite(n) && n >= 1 && n <= 31) {
      next[label] = n;
    } else {
      delete next[label];
    }
    persistDayOverrides(next);
    setEditingDaysFor(null);
  };

  // Muat dari Supabase (per pengguna, bisa dibuka dari perangkat mana saja).
  // Kalau tabel belum ada / tidak ada internet, fungsi sync otomatis memakai
  // data lokal di perangkat sebagai cadangan.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [sources, ef, plan] = await Promise.all([
        fetchIncomeSourcesFromSupabase(userId),
        fetchEmergencyFundFromSupabase(userId),
        fetchBudgetPlanFromSupabase(userId),
      ]);
      if (cancelled) return;
      setIncomeSources(sources);
      if (ef) setEmergency(ef);
      setSavedPlan(plan);
      setSourcesLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persistSources = (next: IncomeSource[]) => {
    setIncomeSources(next);
    void saveIncomeSourcesToSupabase(userId, next);
  };
  const persistEmergency = (next: EmergencyFundState) => {
    setEmergency(next);
    void saveEmergencyFundToSupabase(userId, next);
  };

  // ---------- Turunan dari data ----------
  const projection = useMemo(() => projectIncome(incomeSources), [incomeSources]);
  const historyAvg = useMemo(
    () => averageMonthlySpendingByCategory(transactions, 3, now),
    [transactions, now]
  );
  const suggestedMandatory = useMemo(
    () => estimateMandatoryMonthly(transactions, 3, now),
    [transactions, now]
  );
  // Perkiraan seluruh kebutuhan esensial (makan, transport, tagihan,
  // internet, skincare, ...) — dipakai target dana darurat. Bukan cuma
  // tagihan: target harus menutup biaya hidup, bukan Rp20.000/bulan saja.
  const suggestedEssential = useMemo(
    () => estimateEssentialMonthly(transactions, 3, now),
    [transactions, now]
  );
  const actualIncomeThisMonth = useMemo(() => {
    let sum = 0;
    for (const tx of transactions) {
      if (tx.tipe !== 'Pemasukan') continue;
      if (!tx.tanggal || tx.tanggal.slice(0, 7) !== currentPeriod) continue;
      if (tx.jenisPengeluaran === 'Transfer' || tx.jenisPengeluaran === 'Tabungan') continue;
      sum += Number(tx.masuk) || 0;
    }
    return sum;
  }, [transactions, currentPeriod]);

  // ---------- Tab Anggaran ----------
  const [incomeOverride, setIncomeOverride] = useState<string | null>(null);
  const [mandatoryOverride, setMandatoryOverride] = useState<string | null>(null);
  const [dependents, setDependents] = useState(0);
  const [savingsTarget, setSavingsTarget] = useState('');
  const [emergencyContribution, setEmergencyContribution] = useState('');
  // Catatan penyeimbang: muncul di bawah isian kontribusi dana darurat
  // saat tombol "Buat sesuai rekomendasi" menjeda iurannya ke 0 karena
  // rencana melebihi pemasukan. Hilang begitu pengguna mengubah isiannya
  // sendiri atau menekan tombol itu lagi.
  const [efBalancedNote, setEfBalancedNote] = useState<string | null>(null);
  const [editedCats, setEditedCats] = useState<PlanningCategory[] | null>(null);
  const [newCatLabel, setNewCatLabel] = useState('');
  const [newCatAmount, setNewCatAmount] = useState('');

  const effectiveIncome =
    incomeOverride !== null ? parseRawNumber(incomeOverride) : projection.routineMonthly;
  const effectiveMandatory =
    mandatoryOverride !== null ? parseRawNumber(mandatoryOverride) : suggestedMandatory;

  // Semua tab lacak otomatis dari data: target tabungan dari riwayat setoran
  // (kalau kosong), kontribusi dana darurat dari yang sudah diatur di tab
  // Dana Darurat (kalau kosong), kewajiban dana darurat dari perkiraan
  // riwayat (kalau belum diisi). Isian pengguna selalu menang.
  const detectedSavings = useMemo(
    () => detectMonthlySavings(transactions, 3, now),
    [transactions, now]
  );
  const effectiveSavingsTarget =
    savingsTarget === ''
      ? resolveAutoSavingsTarget(storedSavingsTarget, detectedSavings)
      : parseRawNumber(savingsTarget);
  const effectiveEfMandatory =
    emergency.mandatoryMonthly > 0
      ? emergency.mandatoryMonthly
      : suggestedEssential > 0
        ? suggestedEssential
        : suggestedMandatory;
  // Kontribusi dana darurat: deteksi otomatis (saran) kalau belum pernah
  // diatur di mana pun. Urutan: isi pengguna > yang tersimpan di tab Dana
  // Darurat > saran otomatis dari riwayat (target selesai 12 bulan, dibatasi
  // 20% sisa uang). Sama seperti target tabungan (detectedSavings) dan
  // kewajiban dana darurat (suggestedEssential): kolom kosong berarti otomatis,
  // bukan 0. Tanpa ini, di perangkat yang belum pernah menekan tombol "Saran"
  // (mis. HP), kontribusinya tetap 0 dan rencana anggarannya tidak lengkap.
  // Rumus target/sisa di sini sama dengan planEmergencyFund (target =
  // kewajiban x bulan perlindungan, sisa = target - terkumpul).
  const efTargetMonths = Math.max(1, Math.floor(emergency.targetMonths) || 3);
  const efRemainingForSuggestion = Math.max(
    0,
    effectiveEfMandatory * efTargetMonths - Math.max(0, emergency.currentAmount)
  );
  // Saran iuran dana darurat: 5% dari total pemasukan per bulan (pilihan
  // pengguna), dibatasi sisa target. Bukan dari riwayat lagi.
  const suggestedContribution = suggestEmergencyContribution(
    efRemainingForSuggestion,
    effectiveIncome
  );
  const effectiveEmergencyContribution =
    emergencyContribution === ''
      ? emergency.monthlyContribution > 0
        ? emergency.monthlyContribution
        : suggestedContribution
      : parseRawNumber(emergencyContribution);

  // Kategori tabel dibangun dari kategori transaksi pengguna sendiri
  // (3 bulan terakhir). Kalau belum ada riwayat sama sekali, pakai template
  // tetap sebagai cadangan untuk pengguna baru.
  const planningDefs = useMemo(() => {
    const defs = planningCategoryDefsFromHistory(
      averageMonthlyNeedsByCategory(transactions, 3, now),
      averageMonthlyWantsByCategory(transactions, 3, now)
    );
    return defs.length > 0 ? defs : PLANNING_CATEGORY_DEFS;
  }, [transactions, now]);

  const recommendation = useMemo(
    () =>
      recommendBudgetAllocation({
        routineMonthlyIncome: effectiveIncome,
        mandatoryMonthly: effectiveMandatory,
        dependents,
        savingsTargetMonthly: effectiveSavingsTarget,
        emergencyMonthlyContribution: effectiveEmergencyContribution,
        historyAvg,
        monthsOfHistory: 3,
        categoryDefs: planningDefs,
      }),
    [effectiveIncome, effectiveMandatory, dependents, effectiveSavingsTarget, effectiveEmergencyContribution, historyAvg, planningDefs]
  );

  // Kategori yang tampil: hasil edit pengguna kalau ada, kalau tidak rekomendasi.
  // Saat rekomendasi berubah karena input berubah, ikuti rekomendasi (kecuali
  // pengguna sedang mengedit — edit menimpa lewat setEditedCats).
  const displayCats: PlanningCategory[] = editedCats ?? recommendation.categories;
  const displayTotal = displayCats.reduce((s, c) => s + c.amount, 0);
  const displayRemaining = Math.max(0, effectiveIncome - displayTotal);
  const displayOver = effectiveIncome > 0 && displayTotal > effectiveIncome;
  // Rincian kenapa total melebihi pendapatan (ditampilkan di kotak total):
  // belanja + tabungan + dana darurat — supaya jelas sumber selisihnya.
  const displaySpendingTotal = displayCats
    .filter((c) => c.id !== 'tabungan' && c.id !== 'dana-darurat')
    .reduce((s, c) => s + c.amount, 0);
  const displaySavingsAmount = displayCats.find((c) => c.id === 'tabungan')?.amount || 0;
  const displayEfAmount = displayCats.find((c) => c.id === 'dana-darurat')?.amount || 0;
  // Saran penyesuaian saat total melebihi pendapatan: kebutuhan wajib tidak
  // pernah disarankan dipangkas — sarannya turunkan target tabungan dulu,
  // atau tunda dana darurat. Ini saran, bukan pemangkasan otomatis.
  const displayOverSuggestions = useMemo(
    () => (displayOver ? overBudgetSuggestions(displayCats, effectiveIncome) : []),
    [displayOver, displayCats, effectiveIncome]
  );

  const editCatAmount = (id: string, raw: string) => {
    const amount = parseRawNumber(raw);
    const base = editedCats ?? recommendation.categories;
    setEditedCats(base.map((c) => (c.id === id ? { ...c, amount } : c)));
  };
  const setCatPriority = (id: string, priority: 1 | 2 | 3) => {
    const base = editedCats ?? recommendation.categories;
    setEditedCats(base.map((c) => (c.id === id ? { ...c, priority } : c)));
  };
  const deleteCat = (id: string) => {
    const base = editedCats ?? recommendation.categories;
    setEditedCats(base.filter((c) => c.id !== id));
  };
  const addCustomCat = () => {
    const label = newCatLabel.trim();
    const amount = parseRawNumber(newCatAmount);
    if (!label) {
      showToast({ type: 'error', title: 'Isi dulu nama kategorinya.' });
      return;
    }
    const base = editedCats ?? recommendation.categories;
    setEditedCats([
      ...base,
      { id: newId('cat'), label, amount, priority: 3, isCustom: true },
    ]);
    setNewCatLabel('');
    setNewCatAmount('');
  };

  const handleSavePlan = () => {
    // Isian target tabungan yang diketik sendiri disimpan sebagai pilihan
    // pengguna — supaya tombol otomatis dan buka halaman berikutnya tetap
    // memakai angka itu, bukan kembali ke deteksi riwayat.
    if (savingsTarget !== '') {
      persistSavingsTarget(parseRawNumber(savingsTarget));
    }
    const plan = {
      categories: displayCats,
      totalAllocated: displayTotal,
      incomeUsed: effectiveIncome,
      remaining: displayRemaining,
      updatedAt: new Date().toISOString(),
    };
    setSavedPlan(plan);
    void saveBudgetPlanToSupabase(userId, {
      categories: displayCats,
      totalAllocated: displayTotal,
      incomeUsed: effectiveIncome,
      remaining: displayRemaining,
      overBudget: displayOver,
      overBy: Math.max(0, displayTotal - effectiveIncome),
      reducedCategories: editedCats ? [] : recommendation.reducedCategories,
      notes: editedCats ? [] : recommendation.notes,
      basis: recommendation.basis,
    });
    showToast({ type: 'success', title: 'Rencana anggaran disimpan dan tersinkron ke akunmu.' });
  };

  const handleApplyPlan = () => {
    let applied = 0;
    const skipped: string[] = [];
    const skippedZero: string[] = [];
    for (const c of displayCats) {
      // Baris dari riwayat: id-nya sudah nama kategori transaksi, jadi
      // langsung dipakai. Baris template lama tetap dipetakan lewat tabel.
      const txCat = c.isCustom ? undefined : (CATEGORY_TO_TX[c.id] ?? c.id);
      if (!txCat) {
        skipped.push(c.label);
        continue;
      }
      if (!isSpendingBudgetLimit(txCat, c.amount)) {
        // Bukan batas belanja (Tabungan/Dana Darurat) atau anggarannya 0:
        // jangan diterapkan — dan hapus batas lama yang telanjur ada supaya
        // bar kosongnya hilang dari Anggaran vs Realisasi.
        if (c.amount <= 0) skippedZero.push(c.label);
        else skipped.push(c.label);
        deleteBudgetLimit(txCat);
        continue;
      }
      setBudgetLimit({ category: txCat, monthlyLimit: c.amount, periodKey: 'all' });
      applied += 1;
    }
    showToast({
      type: applied > 0 ? 'success' : 'error',
      title:
        applied > 0
          ? `Diterapkan sebagai batas anggaran: ${applied} kategori.${skipped.length > 0 ? ` Tidak diterapkan: ${skipped.join(', ')} (bukan batas pengeluaran).` : ''}${skippedZero.length > 0 ? ` Anggaran 0: ${skippedZero.join(', ')}.` : ''}`
          : 'Tidak ada kategori yang bisa diterapkan sebagai batas anggaran.',
    });
  };

  const handleResetPlan = () => {
    setEditedCats(null);
    setIncomeOverride(null);
    setMandatoryOverride(null);
    setDependents(0);
    setSavingsTarget('');
    setEmergencyContribution('');
    setEfBalancedNote(null);
    persistSavingsTarget(null);
    setSavedPlan(null);
    void deleteBudgetPlanFromSupabase(userId);
    showToast({ type: 'success', title: 'Rencana anggaran direset ke rekomendasi otomatis.' });
  };

  // "Buat sesuai rekomendasi": semua isian langsung kembali ke nilai
  // rekomendasi web (pendapatan, kewajiban, tanggungan, target tabungan,
  // kontribusi dana darurat 5% dari pemasukan) dan tabel kembali ke
  // rekomendasi. Kalau rencana hasil rekomendasi masih melebihi pemasukan,
  // kontribusi dana darurat dijeda dulu ke 0 (penyeimbang) — tabungan
  // tidak pernah dipangkas otomatis. Iuran yang tersimpan di tab Dana
  // Darurat ikut disetel ke nilai yang sama supaya semua tab sepakat;
  // menekan tombol ini lagi setelah ada ruang akan melanjutkan iurannya.
  // Berbeda dengan "Reset": rencana yang sudah tersimpan tidak ikut
  // dihapus — simpan ulang kalau mau menimpanya.
  const handleRegenerateRecommendation = () => {
    setEditedCats(null);
    setIncomeOverride(null);
    setMandatoryOverride(null);
    setDependents(0);
    setSavingsTarget('');
    setEmergencyContribution('');
    setEfBalancedNote(null);
    // Hitung rekomendasi otomatisnya di sini (nilai yang sama dengan yang
    // dipakai memo rekomendasi setelah isian direset): pendapatan rutin,
    // kewajiban dari riwayat, target tabungan pilihan pengguna kalau ada
    // (kalau tidak, dari setoran), iuran dana darurat 5% pemasukan.
    const autoIncome = projection.routineMonthly;
    const autoSavings = resolveAutoSavingsTarget(storedSavingsTarget, detectedSavings);
    const autoEfRemaining = Math.max(
      0,
      effectiveEfMandatory * efTargetMonths - Math.max(0, emergency.currentAmount)
    );
    const autoEfSuggestion = suggestEmergencyContribution(autoEfRemaining, autoIncome);
    const autoRec = recommendBudgetAllocation({
      routineMonthlyIncome: autoIncome,
      mandatoryMonthly: suggestedMandatory,
      dependents: 0,
      savingsTargetMonthly: autoSavings,
      emergencyMonthlyContribution: autoEfSuggestion,
      historyAvg,
      monthsOfHistory: 3,
      categoryDefs: planningDefs,
    });
    const balanced = balancePlanByPausingEmergencyFund(autoRec.categories, autoIncome);
    if (balanced.pausedAmount > 0) {
      // Jeda penuh: simpan iuran 0 di tab Dana Darurat dan kunci isian
      // Anggaran ke 0 (isian '0' menang atas nilai tersimpan/saran, jadi
      // rencananya benar-benar memakai 0). Sisanya tetap di kas/digital,
      // bukan dialihkan ke dana darurat.
      const remainingGap = balanced.remainingOverBy;
      const autoTotal = autoRec.categories.reduce((s, c) => s + c.amount, 0);
      const headroom = Math.max(0, autoIncome - (autoTotal - balanced.pausedAmount));
      updateEmergency({ monthlyContribution: 0 });
      setEmergencyContribution('0');
      setEfBalancedNote(
        remainingGap > 0
          ? `Dana darurat dijeda ke Rp0 — rencana masih melebihi pemasukan Rp${remainingGap.toLocaleString('id-ID')}. Lanjutkan lagi dengan menekan tombol ini setelah ada ruang.`
          : `Dana darurat dijeda ke Rp0 — rencana sekarang muat. Sisa Rp${headroom.toLocaleString('id-ID')} tetap di kas atau digital.`
      );
      showToast({
        type: 'success',
        title:
          remainingGap > 0
            ? `Rencana dibuat ulang. Dana darurat dijeda ke Rp0 — masih kurang Rp${remainingGap.toLocaleString('id-ID')}. Tekan "Simpan rencana".`
            : `Rencana dibuat ulang. Dana darurat dijeda ke Rp0 — rencana muat, sisa Rp${headroom.toLocaleString('id-ID')} di kas/digital. Tekan "Simpan rencana".`,
      });
    } else {
      updateEmergency({ monthlyContribution: autoEfSuggestion });
      showToast({ type: 'success', title: 'Rencana dibuat ulang sesuai rekomendasi otomatis.' });
    }
  };

  const budgetActual = useMemo(
    () =>
      // Hanya pos belanja yang tampil: bar Tabungan/Dana Darurat dan bar
      // batas 0 selalu kosong — jangan tampilkan (juga untuk batas lama yang
      // telanjur tersimpan sebelum perbaikan "Terapkan").
      compareBudgetVsActual(budgets, transactions, currentPeriod).filter((r) =>
        isSpendingBudgetLimit(r.category, r.limit)
      ),
    [budgets, transactions, currentPeriod]
  );

  // Tampilan "Anggaran vs Realisasi": nama dan urutan kategorinya diseragamkan
  // 1:1 dengan tabel "Rencana Anggaran" di atas (Kebutuhan Pokok, bukan
  // Kebutuhan Harian; Tagihan & Kewajiban, bukan Tagihan), dan diurutkan sama
  // seperti urutan di tabel rencana. Tabungan dan dana darurat bukan batas
  // pengeluaran, jadi tidak punya baris di sini — itu benar, bukan kekurangan.
  const budgetActualDisplay = useMemo(() => {
    // Urutan + label mengikuti tabel Rencana Anggaran yang tampil saat ini
    // (kategori dari riwayat pengguna); kalau tidak ketemu, pakai nama
    // kategorinya sendiri dan urutan batas aslinya.
    const orderOf = (cat: string) => {
      const byTx = displayCats.findIndex(
        (c) => (c.isCustom ? '' : (CATEGORY_TO_TX[c.id] ?? c.id)) === cat
      );
      if (byTx >= 0) return byTx;
      const id = TX_TO_PLANNING_ID[cat];
      const idx = id ? PLANNING_CATEGORY_DEFS.findIndex((d) => d.id === id) : -1;
      return idx >= 0 ? idx : 99;
    };
    const labelOf = (cat: string) => {
      const byTx = displayCats.find(
        (c) => (c.isCustom ? '' : (CATEGORY_TO_TX[c.id] ?? c.id)) === cat
      );
      if (byTx) return byTx.label;
      const id = TX_TO_PLANNING_ID[cat];
      return (id ? PLANNING_CATEGORY_DEFS.find((d) => d.id === id)?.label : undefined) ?? cat;
    };
    return [...budgetActual]
      .sort((a, b) => orderOf(a.category) - orderOf(b.category))
      .map((r) => ({ ...r, label: labelOf(r.category) }));
  }, [budgetActual, displayCats]);

  // ---------- Tab Pendapatan ----------
  const [srcName, setSrcName] = useState('');
  const [srcAmount, setSrcAmount] = useState('');
  const [srcFrequency, setSrcFrequency] = useState<IncomeFrequency>('monthly');
  const [srcCategory, setSrcCategory] = useState<string>(INCOME_SOURCE_CATEGORIES[0]);
  const [srcFixed, setSrcFixed] = useState(true);
  const [srcRoutine, setSrcRoutine] = useState(true);
  const [srcDate, setSrcDate] = useState('');
  const [editingSrcId, setEditingSrcId] = useState<string | null>(null);

  const resetSrcForm = () => {
    setSrcName('');
    setSrcAmount('');
    setSrcFrequency('monthly');
    setSrcCategory(INCOME_SOURCE_CATEGORIES[0]);
    setSrcFixed(true);
    setSrcRoutine(true);
    setSrcDate('');
    setEditingSrcId(null);
  };

  const handleSaveSource = () => {
    const amount = parseRawNumber(srcAmount);
    if (!srcName.trim()) {
      showToast({ type: 'error', title: 'Isi dulu nama sumber pendapatannya.' });
      return;
    }
    if (amount <= 0) {
      showToast({ type: 'error', title: 'Nominal harus lebih dari 0.' });
      return;
    }
    const src: IncomeSource = {
      id: editingSrcId ?? newId('inc'),
      name: srcName.trim(),
      amount,
      frequency: srcFrequency,
      receiveDate: srcDate || undefined,
      isFixed: srcFixed,
      isRoutine: srcRoutine,
      category: srcCategory,
      createdAt: todayIso(),
    };
    if (editingSrcId) {
      persistSources(incomeSources.map((s) => (s.id === editingSrcId ? src : s)));
      showToast({ type: 'success', title: 'Sumber pendapatan diperbarui.' });
    } else {
      persistSources([...incomeSources, src]);
      showToast({ type: 'success', title: 'Sumber pendapatan ditambahkan.' });
    }
    resetSrcForm();
  };

  const handleEditSource = (s: IncomeSource) => {
    setEditingSrcId(s.id);
    setSrcName(s.name);
    setSrcAmount(formatThousands(s.amount));
    setSrcFrequency(s.frequency);
    setSrcCategory(s.category);
    setSrcFixed(s.isFixed);
    setSrcRoutine(s.isRoutine);
    setSrcDate(s.receiveDate ?? '');
  };

  // Deteksi pemasukan rutin dari SELURUH transaksi pengguna (pola yang sama
  // dipakai halaman Prediksi): pemasukan yang cair teratur ≥3 kali di ≥2
  // bulan dengan nominal yang konsisten. Hasilnya jadi sumber pendapatan
  // yang bisa diedit/dihapus seperti sumber yang diisi manual.
  const buildDetectedSources = (): IncomeSource[] => {
    const schedules = detectRecurringIncome(transactions, new Date());
    const existingNames = new Set(incomeSources.map((s) => s.name.trim().toLowerCase()));
    const added: IncomeSource[] = [];
    for (const sch of schedules) {
      // Nama sumber otomatis memakai nama dari transaksi + "(otomatis)",
      // supaya langsung kelihatan ini hasil deteksi, bukan isi manual.
      const baseName = (sch.label || sch.category || 'Pendapatan rutin').trim();
      const name = `${baseName} (otomatis)`;
      // Jangan tambah ganda: sumber yang sama (dengan/tanpa "(otomatis)")
      // sudah ada di daftar.
      if (
        existingNames.has(name.toLowerCase()) ||
        existingNames.has(baseName.toLowerCase())
      ) continue;
      const { frequency, multiplier } = mapIntervalToFrequency(sch.typicalIntervalDays);
      added.push({
        id: newId('inc'),
        name,
        amount: Math.max(0, Math.round(sch.typicalAmount * multiplier)),
        frequency,
        receiveDate: sch.nextExpectedDate || undefined,
        isFixed: true,
        isRoutine: true,
        category: (INCOME_SOURCE_CATEGORIES as readonly string[]).includes(sch.category)
          ? sch.category
          : 'Lainnya',
        note: `Terdeteksi otomatis: rata-rata ${formatMoney(sch.typicalAmount)} tiap ${Math.round(sch.typicalIntervalDays)} hari, ${sch.occurrences} kali cair (≈ ${formatMoney(Math.round(sch.typicalAmount * multiplier * monthlyMultiplier(frequency)))}/bulan).`,
        createdAt: todayIso(),
      });
    }
    return added;
  };

  const handleDetectIncome = () => {
    const schedules = detectRecurringIncome(transactions, new Date());
    if (schedules.length === 0) {
      showToast({ type: 'error', title: 'Tidak ada pemasukan rutin yang terdeteksi dari transaksi.' });
      return;
    }
    const added = buildDetectedSources();
    if (added.length === 0) {
      showToast({ type: 'success', title: 'Semua pemasukan rutin yang terdeteksi sudah ada di daftar.' });
      return;
    }
    persistSources([...incomeSources, ...added]);
    showToast({
      type: 'success',
      title: `Terdeteksi ${added.length} sumber pendapatan rutin dari transaksi.`,
    });
  };

  // Lacak otomatis: begitu halaman dibuka dan belum ada sumber pendapatan
  // sama sekali, langsung deteksi dari transaksi (data xlsx/import) — tanpa
  // perlu menekan tombol. Hanya sekali, dan hanya kalau daftarnya kosong.
  useEffect(() => {
    if (!sourcesLoaded || autoDetectedRef.current) return;
    if (incomeSources.length > 0 || transactions.length === 0) return;
    autoDetectedRef.current = true;
    const detected = buildDetectedSources();
    if (detected.length > 0) {
      persistSources(detected);
      showToast({
        type: 'success',
        title: `Pendapatan rutin terdeteksi otomatis dari transaksi: ${detected.length} sumber.`,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcesLoaded, transactions]);

  // ---------- Tab Dana Darurat ----------
  // Rencana dana darurat memakai kontribusi EFEKTIF (termasuk saran otomatis
  // kalau belum diatur), supaya perkiraan tanggal tercapainya ikut terisi
  // tanpa harus menekan tombol "Saran" dulu.
  const efPlan = useMemo(
    () =>
      planEmergencyFund(
        {
          ...emergency,
          mandatoryMonthly: effectiveEfMandatory,
          monthlyContribution: effectiveEmergencyContribution,
        },
        now
      ),
    [emergency, effectiveEfMandatory, effectiveEmergencyContribution, now]
  );
  const [efAmount, setEfAmount] = useState('');
  const [efNote, setEfNote] = useState('');
  const [efType, setEfType] = useState<'deposit' | 'withdraw'>('deposit');
  const [efIsEmergency, setEfIsEmergency] = useState(true);

  const updateEmergency = (patch: Partial<EmergencyFundState>) => {
    persistEmergency({ ...emergency, ...patch, updatedAt: todayIso() });
  };

  const handleEfEntry = () => {
    const amount = parseRawNumber(efAmount);
    if (amount <= 0) {
      showToast({ type: 'error', title: 'Nominal harus lebih dari 0.' });
      return;
    }
    // Penarikan: boleh selama uang tunai + digital (di luar tabungan)
    // mencukupi — tidak mentok di catatan dana darurat yang masih Rp0.
    // Tunai dipakai dulu, kekurangannya dari digital (auto-balancing).
    let withdrawPlan: ReturnType<typeof planEmergencyWithdrawal> | null = null;
    let withdrawSource = '';
    if (efType === 'withdraw') {
      withdrawPlan = planEmergencyWithdrawal(
        amount,
        emergency.currentAmount,
        cashBalance,
        spendableDigital
      );
      if (!withdrawPlan.allowed) {
        showToast({
          type: 'error',
          title: `Nominal penarikan melebihi dana yang tersedia (${formatMoney(withdrawPlan.available)}).`,
        });
        return;
      }
      const parts: string[] = [];
      if (withdrawPlan.cashPart > 0) parts.push(`Tunai ${formatMoney(withdrawPlan.cashPart)}`);
      if (withdrawPlan.digitalPart > 0) parts.push(`Digital ${formatMoney(withdrawPlan.digitalPart)}`);
      withdrawSource = parts.join(' + ');
    }
    const entry: EmergencyFundEntry = {
      id: newId('ef'),
      date: todayIso(),
      type: efType,
      amount,
      note: efNote.trim(),
      isEmergency: efType === 'deposit' ? true : efIsEmergency,
      ...(efType === 'withdraw' && withdrawSource ? { source: withdrawSource } : {}),
    };
    const nextAmount =
      efType === 'deposit'
        ? emergency.currentAmount + amount
        : (withdrawPlan?.newCurrentAmount ?? Math.max(0, emergency.currentAmount - amount));
    persistEmergency({
      ...emergency,
      currentAmount: nextAmount,
      history: [entry, ...emergency.history],
      updatedAt: todayIso(),
    });
    setEfAmount('');
    setEfNote('');
    showToast({
      type: 'success',
      title:
        efType === 'deposit'
          ? 'Dana darurat ditambahkan.'
          : withdrawSource
            ? `Penarikan dana darurat dicatat (${withdrawSource}).`
            : 'Penarikan dana darurat dicatat.',
    });
  };

  const handleSuggestContribution = () => {
    const suggestion = suggestEmergencyContribution(
      efPlan.remaining,
      effectiveIncome
    );
    setEmergencyContribution(formatThousands(suggestion));
    updateEmergency({ monthlyContribution: suggestion });
    // Perkiraan tercapai yang JUJUR: iuran cuma 5% pemasukan, jadi
    // target belum tentu tercapai dalam 12 bulan.
    const months = suggestion > 0 ? Math.ceil(efPlan.remaining / suggestion) : 0;
    showToast({
      type: suggestion > 0 ? 'success' : 'error',
      title:
        suggestion > 0
          ? `Saran kontribusi: ${formatMoney(suggestion)}/bulan (5% pemasukan, target tercapai sekitar ${months} bulan).`
          : 'Pemasukan tidak cukup untuk kontribusi rutin.',
    });
  };

  // ---------- Tab Periode ----------
  const [periodMonth, setPeriodMonth] = useState(currentPeriod);
  const [periodYear, periodMonthNum] = periodMonth.split('-').map(Number);
  // Pilihan bulan mengikuti halaman Transaksi: hanya bulan yang ada
  // transaksinya yang muncul. Kalau belum ada transaksi, tidak ada pilihan.
  const periodOptions = useMemo(
    () => availablePeriods.filter((p) => p.value !== 'all'),
    [availablePeriods]
  );
  useEffect(() => {
    if (periodOptions.length === 0) return;
    if (!periodOptions.some((p) => p.value === periodMonth)) {
      setPeriodMonth(periodOptions[periodOptions.length - 1].value);
    }
  }, [periodOptions, periodMonth]);
  const flexibleMonthly = Math.max(
    0,
    effectiveIncome -
      effectiveMandatory -
      effectiveSavingsTarget -
      effectiveEmergencyContribution
  );
  const periodBudgets = useMemo(() => {
    // Riwayat untuk rincian jatah bulanan mengikuti BULAN YANG DIPILIH
    // (3 bulan sebelum bulan itu), bukan selalu hari ini — supaya ganti
    // periode benar-benar mengganti dasar hitungannya. Makan hanya yang
    // Kebutuhan, Jajan semua yang Keinginan (dari kategori apa pun).
    const refDate = new Date(periodYear, (periodMonthNum || 1) - 1, 1);
    const needsAvg = averageMonthlyNeedsByCategory(transactions, 3, refDate);
    const wants = averageMonthlyWants(transactions, 3, refDate);
    const needsVisits = visitDaysRangeByCategory(transactions, 3, refDate, 'Kebutuhan');
    return computePeriodBudgets(
      flexibleMonthly,
      periodYear,
      (periodMonthNum || 1) - 1,
      {
        needsAvg,
        wantsAvg: wants.amount,
        needsVisits,
        wantsVisits: wants.visits,
      },
      undefined,
      dayOverrides
    );
  }, [flexibleMonthly, periodYear, periodMonthNum, transactions, dayOverrides]);
  // Saldo tunai + digital yang bisa dipakai (di luar tabungan SeaBank).
  const spendableDigital = Math.max(0, digitalBalance - seaBankBalance);
  const spendableLiquid = Math.max(0, cashBalance) + spendableDigital;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-zinc-900 dark:text-[#FAFAFA]">
          Perencanaan Keuangan
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Semua dihitung otomatis dari transaksimu.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold cursor-pointer ${
              tab === t.id
                ? 'bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-zinc-900'
                : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.06] dark:text-zinc-300'
            }`}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'anggaran' && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <h2 className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-[#FAFAFA]">
              Smart Budget Planner
              <InfoHelp
                label="Tentang Smart Budget Planner"
                title="Smart Budget Planner"
                text="Alokasi disusun dari kebutuhan, tanggungan, dan riwayat pengeluaranmu. Bukan rumus yang sama untuk semua orang."
              />
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Pendapatan rutin / bulan</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={incomeOverride ?? formatThousands(projection.routineMonthly)}
                  onChange={(e) => setIncomeOverride(e.target.value.replace(/[^0-9]/g, ''))}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
                <span className="text-[11px] text-zinc-400">
                  Otomatis dari {projection.routineCount} sumber rutin.
                </span>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Kewajiban / bulan (tagihan + internet)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={mandatoryOverride ?? formatThousands(suggestedMandatory)}
                  onChange={(e) => setMandatoryOverride(e.target.value.replace(/[^0-9]/g, ''))}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
                <span className="text-[11px] text-zinc-400">
                  Dari riwayat: {formatMoney(suggestedMandatory)}/bulan.
                </span>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Jumlah tanggungan</span>
                <input
                  type="number"
                  min={0}
                  value={dependents}
                  onChange={(e) => setDependents(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Target tabungan / bulan</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={
                    savingsTarget === ''
                      ? effectiveSavingsTarget > 0
                        ? formatThousands(effectiveSavingsTarget)
                        : ''
                      : savingsTarget
                  }
                  placeholder="0"
                  onChange={(e) => setSavingsTarget(e.target.value.replace(/[^0-9]/g, ''))}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
                {storedSavingsTarget !== null && savingsTarget === '' && (
                  <span className="text-[11px] text-zinc-400">
                    Target pilihanmu: {formatMoney(storedSavingsTarget)}/bulan.
                  </span>
                )}
                {storedSavingsTarget === null && detectedSavings > 0 && savingsTarget === '' && (
                  <span className="text-[11px] text-zinc-400">
                    Dari riwayat setoran: {formatMoney(detectedSavings)}/bulan.
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Kontribusi dana darurat / bulan</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={
                    emergencyContribution === ''
                      ? emergency.monthlyContribution > 0
                        ? formatThousands(emergency.monthlyContribution)
                        : suggestedContribution > 0
                          ? formatThousands(suggestedContribution)
                          : ''
                      : emergencyContribution
                  }
                  placeholder="0"
                  onChange={(e) => {
                    setEfBalancedNote(null);
                    setEmergencyContribution(e.target.value.replace(/[^0-9]/g, ''));
                  }}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
                {efBalancedNote && (
                  <span className="text-[11px] text-amber-700 dark:text-amber-400">
                    {efBalancedNote}
                  </span>
                )}
                {emergencyContribution === '' && emergency.monthlyContribution > 0 && (
                  <span className="text-[11px] text-zinc-400">
                    Dari tab Dana Darurat.
                  </span>
                )}
                {emergencyContribution === '' && emergency.monthlyContribution <= 0 && suggestedContribution > 0 && (
                  <span className="text-[11px] text-zinc-400">
                    Saran otomatis: 5% dari pemasukan ({formatMoney(suggestedContribution)}/bulan).
                  </span>
                )}
              </label>
            </div>
            <p className="mt-3 text-[12px] text-zinc-500 dark:text-zinc-400">{recommendation.basis}</p>
            {recommendation.notes.map((n, i) => (
              <p key={i} className="mt-1 text-[12px] text-amber-700 dark:text-amber-400">
                {n}
              </p>
            ))}
          </section>

          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                Rencana Anggaran
                <InfoHelp
                  label="Tentang Rencana Anggaran"
                  title="Rencana Anggaran"
                  text="Angka di sini dihitung dari kebutuhan, tanggungan, dan riwayatmu. Halaman Optimasi memakai cara hitung lain, jadi angkanya bisa berbeda."
                />
              </h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleRegenerateRecommendation}
                  className="rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-semibold cursor-pointer dark:bg-white/[0.08]"
                >
                  Buat sesuai rekomendasi
                </button>
                <button
                  type="button"
                  onClick={handleSavePlan}
                  className="rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
                >
                  Simpan rencana
                </button>
                <button
                  type="button"
                  onClick={handleApplyPlan}
                  className="rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  Terapkan sebagai batas anggaran
                </button>
                <button
                  type="button"
                  onClick={handleResetPlan}
                  className="rounded-full bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 cursor-pointer dark:bg-red-500/10"
                >
                  Reset
                </button>
              </div>
            </div>
            {savedPlan && (
              <p className="mt-1 text-[12px] text-zinc-400">
                Rencana tersimpan: total {formatMoney(savedPlan.totalAllocated)} dari pendapatan{' '}
                {formatMoney(savedPlan.incomeUsed)}.
              </p>
            )}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-zinc-500">
                    <th className="py-2 pr-2 font-medium">Kategori</th>
                    <th className="py-2 pr-2 font-medium">
                      <span className="inline-flex items-center gap-1">
                        Prioritas
                        <InfoHelp
                          label="Tentang prioritas"
                          title="Prioritas"
                          text="1 Wajib tidak pernah dipangkas otomatis, 3 Fleksibel dipangkas duluan. Tabungan dan dana darurat selalu Wajib."
                        />
                      </span>
                    </th>
                    <th className="py-2 text-right font-medium">Anggaran</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {displayCats.map((c) => (
                    <tr key={c.id} className="border-t border-zinc-100 dark:border-white/[0.06]">
                      <td className="py-2 pr-2">
                        {c.label}
                        {c.isCustom && (
                          <span className="ml-1 text-[11px] text-zinc-400">(tambahan)</span>
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        <select
                          value={c.priority}
                          onChange={(e) =>
                            setCatPriority(c.id, Number(e.target.value) as 1 | 2 | 3)
                          }
                          className="rounded-md border border-zinc-300 bg-white px-1.5 py-1 text-xs dark:border-white/[0.12] dark:bg-[#121215]"
                        >
                          <option value={1}>1 — Wajib</option>
                          <option value={2}>2 — Penting</option>
                          <option value={3}>3 — Fleksibel</option>
                        </select>
                      </td>
                      <td className="py-2 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={formatThousands(c.amount)}
                          onChange={(e) => editCatAmount(c.id, e.target.value.replace(/[^0-9]/g, ''))}
                          className="w-32 rounded-md border border-zinc-300 bg-white px-2 py-1 text-right text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                        />
                      </td>
                      <td className="py-2 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => deleteCat(c.id)}
                          aria-label={`Hapus ${c.label}`}
                          className="text-zinc-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                value={newCatLabel}
                onChange={(e) => setNewCatLabel(e.target.value)}
                placeholder="Nama kategori baru"
                className="flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
              />
              <input
                type="text"
                inputMode="numeric"
                value={newCatAmount === '' ? '' : formatThousands(parseRawNumber(newCatAmount))}
                onChange={(e) => setNewCatAmount(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Nominal"
                className="w-32 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
              />
              <button
                type="button"
                onClick={addCustomCat}
                className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-2 text-xs font-semibold cursor-pointer dark:bg-white/[0.08]"
              >
                <Plus className="h-4 w-4" /> Tambah
              </button>
            </div>
            <div
              className={`mt-3 rounded-xl px-3 py-2 text-sm font-semibold ${
                displayOver
                  ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400'
                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400'
              }`}
            >
              Total {formatMoney(displayTotal)} dari {formatMoney(effectiveIncome)}
              {displayOver
                ? ` — melebihi ${formatMoney(displayTotal - effectiveIncome)}.`
                : ` — sisa ${formatMoney(displayRemaining)} belum dialokasikan.`}
              {displayOver && (
                <span className="mt-0.5 block text-xs font-normal">
                  Belanja {formatMoney(displaySpendingTotal)} + Tabungan {formatMoney(displaySavingsAmount)} + Dana
                  darurat {formatMoney(displayEfAmount)} = {formatMoney(displayTotal)}.
                </span>
              )}
            </div>
            {displayOver && displayOverSuggestions.length > 0 && (
              <div className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                <p className="font-semibold">Pilihan penyesuaian:</p>
                {displayOverSuggestions.map((s, i) => (
                  <p key={i} className="mt-0.5">
                    {s}
                  </p>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <h2 className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">
              Anggaran vs Realisasi — {currentPeriod}
            </h2>
            {budgetActualDisplay.length === 0 ? (
              <p className="mt-1 text-sm text-zinc-500">
                Belum ada batas anggaran aktif. Terapkan rencana di atas.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {budgetActualDisplay.map((r) => (
                  <div key={r.category} className="flex items-center gap-3 text-sm">
                    <span className="w-40 shrink-0 truncate">{r.label}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/[0.08]">
                      <div
                        className={`h-full rounded-full ${
                          r.status === 'Melebihi'
                            ? 'bg-red-500'
                            : r.status === 'Hampir Habis'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, r.percent)}%` }}
                      />
                    </div>
                    <span className="w-28 shrink-0 text-right text-zinc-500">
                      {formatMoney(r.actual)} / {formatMoney(r.limit)}
                    </span>
                    <span
                      className={`w-24 shrink-0 text-right font-semibold ${
                        r.status === 'Melebihi'
                          ? 'text-red-600'
                          : r.status === 'Hampir Habis'
                            ? 'text-amber-600'
                            : 'text-emerald-600'
                      }`}
                    >
                      {r.status === 'Melebihi'
                        ? `Lebih ${formatMoney(r.overBy)}`
                        : `Sisa ${formatMoney(r.remaining)}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'pendapatan' && (
        <div className="space-y-4">
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Per hari', value: projection.routineDaily },
              { label: 'Per minggu', value: projection.routineWeekly },
              { label: 'Per bulan', value: projection.routineMonthly },
              { label: 'Per tahun', value: projection.routineYearly },
            ].map((x) => (
              <div
                key={x.label}
                className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]"
              >
                <p className="text-xs text-zinc-500">{x.label}</p>
                <p className="mt-1 text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] sm:text-xl">
                  {formatMoney(x.value)}
                </p>
              </div>
            ))}
          </section>
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-zinc-600 dark:text-zinc-300">
              Rutin: <b>{projection.routineCount} sumber</b> · Aktual bulan ini:{' '}
              <b>{formatMoney(actualIncomeThisMonth)}</b>
              {projection.nonRoutineMonthly > 0 && (
                <>
                  {' '}· Tidak rutin: <b>{formatMoney(projection.nonRoutineMonthly)}/bulan</b>
                </>
              )}
              <InfoHelp
                label="Tentang pendapatan rutin dan tidak rutin"
                title="Pendapatan rutin"
                text="Hanya pemasukan rutin yang dipakai sebagai uang pasti untuk anggaran. Pemasukan tidak rutin tidak dihitung, karena belum tentu cair lagi bulan depan."
              />
            </p>
          </section>
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                  Deteksi otomatis dari transaksi
                  <InfoHelp
                    label="Tentang deteksi otomatis"
                    title="Deteksi otomatis"
                    text="Pemasukan yang cair teratur di seluruh riwayat transaksimu langsung jadi sumber pendapatan. Hasilnya bisa diedit atau dihapus."
                  />
                </h2>
                <p className="mt-0.5 text-[13px] text-zinc-500 dark:text-zinc-400">
                  Tombol ini untuk mendeteksi ulang.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDetectIncome}
                className="rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
              >
                Deteksi otomatis
              </button>
            </div>
          </section>
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <h2 className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">
              {editingSrcId ? 'Ubah sumber pendapatan' : 'Tambah sumber pendapatan'}
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Nama sumber</span>
                <input
                  type="text"
                  value={srcName}
                  onChange={(e) => setSrcName(e.target.value)}
                  placeholder="cth: Gaji, Freelance desain"
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Nominal per penerimaan</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={srcAmount === '' ? '' : formatThousands(parseRawNumber(srcAmount))}
                  onChange={(e) => setSrcAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="0"
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Frekuensi</span>
                <select
                  value={srcFrequency}
                  onChange={(e) => setSrcFrequency(e.target.value as IncomeFrequency)}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                >
                  {(Object.keys(INCOME_FREQUENCY_LABELS) as IncomeFrequency[]).map((f) => (
                    <option key={f} value={f}>
                      {INCOME_FREQUENCY_LABELS[f]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Jenis pendapatan</span>
                <select
                  value={srcCategory}
                  onChange={(e) => setSrcCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                >
                  {INCOME_SOURCE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Tanggal terima berikutnya</span>
                <input
                  type="date"
                  value={srcDate}
                  onChange={(e) => setSrcDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
              </label>
              <div className="flex items-end gap-4 pb-2">
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={srcRoutine}
                    onChange={(e) => setSrcRoutine(e.target.checked)}
                  />
                  Rutin
                </label>
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={srcFixed}
                    onChange={(e) => setSrcFixed(e.target.checked)}
                  />
                  Nominal tetap
                </label>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={handleSaveSource}
                className="rounded-full bg-zinc-900 px-4 py-2 text-sm font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
              >
                {editingSrcId ? 'Simpan perubahan' : 'Tambah sumber'}
              </button>
              {editingSrcId && (
                <button
                  type="button"
                  onClick={resetSrcForm}
                  className="rounded-full bg-zinc-100 px-4 py-2 text-sm font-semibold cursor-pointer dark:bg-white/[0.08]"
                >
                  Batal
                </button>
              )}
            </div>
          </section>
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <h2 className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">Sumber pendapatan</h2>
            {incomeSources.length === 0 ? (
              <p className="mt-1 text-sm text-zinc-500">
                Belum ada sumber pendapatan. Tambahkan di atas — anggaran dasar hanya
                memakai pendapatan rutin yang bisa diandalkan.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {incomeSources.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-100 px-3 py-2 dark:border-white/[0.06]"
                  >
                    <div>
                      <p className="text-sm font-semibold">{s.name}</p>
                      <p className="text-xs text-zinc-500">
                        {s.category} · {formatMoney(s.amount)} /{' '}
                        {INCOME_FREQUENCY_LABELS[s.frequency]}
                        {s.receiveDate ? ` · berikutnya ${formatShortDate(s.receiveDate)}` : ''} ·{' '}
                        {s.isRoutine ? 'Rutin' : 'Tidak rutin'} ·{' '}
                        {s.isFixed ? 'Tetap' : 'Perkiraan'}
                      </p>
                      {s.note && (
                        <p className="mt-0.5 text-[11px] text-zinc-400">{s.note}</p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleEditSource(s)}
                        className="text-xs font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer"
                      >
                        Ubah
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          persistSources(incomeSources.filter((x) => x.id !== s.id))
                        }
                        aria-label={`Hapus ${s.name}`}
                        className="text-zinc-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'darurat' && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <h2 className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-[#FAFAFA]">
              Emergency Fund Planner
              <InfoHelp
                label="Tentang Dana Darurat"
                title="Dana Darurat"
                text="Dana darurat dihitung dari pengeluaran wajib bulanan, bukan total pendapatan. Ini simpanan terpisah dari tabungan, termasuk dari target tabungan bernama sama."
              />
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Target perlindungan</span>
                <select
                  value={emergency.targetMonths}
                  onChange={(e) => updateEmergency({ targetMonths: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                >
                  {[3, 6, 9, 12].map((m) => (
                    <option key={m} value={m}>
                      {m} bulan pengeluaran wajib
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Pengeluaran wajib / bulan</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(effectiveEfMandatory)}
                  onChange={(e) =>
                    updateEmergency({ mandatoryMonthly: parseRawNumber(e.target.value.replace(/[^0-9]/g, '')) })
                  }
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
                <span className="text-[11px] text-zinc-400">
                  {emergency.mandatoryMonthly > 0
                    ? 'Diisi manual — ubah angkanya kalau kebutuhanmu berubah.'
                    : `Dari riwayat: ${formatMoney(suggestedEssential > 0 ? suggestedEssential : suggestedMandatory)}/bulan.`}
                </span>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Dana darurat saat ini</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(emergency.currentAmount)}
                  onChange={(e) =>
                    updateEmergency({ currentAmount: parseRawNumber(e.target.value.replace(/[^0-9]/g, '')) })
                  }
                  className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-zinc-500">Kontribusi / bulan</span>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={
                      emergency.monthlyContribution > 0
                        ? formatThousands(emergency.monthlyContribution)
                        : suggestedContribution > 0
                          ? formatThousands(suggestedContribution)
                          : '0'
                    }
                    onChange={(e) =>
                      updateEmergency({ monthlyContribution: parseRawNumber(e.target.value.replace(/[^0-9]/g, '')) })
                    }
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                  />
                  <button
                    type="button"
                    onClick={handleSuggestContribution}
                    className="shrink-0 rounded-full bg-zinc-100 px-3 py-2 text-xs font-semibold cursor-pointer dark:bg-white/[0.08]"
                  >
                    Saran
                  </button>
                </div>
              </label>
            </div>
            <div className="mt-4">
              <div className="flex items-baseline justify-between">
                <p className="text-sm text-zinc-500">
                  Target {formatMoney(efPlan.targetAmount)} ({efPlan.targetMonths} bulan ×{' '}
                  {formatMoney(efPlan.mandatoryMonthly)})
                </p>
                <p className="text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  {efPlan.percent}%
                </p>
              </div>
              <div className="mt-1 h-3 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-emerald-500"
                  style={{ width: `${efPlan.percent}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
                Terkumpul {formatMoney(efPlan.currentAmount)} · Sisa{' '}
                {formatMoney(efPlan.remaining)} · Status: <b>{efPlan.status}</b>
                {efPlan.etaDate && efPlan.remaining > 0 && (
                  <> · Diperkirakan tercapai {efPlan.etaDate} ({efPlan.monthsToTarget} bulan lagi)</>
                )}
                {efPlan.remaining <= 0 && <> · Target sudah tercapai.</>}
                {efPlan.monthsToTarget === -1 && (
                  <> · Isi kontribusi bulanan untuk melihat perkiraan tanggal tercapai.</>
                )}
              </p>
              {efPlan.targetAmount === 0 && (
                <p className="mt-1 text-[13px] text-amber-700 dark:text-amber-400">
                  Belum ada riwayat pengeluaran, jadi target belum bisa dihitung. Isi dulu
                  pengeluaran wajib/bulanmu di atas.
                </p>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <h2 className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">Tambah / Tarik dana</h2>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <div className="flex rounded-full bg-zinc-100 p-1 dark:bg-white/[0.06]">
                {(
                  [
                    { id: 'deposit', label: 'Tambah' },
                    { id: 'withdraw', label: 'Tarik' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setEfType(t.id)}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      efType === t.id
                        ? 'bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-zinc-900'
                        : 'text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                inputMode="numeric"
                value={
                  efAmount === '' ? '' : formatThousands(parseRawNumber(efAmount))
                }
                onChange={(e) => setEfAmount(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Nominal"
                className="w-40 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
              />
              <input
                type="text"
                value={efNote}
                onChange={(e) => setEfNote(e.target.value)}
                placeholder="Catatan (cth: gaji ke-1, darurat servis motor)"
                className="flex-1 min-w-44 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
              />
              {efType === 'withdraw' && (
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={efIsEmergency}
                    onChange={(e) => setEfIsEmergency(e.target.checked)}
                  />
                  Ini pengeluaran darurat
                </label>
              )}
              <button
                type="button"
                onClick={handleEfEntry}
                className="rounded-full bg-zinc-900 px-4 py-2 text-sm font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
              >
                Simpan
              </button>
            </div>
            {efType === 'withdraw' && (
              <p className="mt-2 text-[13px] text-zinc-500 dark:text-zinc-400">
                Tersedia untuk ditarik: <b>{formatMoney(spendableLiquid)}</b> (Tunai{' '}
                {formatMoney(Math.max(0, cashBalance))} + Digital {formatMoney(spendableDigital)}).
                Tunai dipakai dulu, kekurangannya dari digital.
              </p>
            )}
            {efType === 'withdraw' && !efIsEmergency && (
              <p className="mt-2 text-[13px] text-amber-700 dark:text-amber-400">
                Peringatan: penarikan ini ditandai bukan darurat. Dana darurat sebaiknya
                hanya dipakai saat darurat — tapi uang ini tetap milikmu dan penarikan
                tidak dikunci.
              </p>
            )}
            {emergency.history.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {emergency.history.map((h) => (
                  <div key={h.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-zinc-500">{h.date}</span>
                    <span className="flex-1 truncate">
                      {h.type === 'deposit' ? 'Tambah' : 'Tarik'}
                      {h.note ? ` — ${h.note}` : ''}
                      {h.source ? ` (${h.source})` : ''}
                      {h.type === 'withdraw' && !h.isEmergency && (
                        <span className="ml-1 text-[11px] text-amber-600">(bukan darurat)</span>
                      )}
                    </span>
                    <span
                      className={`font-semibold ${
                        h.type === 'deposit' ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {h.type === 'deposit' ? '+' : '-'}
                      {formatMoney(h.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'periode' && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                Anggaran Harian, Mingguan & Bulanan
              </h2>
              <label className="flex items-center gap-2 text-sm">
                Bulan
                <select
                  value={periodMonth}
                  onChange={(e) => setPeriodMonth(e.target.value)}
                  disabled={periodOptions.length === 0}
                  className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-white/[0.12] dark:bg-[#121215]"
                >
                  {periodOptions.length === 0 ? (
                    <option value="">Belum ada transaksi</option>
                  ) : (
                    periodOptions.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))
                  )}
                </select>
              </label>
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px] text-zinc-500 dark:text-zinc-400">
              Fleksibel {formatMoney(flexibleMonthly)}/bulan ({periodBudgets.daysInMonth} hari).
              Batas harian live ada di{' '}
              <Link to="/adaptive" className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                Adaptif
              </Link>
              .
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px] text-zinc-500 dark:text-zinc-400">
              Saldo saat ini: Tunai {formatMoney(cashBalance)} + Digital{' '}
              {formatMoney(spendableDigital)} = <b>{formatMoney(spendableLiquid)}</b>.
              <InfoHelp
                label="Tentang saldo saat ini"
                title="Saldo saat ini"
                text="Saldo tunai dan digital yang bisa dipakai, di luar tabungan. Uang tabungan (SeaBank) tidak ikut dihitung."
              />
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#121215]">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    <PiggyBank className="h-4 w-4 text-amber-500/80" /> Harian
                  </span>
                  <InfoHelp
                    label="Tentang jatah harian"
                    title="Jatah harian"
                    text="Uang fleksibel bulan ini dibagi jumlah hari aktual bulan itu. Ini jatah rencana, bukan sisa uang hari ini."
                    formula={`${formatMoney(flexibleMonthly)} ÷ ${periodBudgets.daysInMonth} hari`}
                    formulaLabel="Hitungan:"
                  />
                </div>
                <p className="mt-2 text-lg font-bold text-amber-600 dark:text-amber-400 sm:text-xl">
                  {formatMoney(periodBudgets.daily)}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">per hari</p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#121215]">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    <CalendarDays className="h-4 w-4 text-sky-500/80" /> Mingguan
                  </span>
                  <InfoHelp
                    label="Tentang jatah mingguan"
                    title="Jatah mingguan"
                    text="Uang fleksibel bulan ini untuk 7 hari. Ini jatah rencana, bukan sisa uang minggu ini."
                    formula={`${formatMoney(flexibleMonthly)} × 7 ÷ ${periodBudgets.daysInMonth} hari`}
                    formulaLabel="Hitungan:"
                  />
                </div>
                <p className="mt-2 text-lg font-bold text-sky-600 dark:text-sky-400 sm:text-xl">
                  {formatMoney(periodBudgets.weekly)}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">per minggu</p>
              </div>
              <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#121215]">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    <Banknote className="h-4 w-4 text-emerald-500/80" /> Bulanan (fleksibel)
                  </span>
                  <InfoHelp
                    label="Tentang uang fleksibel bulanan"
                    title="Uang fleksibel"
                    text="Sisa setelah kewajiban, tabungan, dan dana darurat. Ini uang yang boleh dipakai bulan ini."
                    formula={`${formatMoney(effectiveIncome)} − ${formatMoney(effectiveMandatory)} − ${formatMoney(effectiveSavingsTarget)} − ${formatMoney(effectiveEmergencyContribution)} = ${formatMoney(flexibleMonthly)}`}
                    formulaLabel="Hitungan:"
                  />
                </div>
                <p className="mt-2 text-lg font-bold text-emerald-600 dark:text-emerald-400 sm:text-xl">
                  {formatMoney(periodBudgets.monthly)}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">per bulan</p>
              </div>
            </div>
            <h3 className="mt-4 flex items-center gap-1.5 font-semibold text-sm text-zinc-900 dark:text-[#FAFAFA]">
              Rincian jatah bulanan
              <InfoHelp
                label="Tentang rincian jatah bulanan"
                title="Rincian jatah bulanan"
                text="Jatah tiap pos = biasanya + cadangan 25%, dibulatkan ke atas ke kelipatan Rp5.000. Angka per kali = jatah dibagi hari belanja bulan itu, bukan dibagi 30. Kalau ada belanja yang lupa dicatat, ubah jumlah harinya lewat tombol Ubah hari."
              />
            </h3>
            <div className="mt-2 space-y-1.5">
              {periodBudgets.monthlyBreakdown.map((b) => {
                const help = BREAKDOWN_HELP[b.label] ?? {
                  title: b.label,
                  text: 'Jatah = biasanya + cadangan 25%, dibulatkan ke atas ke kelipatan Rp5.000.',
                };
                return (
                  <div key={b.label} className="flex items-start justify-between gap-3 text-sm">
                    <span className="text-zinc-600 dark:text-zinc-300">
                      <span className="flex items-center gap-1.5">
                        {b.label}
                        <InfoHelp label={`Tentang ${b.label}`} title={help.title} text={help.text} />
                      </span>
                      <span className="block text-[11px] text-zinc-400">
                        {b.usual > 0
                          ? `biasanya ${formatMoney(b.usual)}${b.visits ? ` · ${formatVisitFrequency(b.visits)}` : ''}${b.perVisit ? ` · ±${formatMoney(b.perVisit)} per kali` : ''}${b.corrected && b.recordedVisits ? ` (tercatat ${formatVisitFrequency(b.recordedVisits)})` : ''}`
                          : b.label === 'Jajan'
                            ? 'belum ada jajan tercatat'
                            : 'belum ada riwayat'}
                      </span>
                      {b.visits && editingDaysFor !== b.label && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDaysFor(b.label);
                            setEditingDaysValue(String(b.visits?.max ?? ''));
                          }}
                          className="mt-0.5 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                        >
                          Ubah hari
                        </button>
                      )}
                      {editingDaysFor === b.label && (
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={editingDaysValue}
                            onChange={(e) => setEditingDaysValue(e.target.value.replace(/[^0-9]/g, ''))}
                            aria-label={`Jumlah hari belanja ${b.label} per bulan`}
                            className="w-14 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs dark:border-white/[0.12] dark:bg-[#121215]"
                          />
                          <span className="text-[11px] text-zinc-400">x/bulan</span>
                          <button
                            type="button"
                            onClick={() => saveDaysEdit(b.label)}
                            className="rounded-full bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-[#FAFAFA] dark:text-zinc-900"
                          >
                            Simpan
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingDaysFor(null)}
                            className="text-[11px] font-medium text-zinc-500 hover:underline"
                          >
                            Batal
                          </button>
                          {dayOverrides[b.label] ? (
                            <button
                              type="button"
                              onClick={() => {
                                const next = { ...dayOverrides };
                                delete next[b.label];
                                persistDayOverrides(next);
                                setEditingDaysFor(null);
                              }}
                              className="text-[11px] font-medium text-zinc-500 hover:underline"
                            >
                              Kembali ke data
                            </button>
                          ) : null}
                        </span>
                      )}
                    </span>
                    <span className="font-semibold whitespace-nowrap">{formatMoney(b.monthly)}/bulan</span>
                  </div>
                );
              })}
            </div>
            {periodBudgets.allowanceTotal > 0 && (
              <div className="mt-3 border-t border-zinc-200 pt-2 text-sm dark:border-white/[0.08]">
                <div className="flex items-start justify-between gap-3">
                  <span className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">Total jatah</span>
                  <span className="font-semibold whitespace-nowrap">{formatMoney(periodBudgets.allowanceTotal)}/bulan</span>
                </div>
                {periodBudgets.allowanceTotal > periodBudgets.monthly ? (
                  <p className="mt-1 text-[13px] text-amber-700 dark:text-amber-400">
                    Melebihi uang fleksibel {formatMoney(periodBudgets.monthly)} sebesar{' '}
                    {formatMoney(periodBudgets.allowanceTotal - periodBudgets.monthly)}. Jatah sudah
                    termasuk cadangan 25%.
                  </p>
                ) : periodBudgets.allowanceTotal < periodBudgets.monthly ? (
                  <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
                    Masih dalam uang fleksibel {formatMoney(periodBudgets.monthly)} — sisa{' '}
                    {formatMoney(periodBudgets.monthly - periodBudgets.allowanceTotal)}.
                  </p>
                ) : (
                  <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
                    Pas dengan uang fleksibel.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
