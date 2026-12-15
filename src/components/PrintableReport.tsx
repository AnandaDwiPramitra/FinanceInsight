import React, { useState } from 'react';
import { FileDown } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { detectMonthlySavings, resolveAutoSavingsTarget } from '../services/financialPlanning';
import { loadSavingsTarget } from '../services/planningStorage';
import { HealthScoreResult } from '../types/finance';
import { getMonthLabel } from '../utils/formatMoney';
import { generatePdfReport } from '../utils/generatePdfReport';

interface PrintableReportProps {
  healthMode?: 'manual' | 'ai';
  activeHealthScore?: HealthScoreResult & { aiAnalysis?: string; isLimitedData?: boolean };
  manualMaxWants?: number;
  manualMinSavings?: number;
  fullWidth?: boolean;
}

export const PrintableReport: React.FC<PrintableReportProps> = ({
  healthMode = 'manual',
  activeHealthScore,
  manualMaxWants = 30,
  manualMinSavings = 20,
  fullWidth = false,
}) => {
  const {
    selectedPeriod,
    availablePeriods,
    transactions,
    filteredTransactions,
    kpi,
    cashBalance,
    digitalBalance,
    liquidBalance,
    seaBankBalance,
    accountsWithBalance,
    goalsProgress,
    activeSavingsTarget,
    activeSavingsCollected,
    activeSavingsPercentage,
    categoryExpenseData,
    paymentMethodData,
    periodComparison,
    insights,
    trendData,
    moneyActivityData,
    needsVsWantsData,
    healthScore: contextHealthScore,
  } = useFinance();
  const { showToast } = useToast();
  const { user } = useAuth();
  const userId = user?.id ?? 'anonymous';
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownloadPdf = () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      // Grafik digambar langsung dari data di dalam PDF (vektor native),
      // tanpa penangkapan layar.
      generatePdfReport({
        selectedPeriod,
        availablePeriods,
        transactions,
        filteredTransactions,
        kpi,
        cashBalance,
        digitalBalance,
        liquidBalance,
        seaBankBalance,
        accountsWithBalance,
        goalsProgress,
        activeSavingsTarget,
        activeSavingsCollected,
        activeSavingsPercentage,
        categoryExpenseData,
        paymentMethodData,
        periodComparison,
        insights,
        trendData,
        moneyActivityData,
        needsVsWantsData,
        healthMode,
        activeHealthScore: activeHealthScore || contextHealthScore,
        manualMaxWants,
        manualMinSavings,
        // Laju tabungan bulanan pengguna untuk estimasi selesai di tabel
        // target tabungan (pilihan tersimpan, kalau tidak ada pola setoran).
        monthlySavingsRate: resolveAutoSavingsTarget(
          loadSavingsTarget(userId),
          detectMonthlySavings(transactions)
        ),
      });

      const periodLabel = getMonthLabel(selectedPeriod);
      showToast({
        type: 'success',
        title: 'Laporan PDF berhasil diunduh',
        description: `Ringkasan eksekutif periode ${periodLabel} telah disimpan.`,
      });
    } catch {
      showToast({
        type: 'error',
        title: 'Gagal mengunduh laporan PDF',
        description: 'Terjadi kendala saat membuat dokumen PDF. Silakan coba lagi.',
      });
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleDownloadPdf}
      disabled={isDownloading}
      aria-label="Unduh Laporan PDF"
      title="Unduh Laporan Eksekutif (PDF)"
      className={`h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3.5 text-xs sm:text-sm font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:hover:border-zinc-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      <FileDown className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
      <span>{isDownloading ? 'Menyiapkan PDF...' : 'Unduh Laporan'}</span>
    </button>
  );
};
