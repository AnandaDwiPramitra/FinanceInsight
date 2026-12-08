import { Transaction } from '../types/finance';
import { buildCategoryExpenseData, computeKpis } from './calculations';
import { computeMovingAveragePrediction } from './prediction';

export interface LpAllocationItem {
  category: string;
  isEssential: boolean;
  baselineExpense: number;
  predictedForecast: number;
  optimalAllocation: number;
  potentialSaving: number;
  constraintNote: string;
}

export interface LpOptimizationResult {
  totalForecastedExpense: number;
  totalOptimalAllocation: number;
  totalPotentialSavings: number;
  savingsTarget: number;
  allocations: LpAllocationItem[];
  isFeasible: boolean;
  maxSafeSavings: number;
  efficiencyPercentage: number;
}

export function computeLinearProgrammingOptimization(params: {
  transactions: Transaction[];
  allTransactions: Transaction[];
  selectedPeriod: string;
  savingsTarget: number;
  /**
   * Perkiraan per kategori dari sumber yang sama dengan halaman Prediksi
   * (computeSharedForecast). Kalau diisi, baseline & forecast LP memakai
   * angka ini — jadi "Baseline per Kategori" di Optimasi sama persis
   * dengan di Prediksi. Kalau kosong (mis. laporan PDF), pakai perilaku
   * lama: baseline dari periode berjalan + bagi rata total prediksi MA.
   */
  categoryForecasts?: { category: string; baseline: number; predicted: number }[];
}): LpOptimizationResult {
  const { transactions, allTransactions, selectedPeriod, savingsTarget } = params;
  const kpi = computeKpis(transactions);
  const prediction = computeMovingAveragePrediction(allTransactions);

  const categories = buildCategoryExpenseData(transactions).filter(
    (c) => !['tabungan', 'transfer'].includes(c.kategori.toLowerCase().trim())
  );

  const forecastMap = new Map(
    (params.categoryForecasts || []).map((c) => [
      c.category.toLowerCase().trim(),
      c,
    ])
  );
  const hasForecast = forecastMap.size > 0;

  // Gabungkan kategori dari forecast bulan depan dengan kategori periode
  // berjalan (supaya kategori yang baru muncul bulan ini tetap teralokasi).
  const allCategoryNames = new Map<string, { name: string; currentTotal: number }>();
  (params.categoryForecasts || []).forEach((c) => {
    allCategoryNames.set(c.category.toLowerCase().trim(), {
      name: c.category,
      currentTotal: 0,
    });
  });
  categories.forEach((c) => {
    const k = c.kategori.toLowerCase().trim();
    if (!allCategoryNames.has(k)) {
      allCategoryNames.set(k, { name: c.kategori, currentTotal: c.total });
    } else {
      allCategoryNames.get(k)!.currentTotal = c.total;
    }
  });

  const target = Math.max(0, Number(savingsTarget) || 300000);
  const forecastedTotalExpense = hasForecast
    ? (params.categoryForecasts || []).reduce((s, c) => s + Math.max(0, c.predicted), 0)
    : prediction.predictedExpense > 0
      ? prediction.predictedExpense
      : kpi.consumptionExpense;
  const totalConsumption = Math.max(1, kpi.consumptionExpense || categories.reduce((s, c) => s + c.total, 0));

  const rawItems = [...allCategoryNames.values()].map(({ name, currentTotal }) => {
    const nameLower = name.toLowerCase();
    const isEssential =
      nameLower.includes('transport') ||
      nameLower.includes('bensin') ||
      nameLower.includes('tagihan') ||
      nameLower.includes('internet') ||
      nameLower.includes('listrik') ||
      nameLower.includes('pdam') ||
      nameLower.includes('kesehatan') ||
      nameLower.includes('kebutuhan') ||
      nameLower.includes('makanan') ||
      nameLower.includes('sembako');

    const fc = forecastMap.get(name.toLowerCase().trim());
    const baseline = fc ? fc.baseline : currentTotal;
    const predictedForecast = fc
      ? Math.max(0, Math.round(fc.predicted))
      : Math.round(forecastedTotalExpense * (baseline / totalConsumption));
    return {
      category: name,
      isEssential,
      baselineExpense: baseline,
      predictedForecast: Math.max(0, predictedForecast),
    };
  });

  const essentialItems = rawItems.filter((i) => i.isEssential);
  const flexibleItems = rawItems.filter((i) => !i.isEssential);

  const totalEssentialForecast = essentialItems.reduce((s, i) => s + i.predictedForecast, 0);
  const totalFlexibleForecast = flexibleItems.reduce((s, i) => s + i.predictedForecast, 0);

  const essentialSavingsMap = new Map<string, number>();
  let totalEssentialSavings = 0;
  essentialItems.forEach((item) => {
    const saving = Math.round(item.predictedForecast * 0.05);
    essentialSavingsMap.set(item.category, saving);
    totalEssentialSavings += saving;
  });

  const maxFlexibleSavings = Math.round(totalFlexibleForecast * 0.50);
  const maxSafeSavings = totalEssentialSavings + maxFlexibleSavings;

  const isFeasible = target <= maxSafeSavings;
  const requestedFlexibleSavings = Math.max(0, target - totalEssentialSavings);
  const effectiveFlexibleSavings = isFeasible
    ? Math.min(requestedFlexibleSavings, totalFlexibleForecast)
    : maxFlexibleSavings;

  const flexibleSavingsMap = new Map<string, number>();
  if (totalFlexibleForecast > 0) {
    flexibleItems.forEach((item) => {
      const weight = item.predictedForecast / totalFlexibleForecast;
      const saving = Math.round(effectiveFlexibleSavings * weight);
      flexibleSavingsMap.set(item.category, Math.min(item.predictedForecast, saving));
    });
  }

  let totalOptimal = 0;
  let totalPotentialSavings = 0;

  const allocations: LpAllocationItem[] = rawItems.map((item) => {
    let saving = 0;
    let note = '';
    if (item.isEssential) {
      saving = essentialSavingsMap.get(item.category) || 0;
      note = 'Batas bawah LP (Kebutuhan Primer): Efisiensi operasional wajar (5%).';
    } else {
      saving = flexibleSavingsMap.get(item.category) || 0;
      const pct = item.predictedForecast > 0 ? Math.round((saving / item.predictedForecast) * 100) : 0;
      note = `Batas optimal LP (Fleksibel): Pemangkasan proporsional (${pct}% dari forecast).`;
    }

    const optimal = Math.max(0, item.predictedForecast - saving);
    totalOptimal += optimal;
    totalPotentialSavings += saving;

    return {
      category: item.category,
      isEssential: item.isEssential,
      baselineExpense: item.baselineExpense,
      predictedForecast: item.predictedForecast,
      optimalAllocation: optimal,
      potentialSaving: saving,
      constraintNote: note,
    };
  });

  const efficiencyPercentage = totalFlexibleForecast > 0
    ? Math.round((effectiveFlexibleSavings / totalFlexibleForecast) * 100)
    : 0;

  return {
    totalForecastedExpense: forecastedTotalExpense,
    totalOptimalAllocation: totalOptimal,
    totalPotentialSavings,
    savingsTarget: target,
    allocations,
    isFeasible,
    maxSafeSavings,
    efficiencyPercentage,
  };
}
