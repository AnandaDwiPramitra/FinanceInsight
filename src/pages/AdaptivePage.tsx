import React, { useState } from 'react';
import { Activity, Bot, ShieldCheck, SlidersHorizontal, TrendingUp } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { formatMoney, getMonthKey } from '../utils/formatMoney';
import { computeLinearProgrammingOptimization } from '../utils/linearProgrammingOptimization';
import { CaraKerjaModal } from '../components/CaraKerjaModal';
import { InfoHelp } from '../components/InfoHelp';
import { daysInMonthOf, computeAdaptiveDailyQuotas } from '../utils/forecast';

export const AdaptivePage: React.FC = () => {
  const {
    filteredTransactions,
    transactions,
    selectedPeriod,
    setSelectedPeriod,
    availablePeriods,
    activeSavingsTarget,
    sharedForecast,
    safeSavingsOverride,
  } = useFinance();

  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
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
    savingsTarget: safeSavingsOverride ?? activeSavingsTarget ?? 300000,
    categoryForecasts: sharedForecast.categoryForecasts,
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

  // Kalender nyata (bukan hardcode): hari berjalan & sisa hari bulan ini.
  const now = new Date();
  const currentPeriodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [effYear, effMonth] = effectivePeriod.split('-').map(Number);
  const totalDays = Number.isFinite(effYear) && Number.isFinite(effMonth)
    ? daysInMonthOf(effYear, effMonth)
    : 30;
  const elapsedDays =
    effectivePeriod === currentPeriodKey
      ? Math.max(1, Math.min(totalDays, now.getDate()))
      : totalDays;
  const remainingDays = Math.max(1, totalDays - elapsedDays);

  const targetAlloc = optimization.totalOptimalAllocation;
  const sisaAnggaranSebelumSimulasi = Math.max(0, targetAlloc - actualExpense);
  const remainingBudget = Math.max(0, sisaAnggaranSebelumSimulasi - extraExpenseSim);

  // Belanja per kategori bulan ini (dipakai untuk menghitung SISA kuota
  // harian dan pos wajib yang belum terealisasi).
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

  // SATU sumber dengan laporan PDF (Bagian 6): pool, kunci wajib, dan
  // distribusi kuota harian dihitung computeAdaptiveDailyQuotas.
  const adaptiveQuotas = computeAdaptiveDailyQuotas(
    optimization.allocations,
    spentByCategory,
    remainingBudget,
    remainingDays
  );
  const { unrealizedEssential, dailyPool, adaptiveDailyLimit, dailyQuotaByCategory } = adaptiveQuotas;
  // Proyeksi besok (t+1): pool yang sama dibagi sisa hari setelah hari ini.
  const tomorrowDailyLimit = Math.round(dailyPool / Math.max(1, remainingDays - 1));
  const baseTomorrowDailyLimit = Math.round(
    Math.max(0, sisaAnggaranSebelumSimulasi - unrealizedEssential) / Math.max(1, remainingDays - 1)
  );
  const tomorrowDelta = tomorrowDailyLimit - baseTomorrowDailyLimit;

  const burnRate = Math.round(totalActualWithExtra / Math.max(1, elapsedDays));

  const isHealthyPacing = burnRate <= adaptiveDailyLimit;

  const essentialAllocations = optimization.allocations.filter((a) => a.isEssential);
  const flexAllocations = optimization.allocations.filter((a) => !a.isEssential);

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
            <span className="inline-flex items-center rounded-lg border border-brand-500/30 bg-brand-500/10 px-2.5 py-1 text-xs font-bold text-brand-600">
              <Bot className="h-3.5 w-3.5 mr-1.5" />
              Kontrol Otomatis Real-Time
            </span>
            <div className="flex items-center gap-2">
              <h2 className="page-title">
                Kontrol Harian Adaptif
              </h2>
              <button
                type="button"
                onClick={() => setCaraKerjaOpen(true)}
                aria-label="Cara Kerja Kontrol Harian"
                title="Cara Kerja Kontrol Harian"
                className="h-7 w-7 rounded-full border border-brand-200 hover:bg-brand-100/60 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-slate-700"
              >
                ?
              </button>
            </div>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-slate-500">
            Batas aman belanja harian yang otomatis menyesuaikan sisa anggaran Anda.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-white px-3 min-h-[42px] self-start sm:self-auto">
          <Activity className="h-4 w-4 text-slate-500" />
          <select
            aria-label="Filter Periode Adaptif"
            value={effectivePeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="bg-transparent text-sm font-medium text-slate-900 focus:outline-none py-1.5 cursor-pointer"
          >
            {availablePeriods
              .filter((p) => p.value !== 'all')
              .map((p) => (
                <option key={p.value} value={p.value} className="bg-white">
                  {p.label}
                </option>
              ))}
          </select>
        </div>
      </div>

      <section className="space-y-4">
        <div className="relative flex items-center gap-2">
          <h3 className="section-title">
            Dasar Perhitungan Harian
          </h3>
          <InfoHelp
            label="Penjelasan Dasar Perhitungan Harian"
            title="Batas Aman Harian (MPC)"
            text="Uang maksimal yang aman kamu belanjakan per hari setelah dikurangi tagihan wajib bulan ini."
            formula={`Batas = (Sisa Anggaran ${formatMoney(remainingBudget)} − Pos Wajib Belum Dibayar ${formatMoney(unrealizedEssential)}) ÷ ${remainingDays} hari`}
          />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="card-hero relative overflow-hidden p-6 sm:p-8 lg:col-span-7">
            <div className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-glow/20 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-20 right-24 h-48 w-48 rounded-full bg-brand-500/30 blur-3xl" />
            <span className="relative text-xs font-semibold uppercase tracking-widest text-glow">Batas Aman Harian</span>
            <p className="relative mt-2">
              <span className="text-hero-amount text-white">{formatMoney(adaptiveDailyLimit)}</span>
              <span className="ml-2 text-sm font-semibold text-white/80">/ hari</span>
            </p>
            <span className="relative text-xs text-white/70 mt-2 block">
              untuk {remainingDays} hari tersisa · pos wajib terkunci {formatMoney(unrealizedEssential)}
            </span>
          </div>
          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-4">
            <div className="card-kpi p-4 card-lift">
              <span className="text-xs text-slate-500">Rata-rata Belanja Harian</span>
              <p className="font-mono-num tabular-nums text-xl font-bold text-amber-600 mt-1">
                {formatMoney(burnRate)} / hari
              </p>
              <span className="text-[11px] text-slate-400 mt-0.5 block">s.d. hari ke-{elapsedDays}</span>
            </div>
            <div className="card-kpi p-4 card-lift">
              <span className="text-xs text-slate-500">Sisa Anggaran</span>
              <p className="font-mono-num tabular-nums text-xl font-bold text-brand-600 mt-1">
                {formatMoney(remainingBudget)}
              </p>
              <span className="text-[11px] text-slate-400 mt-0.5 block">menuju target tabungan</span>
            </div>
            <div className="card-kpi p-4 card-lift">
              <span className="text-xs text-slate-500">Realisasi Pengeluaran</span>
              <p className="font-mono-num tabular-nums text-xl font-bold text-slate-900 mt-1">
                {formatMoney(actualExpense)}
              </p>
              <span className="text-[11px] text-slate-400 mt-0.5 block">pengeluaran bulan ini</span>
            </div>
          </div>
        </div>
        {unrealizedEssential > remainingBudget && (
          <p className="card-alert px-3.5 py-2.5 text-xs text-amber-800">
            Pos wajib yang belum dibayar ({formatMoney(unrealizedEssential)}) melebihi sisa anggaran ({formatMoney(remainingBudget)}) — batas harian Rp0. Tahan belanja fleksibel atau turunkan target tabungan di Optimasi.
          </p>
        )}
      </section>

      {/* Adaptive Status Banner */}
      <div className={`rounded-2xl border p-5 flex items-start gap-4 ${
        isHealthyPacing
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-800'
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
      <section className="card p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="section-title">
                Simulator Tambahan Pengeluaran Hari Ini
              </h3>
              <InfoHelp
                label="Penjelasan Simulator Pengeluaran Hari Ini"
                title="Simulator Tambahan Pengeluaran"
                text="Simulasi perubahan batas aman belanja besok jika hari ini kamu menambah pengeluaran."
                formula="Batas Besok = (Sisa Anggaran − Tambahan Hari Ini − Pos Wajib) ÷ (Sisa Hari − 1)"
              />
            </div>
            <p className="text-xs text-slate-500">
              Uji dampak belanja hari ini ke batas besok
            </p>
          </div>
          <span className="font-mono-num tabular-nums text-sm font-bold text-rose-600">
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
          className="w-full accent-brand-600 cursor-pointer"
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
          <span>
            Batas besok (t+1):{' '}
            <span className="font-mono-num tabular-nums font-bold text-brand-600">
              {formatMoney(tomorrowDailyLimit)}/hari
            </span>{' '}
            untuk {Math.max(0, remainingDays - 1)} hari tersisa
          </span>
          {extraExpenseSim > 0 && (
            <span className="font-medium text-amber-600">
              Turun {formatMoney(Math.abs(tomorrowDelta))}/hari dibanding tanpa simulasi
            </span>
          )}
        </div>
      </section>

      <p className="text-xs text-slate-500">
        Pos wajib terkunci sebagai tagihan bulan ini; pos fleksibel dibagi per hari untuk {remainingDays} hari tersisa.
      </p>

      {/* Pos Wajib (Terkunci) — Sisa Tagihan Bulan Ini */}
      <section className="card p-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="section-title">
            Pos Wajib (Terkunci)
          </h3>
          <span className="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">
            Sisa Tagihan Bulan Ini
          </span>
        </div>

        <div className="space-y-2">
          <div className="overflow-x-auto rounded-xl border border-brand-100">
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead className="bg-mist text-slate-600 border-b border-brand-100">
                <tr>
                  <th className="py-3 px-4 font-medium">Kategori</th>
                  <th className="py-3 px-4 font-medium text-right">Sudah Dibayar</th>
                  <th className="py-3 px-4 font-medium text-right">Sisa Tagihan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100/70">
                {essentialAllocations.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      Tidak ada pos wajib bulan ini.
                    </td>
                  </tr>
                ) : (
                  essentialAllocations.map((item) => {
                    const spent = spentByCategory.get(item.category) || 0;
                    const remaining = adaptiveQuotas.wajibRemainingByCategory.get(item.category) || 0;
                    return (
                      <tr key={item.category} className="hover:bg-brand-50/60">
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {item.category}
                          <span className="ml-2 inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 border-emerald-200">
                            Wajib · Terkunci
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-slate-700">
                          {formatMoney(spent)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-slate-900">
                          {formatMoney(remaining)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="border-t border-brand-100 bg-mist">
                <tr>
                  <td className="py-3 px-4 font-bold text-slate-900" colSpan={2}>
                    Total pos wajib belum dibayar
                  </td>
                  <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-slate-900">
                    {formatMoney(unrealizedEssential)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">
            Sudah dicadangkan dari sisa anggaran — tidak masuk hitungan Batas Aman Harian.
          </p>
        </div>
      </section>

      {/* Pos Fleksibel (Kuota Harian) */}
      <section className="card p-5 space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="section-title">
            Pos Fleksibel (Kuota Harian)
          </h3>
          <InfoHelp
            label="Penjelasan Kuota Harian per Kategori"
            title="Kuota Harian per Kategori"
            text="Jatah belanja harian khusus kebutuhan fleksibel (makan, jajan, dll) agar target tabungan tetap aman."
            formula="Σ Kuota/hari Fleksibel = Batas Aman Harian · Wajib = Sisa Tagihan Bulan Ini"
          />
        </div>
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-xl border border-brand-100">
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead className="bg-mist text-slate-600 border-b border-brand-100">
                <tr>
                  <th className="py-3 px-4 font-medium">Kategori</th>
                  <th className="py-3 px-4 font-medium text-right">Baseline / hari</th>
                  <th className="py-3 px-4 font-medium text-right">Target / hari</th>
                  <th className="py-3 px-4 font-medium text-right">Kuota / hari</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100/70">
                {flexAllocations.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      Belum ada data alokasi.
                    </td>
                  </tr>
                ) : (
                  flexAllocations.map((item) => {
                    const spent = spentByCategory.get(item.category) || 0;
                    const dailyBaseline = Math.max(
                      0,
                      Math.round((item.predictedForecast - spent) / remainingDays)
                    );
                    const dailyTarget = Math.max(
                      0,
                      Math.round((item.optimalAllocation - spent) / remainingDays)
                    );
                    const dailyQuota = dailyQuotaByCategory.get(item.category) || 0;
                    return (
                      <tr key={item.category} className="hover:bg-brand-50/60">
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {item.category}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-slate-700">
                          {formatMoney(dailyBaseline)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-slate-900">
                          {formatMoney(dailyTarget)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-brand-600">
                          {formatMoney(dailyQuota)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="border-t border-brand-100 bg-mist">
                <tr>
                  <td className="py-3 px-4 font-bold text-slate-900" colSpan={3}>
                    Total Kuota Harian
                  </td>
                  <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-brand-600">
                    {formatMoney(adaptiveDailyLimit)} / hari
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">
            Jumlah Kuota/hari di atas sama persis dengan Batas Aman Harian di kartu atas.
          </p>
        </div>
      </section>
    </div>
  );
};
