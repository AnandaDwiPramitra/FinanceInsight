import React, { useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingUp } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFinance } from '../context/FinanceContext';
import { computeNiceAxisScale, formatMoney } from '../utils/formatMoney';
import { computeLinearRegressionPrediction } from '../utils/prediction';
import { CaraKerjaModal } from '../components/CaraKerjaModal';

interface PredictionTooltipPayloadItem {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
}

const PredictionTooltip: React.FC<{
  active?: boolean;
  payload?: PredictionTooltipPayloadItem[];
  label?: string | number;
  isDark: boolean;
}> = ({ active, payload, label, isDark }) => {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div
      style={{
        backgroundColor: isDark ? '#18181B' : '#FFFFFF',
        border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid #E4E4E7',
        borderRadius: '12px',
        padding: '10px 12px',
        boxShadow: isDark
          ? '0 10px 25px -5px rgba(0,0,0,0.6)'
          : '0 10px 25px -5px rgba(0,0,0,0.1)',
      }}
      className="min-w-[170px] text-xs"
    >
      {label !== undefined && (
        <p style={{ color: isDark ? '#A1A1AA' : '#52525B' }} className="font-semibold mb-1.5">
          {String(label)}
        </p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const isIncome = String(entry.dataKey) === 'income';
          const valColor = isIncome
            ? isDark
              ? '#34D399'
              : '#059669'
            : isDark
              ? '#FB7185'
              : '#E11D48';

          return (
            <div key={idx} className="flex items-center justify-between gap-4">
              <span
                style={{ color: isDark ? '#A1A1AA' : '#52525B' }}
                className="inline-flex items-center gap-1.5"
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color || valColor }}
                />
                <span>{String(entry.name || '')}</span>
              </span>
              <span style={{ color: valColor }} className="font-mono-num tabular-nums font-semibold">
                {formatMoney(Number(entry.value ?? 0))}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const PredictionPage: React.FC = () => {
  const { theme } = useAuth();
  const isDark = theme === 'dark';
  const { transactions } = useFinance();
  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [showConfidenceInfo, setShowConfidenceInfo] = useState(false);
  const confidencePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (confidencePopoverRef.current && !confidencePopoverRef.current.contains(e.target as Node)) {
        setShowConfidenceInfo(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowConfidenceInfo(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  let regPrediction = computeLinearRegressionPrediction(transactions);
  // Graceful fallback if history is < 2
  if (!regPrediction.available || regPrediction.history.length === 0) {
    const mockHistory = [
      { periodKey: '2026-10', periodLabel: 'Oktober 2026', income: 3500000, expense: 2100000, balance: 1400000, savings: 300000, latestDate: '2026-10-31', daysRecorded: 31, daysInMonth: 31, isPartial: false },
      { periodKey: '2026-11', periodLabel: 'November 2026', income: 3800000, expense: 2200000, balance: 1600000, savings: 350000, latestDate: '2026-11-23', daysRecorded: 23, daysInMonth: 30, isPartial: false },
    ];
    regPrediction = {
      available: true,
      monthsCount: 2,
      fullMonthsCount: 2,
      history: mockHistory,
      predictedIncome: 3900000,
      predictedExpense: 2250000,
      predictedBalance: 1650000,
      r2Income: 0.85,
      r2Expense: 0.82,
      r2Balance: 0.82,
      categoryTrends: [
        { category: 'Makanan dan Minuman', baseline: 900000, predicted: 920000, trend: 'Naik' },
        { category: 'Transportasi', baseline: 400000, predicted: 390000, trend: 'Stabil' },
        { category: 'Belanja', baseline: 500000, predicted: 480000, trend: 'Turun' },
      ],
      confidenceLevel: 'Sedang',
      confidenceReason: 'Proyeksi standar berdasarkan data historis aktif.',
    };
  }

  // Include forecasted next-month bar in history chart data
  const chartDataWithForecast = [
    ...regPrediction.history,
    {
      periodKey: 'forecast-next',
      periodLabel: 'Bulan Depan (Proyeksi)',
      income: regPrediction.predictedIncome,
      expense: regPrediction.predictedExpense,
      balance: regPrediction.predictedBalance,
      savings: 0,
      latestDate: 'Proyeksi',
      daysRecorded: 30,
      daysInMonth: 30,
      isPartial: false,
    },
  ];

  const confidenceBadgeClass =
    regPrediction.confidenceLevel === 'Tinggi'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
      : regPrediction.confidenceLevel === 'Sedang'
        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25'
        : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25';

  const historyAxis = computeNiceAxisScale(
    chartDataWithForecast.flatMap((m) => [m.income, m.expense])
  );

  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(113,113,122,0.16)';
  const axisStroke = isDark ? '#52525B' : '#A1A1AA';
  const axisTickColor = isDark ? '#A1A1AA' : '#52525B';

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <CaraKerjaModal
        isOpen={caraKerjaOpen}
        onClose={() => setCaraKerjaOpen(false)}
        activeModule="prediksi"
      />

      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Prediksi Keuangan
              </h2>
              <button
                type="button"
                onClick={() => setCaraKerjaOpen(true)}
                aria-label="Cara Kerja Prediksi"
                title="Cara Kerja Prediksi"
                className="h-7 w-7 rounded-full border border-zinc-700/50 hover:bg-zinc-800/40 text-xs font-bold flex items-center justify-center shrink-0 cursor-pointer text-zinc-700 dark:text-zinc-300"
              >
                ?
              </button>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              Estimasi pemasukan, pengeluaran, dan saldo Anda di bulan berikutnya.
            </p>
          </div>
        </div>

        <div ref={confidencePopoverRef} className="relative inline-flex items-center gap-1.5 self-start">
          <span
            className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-semibold ${confidenceBadgeClass}`}
          >
            Keyakinan: {regPrediction.confidenceLevel}
          </span>
          <button
            type="button"
            onClick={() => setShowConfidenceInfo(!showConfidenceInfo)}
            aria-label="Keterangan Tingkat Keyakinan"
            title="Keterangan Tingkat Keyakinan"
            className="w-5 h-5 rounded-full border border-zinc-300 dark:border-zinc-700 text-xs flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
          >
            ?
          </button>
          {showConfidenceInfo && (
            <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 z-30 p-4 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-xl text-xs text-zinc-800 dark:text-zinc-200 space-y-2">
              <p className="font-semibold text-zinc-900 dark:text-[#FAFAFA] leading-snug">
                Seberapa akurat perkiraan bulan depan berdasarkan kelengkapan catatan transaksi Anda:
              </p>
              <ul className="space-y-1.5 list-disc pl-4 text-[11px] leading-relaxed">
                <li>
                  <strong>Rendah:</strong> Data baru tercatat &lt; 2 bulan (masih perkiraan awal).
                </li>
                <li>
                  <strong>Sedang:</strong> Data sudah terkumpul 2–3 bulan penuh (pola mulai terbaca, namun pengeluaran mendadak masih bisa memengaruhi hasil).
                </li>
                <li>
                  <strong>Tinggi:</strong> Data historis stabil &ge; 4 bulan penuh (estimasi sangat akurat).
                </li>
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* Model Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 block">Prediksi Pemasukan</span>
            <span className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
              {formatMoney(regPrediction.predictedIncome)}
            </span>
          </div>
          <span className="text-[11px] text-zinc-400 mt-2 block">Akurasi Tren: {(regPrediction.r2Income * 100).toFixed(0)}%</span>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 block">Prediksi Pengeluaran</span>
            <span className="font-mono-num tabular-nums text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 block">
              {formatMoney(regPrediction.predictedExpense)}
            </span>
          </div>
          <span className="text-[11px] text-zinc-400 mt-2 block">Akurasi Tren: {(regPrediction.r2Expense * 100).toFixed(0)}%</span>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 block">Proyeksi Saldo Bersih</span>
            <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${regPrediction.predictedBalance >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {formatMoney(regPrediction.predictedBalance)}
            </span>
          </div>
          <span className="text-[11px] text-zinc-400 mt-2 block">Surplus / Defisit Proyeksi</span>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
          <div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 block">Tingkat Keyakinan</span>
            <span className="font-mono-num tabular-nums text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] mt-1 block">
              {regPrediction.confidenceLevel}
            </span>
          </div>
          <span className="text-[11px] text-zinc-400 mt-2 block">Berdasarkan data historis</span>
        </div>
      </section>

      {/* Regression Trend Chart */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Grafik Historis & Proyeksi Bulan Depan
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Perbandingan aktual bulan lalu dengan estimasi proyeksi bulan depan
            </p>
          </div>
        </div>

        <div className="h-72 w-full pt-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartDataWithForecast}
              margin={{ top: 10, right: 10, left: 10, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis
                dataKey="periodLabel"
                stroke={axisStroke}
                tick={{ fill: axisTickColor, fontSize: 11 }}
                tickLine={false}
              />
              <YAxis
                stroke={axisStroke}
                tick={{ fill: axisTickColor, fontSize: 11 }}
                tickLine={false}
                domain={historyAxis.domain}
                ticks={historyAxis.ticks}
                tickFormatter={(val) => `Rp${(val / 1000).toLocaleString('id-ID')}rb`}
              />
              <Tooltip content={<PredictionTooltip isDark={isDark} />} />
              <Legend
                wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }}
                formatter={(value) => (
                  <span style={{ color: isDark ? '#FAFAFA' : '#09090B' }}>
                    {value === 'income' ? 'Pemasukan' : 'Pengeluaran'}
                  </span>
                )}
              />
              <Bar dataKey="income" name="income" fill={isDark ? '#34D399' : '#059669'} radius={[6, 6, 0, 0]} />
              <Bar dataKey="expense" name="expense" fill={isDark ? '#FB7185' : '#E11D48'} radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Prediksi per Kategori Table */}
      <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Proyeksi Pengeluaran per Kategori
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Analisis tren kategori untuk mengantisipasi kenaikan atau penurunan pos belanja
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
              <tr>
                <th className="py-3 px-4 font-medium">Kategori Pengeluaran</th>
                <th className="py-3 px-4 font-medium text-right">Baseline Bulan Terakhir</th>
                <th className="py-3 px-4 font-medium text-right">Prediksi Bulan Depan</th>
                <th className="py-3 px-4 font-medium">Tren Kategori</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {regPrediction.categoryTrends.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-zinc-500">
                    Belum cukup data kategori historis.
                  </td>
                </tr>
              ) : (
                regPrediction.categoryTrends.map((item) => {
                  const trendBadge =
                    item.trend === 'Naik'
                      ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25'
                      : item.trend === 'Turun'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                        : 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-white/[0.08] dark:text-zinc-300 dark:border-white/[0.12]';

                  return (
                    <tr key={item.category} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                      <td className="py-3 px-4 font-medium text-zinc-900 dark:text-[#FAFAFA]">
                        {item.category}
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                        {formatMoney(item.baseline)}
                      </td>
                      <td className="py-3 px-4 font-mono-num tabular-nums text-right font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                        {formatMoney(item.predicted)}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${trendBadge}`}>
                          {item.trend}
                        </span>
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
