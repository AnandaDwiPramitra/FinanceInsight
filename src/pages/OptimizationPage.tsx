import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { formatMoney } from '../utils/formatMoney';
import { computeLinearProgrammingOptimization } from '../utils/linearProgrammingOptimization';
import { CaraKerjaModal } from '../components/CaraKerjaModal';
import { InfoHelp } from '../components/InfoHelp';
import { isSavingsTransaction, isTransferTransaction } from '../utils/calculations';

export const OptimizationPage: React.FC = () => {
  const {
    filteredTransactions,
    transactions,
    activeSavingsTarget,
    budgets,
    deleteBudgetLimit,
    sharedForecast,
    safeSavingsOverride,
    setSafeSavingsOverride,
  } = useFinance();
  const { showToast } = useToast();

  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [customTarget, setCustomTarget] = useState<string>('');

  const effectiveTarget =
    customTarget.trim() !== ''
      ? Math.max(0, Math.round(Number(customTarget) || 0))
      : activeSavingsTarget || 300000;

  // LP memakai perkiraan per kategori dari sumber yang sama dengan halaman
  // Prediksi — jadi "Baseline per Kategori" di sini sama persis.
  const opt = computeLinearProgrammingOptimization({
    transactions: filteredTransactions.length > 0 ? filteredTransactions : transactions,
    allTransactions: transactions,
    selectedPeriod: 'latest',
    savingsTarget: effectiveTarget,
    categoryForecasts: sharedForecast.categoryForecasts,
  });

  const isTargetTooHigh = opt.savingsTarget > opt.totalPotentialSavings * 1.5 && opt.savingsTarget > 1000000;
  const shortfall = Math.max(0, opt.savingsTarget - opt.maxSafeSavings);

  const handleUseMaxSafe = () => {
    setCustomTarget(String(opt.maxSafeSavings));
    setSafeSavingsOverride(opt.maxSafeSavings);
    showToast({
      type: 'success',
      title: `Batas aman maksimal diterapkan ke Adaptif: ${formatMoney(opt.maxSafeSavings)}`,
    });
  };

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
              <h2 className="page-title">
                Optimasi Anggaran
              </h2>
              <button
                type="button"
                onClick={() => setCaraKerjaOpen(true)}
                aria-label="Cara Kerja Optimasi"
                title="Cara Kerja Optimasi"
                className="h-7 w-7 rounded-full border border-brand-200 hover:bg-brand-100/60 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-slate-700"
              >
                ?
              </button>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-500">
              Rekomendasi pembagian pos pengeluaran agar target tabungan bulanan tercapai.
            </p>
          </div>
        </div>
      </div>

      {/* Warning Notice if target is extremely high */}
      {isTargetTooHigh && (
        <div role="alert" className="card-alert p-4 text-xs sm:text-sm text-amber-800">
          Target tabungan melebihi batas pangkas pos fleksibel; menampilkan penghematan maksimal yang aman.
        </div>
      )}

      {/* Dasar Prediksi — angka yang sama dengan halaman Prediksi */}
      <section className="card p-5 space-y-3">
        <div className="relative flex items-center gap-2">
          <h3 className="section-title">
            Dasar Prediksi Bulan Depan
          </h3>
          <InfoHelp
            label="Penjelasan Dasar Prediksi"
            title="Dasar Prediksi Bulan Depan"
            text="Angka prediksi yang dipakai sebagai dasar pembagian anggaran di halaman ini. Hitungannya sama persis dengan yang ada di halaman Prediksi, jadi tidak ada dua versi angka."
            formula="Pemasukan Hybrid = Rutin + Regresi Non-Rutin · Pengeluaran = Σ Regresi per Kategori"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <span className="text-xs text-slate-500">Prediksi Pemasukan</span>
            <p className="font-mono-num tabular-nums text-xl font-bold text-emerald-600 mt-1">
              {formatMoney(sharedForecast.nextMonthIncome)}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              Rutin {formatMoney(sharedForecast.nextMonthIncomeRoutine)} + Non-rutin {formatMoney(sharedForecast.nextMonthIncomeVariable)}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500">Prediksi Pengeluaran</span>
            <p className="font-mono-num tabular-nums text-xl font-bold text-rose-600 mt-1">
              {formatMoney(sharedForecast.nextMonthExpense)}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              Jumlah prediksi {sharedForecast.categoryForecasts.length} kategori
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500">Proyeksi Saldo</span>
            <p className={`font-mono-num tabular-nums text-xl font-bold mt-1 ${sharedForecast.nextMonthBalance >= 0 ? 'text-brand-600' : 'text-rose-600'}`}>
              {formatMoney(sharedForecast.nextMonthBalance)}
            </p>
            <span className="text-[11px] text-slate-400 mt-0.5 block">
              {sharedForecast.nextMonthBalance >= 0 ? 'Surplus' : 'Defisit'}
            </span>
          </div>
        </div>
      </section>

      {/* Summary Strip — Target Tabungan sebagai angka utama */}
      <div className="grid grid-cols-2 lg:grid-cols-12 gap-4">
        <div className="card-kpi p-4 card-lift lg:col-span-3">
          <span className="text-xs text-slate-500">Pemasukan yang Dibutuhkan</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 mt-1">
            {formatMoney(opt.totalForecastedExpense + opt.savingsTarget + 500000)}
          </p>
        </div>
        <div className="card relative overflow-hidden p-4 card-lift lg:col-span-3">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-400 to-amber-500" />
          <span className="text-xs font-semibold text-amber-700">Target Tabungan</span>
          <p className="font-mono-num tabular-nums text-[22px] leading-tight font-bold text-amber-600 mt-1">
            {formatMoney(opt.savingsTarget)}
          </p>
        </div>
        <div className="card-kpi p-4 card-lift lg:col-span-3">
          <span className="text-xs text-slate-500">Batas Maksimal Pengeluaran</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-brand-600 mt-1">
            {formatMoney(opt.totalOptimalAllocation)}
          </p>
        </div>
        <div className="card-kpi p-4 card-lift lg:col-span-3">
          <span className="text-xs text-slate-500">Total Potensi Penghematan</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 mt-1">
            {formatMoney(opt.totalPotentialSavings)}
          </p>
        </div>
      </div>

      {/* Interactive Savings Target Simulation Input with Quick Presets & Status Banner */}
      <section className="card p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="section-title">
              Simulasi Target Tabungan Bulanan
            </h3>
            <InfoHelp
              label="Penjelasan Simulasi Target Tabungan"
              title="Simulasi Target Tabungan"
              text="Hitung otomatis batas belanja baru di tiap kategori jika kamu mengubah nominal target tabungan bulanan."
              formula="Alokasi = Forecast − Hemat · Hemat maks = 5% wajib + 50% fleksibel"
            />
          </div>
          <p className="text-xs text-slate-500">
            Ubah nilai, alokasi ikut berubah
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Panel kontrol simulasi */}
          <div className="lg:col-span-5 rounded-2xl border border-brand-100 bg-mist/50 p-4 space-y-3">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
              Target Tabungan Baru
            </span>
            <input
              type="number"
              step="50000"
              min="0"
              value={customTarget}
              onChange={(e) => setCustomTarget(e.target.value)}
              placeholder={String(activeSavingsTarget || 300000)}
              className="rounded-xl border border-brand-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/30 w-full"
            />
            <button
              type="button"
              onClick={() => {
                if (!customTarget) setCustomTarget(String(activeSavingsTarget || 300000));
              }}
              className="w-full inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 hover:opacity-90 text-white px-3.5 py-2 text-xs font-semibold cursor-pointer shadow-xs"
            >
              Terapkan
            </button>
            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setCustomTarget('100000')}
                className="rounded-lg border border-brand-100 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-brand-50 cursor-pointer"
              >
                Rp100rb
              </button>
              <button
                type="button"
                onClick={() => setCustomTarget('250000')}
                className="rounded-lg border border-brand-100 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-brand-50 cursor-pointer"
              >
                Rp250rb
              </button>
              <button
                type="button"
                onClick={() => setCustomTarget('500000')}
                className="rounded-lg border border-brand-100 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-brand-50 cursor-pointer"
              >
                Rp500rb
              </button>
              <button
                type="button"
                onClick={() => setCustomTarget('900000')}
                className="rounded-lg border border-brand-100 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-brand-50 cursor-pointer"
              >
                Rp900rb
              </button>
            </div>
          </div>

          {/* Panel hasil simulasi */}
          <div className="lg:col-span-7 space-y-3">

        {/* Dynamic Status Banner */}
        {opt.isFeasible ? (
          <div role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 text-xs sm:text-sm text-emerald-800">
            Target tabungan {formatMoney(opt.savingsTarget)} tercapai · efisiensi pos fleksibel {opt.efficiencyPercentage}%.
          </div>
        ) : (
          <div role="alert" className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 space-y-2.5">
            <p className="text-xs sm:text-sm text-amber-800">
              Target {formatMoney(opt.savingsTarget)} melebihi batas aman · kekurangan {formatMoney(shortfall)} · maks aman {formatMoney(opt.maxSafeSavings)}.
            </p>
            <button
              type="button"
              onClick={handleUseMaxSafe}
              className="inline-flex items-center rounded-lg bg-amber-600 hover:bg-amber-500 text-white px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer shadow-xs"
            >
              Gunakan Batas Aman Maksimal
            </button>
          </div>
        )}
        {safeSavingsOverride !== null && (
          <div className="rounded-xl border border-brand-500/25 bg-brand-500/10 p-3.5 text-xs sm:text-sm text-brand-700 flex flex-wrap items-center justify-between gap-2">
            <span>
              Batas aman maksimal {formatMoney(safeSavingsOverride)} sedang diterapkan ke Adaptif.
            </span>
            <button
              type="button"
              onClick={() => {
                setSafeSavingsOverride(null);
                showToast({ type: 'info', title: 'Penerapan batas aman ke Adaptif dibatalkan' });
              }}
              className="font-semibold underline underline-offset-2 cursor-pointer"
            >
              Batalkan
            </button>
          </div>
        )}
          </div>
        </div>
      </section>

      {/* Alokasi Optimal Table */}
      <section className="card p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="section-title">
              Rekomendasi Pembagian Alokasi Anggaran
            </h3>
            <InfoHelp
              label="Penjelasan Alokasi Anggaran"
              title="Alokasi Anggaran (Program Linear)"
              text="Pembagian batas maksimal belanja tiap kategori agar target tabunganmu tercapai tanpa mengganggu kebutuhan wajib."
              formula="Maksimalkan tabungan · Wajib ≥ 95% forecast · Fleksibel ≥ 50% forecast"
            />
          </div>
          <p className="text-xs text-slate-500">
            Baseline dari prediksi yang sama dengan halaman Prediksi
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-brand-100">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-mist text-slate-600 border-b border-brand-100">
              <tr>
                <th className="py-3 px-4 font-medium">Kategori Pengeluaran</th>
                <th className="py-3 px-4 font-medium">Sifat Pos</th>
                <th className="py-3 px-4 font-medium text-right">Baseline Prediksi</th>
                <th className="py-3 px-4 font-medium text-right">Alokasi Rekomendasi</th>
                <th className="py-3 px-4 font-medium text-right">Potensi Hemat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100/70">
              {opt.allocations.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    Belum ada data alokasi pengeluaran.
                  </td>
                </tr>
              ) : (
                opt.allocations.map((item) => {
                  return (
                    <tr key={item.category} className="hover:bg-brand-50/60">
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {item.category}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
                          item.isEssential
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}>
                          {item.isEssential ? 'Wajib (Essential)' : 'Fleksibel'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right text-slate-700">
                        {formatMoney(item.baselineExpense)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="font-mono-num tabular-nums font-semibold text-slate-900">
                          {formatMoney(item.optimalAllocation)}
                        </span>
                        <span className="mt-1.5 block h-1.5 w-24 ml-auto rounded-full bg-brand-100 overflow-hidden">
                          <span
                            className="block h-full rounded-full bg-brand-500"
                            style={{ width: `${item.baselineExpense > 0 ? Math.min(100, Math.round((item.optimalAllocation / item.baselineExpense) * 100)) : 0}%` }}
                          />
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right font-bold text-emerald-600">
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

      {budgets.length > 0 && (
        <section className="card p-5 space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="section-title">
                Batas Anggaran Aktif
              </h3>
              <InfoHelp
                label="Penjelasan Batas Anggaran Aktif"
                title="Batas Anggaran Aktif"
                text="Batas belanja bulanan yang kamu pasang sendiri. Bilah di bawahnya menunjukkan sudah terpakai berapa dari batas itu."
                formula="Terpakai / Batas × 100%"
              />
            </div>
            <p className="text-xs text-slate-500">
              Batas pengeluaran bulanan tiap kategori
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {budgets.map((b) => {
              const catLower = b.category.toLowerCase().trim();
              const periodTx =
                b.periodKey && /^\d{4}-\d{2}$/.test(b.periodKey)
                  ? transactions.filter((t) => t.tanggal.startsWith(b.periodKey!))
                  : filteredTransactions;
              const spent =
                catLower === 'keseluruhan' || catLower === 'semua' || catLower === 'total'
                  ? periodTx
                      .filter(
                        (t) =>
                          t.tipe === 'Pengeluaran' &&
                          !isTransferTransaction(t) &&
                          !isSavingsTransaction(t)
                      )
                      .reduce((s, t) => s + (Number(t.keluar) || 0), 0)
                  : catLower === 'tabungan'
                    ? periodTx
                        .filter((t) => isSavingsTransaction(t))
                        .reduce((s, t) => s + Math.max(Number(t.keluar) || 0, Number(t.masuk) || 0), 0)
                    : periodTx
                        .filter(
                          (t) =>
                            t.tipe === 'Pengeluaran' &&
                            !isTransferTransaction(t) &&
                            !isSavingsTransaction(t) &&
                            t.kategori.toLowerCase().trim() === catLower
                        )
                        .reduce((s, t) => s + (Number(t.keluar) || 0), 0);

              const pct = b.monthlyLimit > 0 ? Math.min(100, Math.round((spent / b.monthlyLimit) * 100)) : 0;
              const isOver = b.monthlyLimit > 0 && spent > b.monthlyLimit;

              return (
                <div
                  key={b.id}
                  className="card-kpi card-lift p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 truncate">
                      {b.category}
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteBudgetLimit(b.id)}
                      aria-label={`Hapus batas anggaran ${b.category}`}
                      className="text-slate-400 hover:text-rose-500 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-baseline justify-between text-xs font-mono-num tabular-nums">
                    <span className={isOver ? 'text-rose-600 font-semibold' : 'text-slate-700'}>
                      {formatMoney(spent)}
                    </span>
                    <span className="text-slate-500">
                      / {formatMoney(b.monthlyLimit)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-brand-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isOver ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
