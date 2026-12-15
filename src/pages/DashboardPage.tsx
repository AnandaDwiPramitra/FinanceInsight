import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Banknote,
  Bell,
  Bot,
  CreditCard,
  Filter,
  ListOrdered,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Trash2,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import { AiResultCard } from '../components/AiModal';
import { DashboardCharts } from '../components/DashboardCharts';
import { ExportDataButton } from '../components/ExportDataButton';
import { ImportModal } from '../components/ImportModal';
import { KpiCard } from '../components/KpiCard';
import { PrintableReport } from '../components/PrintableReport';
import { TransactionFormModal } from '../components/TransactionForm';
import { useFinance } from '../context/FinanceContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { buildFallbackAiAnalysis } from '../services/aiService';
import { fetchEmergencyFundFromSupabase } from '../services/supabaseService';
import { evaluateWarnings } from '../services/earlyWarning';
import { loadBudgetPlan } from '../services/planningStorage';
import {
  estimateEssentialMonthly,
  estimateMandatoryMonthly,
  planEmergencyFund,
  type EmergencyFundState,
} from '../services/financialPlanning';
import {
  formatCategoryLabel,
  normalizePaymentMethod,
  rebalanceLiquidBalances,
} from '../services/importService';
import { displayAccountName, formatDateShort, formatMoney, getMonthLabel } from '../utils/formatMoney';
import { computeAiHealthScore, computeManualHealthScore } from '../utils/calculations';
import {
  getHealthScoreBarClass,
  getHealthScoreTextClass,
  getJenisBadgeClass,
} from '../utils/semanticColors';

