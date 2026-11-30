import React, { useState } from 'react';
import { HelpCircle, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { formatMoney } from '../utils/formatMoney';
import { computeLinearProgrammingOptimization } from '../utils/linearProgrammingOptimization';
import { CaraKerjaModal } from '../components/CaraKerjaModal';

export const OptimizationPage: React.FC = () => {
  const {
    filteredTransactions,
    transactions,
    activeSavingsTarget,
  } = useFinance();

  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [customTarget, setCustomTarget] = useState<string>('');

  const effectiveTarget =
    customTarget.trim() !== ''
      ? Math.max(0, Math.round(Number(customTarget) || 0))
      : activeSavingsTarget || 300000;

  const opt = computeLinearProgrammingOptimization({
    transactions: filteredTransactions.length > 0 ? filteredTransactions : transactions,
    allTransactions: transactions,
    selectedPeriod: 'latest',
    savingsTarget: effectiveTarget,
  });

  const isTargetTooHigh = opt.savingsTarget > opt.totalPotentialSavings * 1.5 && opt.savingsTarget > 1000000;

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <CaraKerjaModal
        isOpen={caraKerjaOpen}
        onClose={() => setCaraKerjaOpen(false)}
        activeModule="optimasi"
      />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Optimasi Anggaran
              </h2>
              <button
                type="button"
                onClick={() => setCaraKerjaOpen(true)}
                aria-label="Cara Kerja Optimasi"
                title="Cara Kerja Optimasi"
                className="h-7 w-7 rounded-full border border-zinc-700/50 hover:bg-zinc-800/40 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-zinc-700 dark:text-zinc-300"
              >
                ?
              </button>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              Rekomendasi pembagian pos pengeluaran agar target tabungan bulanan tercapai.
            </p>
          </div>
        </div>
      </div>

      {/* Warning Notice if target is extremely high */}
      {isTargetTooHigh && (
        <div role="alert" className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
          Target tabungan melebihi batas pangkas pos fleksibel; menampilkan penghematan maksimal yang aman.
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Prediksi Pemasukan</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatMoney(opt.totalForecastedExpense + opt.savingsTarget + 500000)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Target Tabungan</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-amber-600 dark:text-amber-400 mt-1">
            {formatMoney(opt.savingsTarget)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Batas Maksimal Pengeluaran</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-sky-600 dark:text-sky-400 mt-1">
            {formatMoney(opt.totalOptimalAllocation)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Total Potensi Penghematan</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatMoney(opt.totalPotentialSavings)}
          </p>
        </div>
      </div>

      {/* Interactive Savings Target Simulation Input with Quick Presets & Status Banner */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Simulasi Target Tabungan Bulanan
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Ubah nilai di bawah untuk langsung memperbarui alokasi anggaran secara real-time
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              step="50000"
              min="0"
              value={customTarget}
              onChange={(e) => setCustomTarget(e.target.value)}
              placeholder={String(activeSavingsTarget || 300000)}
              className="rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30 w-40"
            />
            <button
              type="button"
              onClick={() => {
                if (!customTarget) setCustomTarget(String(activeSavingsTarget || 300000));
              }}
              className="rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer shadow-xs"
            >
              Terapkan
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCustomTarget('100000')}
                className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#18181B] px-2 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 cursor-pointer"
              >
                Rp100rb
              </button>
              <button
                type="button"
                onClick={() => setCustomTarget('250000')}
                className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#18181B] px-2 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 cursor-pointer"
              >
                Rp250rb
              </button>
              <button
                type="button"
                onClick={() => setCustomTarget('500000')}
                className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#18181B] px-2 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 cursor-pointer"
              >
                Rp500rb
              </button>
              <button
                type="button"
                onClick={() => setCustomTarget('900000')}
                className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#18181B] px-2 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 cursor-pointer"
              >
                Rp900rb
              </button>
            </div>
          </div>
        </div>

        {/* Dynamic Status Banner */}
        {opt.isFeasible ? (
          <div role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200">
            Simulasi aktif: Target tabungan {formatMoney(opt.savingsTarget)} tercapai dengan efisiensi pos fleksibel sebesar {opt.efficiencyPercentage}%.
          </div>
        ) : (
          <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
            Target {formatMoney(opt.savingsTarget)} melebihi batas aman pemangkasan pos fleksibel; menampilkan penghematan maksimal yang aman sebesar {formatMoney(opt.maxSafeSavings)}.
          </div>
        )}
      </section>

      {/* Alokasi Optimal Table */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Rekomendasi Pembagian Alokasi Anggaran
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Perhitungan rekomendasi alokasi pos pengeluaran agar target tabungan tercapai
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
              <tr>
                <th className="py-3 px-4 font-medium">Kategori Pengeluaran</th>
                <th className="py-3 px-4 font-medium">Sifat Pos</th>
                <th className="py-3 px-4 font-medium text-right">Baseline Prediksi</th>
                <th className="py-3 px-4 font-medium text-right">Alokasi Rekomendasi</th>
                <th className="py-3 px-4 font-medium text-right">Potensi Hemat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {opt.allocations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-zinc-500">
                    Belum ada data alokasi pengeluaran.
                  </td>
                </tr>
              ) : (
                opt.allocations.map((item) => {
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
                        {formatMoney(item.baselineExpense)}
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                        {formatMoney(item.optimalAllocation)}
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {formatMoney(item.potentialSaving)}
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
