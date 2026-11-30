import { AiAnalysisResult, InsightItem, OptimizationResult, PredictionResult } from '../types/finance';
import { formatMoney } from '../utils/formatMoney';

export interface AiPromptSummary {
  periode: string;
  totalPemasukan: number;
  totalPengeluaran: number;
  saldo: number;
  saldoAkun: {
    cash: number;
    shopeePay: number;
    seaBank: number;
    digital?: number;
  };
  kategoriPengeluaran: { kategori: string; total: number }[];
  kebutuhanNominal: number;
  keinginanNominal: number;
  perluDitinjauNominal: number;
  kebutuhanPersen: number;
  keinginanPersen: number;
  perluDitinjauPersen: number;
  targetTabungan: number;
  pencapaianTabungan: number;
  tingkatKeyakinanPrediksi: PredictionResult['confidenceLevel'];
  asumsiPrediksi: string[];
  rentangPrediksi: {
    pemasukanMin: number;
    pemasukanMax: number;
    pengeluaranMin: number;
    pengeluaranMax: number;
    saldoMin: number;
    saldoMax: number;
  };
  trenBulanan: {
    periode: string;
    pemasukan: number;
    pengeluaran: number;
    saldo: number;
    parsial: boolean;
    tanggalTerakhir: string;
  }[];
}

export function buildFallbackAiAnalysis(params: {
  summary: AiPromptSummary;
  insights: InsightItem[];
  optimization: OptimizationResult;
  prediction: PredictionResult;
  errorNote?: string;
}): AiAnalysisResult {
  const { summary, insights, optimization, prediction, errorNote } = params;

  const topCategory = summary.kategoriPengeluaran[0];
  const reviewNote =
    summary.perluDitinjauNominal > 0
      ? `, dan ${summary.perluDitinjauPersen}% (${formatMoney(summary.perluDitinjauNominal)}) berstatus Perlu Ditinjau`
      : '';
  const kondisiKeuangan =
    summary.totalPemasukan === 0 && summary.totalPengeluaran === 0
      ? 'Belum ada aktivitas pemasukan dan pengeluaran yang tercatat pada periode terpilih.'
      : `Pada periode ${summary.periode}, total pemasukan nyata sebesar ${formatMoney(summary.totalPemasukan)} dan pengeluaran konsumsi ${formatMoney(summary.totalPengeluaran)} menghasilkan saldo gabungan ${formatMoney(summary.saldo)} (Cash ${formatMoney(summary.saldoAkun.cash)}, ShopeePay ${formatMoney(summary.saldoAkun.shopeePay)}, SeaBank ${formatMoney(summary.saldoAkun.seaBank)}). Pengeluaran kebutuhan menyerap ${summary.kebutuhanPersen}% dan keinginan ${summary.keinginanPersen}%${reviewNote}${topCategory ? `, dengan pos terbesar pada kategori ${topCategory.kategori} (${formatMoney(topCategory.total)})` : ''}.`;

  const prediksi = prediction.available
    ? `Tingkat keyakinan ${prediction.confidenceLevel} (${prediction.fullMonthsCount} bulan penuh, ${prediction.monthsCount} total periode). Proyeksi bulan berikutnya: pemasukan ${formatMoney(prediction.predictedIncome)} (rentang ${formatMoney(prediction.incomeRange.min)}–${formatMoney(prediction.incomeRange.max)}), pengeluaran ${formatMoney(prediction.predictedExpense)} (rentang ${formatMoney(prediction.expenseRange.min)}–${formatMoney(prediction.expenseRange.max)}), dan proyeksi saldo ${formatMoney(prediction.predictedBalance)}. ${prediction.negativeBalanceReason || prediction.confidenceReason}`
    : `Prediksi belum tersedia karena baru terdapat ${prediction.monthsCount} periode data historis (${prediction.fullMonthsCount} bulan penuh).`;

  const risiko: string[] = [];
  if (prediction.negativeBalanceReason) {
    risiko.push(prediction.negativeBalanceReason);
  }
  if (optimization.isOverLimit) {
    risiko.push(
      `Pengeluaran aktual melewati batas rekomendasi sebesar ${formatMoney(optimization.overLimitAmount)}.`
    );
  }
  if (summary.keinginanPersen > 30) {
    risiko.push(
      `Proporsi pengeluaran keinginan (${summary.keinginanPersen}%) melebihi ambang ideal 30%.`
    );
  }
  if (summary.perluDitinjauNominal > 0) {
    risiko.push(
      `Terdapat ${formatMoney(summary.perluDitinjauNominal)} transaksi pengeluaran yang masih berstatus Perlu Ditinjau sehingga perlu klasifikasi ulang.`
    );
  }
  if (summary.saldo < 0) {
    risiko.push(`Defisit arus kas sebesar ${formatMoney(Math.abs(summary.saldo))}.`);
  }
  insights
    .filter((i) => i.type === 'warning' || i.type === 'danger')
    .slice(0, 2)
    .forEach((i) => {
      if (!risiko.some((r) => r.includes(i.title))) {
        risiko.push(`${i.title}: ${i.message}`);
      }
    });
  if (risiko.length === 0) {
    risiko.push('Tidak terdeteksi risiko defisit utama pada data periode saat ini.');
  }

  const rekomendasi = optimization.recommendations.map((r) => `${r.title} — ${r.detail}`);

  const gap = Math.max(0, summary.targetTabungan - summary.pencapaianTabungan);
  const targetTabungan =
    summary.targetTabungan <= 0
      ? 'Belum ada target tabungan aktif untuk periode ini.'
      : gap === 0
        ? `Target tabungan sebesar ${formatMoney(summary.targetTabungan)} telah tercapai 100% dari transaksi tabungan aktual (${formatMoney(summary.pencapaianTabungan)}).`
        : `Terkumpul ${formatMoney(summary.pencapaianTabungan)} dari target ${formatMoney(summary.targetTabungan)}. Masih dibutuhkan ${formatMoney(gap)} dari alokasi tabungan aktual; jaga pengeluaran harian di bawah ${formatMoney(optimization.dailySpendingLimit)}.`;

  return {
    source: 'fallback',
    generatedAt: new Date().toISOString(),
    kondisiKeuangan,
    prediksi,
    risiko,
    rekomendasi,
    targetTabungan,
    errorNote,
  };
}

export async function runFinancialAiAnalysis(params: {
  summary: AiPromptSummary;
  insights: InsightItem[];
  optimization: OptimizationResult;
  prediction: PredictionResult;
}): Promise<AiAnalysisResult> {
  return buildFallbackAiAnalysis(params);
}
