import React, { useEffect, useState } from 'react';
import { Bot, Loader2, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { AiPromptSummary, runFinancialAiAnalysis } from '../services/aiService';
import { AiAnalysisResult } from '../types/finance';
import { getMonthLabel } from '../utils/formatMoney';

interface AiModalProps {
  isOpen: boolean;
  onClose: () => void;
  onResultReady?: (result: AiAnalysisResult) => void;
}

export const AiModal: React.FC<AiModalProps> = ({ isOpen, onClose, onResultReady }) => {
  const {
    selectedPeriod,
    kpi,
    cashBalance,
    shopeePayBalance,
    seaBankBalance,
    totalAccountBalance,
    categoryExpenseData,
    activeSavingsTarget,
    activeSavingsCollected,
    insights,
    optimization,
    prediction,
  } = useFinance();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<AiAnalysisResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      handleRunAnalysis();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleRunAnalysis = async () => {
    setLoading(true);
    const summary: AiPromptSummary = {
      periode: getMonthLabel(selectedPeriod),
      totalPemasukan: kpi.totalIncome,
      totalPengeluaran: kpi.totalExpense,
      saldo: totalAccountBalance,
      saldoAkun: {
        cash: cashBalance,
        shopeePay: shopeePayBalance,
        seaBank: seaBankBalance,
      },
      kategoriPengeluaran: categoryExpenseData.slice(0, 8),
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
    };

    const result = await runFinancialAiAnalysis({
      summary,
      insights,
      optimization,
      prediction,
    });

    setLoading(false);
    setAnalysis(result);
    onResultReady?.(result);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-3xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] shadow-xl">
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-zinc-200 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Bot className="h-5 w-5 text-zinc-500 dark:text-zinc-400" />
            <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Asisten Keuangan Cerdas (Built-in AI)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup AI modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400">
              Analisis otomatis berdasarkan data agregat periode <strong className="text-zinc-900 dark:text-[#FAFAFA]">{getMonthLabel(selectedPeriod)}</strong>.
            </p>
            <button
              type="button"
              onClick={handleRunAnalysis}
              disabled={loading}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-sm font-semibold disabled:opacity-60 whitespace-nowrap transition-colors cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Menganalisis data...</span>
                </>
              ) : (
                <>
                  <Bot className="h-4 w-4" />
                  <span>Perbarui Analisis</span>
                </>
              )}
            </button>
          </div>

          {loading && (
            <div className="py-12 text-center text-sm text-zinc-500">
              Menganalisis laporan keuangan Anda secara real-time...
            </div>
          )}

          {!loading && analysis && <AiResultCard analysis={analysis} defaultExpanded />}
        </div>
      </div>
    </div>
  );
};

export const AiResultCard: React.FC<{ analysis: AiAnalysisResult; defaultExpanded?: boolean }> = ({
  analysis,
  defaultExpanded = false,
}) => {
  const [showInfo, setShowInfo] = useState(false);
  // Ringkas dulu (aturan dosen: web jangan kebanyakan teks) — teks lengkap
  // tetap ada di balik tombol "Lihat selengkapnya".
  const [showFull, setShowFull] = useState(defaultExpanded);

  const firstSentences = (text: string, count: number) => {
    const parts = text.split(/(?<=\.)\s+/);
    return parts.slice(0, count).join(' ');
  };
  const kondisiShown = showFull ? analysis.kondisiKeuangan : firstSentences(analysis.kondisiKeuangan, 1);
  const prediksiShown = showFull ? analysis.prediksi : firstSentences(analysis.prediksi, 2);
  const risikoShown = showFull ? analysis.risiko : analysis.risiko.slice(0, 1);
  const rekomendasiShown = showFull ? analysis.rekomendasi : analysis.rekomendasi.slice(0, 2);
  const hasMore =
    analysis.risiko.length > 1 ||
    analysis.rekomendasi.length > 2 ||
    firstSentences(analysis.kondisiKeuangan, 1) !== analysis.kondisiKeuangan ||
    firstSentences(analysis.prediksi, 2) !== analysis.prediksi;

  return (
    <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-100 dark:border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Ringkasan & Rekomendasi Pintar
          </h3>
          <button
            type="button"
            onClick={() => setShowInfo(!showInfo)}
            aria-label="Cara Kerja Ringkasan Pintar"
            className="h-6 w-6 rounded-full border border-zinc-700/50 hover:bg-zinc-800/40 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-zinc-700 dark:text-zinc-300"
          >
            ?
          </button>
        </div>
      </div>

      {showInfo && (
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 text-xs text-sky-800 dark:text-sky-200">
          Sistem secara otomatis membaca pola pemasukan, pengeluaran, dan sisa tabungan Anda untuk merangkum kondisi keuangan serta memberikan saran penghematan praktis setiap saat.
        </div>
      )}

      {analysis.errorNote && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200/90">
          {analysis.errorNote}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-zinc-900 dark:text-[#FAFAFA]">
            Kondisi Keuangan
          </h4>
          <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {kondisiShown}
          </p>
        </div>

        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-zinc-900 dark:text-[#FAFAFA]">Prediksi</h4>
          <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {prediksiShown}
          </p>
        </div>

        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-rose-700 dark:text-rose-400/90">Risiko & Peringatan</h4>
          <ul className="space-y-1 text-sm text-zinc-600 dark:text-zinc-300 list-disc pl-4">
            {risikoShown.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold text-emerald-700 dark:text-emerald-400/90">
            Rekomendasi Tindakan
          </h4>
          <ul className="space-y-1 text-sm text-zinc-600 dark:text-zinc-300 list-disc pl-4">
            {rekomendasiShown.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      {hasMore && (
        <button
          type="button"
          onClick={() => setShowFull(!showFull)}
          className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
        >
          {showFull ? 'Tampilkan lebih sedikit' : 'Lihat selengkapnya'}
        </button>
      )}

      <div className="pt-3 border-t border-zinc-100 dark:border-white/[0.08] space-y-1">
        <h4 className="text-xs font-semibold text-zinc-900 dark:text-[#FAFAFA]">Target Tabungan</h4>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">{analysis.targetTabungan}</p>
      </div>
    </div>
  );
};
