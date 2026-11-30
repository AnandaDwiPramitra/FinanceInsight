import React, { useState } from 'react';
import { FileDown } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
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
    healthScore: contextHealthScore,
  } = useFinance();
  const { showToast } = useToast();
  const [isDownloading, setIsDownloading] = useState(false);

  const handleDownloadPdf = () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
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
        healthMode,
        activeHealthScore: activeHealthScore || contextHealthScore,
        manualMaxWants,
        manualMinSavings,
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
      className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2 text-sm font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      <FileDown className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
      <span>{isDownloading ? 'Menyiapkan PDF...' : 'Unduh Laporan'}</span>
    </button>
  );
};
