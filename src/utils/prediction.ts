import {
  MonthlySummary,
  PredictionAccountBreakdown,
  PredictionResult,
  Transaction,
} from '../types/finance';
import {
  computeActualSavingsTotal,
  isSavingsTransaction,
  isTransferTransaction,
  resolveTransactionPeriodKey,
} from './calculations';
import { formatMoney, getMonthLabel } from './formatMoney';

export function isDayOneFixedExpense(t: Transaction): boolean {
  if (isTransferTransaction(t) || isSavingsTransaction(t)) return false;
  if ((Number(t.keluar) || 0) <= 0) return false;
  const day = parseInt(t.tanggal.slice(8, 10), 10);
  if (day === 1) return true;
  const ket = (t.keterangan || '').toLowerCase();
  return (
    day <= 2 &&
    (ket.includes('kuota') ||
      ket.includes('internet') ||
      ket.includes('skincare') ||
      ket.includes('wifi') ||
      ket.includes('listrik') ||
      ket.includes('kos'))
  );
}

export function computeMonthlySummaries(transactions: Transaction[]): MonthlySummary[] {
  const byMonth = new Map<
    string,
    {
      txs: Transaction[];
      income: number;
      expense: number;
      latestDate: string;
      maxDay: number;
    }
  >();

  transactions.forEach((t) => {
    const key = resolveTransactionPeriodKey(t);
    if (!key) return;
    const current = byMonth.get(key) || {
      txs: [],
      income: 0,
      expense: 0,
      latestDate: t.tanggal,
      maxDay: 0,
    };

    current.txs.push(t);
    if (/^\d{4}-\d{2}-\d{2}$/.test(t.tanggal)) {
      if (!current.latestDate || t.tanggal > current.latestDate) {
        current.latestDate = t.tanggal;
      }
      const dayNum = parseInt(t.tanggal.slice(8, 10), 10) || 0;
      if (dayNum > current.maxDay) current.maxDay = dayNum;
    }

    // Hanya income nyata dan pengeluaran konsumsi nyata (tidak memasukkan transfer/top up/tabungan)
    if (!isTransferTransaction(t) && !isSavingsTransaction(t)) {
      current.income += Number(t.masuk) || 0;
      current.expense += Number(t.keluar) || 0;
    }

    byMonth.set(key, current);
  });

  const sortedEntries = Array.from(byMonth.entries()).sort(([a], [b]) => a.localeCompare(b));

  return sortedEntries.map(([periodKey, info], idx) => {
    const [yStr, mStr] = periodKey.split('-');
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    const daysInMonth = y && m ? new Date(y, m, 0).getDate() : 30;
    const daysRecorded = info.maxDay > 0 ? Math.min(daysInMonth, info.maxDay) : daysInMonth;
    const isLatestMonth = idx === sortedEntries.length - 1;
    // Bulan terbaru dianggap parsial apabila tanggal transaksi terakhir masih jauh sebelum akhir bulan (misal 16 Nov dari 30 hari)
    const isPartial = isLatestMonth && daysRecorded < daysInMonth - 2;
    const savings = computeActualSavingsTotal(info.txs);

    return {
      periodKey,
      periodLabel: getMonthLabel(periodKey),
      income: info.income,
      expense: info.expense,
      balance: info.income - info.expense,
      savings,
      latestDate: info.latestDate || '-',
      daysRecorded,
      daysInMonth,
      isPartial,
    };
  });
}

