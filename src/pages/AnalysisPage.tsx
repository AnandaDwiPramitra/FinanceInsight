import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Filter,
  Info,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { formatMoney, getMonthLabel } from '../utils/formatMoney';
import { CaraKerjaModal } from '../components/CaraKerjaModal';
import { InfoHelp } from '../components/InfoHelp';

export const AnalysisPage: React.FC = () => {
  const {
    selectedPeriod,
    setSelectedPeriod,
    availablePeriods,
    kpi,
    liquidBalance,
    seaBankBalance,
    categoryExpenseData,
    paymentMethodData,
    insights,
    periodComparison,
    optimization,
    prediction,
    healthScore,
  } = useFinance();

  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [activeHelp, setActiveHelp] = useState<
    'descriptive' | 'diagnostic' | 'predictive' | 'prescriptive' | null
  >(null);
  const cardsContainerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (cardsContainerRef.current && !cardsContainerRef.current.contains(e.target as Node)) {
        setActiveHelp(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveHelp(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const topCat = categoryExpenseData[0];
  const topMethod = paymentMethodData[0];

  // liquidBalance dari context = tunai + digital, dan digital SUDAH berisi
  // SeaBank. Jadi sisa kas likuid (di luar tabungan) = liquidBalance −
  // seaBankBalance, dan total aset = liquidBalance itu sendiri. Menambah
  // seaBankBalance lagi akan menghitung tabungan dua kali (dulu tampil
  // Rp8.904.010, seharusnya Rp5.002.005).
  const liquidExSavings = Math.max(0, liquidBalance - seaBankBalance);

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <CaraKerjaModal
        isOpen={caraKerjaOpen}
        onClose={() => setCaraKerjaOpen(false)}
        activeModule="analisis"
      />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="page-title">
              Business Intelligence Overview
            </h2>
            <button
              type="button"
              onClick={() => setCaraKerjaOpen(true)}
              aria-label="Cara Kerja Analisis BI"
              title="Cara Kerja Analisis BI"
              className="h-7 w-7 rounded-full border border-brand-200 hover:bg-brand-100/60 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-slate-700"
            >
              ?
            </button>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-slate-500">
            Ringkasan kondisi keuangan, penyebab pengeluaran, estimasi bulan depan, dan saran langkah berikutnya.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-white px-3 min-h-[42px]">
            <Filter className="h-4 w-4 text-slate-500" />
            <select
              aria-label="Filter periode analisis"
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="bg-transparent text-sm font-medium text-slate-900 focus:outline-none py-1.5"
            >
              {availablePeriods.map((p) => (
                <option key={p.value} value={p.value} className="bg-white">
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Executive Overview — angka utama di atas */}
      <section aria-label="Ringkasan Eksekutif" className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="card col-span-2 lg:col-span-1 p-5 card-lift">
            <span className="text-xs font-medium text-slate-500">Arus Kas Bersih (Selisih)</span>
            <p className={`font-mono-num tabular-nums mt-1 text-[26px] leading-tight font-bold ${kpi.balance >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
              {formatMoney(kpi.balance)}
            </p>
            <span className="mt-1 block text-xs text-slate-500">
              {kpi.balance >= 0 ? 'Surplus anggaran positif' : 'Defisit anggaran'}
            </span>
          </div>
          <div className="card-kpi p-4 card-lift">
            <span className="text-xs font-medium text-slate-500">Total Pemasukan</span>
            <p className="font-mono-num tabular-nums mt-1 text-xl font-bold text-emerald-600">
              {formatMoney(kpi.totalIncome)}
            </p>
            <span className="mt-1 block text-xs text-slate-500">
              {kpi.transactionCount} transaksi tercatat
            </span>
          </div>
          <div className="card-kpi p-4 card-lift">
            <span className="text-xs font-medium text-slate-500">Total Pengeluaran</span>
            <p className="font-mono-num tabular-nums mt-1 text-xl font-bold text-rose-600">
              {formatMoney(kpi.totalExpense)}
            </p>
            <span className="mt-1 block text-xs text-slate-500">
              Kebutuhan {kpi.needsPercentage}% · Keinginan {kpi.wantsPercentage}%
            </span>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="card-kpi p-4 card-lift">
            <span className="text-xs font-medium text-slate-500">Pos Belanja Terbesar</span>
            {topCat ? (
              <>
                <p className="mt-1 text-base font-bold text-slate-900 truncate">{topCat.kategori}</p>
                <p className="font-mono-num tabular-nums text-lg font-bold text-slate-900">
                  {formatMoney(topCat.total)}
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm font-semibold text-slate-700">Belum ada pengeluaran tercatat.</p>
            )}
          </div>
          <div className="card-kpi p-4 card-lift">
            <span className="text-xs font-medium text-slate-500">Financial Health Score</span>
            <p className="mt-1 text-base font-bold text-slate-900">
              <span className="font-mono-num tabular-nums text-lg">{healthScore.score}</span>
              <span className="text-slate-400">/100</span>
              {' · '}
              {healthScore.label}
            </p>
            <div className="mt-2 h-2 w-full rounded-full bg-brand-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand-600 to-brand-500 transition-all"
                style={{ width: `${healthScore.score}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 4 Pillars of Business Intelligence */}
      <section ref={cardsContainerRef} className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="card-insight card-lift p-5 space-y-2.5 relative lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-slate-500" />
              <h3 className="card-title">
                1. Descriptive Analytics
              </h3>
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setActiveHelp(activeHelp === 'descriptive' ? null : 'descriptive')
                }
                aria-label="Penjelasan Descriptive Analytics"
                title="Penjelasan Descriptive Analytics"
                className="w-5 h-5 rounded-full border border-brand-200 text-[11px] font-bold flex items-center justify-center hover:bg-brand-50 text-slate-600 cursor-pointer"
              >
                ?
              </button>
              {activeHelp === 'descriptive' && (
                <div className="absolute right-0 top-full mt-2 w-64 sm:w-72 z-30 p-3 rounded-xl border border-brand-100 bg-white shadow-xl text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900 block mb-0.5">
                    Descriptive Analytics
                  </strong>
                  Ringkasan total uang masuk, keluar, dan pos belanja terbesar dari transaksi pada periode terpilih.
                  <span className="block mt-2 rounded-lg bg-mist border border-brand-100/70 px-2.5 py-2 font-mono-num tabular-nums text-[11px] text-slate-800">
                    Arus Kas Bersih = Pemasukan − Pengeluaran
                  </span>
                </div>
              )}
            </div>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            Tercatat <strong className="font-mono-num tabular-nums text-slate-900">{kpi.transactionCount}</strong> transaksi dengan pemasukan{' '}
            <strong className="font-mono-num tabular-nums text-emerald-600">{formatMoney(kpi.totalIncome)}</strong>, pengeluaran{' '}
            <strong className="font-mono-num tabular-nums text-rose-600">{formatMoney(kpi.totalExpense)}</strong>, sisa kas likuid{' '}
            <strong className="font-mono-num tabular-nums text-brand-600">{formatMoney(liquidExSavings)}</strong>, dan akumulasi dana tabungan{' '}
            <strong className="font-mono-num tabular-nums text-amber-600">{formatMoney(seaBankBalance)}</strong>.
          </p>
        </div>

        <div className="card-insight card-lift p-5 space-y-2.5 relative lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 text-brand-500" />
              <h3 className="card-title">
                2. Diagnostic Analytics
              </h3>
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setActiveHelp(activeHelp === 'diagnostic' ? null : 'diagnostic')
                }
                aria-label="Penjelasan Diagnostic Analytics"
                title="Penjelasan Diagnostic Analytics"
                className="w-5 h-5 rounded-full border border-brand-200 text-[11px] font-bold flex items-center justify-center hover:bg-brand-50 text-slate-600 cursor-pointer"
              >
                ?
              </button>
              {activeHelp === 'diagnostic' && (
                <div className="absolute right-0 top-full mt-2 w-64 sm:w-72 z-30 p-3 rounded-xl border border-brand-100 bg-white shadow-xl text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900 block mb-0.5">
                    Diagnostic Analytics
                  </strong>
                  Ringkasan total uang masuk, keluar, dan pos belanja terbesar dari transaksi pada periode terpilih.
                  <span className="block mt-2 rounded-lg bg-mist border border-brand-100/70 px-2.5 py-2 font-mono-num tabular-nums text-[11px] text-slate-800">
                    Kebutuhan % vs Keinginan % dari total pengeluaran konsumsi
                  </span>
                </div>
              )}
            </div>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            {topCat
              ? `Pos pengeluaran terbesar adalah ${topCat.kategori} (${formatMoney(topCat.total)}). `
              : 'Belum ada pengeluaran tercatat. '}
            Proporsi{' '}
            <strong className="text-teal-600">Kebutuhan {kpi.needsPercentage}%</strong> vs{' '}
            <strong className="text-amber-600">Keinginan {kpi.wantsPercentage}%</strong>
            {topMethod ? `, didominasi metode ${topMethod.name}.` : '.'}
          </p>
        </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="card card-lift p-5 space-y-2.5 relative lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-slate-500" />
              <h3 className="card-title">
                3. Predictive Analytics
              </h3>
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setActiveHelp(activeHelp === 'predictive' ? null : 'predictive')
                }
                aria-label="Penjelasan Predictive Analytics"
                title="Penjelasan Predictive Analytics"
                className="w-5 h-5 rounded-full border border-brand-200 text-[11px] font-bold flex items-center justify-center hover:bg-brand-50 text-slate-600 cursor-pointer"
              >
                ?
              </button>
              {activeHelp === 'predictive' && (
                <div className="absolute right-0 top-full mt-2 w-64 sm:w-72 z-30 p-3 rounded-xl border border-brand-100 bg-white shadow-xl text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900 block mb-0.5">
                    Predictive Analytics
                  </strong>
                  Perkiraan pemasukan dan pengeluaran bulan depan berdasarkan pola transaksi sebelumnya.
                  <span className="block mt-2 rounded-lg bg-mist border border-brand-100/70 px-2.5 py-2 font-mono-num tabular-nums text-[11px] text-slate-800">
                    Pemasukan = Rutin + Regresi Non-Rutin · Pengeluaran = Σ Regresi per Kategori
                  </span>
                </div>
              )}
            </div>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            {prediction.available
              ? `Proyeksi bulan berikutnya: Pemasukan ${formatMoney(prediction.predictedIncome)}, Pengeluaran ${formatMoney(prediction.predictedExpense)}.`
              : 'Prediksi membutuhkan minimal 1 bulan data transaksi.'}
          </p>
        </div>

        <div className="card card-lift p-5 space-y-2.5 relative lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-slate-500" />
              <h3 className="card-title">
                4. Prescriptive Analytics
              </h3>
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setActiveHelp(activeHelp === 'prescriptive' ? null : 'prescriptive')
                }
                aria-label="Penjelasan Prescriptive Analytics"
                title="Penjelasan Prescriptive Analytics"
                className="w-5 h-5 rounded-full border border-brand-200 text-[11px] font-bold flex items-center justify-center hover:bg-brand-50 text-slate-600 cursor-pointer"
              >
                ?
              </button>
              {activeHelp === 'prescriptive' && (
                <div className="absolute right-0 top-full mt-2 w-64 sm:w-72 z-30 p-3 rounded-xl border border-brand-100 bg-white shadow-xl text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900 block mb-0.5">
                    Prescriptive Analytics
                  </strong>
                  Saran batas belanja aman berdasarkan hasil analisis dan prediksi.
                  <span className="block mt-2 rounded-lg bg-mist border border-brand-100/70 px-2.5 py-2 font-mono-num tabular-nums text-[11px] text-slate-800">
                    Batas Aman Harian = (Sisa Anggaran − Pos Wajib) ÷ Sisa Hari
                  </span>
                </div>
              )}
            </div>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            {optimization.isOverLimit
              ? `Pengeluaran melewati batas rekomendasi sebesar ${formatMoney(optimization.overLimitAmount)}.`
              : `Sisa batas belanja aman ${formatMoney(optimization.remainingSpendingLimit)} (${optimization.remainingDays} hari tersisa).`}
          </p>
        </div>
        </div>
      </section>

      {/* Comprehensive Executive Report Section */}
      <section className="card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h3 className="section-title">
              Laporan Eksekutif & Ringkasan Kinerja ({getMonthLabel(selectedPeriod)})
            </h3>
            <p className="text-xs text-slate-500">
              Ringkasan kinerja periode ini
            </p>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-brand-100">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-mist text-slate-600 border-b border-brand-100">
              <tr>
                <th className="py-3 px-4 font-medium">Metrik Laporan</th>
                <th className="py-3 px-4 font-medium">Nilai Aktual</th>
                <th className="py-3 px-4 font-medium">Catatan / Benchmark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100/70">
              <tr>
                <td className="py-3 px-4 font-medium text-slate-900">Total Pemasukan</td>
                <td className="py-3 px-4 font-mono-num tabular-nums font-semibold text-emerald-600">{formatMoney(kpi.totalIncome)}</td>
                <td className="py-3 px-4 text-slate-500">Arus kas masuk bruto periode {getMonthLabel(selectedPeriod)}</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-slate-900">Total Pengeluaran</td>
                <td className="py-3 px-4 font-mono-num tabular-nums font-semibold text-rose-600">{formatMoney(kpi.totalExpense)}</td>
                <td className="py-3 px-4 text-slate-500">Pengeluaran (Kebutuhan {kpi.needsPercentage}% | Keinginan {kpi.wantsPercentage}%)</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-slate-900">Arus Kas Bersih (Net Cashflow)</td>
                <td className={`py-3 px-4 font-mono-num tabular-nums font-bold ${kpi.balance >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {formatMoney(kpi.balance)}
                </td>
                <td className="py-3 px-4 text-slate-500">{kpi.balance >= 0 ? 'Surplus anggaran positif' : 'Defisit anggaran'}</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-slate-900">
                  <span className="inline-flex items-center gap-2">
                    Financial Health Score
                    <InfoHelp
                      label="Penjelasan Financial Health Score"
                      title="Financial Health Score"
                      text="Nilai kesehatan keuanganmu (0–100) berdasarkan sisa kas, kontrol belanja, dan pencapaian tabungan."
                      formula="Sub-skor: Sisa Saldo · Kontrol Pengeluaran · Kebutuhan vs Keinginan · Target Tabungan"
                    />
                  </span>
                </td>
                <td className="py-3 px-4 font-mono-num tabular-nums font-bold text-slate-900">
                  {healthScore.score}/100 ({healthScore.label})
                </td>
                <td className="py-3 px-4 text-slate-500">Skor komposit likuiditas, kontrol, dan tabungan</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-medium text-slate-900">Total Aset Kas & Tabungan</td>
                <td className="py-3 px-4 font-mono-num tabular-nums font-semibold text-brand-600">
                  {formatMoney(liquidBalance)}
                </td>
                <td className="py-3 px-4 text-slate-500">Akumulasi kas tunai, digital & dana tabungan</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Perbandingan Antar Periode & Insight Dinamis — ukuran berbeda */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Period Over Period Comparison */}
      <section className="card p-5 space-y-3 lg:col-span-5">
        <h3 className="section-title">
          Perbandingan Antar Periode
        </h3>
        {periodComparison.hasPrevious ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-4 text-sm">
            <div className="rounded-xl border border-brand-100 bg-mist p-4">
              <p className="text-xs text-slate-500">
                Perubahan Pengeluaran ({periodComparison.previousLabel} ke {periodComparison.currentLabel})
              </p>
              <p
                className={`font-mono-num tabular-nums text-lg font-bold mt-1 ${
                  periodComparison.expenseChangePct === null || periodComparison.expenseChangePct === 0
                    ? 'text-slate-900'
                    : periodComparison.expenseChangePct > 0
                      ? 'text-rose-600'
                      : 'text-emerald-600'
                }`}
              >
                {periodComparison.expenseChangePct !== null
                  ? periodComparison.expenseChangePct > 0
                    ? `Naik ${periodComparison.expenseChangePct}%`
                    : periodComparison.expenseChangePct < 0
                      ? `Turun ${Math.abs(periodComparison.expenseChangePct)}%`
                      : 'Tetap 0%'
                  : 'Tidak dapat dibandingkan'}
              </p>
            </div>
            <div className="rounded-xl border border-brand-100 bg-mist p-4">
              <p className="text-xs text-slate-500">
                Perubahan Pemasukan ({periodComparison.previousLabel} ke {periodComparison.currentLabel})
              </p>
              <p
                className={`font-mono-num tabular-nums text-lg font-bold mt-1 ${
                  periodComparison.incomeChangePct === null || periodComparison.incomeChangePct === 0
                    ? 'text-slate-900'
                    : periodComparison.incomeChangePct > 0
                      ? 'text-emerald-600'
                      : 'text-rose-600'
                }`}
              >
                {periodComparison.incomeChangePct !== null
                  ? periodComparison.incomeChangePct > 0
                    ? `Naik ${periodComparison.incomeChangePct}%`
                    : periodComparison.incomeChangePct < 0
                      ? `Turun ${Math.abs(periodComparison.incomeChangePct)}%`
                      : 'Tetap 0%'
                  : 'Tidak dapat dibandingkan'}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            Periode pembanding sebelumnya belum memiliki data transaksi yang cukup.
          </p>
        )}
      </section>

      {/* Concise Insight Dinamis Cards (Max 15 words) */}
      <section className="card p-5 space-y-4 lg:col-span-7">
        <h3 className="section-title">
          Insight Dinamis (Ringkas & Faktual)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {insights.map((ins) => {
            const Icon =
              ins.type === 'success'
                ? CheckCircle2
                : ins.type === 'warning' || ins.type === 'danger'
                  ? AlertTriangle
                  : Info;

            const badgeColor =
              ins.type === 'success'
                ? 'text-emerald-600 bg-emerald-500/10 border-emerald-500/20'
                : ins.type === 'warning' || ins.type === 'danger'
                  ? 'text-rose-600 bg-rose-500/10 border-rose-500/20'
                  : 'text-brand-600 bg-brand-500/10 border-brand-500/20';

            // Ensure concise message (max 15 words)
            const shortMsg = ins.message.split(' ').slice(0, 15).join(' ') + (ins.message.split(' ').length > 15 ? '...' : '');

            return (
              <div
                key={ins.id}
                className="rounded-xl border border-brand-100 bg-mist card-lift p-4 flex items-start gap-3"
              >
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${badgeColor}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="space-y-1 min-w-0">
                  <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                    {ins.category}
                  </span>
                  <h4 className="font-display text-sm font-bold text-slate-900 truncate">
                    {ins.title}
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {shortMsg}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      </div>
    </div>
  );
};
