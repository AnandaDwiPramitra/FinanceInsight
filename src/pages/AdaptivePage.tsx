import React, { useState } from 'react';
import { Activity, Bot, ShieldCheck, SlidersHorizontal, TrendingUp } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { formatMoney, getMonthKey } from '../utils/formatMoney';
import { computeLinearProgrammingOptimization } from '../utils/linearProgrammingOptimization';
import { CaraKerjaModal } from '../components/CaraKerjaModal';

export const AdaptivePage: React.FC = () => {
  const {
    filteredTransactions,
    transactions,
    selectedPeriod,
    setSelectedPeriod,
    availablePeriods,
    activeSavingsTarget,
  } = useFinance();

  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [showDasarInfo, setShowDasarInfo] = useState(false);
  const [showKuotaInfo, setShowKuotaInfo] = useState(false);
  const [extraExpenseSim, setExtraExpenseSim] = useState<number>(0);

  // Default to latest active month if 'all' is selected so remaining days are > 0
  const nonAllPeriods = availablePeriods.filter((p) => p.value !== 'all');
  const latestMonthKey =
    nonAllPeriods.length > 0
      ? [...nonAllPeriods].sort((a, b) => a.value.localeCompare(b.value))[nonAllPeriods.length - 1].value
      : '2026-11';

  const effectivePeriod = selectedPeriod === 'all' ? latestMonthKey : selectedPeriod;

  const monthTransactions = transactions.filter((t) => {
    const mk = getMonthKey(t.tanggal);
    return effectivePeriod === 'all' || mk === effectivePeriod;
  });

  const optimization = computeLinearProgrammingOptimization({
    transactions: monthTransactions.length > 0 ? monthTransactions : transactions,
    allTransactions: transactions,
    selectedPeriod: effectivePeriod,
    savingsTarget: activeSavingsTarget || 300000,
  });

  const actualExpense = monthTransactions
    .filter((t) => {
      const katLower = t.kategori.toLowerCase();
      return (
        t.tipe === 'Pengeluaran' &&
        t.keluar > 0 &&
        !katLower.includes('tabungan') &&
        !katLower.includes('transfer')
      );
    })
    .reduce((s, t) => s + t.keluar, 0);

  const totalActualWithExtra = actualExpense + extraExpenseSim;

  const totalDays = 30;
  const elapsedDays = 18; // Mid-month monitoring point
  const remainingDays = Math.max(1, totalDays - elapsedDays);

  const targetAlloc = optimization.totalOptimalAllocation;
  const sisaAnggaranSebelumSimulasi = Math.max(0, targetAlloc - actualExpense);
  const remainingBudget = Math.max(0, sisaAnggaranSebelumSimulasi - extraExpenseSim);
  const adaptiveDailyLimit = Math.round(remainingBudget / remainingDays);
  const burnRate = Math.round(totalActualWithExtra / Math.max(1, elapsedDays));

  const isHealthyPacing = burnRate <= adaptiveDailyLimit;

  const flexibleAllocations = optimization.allocations.filter((a) => !a.isEssential);
  const totalFlexibleOptimal = flexibleAllocations.reduce((sum, a) => sum + a.optimalAllocation, 0);

  // Belanja per kategori bulan ini (dipakai untuk menghitung SISA kuota
  // harian: kuota bulanan dikurangi yang sudah dibelanjakan, baru dibagi
  // hari tersisa — supaya angka harian tidak melebih-lebihkan sisa uang).
  const spentByCategory = new Map<string, number>();
  monthTransactions.forEach((t) => {
    const katLower = t.kategori.toLowerCase();
    if (
      t.tipe === 'Pengeluaran' &&
      t.keluar > 0 &&
      !katLower.includes('tabungan') &&
      !katLower.includes('transfer')
    ) {
      spentByCategory.set(t.kategori, (spentByCategory.get(t.kategori) || 0) + t.keluar);
    }
  });
  const flexReductionRatio = totalFlexibleOptimal > 0
    ? Math.max(0.1, 1 - (extraExpenseSim / totalFlexibleOptimal))
    : 1;

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <CaraKerjaModal
        isOpen={caraKerjaOpen}
        onClose={() => setCaraKerjaOpen(false)}
        activeModule="adaptif"
      />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-bold text-sky-600 dark:text-sky-400">
              <Bot className="h-3.5 w-3.5 mr-1.5" />
              Kontrol Otomatis Real-Time
            </span>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Kontrol Harian Adaptif
              </h2>
              <button
                type="button"
                onClick={() => setCaraKerjaOpen(true)}
                aria-label="Cara Kerja Kontrol Harian"
                title="Cara Kerja Kontrol Harian"
                className="h-7 w-7 rounded-full border border-zinc-700/50 hover:bg-zinc-800/40 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-zinc-700 dark:text-zinc-300"
              >
                ?
              </button>
            </div>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Batas aman belanja harian yang otomatis menyesuaikan sisa anggaran Anda.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3 min-h-[42px] self-start sm:self-auto">
          <Activity className="h-4 w-4 text-zinc-500" />
          <select
            aria-label="Filter Periode Adaptif"
            value={effectivePeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="bg-transparent text-sm font-medium text-zinc-900 dark:text-[#FAFAFA] focus:outline-none py-1.5 cursor-pointer"
          >
            {availablePeriods
              .filter((p) => p.value !== 'all')
              .map((p) => (
                <option key={p.value} value={p.value} className="bg-white dark:bg-[#121215]">
                  {p.label}
                </option>
              ))}
          </select>
        </div>
      </div>

      {/* Dasar Perhitungan Harian — angka harian yang dipakai simulator & pacing.
          Angka bulanan (prediksi, target tabungan, alokasi optimal) adalah bahan
          pembentuk batas harian, jadi dipindah ke balik ikon "?". */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-3">
        <div className="relative flex items-center gap-2">
          <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Dasar Perhitungan Harian
          </h3>
          <button
            type="button"
            onClick={() => setShowDasarInfo(!showDasarInfo)}
            aria-label="Keterangan Dasar Perhitungan"
            title="Keterangan Dasar Perhitungan"
            className="w-5 h-5 rounded-full border border-zinc-300 dark:border-zinc-700 text-xs flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer shrink-0"
          >
            ?
          </button>
          {showDasarInfo && (
            <div className="absolute left-0 top-full mt-2 w-72 sm:w-80 z-30 p-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-xl text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed">
              Batas aman harian = (Total Alokasi Optimal − Realisasi) ÷ hari tersisa.
              Bulan ini: Prediksi Pengeluaran {formatMoney(optimization.totalForecastedExpense)},
              Target Tabungan {formatMoney(optimization.savingsTarget)}, Total Alokasi Optimal {formatMoney(optimization.totalOptimalAllocation)}.
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Batas Aman Harian</span>
            <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {formatMoney(adaptiveDailyLimit)} / hari
            </p>
            <span className="text-[11px] text-zinc-400 mt-0.5 block">untuk {remainingDays} hari tersisa</span>
          </div>
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Rata-rata Belanja Harian</span>
            <p className="font-mono-num tabular-nums text-lg font-bold text-amber-600 dark:text-amber-400 mt-1">
              {formatMoney(burnRate)} / hari
            </p>
            <span className="text-[11px] text-zinc-400 mt-0.5 block">s.d. hari ke-{elapsedDays}</span>
          </div>
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Sisa Anggaran</span>
            <p className="font-mono-num tabular-nums text-lg font-bold text-sky-600 dark:text-sky-400 mt-1">
              {formatMoney(remainingBudget)}
            </p>
            <span className="text-[11px] text-zinc-400 mt-0.5 block">menuju target tabungan</span>
          </div>
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Realisasi Pengeluaran</span>
            <p className="font-mono-num tabular-nums text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] mt-1">
              {formatMoney(actualExpense)}
            </p>
            <span className="text-[11px] text-zinc-400 mt-0.5 block">pengeluaran bulan ini</span>
          </div>
        </div>
      </section>

      {/* Adaptive Status Banner */}
      <div className={`rounded-2xl border p-5 flex items-start gap-4 ${
        isHealthyPacing
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
      }`}>
        <ShieldCheck className="h-6 w-6 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h3 className="font-display text-base font-bold">
            {isHealthyPacing ? 'Pacing Pengeluaran: Aman & Terkendali' : 'Peringatan Pacing: Kecepatan Belanja Tinggi'}
          </h3>
          <p className="text-xs sm:text-sm leading-relaxed">
            {isHealthyPacing
              ? `Rata-rata pengeluaran harian Anda (${formatMoney(burnRate)}/hari) berada di bawah batas aman (${formatMoney(adaptiveDailyLimit)}/hari) untuk ${remainingDays} hari tersisa.`
              : `Pengeluaran harian Anda (${formatMoney(burnRate)}/hari) melampaui batas harian aman (${formatMoney(adaptiveDailyLimit)}/hari). Sistem otomatis menyesuaikan kuota sisa hari agar target tabungan tetap tercapai.`}
          </p>
        </div>
      </div>

      {/* Simulator Belanja Hari Ini Slider */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Simulator Tambahan Pengeluaran Hari Ini
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Uji bagaimana tambahan pengeluaran saat ini mengoreksi batas aman hari esok
            </p>
          </div>
          <span className="font-mono-num tabular-nums text-sm font-bold text-rose-600 dark:text-rose-400">
            +{formatMoney(extraExpenseSim)}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(500000, sisaAnggaranSebelumSimulasi)}
          step={10000}
          value={extraExpenseSim}
          onChange={(e) => setExtraExpenseSim(Number(e.target.value) || 0)}
          className="w-full accent-zinc-900 dark:accent-white cursor-pointer"
        />
      </section>

      {/* Re-balancing Quota Table */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Penyesuaian Kuota Kategori Otomatis
            </h3>
            <button
              type="button"
              onClick={() => setShowKuotaInfo(!showKuotaInfo)}
              aria-label="Cara Kerja Kuota Harian"
              className="h-6 w-6 rounded-full border border-zinc-700/50 hover:bg-zinc-800/40 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-zinc-700 dark:text-zinc-300"
            >
              ?
            </button>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Kuota harian per kategori untuk {remainingDays} hari tersisa.
          </p>
          {showKuotaInfo && (
            <div className="mt-2 rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-sky-800 dark:text-sky-200">
              Angka harian = (kuota bulanan − yang sudah dibelanjakan bulan ini) ÷{' '}
              {remainingDays} hari tersisa. Kuota bulanan berasal dari perkiraan dan alokasi
              optimal bulan ini.
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
              <tr>
                <th className="py-3 px-4 font-medium">Kategori</th>
                <th className="py-3 px-4 font-medium">Sifat Pos</th>
                <th className="py-3 px-4 font-medium text-right">Baseline / hari</th>
                <th className="py-3 px-4 font-medium text-right">Target / hari</th>
                <th className="py-3 px-4 font-medium text-right">Kuota / hari</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {optimization.allocations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-zinc-500">
                    Belum ada data alokasi.
                  </td>
                </tr>
              ) : (
                optimization.allocations.map((item) => {
                  const mpcQuota = item.isEssential
                    ? Math.round(item.optimalAllocation * (isHealthyPacing ? 1.0 : 0.98))
                    : Math.max(0, Math.round(item.optimalAllocation * (isHealthyPacing ? 1.0 : 0.95) * flexReductionRatio));
                  // Kuota harian: sisa kuota (bulanan − sudah dibelanjakan)
                  // dibagi hari tersisa, supaya halaman kontrol harian ini
                  // tidak lagi menampilkan angka bulanan.
                  const spent = spentByCategory.get(item.category) || 0;
                  const dailyBaseline = Math.max(
                    0,
                    Math.round((item.predictedForecast - spent) / remainingDays)
                  );
                  const dailyTarget = Math.max(
                    0,
                    Math.round((item.optimalAllocation - spent) / remainingDays)
                  );
                  const dailyQuota = Math.max(0, Math.round((mpcQuota - spent) / remainingDays));
                  return (
                    <tr key={item.category} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                      <td className="py-3 px-4 font-medium text-zinc-900 dark:text-[#FAFAFA]">
                        {item.category}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
                          item.isEssential
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                            : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25'
                        }`}>
                          {item.isEssential ? 'Wajib (Essential)' : 'Fleksibel'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                        {formatMoney(dailyBaseline)}
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-900 dark:text-[#FAFAFA]">
                        {formatMoney(dailyTarget)}
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-sky-600 dark:text-sky-400">
                        {formatMoney(dailyQuota)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