export function computeMovingAveragePrediction(
  transactions: Transaction[],
  accountBalances?: Partial<PredictionAccountBreakdown>
): PredictionResult {
  const history = computeMonthlySummaries(transactions);

  const currentAccounts: PredictionAccountBreakdown = {
    cash: accountBalances?.cash ?? 0,
    shopeePay: accountBalances?.shopeePay ?? 0,
    seaBank: accountBalances?.seaBank ?? 0,
    digital:
      accountBalances?.digital ??
      (accountBalances?.shopeePay ?? 0) + (accountBalances?.seaBank ?? 0),
    total:
      accountBalances?.total ??
      (accountBalances?.cash ?? 0) +
        (accountBalances?.shopeePay ?? 0) +
        (accountBalances?.seaBank ?? 0),
  };

  const fullMonths = history.filter((m) => !m.isPartial);
  const partialMonths = history.filter((m) => m.isPartial);
  const fullMonthsCount = fullMonths.length;

  // TIDAK ADA LAGI batas minimal 3 bulan. Moving Average memakai jendela
  // dinamis: 1 bulan -> MA 1 Bulan, 2 bulan -> MA 2 Bulan, >=3 -> MA 3 Bulan.
  // Keyakinan menyesuaikan jumlah bulan, bukan memblokir prediksi.
  // (eko.xlsx: 2 bulan — Okt & Nov 2026 — langsung dapat prediksi MA 2 Bulan.)
  if (history.length === 0) {
    return {
      available: false,
      isLimited: true,
      confidenceLevel: 'Rendah',
      confidenceReason: 'Belum ada periode historis sama sekali.',
      monthsCount: 0,
      fullMonthsCount,
      history,
      predictedIncome: 0,
      predictedExpense: 0,
      predictedBalance: 0,
      estimatedSavings: 0,
      incomeRange: { min: 0, max: 0 },
      expenseRange: { min: 0, max: 0 },
      balanceRange: { min: 0, max: 0 },
      currentAccounts,
      assumptions: [
        'Belum ada data transaksi, jadi belum bisa dihitung rata-rata bergerak.',
      ],
      note: 'Prediksi belum tersedia. Catat transaksi minimal 1 bulan dulu.',
    };
  }

  const last3 = history.slice(-3);
  const fullInLast3 = last3.filter((m) => !m.isPartial);
  const partialLatest = last3.find((m) => m.isPartial);

  // Gunakan bulan penuh (mis. September & Oktober 2026) sebagai basis utama agar bulan parsial tidak menumpuk/membengkak
  const incomeBasis =
    fullInLast3.length > 0
      ? fullInLast3.map((m) => m.income)
      : last3.map((m) => m.income);

  // Pisahkan pengeluaran tetap awal bulan (tgl 1: Kuota Internet, Skincare, dll.) dari pengeluaran harian saat menganalisis bulan parsial
  let partialFixedExpense = 0;
  let partialVariableExpense = 0;
  let partialAdjustedProjection = 0;

  if (partialLatest) {
    const partialTx = transactions.filter(
      (t) => resolveTransactionPeriodKey(t) === partialLatest.periodKey
    );
    partialTx.forEach((t) => {
      if (isTransferTransaction(t) || isSavingsTransaction(t)) return;
      const amt = Number(t.keluar) || 0;
      if (amt <= 0) return;
      if (isDayOneFixedExpense(t)) {
        partialFixedExpense += amt;
      } else {
        partialVariableExpense += amt;
      }
    });
    const variableDays = Math.max(1, partialLatest.daysRecorded);
    const projectedVariable = Math.round(
      (partialVariableExpense / variableDays) * partialLatest.daysInMonth
    );
    partialAdjustedProjection = partialFixedExpense + projectedVariable;
  }

  // Basis utama pengeluaran menggunakan rata-rata bulan penuh yang tersedia (tanpa ekstrapolasi linear 30/16 pada biaya rutin tgl 1)
  const expenseBasis =
    fullInLast3.length > 0
      ? fullInLast3.map((m) => m.expense)
      : last3.map((m) => m.expense);

  const predictedIncome = Math.round(
    incomeBasis.reduce((s, v) => s + v, 0) / Math.max(1, incomeBasis.length)
  );
  const predictedExpense = Math.round(
    expenseBasis.reduce((s, v) => s + v, 0) / Math.max(1, expenseBasis.length)
  );
  const predictedBalance = predictedIncome - predictedExpense;

  // Estimasi tabungan diambil murni dari rata-rata bulan penuh aktual
  const savingsBasis = fullInLast3.length > 0 ? fullInLast3 : last3;
  const estimatedSavings = Math.round(
    savingsBasis.reduce((s, m) => s + m.savings, 0) / Math.max(1, savingsBasis.length)
  );

  // Skenario rentang atas/bawah membandingkan antar bulan penuh yang sepadan (tidak membandingkan 30 hari vs pemasukan setengah bulan)
  const incomeSamples =
    fullInLast3.length > 0
      ? fullInLast3.map((m) => m.income)
      : last3.map((m) => m.income);
  const expenseSamples =
    fullInLast3.length > 0
      ? fullInLast3.map((m) => m.expense)
      : last3.map((m) => m.expense);

  const incomeMin = incomeSamples.length > 0 ? Math.min(...incomeSamples) : predictedIncome;
  const incomeMax = incomeSamples.length > 0 ? Math.max(...incomeSamples) : predictedIncome;

  const expenseMin = expenseSamples.length > 0 ? Math.min(...expenseSamples) : predictedExpense;
  const expenseMax = expenseSamples.length > 0 ? Math.max(...expenseSamples) : predictedExpense;

  const incomeRange = { min: incomeMin, max: incomeMax };
  const expenseRange = { min: expenseMin, max: expenseMax };
  const balanceRange = {
    min: incomeMin - expenseMax,
    max: incomeMax - expenseMin,
  };

  // Masukkan sisa saldo kas likuid berjalan (Uang Tunai + semua Saldo
  // Digital, apa pun nama akunnya) sebagai penyangga (buffer)
  const liquidBuffer = currentAccounts.cash + currentAccounts.digital;
  const projectedCashWithBuffer = liquidBuffer + predictedBalance;
  const worstCaseCashWithBuffer = liquidBuffer + balanceRange.min;

  const isLimited = fullMonthsCount < 3 || partialMonths.length > 0;
  const confidenceLevel: PredictionResult['confidenceLevel'] =
    fullMonthsCount >= 3 && partialMonths.length === 0
      ? 'Tinggi'
      : fullMonthsCount >= 2 && partialMonths.length === 0
        ? 'Sedang'
        : 'Rendah';

  const confidenceReason = partialLatest
    ? `Tingkat keyakinan Rendah karena data historis baru memiliki ${fullMonthsCount} bulan penuh (${fullInLast3.map((m) => m.periodLabel).join(', ')}) dan 1 bulan parsial (${partialLatest.periodLabel} tercatat s.d. tanggal ${partialLatest.latestDate}, ${partialLatest.daysRecorded}/${partialLatest.daysInMonth} hari).`
    : fullMonthsCount < 3
      ? `Tingkat keyakinan ${confidenceLevel} karena prediksi dihitung dari rata-rata ${Math.max(1, fullMonthsCount)} bulan penuh yang tersedia (${(fullInLast3.length > 0 ? fullInLast3 : last3).map((m) => m.periodLabel).join(', ')}). Tambah bulan data untuk menaikkan keyakinan.`
      : 'Menggunakan 3 bulan penuh data historis dengan cakupan transaksi lengkap.';

  const fullMonthNames =
    fullInLast3.map((m) => m.periodLabel).join(', ') || last3.map((m) => m.periodLabel).join(', ');

  const assumptions: string[] = [
    `Basis utama pemasukan dan pengeluaran dihitung dari rata-rata bulan penuh yang tersedia (${fullMonthNames}), mengecualikan transfer internal dan setoran tabungan.`,
    partialLatest
      ? `${partialLatest.periodLabel} masih parsial (${partialLatest.daysRecorded}/${partialLatest.daysInMonth} hari, s.d. ${partialLatest.latestDate}) sehingga tidak diekstrapolasi linear (30/${partialLatest.daysRecorded}) agar biaya rutin tanggal 1 (${formatMoney(partialFixedExpense)}) tidak membengkak. Estimasi proporsional harian terpisah sebesar ${formatMoney(partialAdjustedProjection)}.`
      : 'Seluruh periode pada jendela MA 3 bulan merupakan bulan penuh.',
    `Skenario rentang bawah membandingkan pengeluaran maksimum bulan penuh (${formatMoney(expenseMax)}) terhadap pemasukan minimum bulan penuh (${formatMoney(incomeMin)}), bukan terhadap pemasukan bulan parsial.`,
    `Sisa saldo kas likuid berjalan sebesar ${formatMoney(liquidBuffer)} (Uang Tunai ${formatMoney(currentAccounts.cash)} + Saldo Digital ${formatMoney(currentAccounts.digital)}) diperhitungkan sebagai penyangga (buffer) terhadap risiko defisit bulanan.`,
    `Estimasi tabungan (${formatMoney(estimatedSavings)}) dihitung dari realisasi tabungan bulan penuh aktual.`,
  ];

  let negativeBalanceReason: string | undefined;
  if (projectedCashWithBuffer < 0) {
    negativeBalanceReason = `Rata-rata pengeluaran konsumsi (${formatMoney(predictedExpense)}) melebihi rata-rata pemasukan (${formatMoney(predictedIncome)}) sebesar ${formatMoney(Math.abs(predictedBalance))}, dan sisa kas likuid berjalan (${formatMoney(liquidBuffer)}) belum mencukupi untuk menutup proyeksi defisit tersebut.`;
  } else if (worstCaseCashWithBuffer < 0) {
    negativeBalanceReason = `Pada skenario rentang bawah (pemasukan ${formatMoney(incomeMin)} vs pengeluaran ${formatMoney(expenseMax)}), potensi defisit bulanan sebesar ${formatMoney(Math.abs(balanceRange.min))} melebihi penyangga saldo kas berjalan (${formatMoney(liquidBuffer)}).`;
  }

  return {
    available: true,
    isLimited,
    confidenceLevel,
    confidenceReason,
    monthsCount: history.length,
    fullMonthsCount,
    history,
    predictedIncome,
    predictedExpense,
    predictedBalance,
    estimatedSavings,
    incomeRange,
    expenseRange,
    balanceRange,
    currentAccounts,
    assumptions,
    negativeBalanceReason,
    note: isLimited
      ? `Prediksi Moving Average ${Math.max(1, Math.min(3, history.length))} Bulan — keyakinan ${confidenceLevel} (basis ${fullMonthNames}${partialLatest ? `; ${partialLatest.periodLabel} parsial tidak diekstrapolasi linear` : ''}).`
      : 'Prediksi Moving Average 3 Bulan dihitung murni dari pemasukan nyata, pengeluaran konsumsi nyata, dan tabungan aktual.',
  };
}