export const DashboardPage: React.FC = () => {
  const {
    transactions,
    budgets,
    selectedPeriod,
    setSelectedPeriod,
    availablePeriods,
    kpi,
    cashBalance,
    seaBankBalance,
    digitalBalance,
    savingsGoals,
    goalsProgress,
    activeSavingsTarget,
    activeSavingsCollected,
    activeSavingsPercentage,
    categoryExpenseData,
    filteredTransactions,
    filteredTransactionsWithBalance,
    insights,
    optimization,
    prediction,
    sharedForecast,
    periodComparison,
    resetAllData,
  } = useFinance();
  const { showToast, confirmAction } = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const userId = user?.id || 'demo';

  // Ringkasan dana darurat untuk strip Dashboard (detail lengkapnya tetap
  // di halaman Perencanaan → Dana Darurat). Diambil dari Supabase per
  // pengguna, cadangan lokal kalau tabel belum ada / tidak ada internet.
  const [emergencyFund, setEmergencyFund] = useState<EmergencyFundState | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchEmergencyFundFromSupabase(userId).then((ef) => {
      if (!cancelled) setEmergencyFund(ef);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  const emergencyPlan = useMemo(() => {
    if (!emergencyFund) return null;
    // Kewajiban pakai nilai EFEKTIF, sama seperti di halaman Perencanaan:
    // yang tersimpan di akun hanya terisi kalau pengguna pernah mengetiknya.
    // Kalau masih 0, pakai perkiraan dari riwayat (semua kebutuhan esensial,
    // bukan cuma tagihan) supaya strip tidak terus bilang "Belum diatur"
    // padahal target + iuran sudah diatur lewat tombol Saran.
    const stored = Math.max(0, emergencyFund.mandatoryMonthly);
    const essential = stored > 0 ? stored : estimateEssentialMonthly(transactions, 3, new Date());
    const effective =
      essential > 0 ? essential : estimateMandatoryMonthly(transactions, 3, new Date());
    return planEmergencyFund({ ...emergencyFund, mandatoryMonthly: effective });
  }, [emergencyFund, transactions]);

  // Peringatan dini — mesin yang sama dengan halaman Peringatan, supaya
  // angka di Dashboard dan di halaman Peringatan tidak pernah berbeda.
  const dashboardWarnings = useMemo(() => {
    if (!emergencyPlan) return [];
    const spendableDigital = Math.max(0, digitalBalance - seaBankBalance);
    const liquid = Math.max(0, cashBalance) + spendableDigital;
    const savedPlan = loadBudgetPlan(userId);
    return evaluateWarnings({
      transactions,
      budgets,
      savingsGoals: goalsProgress,
      emergencyTarget: emergencyPlan.targetAmount,
      emergencyCurrent: emergencyPlan.currentAmount,
      essentialMonthly: emergencyPlan.mandatoryMonthly,
      liquidBalance: liquid,
      planTotal: savedPlan?.totalAllocated,
      planIncome: savedPlan?.incomeUsed,
    });
  }, [emergencyPlan, transactions, budgets, goalsProgress, cashBalance, digitalBalance, seaBankBalance, userId]);
  const warningSummary = useMemo(() => {
    const kritis = dashboardWarnings.filter((w) => w.severity === 'kritis').length;
    const waspada = dashboardWarnings.filter((w) => w.severity === 'waspada').length;
    return kritis + waspada > 0 ? { kritis, waspada } : null;
  }, [dashboardWarnings]);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [isResettingData, setIsResettingData] = useState(false);
  const [showNotifInfo, setShowNotifInfo] = useState(false);
  const [showHealthScoreInfo, setShowHealthScoreInfo] = useState(false);
  const healthInfoRef = useRef<HTMLDivElement>(null);
  const notifInfoRef = useRef<HTMLDivElement>(null);

  const handleConfirmResetData = async () => {
    if (isResettingData) return;
    setIsResettingData(true);
    try {
      const res = await resetAllData();
      setResetModalOpen(false);
      if (res.ok) {
        showToast({
          type: 'success',
          title: 'Semua data berhasil direset',
          description: 'Transaksi, target tabungan, anggaran, dan akun kustom telah dihapus.',
        });
      } else {
        showToast({
          type: 'warning',
          title: 'Data lokal direset, sinkronisasi server terkendala',
          description: res.error || 'Silakan coba muat ulang beberapa saat lagi.',
        });
      }
    } finally {
      setIsResettingData(false);
    }
  };

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (healthInfoRef.current && !healthInfoRef.current.contains(e.target as Node)) {
        setShowHealthScoreInfo(false);
      }
      if (notifInfoRef.current && !notifInfoRef.current.contains(e.target as Node)) {
        setShowNotifInfo(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowHealthScoreInfo(false);
        setShowNotifInfo(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  // Financial Health Score mode & sliders with session persistence
  const [healthMode, setHealthMode] = useState<'manual' | 'ai'>(() => {
    const saved = sessionStorage.getItem('finance_health_mode');
    return saved === 'ai' ? 'ai' : 'manual';
  });

  const [manualMaxWants, setManualMaxWants] = useState<number>(() => {
    const saved = sessionStorage.getItem('finance_manual_max_wants');
    return saved ? Math.min(50, Math.max(10, Number(saved))) : 30;
  });

  const [manualMinSavings, setManualMinSavings] = useState<number>(() => {
    const saved = sessionStorage.getItem('finance_manual_min_savings');
    return saved ? Math.min(50, Math.max(5, Number(saved))) : 20;
  });

  const handleHealthModeChange = (mode: 'manual' | 'ai') => {
    setHealthMode(mode);
    sessionStorage.setItem('finance_health_mode', mode);
  };

  const handleMaxWantsChange = (val: number) => {
    setManualMaxWants(val);
    sessionStorage.setItem('finance_manual_max_wants', String(val));
  };

  const handleMinSavingsChange = (val: number) => {
    setManualMinSavings(val);
    sessionStorage.setItem('finance_manual_min_savings', String(val));
  };

  const balancedBalances = useMemo(
    () =>
      rebalanceLiquidBalances({
        cashBalance,
        digitalBalance,
        seaBankBalance,
        netCashflow: kpi.balance,
      }),
    [cashBalance, digitalBalance, seaBankBalance, kpi.balance]
  );

  const actualSavedTotal = Math.max(activeSavingsCollected, balancedBalances.seaBankBalance);

  // Saldo digital & sisa saldo TIDAK boleh mengambil dari tabungan
  // (SeaBank): uang tabungan sudah tampil sendiri di kartu Total Tabungan.
  // Digital di luar tabungan = ShopeePay dkk; sisa saldo = tunai + digital
  // di luar tabungan (sama dengan "Sisa Kas Likuid" di kartu grafik).
  const spendableDigitalBalance = Math.max(
    0,
    balancedBalances.digitalBalance - balancedBalances.seaBankBalance
  );
  const spendableLiquidBalance = balancedBalances.cashBalance + spendableDigitalBalance;

  const manualHealthScore = useMemo(
    () =>
      computeManualHealthScore({
        transactions: filteredTransactions,
        kpi,
        savingsPercentage: activeSavingsPercentage,
        maxWantsPercentage: manualMaxWants,
        minSavingsPercentage: manualMinSavings,
        totalTarget: activeSavingsTarget,
        totalSaved: actualSavedTotal,
      }),
    [
      filteredTransactions,
      kpi,
      activeSavingsPercentage,
      manualMaxWants,
      manualMinSavings,
      activeSavingsTarget,
      actualSavedTotal,
    ]
  );

  const aiHealthScore = useMemo(
    () =>
      computeAiHealthScore({
        transactions: filteredTransactions,
        kpi,
        savingsPercentage: activeSavingsPercentage,
        totalTarget: activeSavingsTarget,
        totalSaved: actualSavedTotal,
        prediction,
        periodComparison,
      }),
    [
      filteredTransactions,
      kpi,
      activeSavingsPercentage,
      activeSavingsTarget,
      actualSavedTotal,
      prediction,
      periodComparison,
    ]
  );

  const currentHealthScore = healthMode === 'manual' ? manualHealthScore : aiHealthScore;

  // Faktor terlemah untuk blok "Fokus perbaikan" di mode Bantuan AI.
  const weakestHealthFactor = useMemo(() => {
    const factors = currentHealthScore.factors;
    if (!factors || factors.length === 0) return null;
    return [...factors].sort((a, b) => a.score / a.maxScore - b.score / b.maxScore)[0];
  }, [currentHealthScore]);

  const weakestHealthTip = useMemo(() => {
    const label = weakestHealthFactor?.label ?? '';
    if (/Proyeksi|Sisa Saldo/i.test(label))
      return 'Jaga saldo akhir bulan tetap positif supaya proyeksi bulan depan aman.';
    if (/Tren/i.test(label)) return 'Tekan belanja fleksibel minggu ini supaya tren pengeluaran turun.';
    if (/Keinginan|Keseimbangan/i.test(label)) return 'Jaga porsi Keinginan di bawah 30% dari total belanja.';
    if (/Target|Pacing|Tabungan/i.test(label)) {
      // Sebutkan target yang paling tertinggal supaya sarannya konkret,
      // bukan sekadar "tambah setoran".
      const lagging = [...goalsProgress]
        .filter((g) => g.percentage < 100)
        .sort((a, b) => a.percentage - b.percentage)[0];
      if (lagging) {
        const shortfall = Math.max(0, lagging.targetAmount - lagging.collectedAmount);
        const deadline = lagging.targetDate ? ` sebelum ${formatDateShort(lagging.targetDate)}` : '';
        return `${lagging.name} baru ${formatMoney(lagging.collectedAmount)} dari ${formatMoney(lagging.targetAmount)} (kurang ${formatMoney(shortfall)}) — tambah setoran${deadline} supaya pacing kembali ke jalur.`;
      }
      return 'Tambah setoran tabungan supaya pacing target kembali ke jalur.';
    }
    if (/Konsumsi/i.test(label)) return 'Turunkan porsi konsumsi supaya sisa saldo bertambah.';
    if (/Kontrol/i.test(label)) return 'Kurangi belanja di luar kebutuhan supaya kontrol pengeluaran membaik.';
    return 'Perhatikan faktor ini supaya skormu naik.';
  }, [weakestHealthFactor, goalsProgress]);

  // Batas harian dashboard: sisa batas semua periode + pemasukan bulan
  // berjalan yang masih diharapkan (jadwal rutin + variabel proyeksi Real),
  // supaya angka tidak mengasumsikan nol pemasukan sampai akhir bulan.
  const dashboardPendingIncome = useMemo(() => {
    const eom = sharedForecast?.endOfMonth;
    if (!eom) return 0;
    return Math.max(0, (eom.incomeRoutinePending || 0) + (eom.incomeVariableProjected || 0));
  }, [sharedForecast]);
  const dashboardRawRemaining = optimization.remainingSpendingLimit + dashboardPendingIncome;
  const dashboardRemainingLimit = Math.max(0, dashboardRawRemaining);
  const dashboardIsOverLimit = dashboardRawRemaining < 0;
  const dashboardOverLimitAmount = Math.abs(dashboardRawRemaining);
  const dashboardDailyLimit =
    dashboardRemainingLimit > 0
      ? Math.round(dashboardRemainingLimit / Math.max(1, optimization.remainingDays))
      : 0;
  const savingsCardTitle =
    savingsGoals.length >= 2
      ? `Target Tabungan (${getMonthLabel(selectedPeriod)})`
      : 'Target Tabungan';

  const recentTransactions = [...filteredTransactionsWithBalance].reverse().slice(0, 6);

  const maxSpendingLimit = kpi.totalIncome > 0 ? kpi.totalIncome * 0.9 : 5000000;
  const spendingRatio = maxSpendingLimit > 0 ? (kpi.totalExpense / maxSpendingLimit) * 100 : 0;

  const unifiedCategoryExpenseData = useMemo(() => {
    const grouped = new Map<string, number>();
    categoryExpenseData.forEach((item) => {
      const label = formatCategoryLabel(item.kategori);
      grouped.set(label, (grouped.get(label) || 0) + item.total);
    });
    return Array.from(grouped.entries())
      .map(([kategori, total]) => ({ kategori, total }))
      .sort((a, b) => b.total - a.total);
  }, [categoryExpenseData]);

  const smartSummary = useMemo(() => {
    return buildFallbackAiAnalysis({
      summary: {
        periode: getMonthLabel(selectedPeriod),
        totalPemasukan: kpi.totalIncome,
        totalPengeluaran: kpi.totalExpense,
        // Saldo gabungan = liquidBalance (tunai + digital, digital SUDAH
        // berisi SeaBank) — jangan ditambah SeaBank lagi, itu menghitung
        // tabungan dua kali (dulu tampil Rp2.205.510, seharusnya Rp1.303.505).
        // ShopeePay di sini = digital di luar tabungan.
        saldo: balancedBalances.liquidBalance,
        saldoAkun: {
          cash: balancedBalances.cashBalance,
          shopeePay: Math.max(0, balancedBalances.digitalBalance - balancedBalances.seaBankBalance),
          seaBank: balancedBalances.seaBankBalance,
          digital: Math.max(0, balancedBalances.digitalBalance - balancedBalances.seaBankBalance),
        },
        kategoriPengeluaran: unifiedCategoryExpenseData.slice(0, 8),
        kebutuhanNominal: kpi.needsExpense,
        keinginanNominal: kpi.wantsExpense,
        perluDitinjauNominal: kpi.reviewExpense,
        kebutuhanPersen: kpi.needsPercentage,
        keinginanPersen: kpi.wantsPercentage,
        perluDitinjauPersen: kpi.reviewPercentage,
        targetTabungan: activeSavingsTarget,
        pencapaianTabungan: activeSavingsCollected,
        tingkatKeyakinanPrediksi: prediction.confidenceLevel,
        asumsiPrediksi: prediction.assumptions,
        rentangPrediksi: {
          pemasukanMin: prediction.incomeRange.min,
          pemasukanMax: prediction.incomeRange.max,
          pengeluaranMin: prediction.expenseRange.min,
          pengeluaranMax: prediction.expenseRange.max,
          saldoMin: prediction.balanceRange.min,
          saldoMax: prediction.balanceRange.max,
        },
        trenBulanan: prediction.history.map((h) => ({
          periode: h.periodLabel,
          pemasukan: h.income,
          pengeluaran: h.expense,
          saldo: h.balance,
          parsial: h.isPartial,
          tanggalTerakhir: h.latestDate,
        })),
      },
      insights,
      optimization,
      prediction,
    });
  }, [
    selectedPeriod,
    kpi,
    balancedBalances,
    unifiedCategoryExpenseData,
    activeSavingsTarget,
    activeSavingsCollected,
    prediction,
    insights,
    optimization,
  ]);

  return (
    <div className="space-y-6">
      {spendingRatio >= 80 && (
        <div
          ref={notifInfoRef}
          className={`flex flex-col gap-2 rounded-2xl border p-4 text-xs sm:text-sm ${
            spendingRatio >= 100
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <span>
                <strong>Notif Max Pengeluaran:</strong>{' '}
                {spendingRatio >= 100
                  ? `Pengeluaran (${formatMoney(kpi.totalExpense)}) telah melewati batas maksimal belanja (${formatMoney(maxSpendingLimit)})!`
                  : `Pengeluaran telah mencapai ${Math.round(spendingRatio)}% dari batas maksimal belanja (${formatMoney(maxSpendingLimit)}).`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowNotifInfo(!showNotifInfo)}
              aria-label="Cara Kerja Peringatan Pengeluaran"
              className="h-6 w-6 rounded-full border border-current/40 hover:bg-black/10 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer"
            >
              ?
            </button>
          </div>
          {showNotifInfo && (
            <div className="pt-2 border-t border-current/20 text-xs leading-relaxed opacity-95">
              Peringatan ini muncul karena total pengeluaran Anda sudah melewati batas aman 90% dari total pemasukan (Rumus: Batas Aman = 90% × Total Pemasukan), sehingga ruang tabungan minimal 10% terpakai.
            </div>
          )}
        </div>
      )}

      {/* Toolbar: Brand Title, Primary CTA & Grouped Secondary Controls */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
          <div className="min-w-0">
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-[#FAFAFA]">
              Ringkasan Keuangan & Business Intelligence
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              Periode aktif: {getMonthLabel(selectedPeriod)} ·{' '}
              <span className="font-mono-num tabular-nums">{kpi.transactionCount}</span> transaksi tercatat
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => setResetModalOpen(true)}
              className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200/80 dark:border-rose-500/20 bg-transparent px-3 text-xs sm:text-sm font-medium text-rose-600/90 dark:text-rose-400/90 hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:border-rose-300 dark:hover:border-rose-500/35 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Reset Data</span>
            </button>

            <button
              type="button"
              onClick={() => setTxModalOpen(true)}
              className="h-10 flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 px-4 text-sm font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>Tambah Transaksi</span>
            </button>
          </div>
        </div>

        {/* Secondary Action Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-2">
          <div className="h-9 sm:h-10 inline-flex items-center gap-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 text-zinc-700 dark:text-zinc-200 w-full sm:w-auto">
            <Filter className="h-4 w-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
            <select
              aria-label="Filter Periode"
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="w-full sm:w-auto min-w-[140px] bg-transparent text-xs sm:text-sm font-medium text-zinc-800 dark:text-zinc-200 focus:outline-none py-1 cursor-pointer"
            >
              {availablePeriods.map((p) => (
                <option
                  key={p.value}
                  value={p.value}
                  className="bg-white dark:bg-[#121215] text-zinc-900 dark:text-zinc-200"
                >
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 text-xs sm:text-sm font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:hover:border-zinc-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
              <span>Import Data</span>
            </button>

            <ExportDataButton
              transactions={filteredTransactions}
              filePrefix={`finance-insight-${selectedPeriod}`}
            />

            <PrintableReport
              healthMode={healthMode}
              activeHealthScore={currentHealthScore}
              manualMaxWants={manualMaxWants}
              manualMinSavings={manualMinSavings}
            />
          </div>
        </div>
      </section>



      {/* Empty State Banner if zero transactions */}
      {filteredTransactions.length === 0 && (
        <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] p-8 text-center">
          <h3 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Belum ada transaksi.
          </h3>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Import file XLSX atau CSV atau tambahkan transaksi pertama untuk mulai melihat analisis keuangan.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-sm font-semibold transition-colors"
            >
              <Upload className="h-4 w-4" />
              <span>Import Data</span>
            </button>
            <button
              type="button"
              onClick={() => setTxModalOpen(true)}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-4 py-2 text-sm font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>Tambah Transaksi</span>
            </button>
          </div>
        </div>
      )}

      {/* 8 KPI Grid: 2 cols on mobile, 4 cols on xl */}
      <section aria-label="Indikator Kinerja Keuangan" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          title="Uang Masuk"
          value={formatMoney(kpi.totalIncome)}
          subtitle="Pemasukan periode ini"
          icon={ArrowUp}
          tone="income"
        />
        <KpiCard
          title="Uang Keluar"
          value={formatMoney(kpi.totalExpense)}
          subtitle="Pengeluaran periode ini"
          icon={ArrowDown}
          tone="expense"
        />
        <KpiCard
          title="Sisa Saldo"
          value={formatMoney(spendableLiquidBalance)}
          subtitle="Total kas tunai & digital (di luar tabungan)"
          icon={Wallet}
          tone="accent"
        />
        <KpiCard
          title="Jumlah Transaksi"
          value={`${kpi.transactionCount}`}
          subtitle={getMonthLabel(selectedPeriod)}
          icon={ListOrdered}
          tone="neutral"
        />
        <KpiCard
          title="Uang Tunai"
          value={formatMoney(balancedBalances.cashBalance)}
          subtitle="Kas tunai aktif"
          icon={Wallet}
          tone="accent"
        />
        <KpiCard
          title="Saldo Digital"
          value={formatMoney(spendableDigitalBalance)}
          subtitle="Rekening & e-wallet (di luar tabungan)"
          icon={CreditCard}
          tone="accent"
        />
        <KpiCard
          title="Total Tabungan"
          value={formatMoney(balancedBalances.seaBankBalance)}
          subtitle="Akumulasi dana tabungan"
          icon={Banknote}
          tone="warning"
        />
        {activeSavingsTarget === 0 ? (
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-medium text-zinc-500 dark:text-zinc-400 truncate">
                Target Tabungan
              </span>
              <Target className="h-4 w-4 shrink-0 text-amber-500/80 dark:text-amber-400/80" />
            </div>
            <div className="min-w-0">
              <p className="font-mono-num tabular-nums text-lg sm:text-xl font-bold tracking-tight truncate text-amber-600 dark:text-amber-400">
                Rp0
              </p>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400 truncate">
                  Belum ada target
                </span>
                <Link
                  to="/savings"
                  className="font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                >
                  + Buat Target
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <KpiCard
            title="Target Tabungan"
            value={formatMoney(activeSavingsTarget)}
            subtitle={`${activeSavingsPercentage}% tercapai`}
            icon={Target}
            tone="warning"
          />
        )}
      </section>

      {/* Row 1: Financial Health Score & Target Tabungan */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div className="h-full rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Financial Health Score
                </h3>
                <div className="inline-flex items-center rounded-lg bg-zinc-100 dark:bg-white/[0.08] p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => handleHealthModeChange('manual')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      healthMode === 'manual'
                        ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-[#FAFAFA] shadow-xs font-semibold'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    Manual
                  </button>
                  <button
                    type="button"
                    onClick={() => handleHealthModeChange('ai')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      healthMode === 'ai'
                        ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-[#FAFAFA] shadow-xs font-semibold'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    Bantuan AI
                  </button>
                </div>

                <div ref={healthInfoRef} className="relative inline-block">
                  <button
                    type="button"
                    onClick={() => setShowHealthScoreInfo(!showHealthScoreInfo)}
                    aria-label="Penjelasan Mode Skor Kesehatan"
                    title="Penjelasan Mode Skor Kesehatan"
                    className="w-5 h-5 rounded-full border border-zinc-300 dark:border-zinc-700 text-[11px] font-bold flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
                  >
                    ?
                  </button>
                  {showHealthScoreInfo && (
                    <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-2 w-72 sm:w-80 z-30 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-xl text-xs space-y-2">
                      <div>
                        <strong className="text-zinc-900 dark:text-[#FAFAFA] block mb-0.5">
                          Mode Manual:
                        </strong>
                        <p className="text-zinc-600 dark:text-zinc-400 text-[11px] leading-relaxed">
                          Skor dihitung berdasarkan standar batas belanja & target tabungan yang Anda atur sendiri.
                        </p>
                      </div>
                      <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800">
                        <strong className="text-zinc-900 dark:text-[#FAFAFA] block mb-0.5">
                          Mode Bantuan AI:
                        </strong>
                        <p className="text-zinc-600 dark:text-zinc-400 text-[11px] leading-relaxed">
                          Sistem otomatis menilai kesehatan keuangan Anda berdasarkan tren naik-turun pengeluaran, prediksi bulan depan, dan kecepatan mencapai target tabungan.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {healthMode === 'ai' && aiHealthScore.isLimitedData && (
                  <span className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    Skor berdasarkan data terbatas
                  </span>
                )}
              </div>

              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                {healthMode === 'manual'
                  ? 'Kustomisasi standar toleransi belanja keinginan dan target tabungan pribadi Anda.'
                  : 'Evaluasi cerdas berbasis data historis transaksi, tren belanja MoM, dan proyeksi kas.'}
              </p>
            </div>

            <div className="text-right shrink-0">
              <span
                className={`font-mono-num tabular-nums text-2xl font-bold ${getHealthScoreTextClass(
                  currentHealthScore.score
                )}`}
              >
                {currentHealthScore.score}/100
              </span>
              <span
                className={`block text-xs font-semibold ${getHealthScoreTextClass(
                  currentHealthScore.score
                )}`}
              >
                {currentHealthScore.label}
              </span>
            </div>
          </div>

          <div className="h-2 w-full rounded-full bg-zinc-100 dark:bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${getHealthScoreBarClass(
                currentHealthScore.score
              )}`}
              style={{ width: `${currentHealthScore.score}%` }}
            />
          </div>

          {/* Sub-scores (4 items) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
            {currentHealthScore.factors.map((f) => (
              <div
                key={f.label}
                className="flex items-center justify-between gap-2 p-2 rounded-lg border border-zinc-100 dark:border-white/[0.04] bg-zinc-50/50 dark:bg-white/[0.02]"
              >
                <div className="min-w-0">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200 block truncate">
                    {f.label}
                  </span>
                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400 block truncate">
                    {f.detail}
                  </span>
                </div>
                <span className="font-mono-num tabular-nums font-bold text-zinc-900 dark:text-[#FAFAFA] shrink-0">
                  {f.score}/{f.maxScore}
                </span>
              </div>
            ))}
          </div>

          {/* Manual Sliders */}
          {healthMode === 'manual' && (
            <div className="pt-3 border-t border-zinc-100 dark:border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Atur Standar Sehat Anda
                </span>
                <span className="text-[11px] text-zinc-400">Tersimpan otomatis</span>
              </div>

              <div className="space-y-3 bg-zinc-50 dark:bg-[#18181B] p-3 rounded-xl border border-zinc-200 dark:border-white/[0.08]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-600 dark:text-zinc-400">
                      Batas Maksimal Keinginan:
                    </span>
                    <strong className="font-mono-num text-zinc-900 dark:text-[#FAFAFA]">
                      {manualMaxWants}%
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={50}
                    step={1}
                    value={manualMaxWants}
                    onChange={(e) => handleMaxWantsChange(Number(e.target.value))}
                    className="w-full accent-zinc-900 dark:accent-white cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-400">
                    <span>10% (Ketat)</span>
                    <span>30% (Default)</span>
                    <span>50% (Longgar)</span>
                  </div>
                </div>

                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-600 dark:text-zinc-400">
                      Target Minimal Tabungan:
                    </span>
                    <strong className="font-mono-num text-zinc-900 dark:text-[#FAFAFA]">
                      {manualMinSavings}%
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={50}
                    step={1}
                    value={manualMinSavings}
                    onChange={(e) => handleMinSavingsChange(Number(e.target.value))}
                    className="w-full accent-zinc-900 dark:accent-white cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-400">
                    <span>5% (Ringan)</span>
                    <span>20% (Default)</span>
                    <span>50% (Agresif)</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* AI Analysis + Fokus Perbaikan (mengisi kartu setinggi mode Manual) */}
          {healthMode === 'ai' && (
            <div className="pt-3 border-t border-zinc-100 dark:border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Analisis AI
                </span>
                <span className="text-[11px] text-zinc-400">Otomatis dari datamu</span>
              </div>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 flex items-start gap-2.5">
                <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide block">
                    Analisis Singkat AI
                  </span>
                  <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {aiHealthScore.aiAnalysis}
                  </p>
                </div>
              </div>
              {weakestHealthFactor && (
                <div className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/60 dark:bg-[#18181B] p-3 space-y-1">
                  <span className="text-[11px] font-bold text-zinc-900 dark:text-[#FAFAFA] block">
                    Fokus perbaikan
                  </span>
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    {weakestHealthFactor.score >= weakestHealthFactor.maxScore
                      ? 'Semua faktor sudah maksimal — pertahankan pola ini.'
                      : `${weakestHealthFactor.label} (${weakestHealthFactor.score}/${weakestHealthFactor.maxScore}) — ${weakestHealthTip}`}
                  </p>
                </div>
              )}
            </div>
          )}
          </div>
        </div>

        <div className="h-full rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4">
          {goalsProgress.length === 0 ? (
            <div className="flex-1 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-4">
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  {savingsCardTitle}
                </h3>
                <Link
                  to="/savings"
                  className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Kelola Target
                </Link>
              </div>

              <div className="flex-1 flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 dark:border-white/[0.1] bg-zinc-50/70 dark:bg-[#18181B] px-4 py-8 text-center space-y-3">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <Banknote className="h-5 w-5" />
                </div>
                <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 max-w-sm mx-auto leading-relaxed">
                  Belum ada target tabungan. Buat target untuk memantau progres tabunganmu.
                </p>
                <div className="pt-1">
                  <Link
                    to="/savings"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2 text-xs font-semibold transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Buat Target</span>
                  </Link>
                </div>
              </div>
            </div>
          ) : goalsProgress.length === 1 ? (
            (() => {
              const singleGoal = goalsProgress[0];
              const isReached = singleGoal.collectedAmount >= singleGoal.targetAmount;
              const remainingOrSurplus = isReached
                ? singleGoal.collectedAmount - singleGoal.targetAmount
                : singleGoal.shortfall;

              const shortfall = singleGoal.shortfall;
              const avgMonthlySaved = singleGoal.collectedAmount > 0 ? singleGoal.collectedAmount : 150000;
              const monthsActual = avgMonthlySaved > 0 ? Math.ceil(shortfall / avgMonthlySaved) : 999;
              const futureDate = new Date();
              if (monthsActual !== 999) futureDate.setMonth(futureDate.getMonth() + monthsActual);
              const mNames = [
                'Januari',
                'Februari',
                'Maret',
                'April',
                'Mei',
                'Juni',
                'Juli',
                'Agustus',
                'September',
                'Oktober',
                'November',
                'Desember',
              ];
              const futureDateStr = `${mNames[futureDate.getMonth()]} ${futureDate.getFullYear()}`;
              const hasDeadline = Boolean(singleGoal.targetDate && singleGoal.targetDate.trim() !== '');
              const targetDateObj = hasDeadline ? new Date(singleGoal.targetDate) : null;
              const isOnTrack = !hasDeadline || (targetDateObj ? futureDate <= targetDateObj : true) || shortfall <= 0;
              const estimateText =
                shortfall <= 0
                  ? 'Target tabungan sudah tercapai!'
                  : monthsActual !== 999
                    ? `Selesai ±${monthsActual} bln (${futureDateStr})`
                    : 'Belum dapat diperkirakan';

              const singleStatusBadgeClass =
                singleGoal.status === 'Tercapai'
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400/90'
                  : singleGoal.status === 'Berjalan'
                    ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300/90'
                    : 'border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-white/[0.04] text-zinc-600 dark:text-zinc-400';

              return (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                        {savingsCardTitle}
                      </h3>
                      <p className="mt-1 text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                        {singleGoal.name}
                      </p>
                      <p className="mt-0.5 font-mono-num tabular-nums text-sm font-semibold text-amber-600 dark:text-amber-400">
                        {formatMoney(singleGoal.collectedAmount)}{' '}
                        <span className="text-zinc-500 dark:text-zinc-400 font-normal">
                          / {formatMoney(singleGoal.targetAmount)}
                        </span>
                      </p>
                    </div>
                    <Link
                      to="/savings"
                      className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Kelola Target
                    </Link>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-zinc-500 dark:text-zinc-400">Progress Pencapaian</span>
                      <span
                        className={`font-mono-num tabular-nums ${
                          singleGoal.percentage >= 100
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {singleGoal.percentage}% tercapai
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-zinc-100 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          singleGoal.percentage >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${Math.min(100, singleGoal.percentage)}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/60 dark:bg-[#18181B] p-3">
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block">
                        {isReached ? 'Surplus Target' : 'Sisa Kekurangan'}
                      </span>
                      <span
                        className={`font-mono-num tabular-nums text-sm font-bold block mt-0.5 ${
                          isReached
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-zinc-900 dark:text-[#FAFAFA]'
                        }`}
                      >
                        {isReached
                          ? `+${formatMoney(remainingOrSurplus)}`
                          : formatMoney(remainingOrSurplus)}
                      </span>
                    </div>
                    <div className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/60 dark:bg-[#18181B] p-3">
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block">
                        Akumulasi dana tabungan
                      </span>
                      <span className="font-mono-num tabular-nums text-sm font-bold text-amber-600 dark:text-amber-400 block mt-0.5">
                        {formatMoney(balancedBalances.seaBankBalance)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/40 dark:bg-white/[0.02] p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                        Detail Target Aktif
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${singleStatusBadgeClass}`}
                      >
                        {singleGoal.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-zinc-500 dark:text-zinc-400">
                        Batas tanggal:{' '}
                        <strong className="text-zinc-800 dark:text-zinc-200 font-medium">
                          {hasDeadline ? formatDateShort(singleGoal.targetDate) : 'Tanpa batas waktu (Fleksibel)'}
                        </strong>
                      </span>
                      <Link
                        to="/savings"
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-2.5 py-1 text-[11px] font-semibold text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Catat Setoran</span>
                      </Link>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#18181B] p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                        Estimasi Selesai
                      </span>
                      <span
                        className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          !hasDeadline
                            ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                            : isOnTrack
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {!hasDeadline ? 'Fleksibel' : isOnTrack ? 'Tepat Waktu' : 'Berisiko Terlambat'}
                      </span>
                    </div>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      {estimateText}
                      {hasDeadline
                        ? ` · Target tgl ${formatDateShort(singleGoal.targetDate)}`
                        : ' · Tanpa batas waktu (Fleksibel)'}
                    </p>
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="flex-1 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                      {savingsCardTitle}
                    </h3>
                    <p className="mt-0.5 font-mono-num tabular-nums text-sm font-semibold text-amber-600 dark:text-amber-400">
                      {formatMoney(activeSavingsCollected)}{' '}
                      <span className="text-zinc-500 dark:text-zinc-400 font-normal">
                        / {formatMoney(activeSavingsTarget)}
                      </span>
                    </p>
                  </div>
                  <Link
                    to="/savings"
                    className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    Kelola Target
                  </Link>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-zinc-500 dark:text-zinc-400">Progress Pencapaian</span>
                    <span
                      className={`font-mono-num tabular-nums ${
                        activeSavingsPercentage >= 100
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {activeSavingsPercentage}% tercapai
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-zinc-100 dark:bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        activeSavingsPercentage >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                      style={{ width: `${Math.min(100, activeSavingsPercentage)}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/60 dark:bg-[#18181B] p-3">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block">
                      {activeSavingsCollected >= activeSavingsTarget
                        ? 'Surplus Target'
                        : 'Sisa Kekurangan'}
                    </span>
                    <span
                      className={`font-mono-num tabular-nums text-sm font-bold block mt-0.5 ${
                        activeSavingsCollected >= activeSavingsTarget
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-zinc-900 dark:text-[#FAFAFA]'
                      }`}
                    >
                      {activeSavingsCollected >= activeSavingsTarget
                        ? `+${formatMoney(activeSavingsCollected - activeSavingsTarget)}`
                        : formatMoney(Math.max(0, activeSavingsTarget - activeSavingsCollected))}
                    </span>
                  </div>
                  <div className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/60 dark:bg-[#18181B] p-3">
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 block">
                      Akumulasi dana tabungan
                    </span>
                    <span className="font-mono-num tabular-nums text-sm font-bold text-amber-600 dark:text-amber-400 block mt-0.5">
                      {formatMoney(balancedBalances.seaBankBalance)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-white/[0.08]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                    Daftar Target Aktif
                  </span>
                  <span className="text-[11px] text-zinc-400">{goalsProgress.length} target</span>
                </div>
                <div className="max-h-60 overflow-y-auto space-y-2 pr-0.5">
                  {goalsProgress.map((g) => (
                    <div
                      key={g.id}
                      className="rounded-xl border border-zinc-100 dark:border-white/[0.06] bg-zinc-50/40 dark:bg-white/[0.02] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-zinc-900 dark:text-[#FAFAFA] truncate">
                          {g.name}
                        </span>
                        <span
                          className={`font-mono-num tabular-nums text-[11px] font-semibold shrink-0 ${
                            g.percentage >= 100
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {g.percentage}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-zinc-200/70 dark:bg-white/[0.08] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            g.percentage >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
                          }`}
                          style={{ width: `${Math.min(100, g.percentage)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-zinc-500 dark:text-zinc-400">
                        <span className="font-mono-num">
                          {formatMoney(g.collectedAmount)} / {formatMoney(g.targetAmount)}
                        </span>
                        <span>
                          {g.targetDate ? formatDateShort(g.targetDate) : 'Fleksibel'} · {g.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <p className="text-xs text-zinc-500 dark:text-zinc-400 pt-2 border-t border-zinc-100 dark:border-white/[0.08]">
            Alokasi tabungan otomatis dihitung dari transaksi kategori{' '}
            <strong className="text-amber-600 dark:text-amber-400">tabungan</strong> pada periode terkait.
          </p>
        </div>
      </section>

      {/* Dana Darurat — ringkasan singkat; pengaturan lengkapnya di Perencanaan */}
      <section
        aria-label="Ringkasan Dana Darurat"
        className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 sm:p-5"
      >
        {emergencyPlan && emergencyPlan.targetAmount > 0 ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Dana Darurat
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="font-mono-num tabular-nums font-semibold text-zinc-800 dark:text-zinc-200">
                    {formatMoney(emergencyPlan.currentAmount)}
                  </span>{' '}
                  dari {formatMoney(emergencyPlan.targetAmount)} ({emergencyPlan.percent}%) ·{' '}
                  {emergencyPlan.remaining > 0
                    ? emergencyPlan.monthsToTarget > 0 && emergencyPlan.etaDate
                      ? `kurang ${formatMoney(emergencyPlan.remaining)} · selesai ±${emergencyPlan.monthsToTarget} bln (${getMonthLabel(emergencyPlan.etaDate.slice(0, 7))})`
                      : `kurang ${formatMoney(emergencyPlan.remaining)} · atur kontribusi bulanan untuk melihat perkiraan selesai`
                    : 'target tercapai — dana daruratmu aman.'}
                </p>
                <div className="mt-2 h-2 w-full max-w-md rounded-full bg-zinc-100 dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      emergencyPlan.percent >= 100 ? 'bg-emerald-500' : 'bg-emerald-500/80'
                    }`}
                    style={{ width: `${Math.min(100, emergencyPlan.percent)}%` }}
                  />
                </div>
              </div>
            </div>
            <Link
              to="/planning"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
            >
              Atur di Perencanaan
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Dana Darurat
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Belum diatur. Tentukan target berdasarkan pengeluaran wajibmu supaya
                  ada bantalan kalau ada hal tak terduga.
                </p>
              </div>
            </div>
            <Link
              to="/planning"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
            >
              Atur di Perencanaan
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </section>

      {/* Peringatan Dini — ringkasan; detail lengkapnya di halaman Peringatan.
          Hanya muncul kalau ada yang kritis atau waspada. */}
      {warningSummary && (
        <section
          aria-label="Ringkasan Peringatan Dini"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:p-5 dark:border-amber-500/20 dark:bg-amber-500/10"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Bell className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Peringatan Dini
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {warningSummary.kritis > 0 && (
                    <span className="font-semibold text-rose-600 dark:text-rose-400">
                      {warningSummary.kritis} kritis
                    </span>
                  )}
                  {warningSummary.kritis > 0 && warningSummary.waspada > 0 && ' · '}
                  {warningSummary.waspada > 0 && (
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {warningSummary.waspada} waspada
                    </span>
                  )}{' '}
                  perlu diperhatikan bulan ini.
                </p>
              </div>
            </div>
            <Link
              to="/peringatan"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
            >
              Lihat Peringatan
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>
      )}

      {/* All 6 Recharts Visualizations */}
      <DashboardCharts />

      {/* Adaptive Insights + Optimization + Prediction Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Adaptive Insights */}
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Adaptive Financial Insights
              </h3>
              <Link
                to="/analysis"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline whitespace-nowrap"
              >
                Detail BI
              </Link>
            </div>
            <div className="divide-y divide-zinc-100 dark:divide-white/[0.08]">
              {insights.slice(0, 3).map((ins) => (
                <div key={ins.id} className="py-2.5 first:pt-0 last:pb-0">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                    {ins.title}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    {ins.message}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Optimization Summary */}
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-zinc-500" />
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Optimasi Keuangan
                </h3>
              </div>
              <Link
                to="/optimization"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline whitespace-nowrap"
              >
                Buka
              </Link>
            </div>

            {dashboardIsOverLimit ? (
              <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300/90 flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Pengeluaran telah melewati batas rekomendasi sebesar{' '}
                  <span className="font-mono-num tabular-nums font-semibold">
                    {formatMoney(dashboardOverLimitAmount)}
                  </span>.
                </span>
              </div>
            ) : (
              <div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Batas Pengeluaran Tersisa
                </p>
                <p className="font-mono-num tabular-nums text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                  {formatMoney(dashboardRemainingLimit)}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Batas harian disarankan:{' '}
                  <strong className="font-mono-num tabular-nums text-sky-600 dark:text-sky-400">
                    {formatMoney(dashboardDailyLimit)}
                  </strong>{' '}
                  ({optimization.remainingDays} hari tersisa)
                </p>
              </div>
            )}

            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
              {dashboardIsOverLimit
                ? `Pengeluaran telah melewati batas rekomendasi sebesar ${formatMoney(dashboardOverLimitAmount)}. Hentikan pengeluaran non-esensial hingga akhir periode.`
                : `Dengan sisa batas ${formatMoney(dashboardRemainingLimit)} untuk ${optimization.remainingDays} hari tersisa, jaga pengeluaran harian di bawah ${formatMoney(dashboardDailyLimit)} per hari.`}
            </p>
            {!dashboardIsOverLimit && sharedForecast?.endOfMonth && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Termasuk pemasukan {sharedForecast.endOfMonth.periodLabel} yang masih diharapkan:{' '}
                {formatMoney(dashboardPendingIncome)}.
              </p>
            )}

            <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-white/[0.08] text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Rata-rata belanja harian</span>
                <span className="font-mono-num tabular-nums font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                  {formatMoney(optimization.averageDailyExpense)}
                </span>
              </div>
              {optimization.recommendations.slice(1, 3).map((rec) => (
                <div key={rec.title} className="flex items-center justify-between gap-2">
                  <span className="text-zinc-600 dark:text-zinc-300 truncate">{rec.title}</span>
                  <span className="font-mono-num tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    hemat {formatMoney(rec.potentialSaving)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Prediction Summary */}
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Prediksi (MA {Math.max(1, Math.min(3, prediction.monthsCount))} Bulan)
                </h3>
              </div>
              <Link
                to="/prediction"
                className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline whitespace-nowrap"
              >
                Detail
              </Link>
            </div>

            {prediction.available ? (
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-zinc-500 dark:text-zinc-400">Prediksi Pemasukan</span>
                  <span className="font-mono-num tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatMoney(prediction.predictedIncome)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500 dark:text-zinc-400">Prediksi Pengeluaran</span>
                  <span className="font-mono-num tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                    {formatMoney(prediction.predictedExpense)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-zinc-100 dark:border-white/[0.08]">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">
                    Proyeksi Saldo
                  </span>
                  <span
                    className={`font-mono-num tabular-nums font-bold ${
                      prediction.predictedBalance >= 0
                        ? 'text-sky-600 dark:text-sky-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatMoney(prediction.predictedBalance)}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
                  {prediction.note}
                </p>
                <div className="flex justify-between pt-1.5 border-t border-zinc-100 dark:border-white/[0.08]">
                  <span className="text-zinc-500 dark:text-zinc-400">Perkiraan tabungan</span>
                  <span className="font-mono-num tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatMoney(prediction.estimatedSavings)}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Rata-rata setoran tabungan bulanan dari {prediction.fullMonthsCount} bulan penuh.
                </p>
                <div className="flex justify-between">
                  <span className="text-zinc-500 dark:text-zinc-400">Tingkat keyakinan</span>
                  <span
                    className={`font-semibold ${
                      prediction.confidenceLevel === 'Tinggi'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : prediction.confidenceLevel === 'Sedang'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {prediction.confidenceLevel}
                  </span>
                </div>
                {prediction.confidenceReason && (
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {prediction.confidenceReason}
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#09090B] p-3.5 text-xs text-zinc-600 dark:text-zinc-400 space-y-1">
                <p className="font-semibold text-zinc-800 dark:text-[#FAFAFA]">
                  Prediksi belum tersedia.
                </p>
                <p>
                  {prediction.note || 'Catat transaksi minimal 1 bulan dulu untuk melihat prediksi.'}
                  {' '}(Saat ini: {prediction.monthsCount} bulan.)
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Ringkasan & Rekomendasi Pintar Card */}
      <AiResultCard analysis={smartSummary} />

      {/* Recent Transactions */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Transaksi Terbaru
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Klik baris transaksi untuk melihat rincian dan saldo kronologis
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/transactions"
              className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline whitespace-nowrap"
            >
              <span>Lihat Semua Transaksi</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {recentTransactions.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400 py-4 text-center">
            Belum ada transaksi pada periode terpilih.
          </p>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-white/[0.08]">
            {recentTransactions.map((tx) => {
              const isIncome = tx.masuk > 0;
              return (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => navigate(`/transactions/${tx.id}`)}
                  className="w-full py-3 flex items-center justify-between gap-4 text-left hover:bg-zinc-50 dark:hover:bg-white/[0.03] px-2 -mx-2 rounded-xl transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-[#FAFAFA] truncate">
                        {tx.keterangan}
                      </p>
                      <span
                        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium shrink-0 ${getJenisBadgeClass(
                          tx.jenisPengeluaran
                        )}`}
                      >
                        {tx.jenisPengeluaran}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 truncate">
                      {formatDateShort(tx.tanggal)} · {formatCategoryLabel(tx.kategori)} ·{' '}
                      {displayAccountName(normalizePaymentMethod(tx.metode))} · {displayAccountName(tx.akun)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono-num tabular-nums text-sm font-semibold ${
                        isIncome
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {isIncome ? '+' : '-'}
                      {formatMoney(isIncome ? tx.masuk : tx.keluar)}
                    </p>
                    <p className="font-mono-num tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                      Saldo {formatMoney(tx.runningBalance)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <TransactionFormModal isOpen={txModalOpen} onClose={() => setTxModalOpen(false)} />
      <ImportModal isOpen={importModalOpen} onClose={() => setImportModalOpen(false)} />

      {/* Modal Konfirmasi Reset Data */}
      {resetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        >
          <div
            className="fixed inset-0"
            onClick={() => {
              if (!isResettingData) setResetModalOpen(false);
            }}
          />
          <div className="relative z-10 w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#18181B] p-6 shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <RotateCcw className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Apakah Anda ingin reset data?
              </h3>
              <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Perhatian: Semua data di akun Anda akan terhapus.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                disabled={isResettingData}
                onClick={() => setResetModalOpen(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] disabled:opacity-50 transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isResettingData}
                onClick={handleConfirmResetData}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors shadow-sm disabled:opacity-60 cursor-pointer"
              >
                {isResettingData ? 'Mereset...' : 'Ya, Reset Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
