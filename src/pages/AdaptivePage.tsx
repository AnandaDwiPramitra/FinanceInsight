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
    cashBalance,
    digitalBalance,
    seaBankBalance,
  } = useFinance();

  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [extraExpenseSim, setExtraExpenseSim] = useState<number>(0);
  // Tanggal simulasi (saran dosen — tanggalnya bisa dipilih): default hari ini.
  const [simDate, setSimDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const todayDayNum = new Date().getDate();
  const simDayNum = Number(simDate.slice(8, 10)) || todayDayNum;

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

  // Tambahan belanja simulasi baru terhitung di hari ini kalau tanggal
  // simulasinya hari ini; kalau tanggal lain, belanja hari ini belum berubah.
  const totalActualWithExtra = actualExpense + (simDayNum === todayDayNum ? extraExpenseSim : 0);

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
  // Simulator hanya untuk bulan berjalan.
  const isCurrentPeriod = effectivePeriod === currentPeriodKey;
  // Hari normal (pakai batas tanpa simulasi) antara besok s.d. tanggal
  // simulasi, dan sisa hari setelah tanggal simulasi.
  const normalDaysBefore = Math.max(0, simDayNum - elapsedDays);
  const simDaysAfter = remainingDays - 1 - normalDaysBefore;
  const monthShort = now.toLocaleDateString('id-ID', { month: 'short' });
  const simDayLabel =
    simDayNum === todayDayNum
      ? 'Hari Ini'
      : simDayNum === todayDayNum + 1
        ? 'Besok'
        : `${simDayNum} ${monthShort}`;
  const simLabelLower =
    simDayNum === todayDayNum
      ? 'hari ini'
      : simDayNum === todayDayNum + 1
        ? 'besok'
        : `${simDayNum} ${monthShort}`;
  const nextDayNum = simDayNum + 1;
  const nextLabel =
    nextDayNum === todayDayNum + 1
      ? 'besok'
      : nextDayNum === todayDayNum + 2
        ? 'lusa'
        : `${nextDayNum} ${monthShort}`;
  const tOffset = normalDaysBefore + 1;
  const todayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const lastDayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(totalDays).padStart(2, '0')}`;

  const targetAlloc = optimization.totalOptimalAllocation;
  const sisaAnggaranSebelumSimulasi = Math.max(0, targetAlloc - actualExpense);
  const remainingBudget = Math.max(0, sisaAnggaranSebelumSimulasi - extraExpenseSim);
  // Saldo tunai + digital yang bisa dipakai (di luar tabungan SeaBank) —
  // ditampilkan supaya jelas bedanya dengan Sisa Anggaran (sisa rencana
  // bulan ini, bukan uang di tangan).
  const spendableDigital = Math.max(0, digitalBalance - seaBankBalance);
  const spendableLiquid = Math.max(0, cashBalance) + spendableDigital;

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
  // Batas harian tanpa simulasi (satu hari normal). Hari-hari normal
  // antara besok s.d. tanggal simulasi tetap pakai batas ini, jadi
  // jatahnya dikurangi dulu dari pool sebelum dibagi sisa hari.
  const noSimDailyPool = Math.max(0, sisaAnggaranSebelumSimulasi - unrealizedEssential);
  const noSimDailyLimit = Math.round(noSimDailyPool / Math.max(1, remainingDays));
  const normalDaysCost = noSimDailyLimit * normalDaysBefore;
  const projectedPool = Math.max(0, dailyPool - normalDaysCost);
  const baseProjectedPool = Math.max(0, noSimDailyPool - normalDaysCost);
  const projectedDailyLimit = Math.round(projectedPool / Math.max(1, simDaysAfter));
  const baseProjectedDailyLimit = Math.round(baseProjectedPool / Math.max(1, simDaysAfter));
  const projectedDelta = projectedDailyLimit - baseProjectedDailyLimit;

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

      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-3">
        <div className="relative flex items-center gap-2">
          <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Dasar Perhitungan Harian
          </h3>
          <InfoHelp
            label="Penjelasan Dasar Perhitungan Harian"
            title="Batas Aman Harian (MPC)"
            text="Uang maksimal yang aman kamu belanjakan per hari setelah dikurangi tagihan wajib bulan ini."
            formula={`Batas = (Sisa Anggaran ${formatMoney(remainingBudget)} − Pos Wajib Belum Dibayar ${formatMoney(unrealizedEssential)}) ÷ ${remainingDays} hari`}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Batas Aman Harian</span>
            <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {formatMoney(adaptiveDailyLimit)} / hari
            </p>
            <span className="text-[11px] text-zinc-400 mt-0.5 block">
              untuk {remainingDays} hari tersisa · pos wajib terkunci {formatMoney(unrealizedEssential)}
            </span>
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
            <span className="text-[11px] text-zinc-400 mt-0.5 block">sisa dari anggaran bulan ini</span>
          </div>
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Realisasi Pengeluaran</span>
            <p className="font-mono-num tabular-nums text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] mt-1">
              {formatMoney(actualExpense)}
            </p>
            <span className="text-[11px] text-zinc-400 mt-0.5 block">pengeluaran bulan ini</span>
          </div>
        </div>
        {unrealizedEssential > remainingBudget && (
          <p className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            Pos wajib yang belum dibayar ({formatMoney(unrealizedEssential)}) melebihi sisa anggaran ({formatMoney(remainingBudget)}) — batas harian Rp0. Tahan belanja fleksibel atau turunkan target tabungan di Optimasi.
          </p>
        )}
        <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-zinc-500 dark:text-zinc-400">
          Saldo tunai + digital saat ini <b>{formatMoney(spendableLiquid)}</b> — uang di
          tangan, bukan sisa anggaran.
          <InfoHelp
            label="Tentang Sisa Anggaran dan saldo"
            title="Sisa Anggaran bukan saldo"
            text="Sisa Anggaran adalah sisa dari anggaran bulan ini setelah dikurangi yang sudah dibelanjakan. Saldo adalah uang di tangan, akumulasi semua bulan."
            formula={`Sisa Anggaran ${formatMoney(remainingBudget)} = Anggaran ${formatMoney(targetAlloc)} − Belanja ${formatMoney(actualExpense)}`}
            formulaLabel="Hitungan:"
          />
        </p>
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

      {/* Simulator Tambahan Pengeluaran */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Simulator Tambahan Pengeluaran {simDayLabel}
              </h3>
              <InfoHelp
                label="Penjelasan Simulator Pengeluaran"
                title="Simulator Tambahan Pengeluaran"
                text={
                  simDayNum === todayDayNum
                    ? 'Simulasi perubahan batas aman belanja besok jika hari ini kamu menambah pengeluaran.'
                    : `Simulasi perubahan batas aman belanja ${nextLabel} jika ${simLabelLower} kamu menambah pengeluaran.`
                }
                formula={
                  simDayNum === todayDayNum
                    ? 'Batas Besok = (Sisa Anggaran − Tambahan Hari Ini − Pos Wajib) ÷ (Sisa Hari − 1)'
                    : simDayNum === todayDayNum + 1
                      ? 'Batas Lusa = (Sisa Anggaran − Tambahan Besok − Pos Wajib − Jatah Besok) ÷ (Sisa Hari − 2)'
                      : `Batas ${nextDayNum} ${monthShort} = (Sisa Anggaran − Tambahan − Pos Wajib − Jatah ${normalDaysBefore} Hari) ÷ (Sisa Hari − ${normalDaysBefore + 1})`
                }
              />
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Uji dampak belanja {simLabelLower} ke batas {nextLabel}
            </p>
          </div>
          <span className="font-mono-num tabular-nums text-sm font-bold text-rose-600 dark:text-rose-400">
            +{formatMoney(extraExpenseSim)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="sim-date" className="text-sm font-bold text-zinc-700 dark:text-zinc-300">
            Tanggal belanja
          </label>
          <input
            id="sim-date"
            type="date"
            value={simDate}
            min={todayISO}
            max={lastDayISO}
            disabled={!isCurrentPeriod}
            onChange={(e) => e.target.value && setSimDate(e.target.value)}
            className="rounded-lg border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-base w-52 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30 disabled:opacity-40"
          />
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(500000, sisaAnggaranSebelumSimulasi)}
          step={10000}
          value={extraExpenseSim}
          disabled={!isCurrentPeriod}
          onChange={(e) => setExtraExpenseSim(Number(e.target.value) || 0)}
          className="w-full accent-zinc-900 dark:accent-white cursor-pointer disabled:opacity-40"
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-600 dark:text-zinc-300">
          {!isCurrentPeriod ? (
            <span>Simulator hanya untuk bulan berjalan — pilih periode bulan ini untuk menggunakannya.</span>
          ) : simDaysAfter > 0 ? (
            <span>
              Batas {nextLabel} (t+{tOffset}):{' '}
              <span className="font-mono-num tabular-nums font-bold text-sky-600 dark:text-sky-400">
                {formatMoney(projectedDailyLimit)}/hari
              </span>{' '}
              untuk {simDaysAfter} hari tersisa
            </span>
          ) : (
            <span>Tidak ada hari tersisa setelah tanggal ini, jadi tidak ada batas harian setelahnya.</span>
          )}
          {isCurrentPeriod && extraExpenseSim > 0 && simDaysAfter > 0 && (
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {dailyPool <= 0
                ? 'Tetap Rp0/hari — pos wajib sudah melebihi sisa anggaran, jadi slider tidak mengubah batas.'
                : `Turun ${formatMoney(Math.abs(projectedDelta))}/hari dibanding tanpa simulasi`}
            </span>
          )}
        </div>
      </section>

      {/* Re-balancing Quota Table */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Penyesuaian Kuota Kategori Otomatis
            </h3>
            <InfoHelp
              label="Penjelasan Kuota Harian per Kategori"
              title="Kuota Harian per Kategori"
              text="Jatah belanja harian khusus kebutuhan fleksibel (makan, jajan, dll) agar target tabungan tetap aman."
              formula="Σ Kuota/hari Fleksibel = Batas Aman Harian · Wajib = Sisa Tagihan Bulan Ini"
            />
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Pos wajib terkunci sebagai tagihan bulan ini; pos fleksibel dibagi per hari untuk {remainingDays} hari tersisa.
          </p>
        </div>

        {/* Pos Wajib (Terkunci): dibayar per termin/bulan, bukan per hari */}
        <div className="space-y-2">
          <h4 className="text-sm font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Pos Wajib (Terkunci) — Sisa Tagihan Bulan Ini
          </h4>
          <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4 font-medium">Kategori</th>
                  <th className="py-3 px-4 font-medium text-right">Sudah Dibayar</th>
                  <th className="py-3 px-4 font-medium text-right">Sisa Tagihan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                {essentialAllocations.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-zinc-500">
                      Tidak ada pos wajib bulan ini.
                    </td>
                  </tr>
                ) : (
                  essentialAllocations.map((item) => {
                    const spent = spentByCategory.get(item.category) || 0;
                    const remaining = adaptiveQuotas.wajibRemainingByCategory.get(item.category) || 0;
                    return (
                      <tr key={item.category} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                        <td className="py-3 px-4 font-medium text-zinc-900 dark:text-[#FAFAFA]">
                          {item.category}
                          <span className="ml-2 inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25">
                            Wajib · Terkunci
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                          {formatMoney(spent)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-zinc-900 dark:text-[#FAFAFA]">
                          {formatMoney(remaining)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="border-t border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#09090B]">
                <tr>
                  <td className="py-3 px-4 font-bold text-zinc-900 dark:text-[#FAFAFA]" colSpan={2}>
                    Total pos wajib belum dibayar
                  </td>
                  <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-zinc-900 dark:text-[#FAFAFA]">
                    {formatMoney(unrealizedEssential)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-zinc-400">
            Sudah dicadangkan dari sisa anggaran — tidak masuk hitungan Batas Aman Harian.
          </p>
        </div>

        {/* Pos Fleksibel: kuota harian, jumlahnya = Batas Aman Harian */}
        <div className="space-y-2">
          <h4 className="text-sm font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Pos Fleksibel (Kuota Harian)
          </h4>
          <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
            <table className="w-full text-left text-xs sm:text-sm border-collapse">
              <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4 font-medium">Kategori</th>
                  <th className="py-3 px-4 font-medium text-right">Baseline / hari</th>
                  <th className="py-3 px-4 font-medium text-right">Target / hari</th>
                  <th className="py-3 px-4 font-medium text-right">Kuota / hari</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                {flexAllocations.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-zinc-500">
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
                      <tr key={item.category} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                        <td className="py-3 px-4 font-medium text-zinc-900 dark:text-[#FAFAFA]">
                          {item.category}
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
              <tfoot className="border-t border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#09090B]">
                <tr>
                  <td className="py-3 px-4 font-bold text-zinc-900 dark:text-[#FAFAFA]" colSpan={3}>
                    Total Kuota Harian
                  </td>
                  <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-sky-600 dark:text-sky-400">
                    {formatMoney(adaptiveDailyLimit)} / hari
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-[11px] text-zinc-400">
            Jumlah Kuota/hari di atas sama persis dengan Batas Aman Harian di kartu atas.
          </p>
        </div>
      </section>
    </div>
  );
};