export function linearRegression(values: number[]): { slope: number; intercept: number; nextVal: number; r2: number } {
  const n = values.length;
  if (n === 0) return { slope: 0, intercept: 0, nextVal: 0, r2: 0 };
  if (n === 1) return { slope: 0, intercept: values[0], nextVal: values[0], r2: 1 };

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (let i = 0; i < n; i++) {
    const x = i + 1;
    const y = values[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const meanX = sumX / n;
  const meanY = sumY / n;

  const denom = sumXX - n * meanX * meanX;
  const slope = denom !== 0 ? (sumXY - n * meanX * meanY) / denom : 0;
  const intercept = meanY - slope * meanX;

  const nextVal = Math.round(intercept + slope * (n + 1));

  let ssTotal = 0;
  let ssResidual = 0;
  for (let i = 0; i < n; i++) {
    const x = i + 1;
    const y = values[i];
    const yPred = intercept + slope * x;
    ssTotal += Math.pow(y - meanY, 2);
    ssResidual += Math.pow(y - yPred, 2);
  }
  const r2 = ssTotal !== 0 ? Math.max(0, Math.min(1, 1 - ssResidual / ssTotal)) : 1;

  return { slope, intercept, nextVal: Math.max(0, nextVal), r2 };
}

export interface LinearRegressionPredictionResult {
  available: boolean;
  monthsCount: number;
  fullMonthsCount: number;
  history: MonthlySummary[];
  predictedIncome: number;
  predictedExpense: number;
  predictedBalance: number;
  r2Income: number;
  r2Expense: number;
  r2Balance: number;
  categoryTrends: { category: string; baseline: number; predicted: number; trend: 'Naik' | 'Turun' | 'Stabil' }[];
  confidenceLevel: 'Tinggi' | 'Sedang' | 'Rendah';
  confidenceReason: string;
}

export function computeLinearRegressionPrediction(transactions: Transaction[]): LinearRegressionPredictionResult {
  const history = computeMonthlySummaries(transactions);
  const fullMonths = history.filter((m) => !m.isPartial);
  const fullMonthsCount = fullMonths.length;

  // TIDAK ADA LAGI batas minimal 2 bulan penuh. 1 bulan penuh = prediksi
  // datar (nilai bulan itu dipakai apa adanya), keyakinan Rendah.
  // 0 bulan penuh = belum tersedia.
  if (fullMonthsCount === 1) {
    const only = fullMonths[0];
    return {
      available: true,
      monthsCount: history.length,
      fullMonthsCount,
      history,
      predictedIncome: only.income,
      predictedExpense: only.expense,
      predictedBalance: only.income - only.expense,
      r2Income: 0,
      r2Expense: 0,
      r2Balance: 0,
      categoryTrends: [],
      confidenceLevel: 'Rendah',
      confidenceReason: `Regresi Linear dengan 1 bulan penuh (${only.periodLabel}) hanya bisa memproyeksikan nilai bulan itu apa adanya (prediksi datar). Tambah bulan data untuk melihat tren.`,
    };
  }

  if (fullMonthsCount < 1) {
    return {
      available: false,
      monthsCount: history.length,
      fullMonthsCount,
      history,
      predictedIncome: 0,
      predictedExpense: 0,
      predictedBalance: 0,
      r2Income: 0,
      r2Expense: 0,
      r2Balance: 0,
      categoryTrends: [],
      confidenceLevel: 'Rendah',
      confidenceReason: `Belum ada bulan penuh data historis untuk Regresi Linear (saat ini ${fullMonthsCount} bulan penuh).`,
    };
  }

  const incomeValues = fullMonths.map((m) => m.income);
  const expenseValues = fullMonths.map((m) => m.expense);

  const incReg = linearRegression(incomeValues);
  const expReg = linearRegression(expenseValues);

  const predictedIncome = incReg.nextVal;
  const predictedExpense = expReg.nextVal;
  const predictedBalance = predictedIncome - predictedExpense;

  const allCats = new Set<string>();
  fullMonths.forEach((m) => {
    transactions
      .filter((t) => resolveTransactionPeriodKey(t) === m.periodKey && t.tipe === 'Pengeluaran' && !isTransferTransaction(t) && !isSavingsTransaction(t))
      .forEach((t) => allCats.add(t.kategori.trim() || 'Lainnya'));
  });

  const categoryTrends: { category: string; baseline: number; predicted: number; trend: 'Naik' | 'Turun' | 'Stabil' }[] = [];

  allCats.forEach((cat) => {
    const vals = fullMonths.map((m) => {
      return transactions
        .filter((t) => resolveTransactionPeriodKey(t) === m.periodKey && (t.kategori.trim() || 'Lainnya') === cat && t.tipe === 'Pengeluaran' && !isTransferTransaction(t) && !isSavingsTransaction(t))
        .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);
    });
    const reg = linearRegression(vals);
    const lastVal = vals[vals.length - 1] || 0;
    const diff = reg.nextVal - lastVal;
    const threshold = Math.max(10000, lastVal * 0.05);
    const trend: 'Naik' | 'Turun' | 'Stabil' = diff > threshold ? 'Naik' : diff < -threshold ? 'Turun' : 'Stabil';

    categoryTrends.push({
      category: cat,
      baseline: lastVal,
      predicted: reg.nextVal,
      trend,
    });
  });

  return {
    available: true,
    monthsCount: history.length,
    fullMonthsCount,
    history,
    predictedIncome,
    predictedExpense,
    predictedBalance,
    r2Income: incReg.r2,
    r2Expense: expReg.r2,
    r2Balance: Math.min(incReg.r2, expReg.r2),
    categoryTrends,
    confidenceLevel: fullMonthsCount >= 3 ? 'Tinggi' : 'Sedang',
    confidenceReason: `Regresi Linear (y = a + bx) dihitung dari ${fullMonthsCount} bulan penuh historis dengan R² Pendapatan ${(incReg.r2 * 100).toFixed(1)}% dan R² Pengeluaran ${(expReg.r2 * 100).toFixed(1)}%.`,
  };
}

