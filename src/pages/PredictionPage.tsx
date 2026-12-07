import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Clock3 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useFinance } from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { computeNiceAxisScale, formatDateShort, formatMoney } from '../utils/formatMoney';
import { CaraKerjaModal } from '../components/CaraKerjaModal';
import { InfoHelp } from '../components/InfoHelp';
import { RecurringIncomeSchedule, toIsoDate } from '../utils/forecast';

interface PredictionTooltipPayloadItem {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
}

const SERIES_META: Record<string, { label: string; color: string }> = {
  income: { label: 'Pemasukan', color: '#059669' },
  expense: { label: 'Pengeluaran', color: '#E11D48' },
  incomeReal: { label: 'Pemasukan (Real)', color: '#059669' },
  incomeAi: { label: 'Pemasukan (AI)', color: '#0284C7' },
  expenseReal: { label: 'Pengeluaran (Real)', color: '#E11D48' },
  expenseAi: { label: 'Pengeluaran (AI)', color: '#D97706' },
  incomeActual: { label: 'Pemasukan Aktual', color: '#059669' },
  expenseActual: { label: 'Pengeluaran Aktual', color: '#E11D48' },
};

const PredictionTooltip: React.FC<{
  active?: boolean;
  payload?: PredictionTooltipPayloadItem[];
  label?: string | number;
  isDark: boolean;
}> = ({ active, payload, label, isDark }) => {
  if (!active || !payload || payload.length === 0) return null;
  const visible = payload.filter((e) => e.value !== null && e.value !== undefined);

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
        {visible.map((entry, idx) => {
          const meta = SERIES_META[String(entry.dataKey)] || {
            label: String(entry.name || ''),
            color: String(entry.color || '#52525B'),
          };
          const isIncome = String(entry.dataKey).toLowerCase().includes('income');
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
                  style={{ backgroundColor: meta.color }}
                />
                <span>{meta.label}</span>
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

type ForecastTab = 'eom' | 'next';

export const PredictionPage: React.FC = () => {
  const { theme } = useAuth();
  const isDark = theme === 'dark';
  const { sharedForecast, addTransaction } = useFinance();
  const { showToast } = useToast();
  const [caraKerjaOpen, setCaraKerjaOpen] = useState(false);
  const [tab, setTab] = useState<ForecastTab>('eom');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const f = sharedForecast;
  const eom = f.endOfMonth;
  const rva = f.realVsAi;
  const last = rva.lastMonth;

  const handleConfirmRoutine = (s: RecurringIncomeSchedule) => {
    setConfirmingId(s.id);
    try {
      const today = toIsoDate(new Date());
      const created = addTransaction({
        tanggal: today,
        tipe: 'Pemasukan',
        kategori: s.category,
        keterangan: s.label,
        jenisPengeluaran: 'Pemasukan',
        akun: s.account,
        metode: s.method,
        masuk: s.typicalAmount,
        keluar: 0,
        bulan: today.slice(0, 7),
      });
      if (created) {
        showToast({
          type: 'success',
          title: `${s.label} tercatat: ${formatMoney(s.typicalAmount)}`,
        });
      }
    } finally {
      setConfirmingId(null);
    }
  };

  // --- Grafik historis + proyeksi bulan depan ---
  // Bulan berjalan (parsial) TIDAK ditampilkan mentah: diganti proyeksi
  // akhir bulan (Real) dengan arsiran, supaya adil dibanding bulan penuh.
  // Batang Januari menampilkan 4 batang: Real vs AI untuk pemasukan
  // dan pengeluaran.
  interface HistoryChartRow {
    periodKey: string;
    periodLabel: string;
    income: number | null;
    expense: number | null;
    incomeReal: number | null;
    incomeAi: number | null;
    expenseReal: number | null;
    expenseAi: number | null;
    isProjection: boolean;
  }
  const historyChartData: HistoryChartRow[] = f.history.map((m) => {
    const isCurrentPartial = m.periodKey === f.currentPeriod && m.isPartial;
    return {
      periodKey: m.periodKey,
      periodLabel: isCurrentPartial ? `${m.periodLabel} (Proyeksi)` : m.periodLabel,
      income: isCurrentPartial ? eom.incomeTotal : m.income,
      expense: isCurrentPartial ? eom.expenseTotal : m.expense,
      incomeReal: null,
      incomeAi: null,
      expenseReal: null,
      expenseAi: null,
      isProjection: isCurrentPartial,
    };
  });
  const chartDataWithForecast: HistoryChartRow[] = f.available
    ? [
        ...historyChartData,
        {
          periodKey: 'forecast-next',
          periodLabel: `${f.nextPeriodLabel} (Proyeksi)`,
          income: null,
          expense: null,
          incomeReal: rva.nextReal.income,
          incomeAi: rva.nextAi.income,
          expenseReal: rva.nextReal.expense,
          expenseAi: rva.nextAi.expense,
          isProjection: true,
        },
      ]
    : historyChartData;

  const confidenceBadgeClass =
    f.confidenceLevel === 'Tinggi'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
      : f.confidenceLevel === 'Sedang'
        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25'
        : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25';

  const historyAxis = computeNiceAxisScale(
    chartDataWithForecast.flatMap((m) => [
      m.income ?? 0,
      m.expense ?? 0,
      m.incomeReal ?? 0,
      m.incomeAi ?? 0,
      m.expenseReal ?? 0,
      m.expenseAi ?? 0,
    ])
  );

  const dailyAxis = computeNiceAxisScale(
    f.dailyProjection.flatMap((p) => [
      p.incomeActual ?? 0,
      p.expenseActual ?? 0,
      p.incomeReal ?? 0,
      p.expenseReal ?? 0,
      p.incomeAi ?? 0,
      p.expenseAi ?? 0,
    ])
  );

  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(113,113,122,0.16)';
  const axisStroke = isDark ? '#52525B' : '#A1A1AA';
  const axisTickColor = isDark ? '#A1A1AA' : '#52525B';
  const incomeColor = isDark ? '#34D399' : '#059669';
  const expenseColor = isDark ? '#FB7185' : '#E11D48';
  const incomeAiColor = isDark ? '#38BDF8' : '#0284C7';
  const expenseAiColor = isDark ? '#FBBF24' : '#D97706';

  // Persentase selisih vs bulan lalu (MoM). null kalau tidak ada pembanding.
  const momPct = (value: number, lastValue: number | null | undefined): number | null => {
    if (lastValue === null || lastValue === undefined || lastValue === 0) return null;
    return ((value - lastValue) / lastValue) * 100;
  };
  const momText = (pct: number | null): string =>
    pct === null ? '' : ` (${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%)`;
  const momClass = (pct: number | null, goodWhenDown: boolean): string => {
    if (pct === null) return 'text-zinc-400';
    const good = goodWhenDown ? pct <= 0 : pct >= 0;
    return good
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-rose-600 dark:text-rose-400';
  };

  const statusBadge = (s: RecurringIncomeSchedule) => {
    if (s.status === 'received') {
      return {
        label: 'Sudah Masuk',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25',
      };
    }
    if (s.status === 'overdue') {
      return {
        label: 'Belum Tercatat (Lewat Jadwal)',
        cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25',
      };
    }
    return {
      label: `Menunggu Jadwal (${formatDateShort(s.nextExpectedDate)})`,
      cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
    };
  };

  const spikeDates = f.dailyProjection.filter((p) => p.routineSpike);
  const spikeLabel = spikeDates
    .map((p) => formatDateShort(`${f.currentPeriod}-${String(p.day).padStart(2, '0')}`))
    .join(' · ');
  const eomTotals = {
    realized: f.eomCategories.reduce((s, r) => s + r.realized, 0),
    additional: f.eomCategories.reduce((s, r) => s + r.additionalReal, 0),
    totalReal: f.eomCategories.reduce((s, r) => s + r.totalReal, 0),
    totalAi: f.eomCategories.reduce((s, r) => s + r.totalAi, 0),
  };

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
              Bandingkan Prediksi Real (fakta berjalan) dengan Prediksi AI (model regresi).
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center self-start rounded-lg border px-3 py-1.5 text-xs font-semibold ${confidenceBadgeClass}`}
        >
          Keyakinan: {f.confidenceLevel}
        </span>
      </div>

      {!f.available && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-500/25 dark:bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
          <p className="font-semibold">Prediksi belum tersedia.</p>
          <p className="mt-1">{f.confidenceReason} Catat transaksi minimal 1 bulan penuh dulu — tidak ada angka contoh di halaman ini.</p>
        </div>
      )}

      {/* Dua metode prediksi, berdampingan */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.08] p-4 space-y-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
              PREDIKSI REAL
            </span>
            <InfoHelp
              label="Penjelasan Prediksi Real"
              title="Prediksi Real (Run-Rate & Jadwal)"
              plain="Dihitung dari fakta yang sudah terjadi: uang yang sudah tercatat, ditambah kecepatan belanja harian dikali sisa hari, ditambah jadwal pemasukan rutin yang sudah terkunci tanggalnya. Tidak menebak tren — hanya melanjutkan apa yang sudah berjalan."
              formula="Tercatat + (Rata-rata Harian × Sisa Hari) + Jadwal Rutin"
            />
          </div>
          <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
            Fakta berjalan: realisasi + run-rate harian + jadwal rutin terkunci.
          </p>
          <p className="font-mono-num tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
            Akhir bulan: {formatMoney(rva.eomReal.income)} masuk · {formatMoney(rva.eomReal.expense)} keluar
          </p>
        </div>
        <div className="rounded-2xl border border-sky-500/25 bg-sky-500/[0.06] dark:bg-sky-500/[0.08] p-4 space-y-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-400">
              PREDIKSI AI
            </span>
            <InfoHelp
              label="Penjelasan Prediksi AI"
              title="Prediksi AI (Regresi Linear & Tren)"
              plain="Dihitung dari pola bulan-bulan lalu: Regresi Linear atas total bulanan untuk pemasukan non-rutin, dan regresi tiap kategori untuk pengeluaran. Lonjakan ekstrem satu bulan dibatasi supaya tidak membiaskan model. Cocok untuk melihat arah tren, bukan angka pasti."
              formula="Regresi Linear (y = a + bx) atas histori multi-bulan"
            />
          </div>
          <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
            Pola historis: regresi linear atas total bulanan + tren tiap kategori.
          </p>
          <p className="font-mono-num tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
            Akhir bulan: {formatMoney(rva.eomAi.income)} masuk · {formatMoney(rva.eomAi.expense)} keluar
          </p>
        </div>
      </section>

      {/* Tab horizon waktu */}
      <div className="inline-flex rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-100/70 dark:bg-white/[0.04] p-1 gap-1">
        <button
          type="button"
          onClick={() => setTab('eom')}
          className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            tab === 'eom'
              ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-[#FAFAFA] shadow-xs'
              : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
          }`}
        >
          Akhir Bulan Ini
        </button>
        <button
          type="button"
          onClick={() => setTab('next')}
          className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            tab === 'next'
              ? 'bg-white dark:bg-[#18181B] text-zinc-900 dark:text-[#FAFAFA] shadow-xs'
              : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
          }`}
        >
          Bulan Depan ({f.nextPeriodLabel})
        </button>
      </div>

      {tab === 'eom' ? (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Prediksi Pemasukan
                  <InfoHelp
                    label="Penjelasan Prediksi Pemasukan Akhir Bulan"
                    title="Prediksi Pemasukan Akhir Bulan"
                    plain="Angka utama adalah Prediksi Real: yang sudah tercatat, ditambah pemasukan rutin yang jadwalnya belum cair, ditambah perkiraan pemasukan non-rutin sisa hari. Angka AI di bawahnya adalah pembanding dari model regresi."
                    formula="Real: Tercatat + Rutin Belum Cair + (Rata-rata Non-Rutin Harian × Sisa Hari)"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
                  {formatMoney(rva.eomReal.income)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                AI: {formatMoney(rva.eomAi.income)} · Tercatat {formatMoney(eom.incomeRecorded)}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Prediksi Pengeluaran
                  <InfoHelp
                    label="Penjelasan Prediksi Pengeluaran Akhir Bulan"
                    title="Prediksi Pengeluaran Akhir Bulan"
                    plain="Angka utama adalah Prediksi Real: yang sudah keluar, ditambah rata-rata belanja harian dikali sisa hari. Angka AI di bawahnya adalah pembanding dari regresi total bulanan."
                    formula="Real: Tercatat + (Rata-rata Harian × Sisa Hari)"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 block">
                  {formatMoney(rva.eomReal.expense)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                AI: {formatMoney(rva.eomAi.expense)} · {formatMoney(eom.expenseDailyAverage)}/hari
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Proyeksi Saldo
                  <InfoHelp
                    label="Penjelasan Proyeksi Saldo Akhir Bulan"
                    title="Proyeksi Saldo Akhir Bulan"
                    plain="Selisih pemasukan dan pengeluaran akhir bulan ini menurut Prediksi Real. Angka AI di bawahnya adalah selisih menurut model regresi."
                    formula="Real: Pemasukan Akhir Bulan − Pengeluaran Akhir Bulan"
                  />
                </span>
                <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${rva.eomReal.balance >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatMoney(rva.eomReal.balance)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                AI: {formatMoney(rva.eomAi.balance)} · {rva.eomReal.balance >= 0 ? 'Aman' : 'Defisit'}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Sisa Hari
                  <InfoHelp
                    label="Penjelasan Sisa Hari"
                    title="Sisa Hari Bulan Ini"
                    plain="Jumlah hari tersisa sampai akhir bulan berjalan, dipakai untuk memproyeksikan sisa pemasukan dan pengeluaran."
                    formula="Hari dalam Bulan − Tanggal Hari Ini"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] mt-1 block">
                  {eom.remainingDays} hari
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                Hari ke-{eom.elapsedDays} dari {eom.daysInMonth}
              </span>
            </div>
          </section>

          {/* Grafik proyeksi harian bulan berjalan */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Proyeksi Harian Bulan Ini
              </h3>
              <InfoHelp
                label="Penjelasan Grafik Proyeksi Harian"
                title="Proyeksi Harian Bulan Ini"
                plain="Garis solid adalah uang yang benar-benar sudah masuk/keluar dari tanggal 1 sampai hari ini. Garis putus-putus adalah proyeksi besok sampai akhir bulan: hijau/merah untuk Prediksi Real (run-rate), biru/oranye untuk Prediksi AI (regresi). Titik kuning menandai tanggal cair pemasukan rutin yang diharapkan."
                formula="Real: tercatat + run-rate harian + jadwal rutin · AI: interpolasi menuju total regresi"
              />
            </div>

            <div className="h-80 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={f.dailyProjection}
                  margin={{ top: 10, right: 10, left: 10, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="day"
                    stroke={axisStroke}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    tickLine={false}
                    interval={2}
                    tickFormatter={(d) => `${d}`}
                  />
                  <YAxis
                    stroke={axisStroke}
                    tick={{ fill: axisTickColor, fontSize: 11 }}
                    tickLine={false}
                    domain={dailyAxis.domain}
                    ticks={dailyAxis.ticks}
                    tickFormatter={(val) => `Rp${(val / 1000).toLocaleString('id-ID')}rb`}
                  />
                  <Tooltip content={<PredictionTooltip isDark={isDark} />} />
                  <Line
                    type="monotone"
                    dataKey="incomeActual"
                    name="incomeActual"
                    stroke={incomeColor}
                    strokeWidth={2}
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="expenseActual"
                    name="expenseActual"
                    stroke={expenseColor}
                    strokeWidth={2}
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="incomeReal"
                    name="incomeReal"
                    stroke={incomeColor}
                    strokeWidth={2}
                    strokeDasharray="6 3"
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="expenseReal"
                    name="expenseReal"
                    stroke={expenseColor}
                    strokeWidth={2}
                    strokeDasharray="6 3"
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="incomeAi"
                    name="incomeAi"
                    stroke={incomeAiColor}
                    strokeWidth={2}
                    strokeDasharray="6 3"
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="expenseAi"
                    name="expenseAi"
                    stroke={expenseAiColor}
                    strokeWidth={2}
                    strokeDasharray="6 3"
                    dot={false}
                    connectNulls={false}
                  />
                  {spikeDates.map((p) => (
                    <ReferenceDot
                      key={p.day}
                      x={p.day}
                      y={p.incomeReal ?? 0}
                      r={4}
                      fill="#F59E0B"
                      stroke={isDark ? '#18181B' : '#FFFFFF'}
                      strokeWidth={1.5}
                    />
                  ))}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-5 rounded" style={{ backgroundColor: incomeColor }} />
                Pemasukan Aktual
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-5 rounded" style={{ backgroundColor: expenseColor }} />
                Pengeluaran Aktual
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-5 rounded" style={{ backgroundColor: incomeColor, backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 3px, white 3px 6px)', opacity: 0.9 }} />
                Real (Run-Rate)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-5 rounded" style={{ backgroundColor: incomeAiColor }} />
                AI (Regresi)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                Cair rutin
              </span>
            </div>
            {spikeLabel && (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Lonjakan cair rutin: {spikeLabel} · {f.recurring.length > 0 ? formatMoney(f.recurring[0].typicalAmount) : ''} tiap cair
              </p>
            )}
            <p className="text-[11px] text-zinc-400">
              Garis solid = sudah terjadi · garis putus-putus = proyeksi sampai akhir bulan.
            </p>
          </section>

          {/* Tabel proyeksi akhir bulan per kategori */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Proyeksi Akhir Bulan per Kategori
              </h3>
              <InfoHelp
                label="Penjelasan Proyeksi Akhir Bulan per Kategori"
                title="Proyeksi per Kategori"
                plain="Tambahan dihitung dari kecepatan belanja bulan ini: realisasi dibagi hari berlalu, dikali sisa hari. Total Real dijumlahkan sama dengan angka kartu Prediksi Pengeluaran. Status Waspada muncul kalau total Real melebihi baseline bulan lalu lebih dari 10%."
                formula="Tambahan = Realisasi ÷ Hari Berlalu × Sisa Hari"
              />
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
                  <tr>
                    <th className="py-3 px-4 font-medium">Kategori</th>
                    <th className="py-3 px-4 font-medium text-right">Realisasi</th>
                    <th className="py-3 px-4 font-medium text-right">Tambahan</th>
                    <th className="py-3 px-4 font-medium text-right">Total (Real)</th>
                    <th className="py-3 px-4 font-medium text-right">Total (AI)</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {f.eomCategories.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-zinc-500">
                        Belum ada pengeluaran bulan ini.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {f.eomCategories.map((row) => (
                        <tr key={row.category} className="hover:bg-zinc-50 dark:hover:bg-white/[0.03]">
                          <td className="py-3 px-4 font-medium text-zinc-900 dark:text-[#FAFAFA]">
                            {row.category}
                          </td>
                          <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                            {formatMoney(row.realized)}
                          </td>
                          <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                            {formatMoney(row.additionalReal)}
                          </td>
                          <td className="py-3 px-4 font-mono-num tabular-nums text-right font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                            {formatMoney(row.totalReal)}
                          </td>
                          <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                            {formatMoney(row.totalAi)}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
                                row.status === 'Waspada'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                              }`}
                            >
                              {row.status === 'Waspada' ? 'Waspada Overbudget' : 'Aman'}
                            </span>
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-zinc-50 dark:bg-[#09090B] font-semibold">
                        <td className="py-3 px-4 text-zinc-900 dark:text-[#FAFAFA]">Total</td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-900 dark:text-[#FAFAFA]">
                          {formatMoney(eomTotals.realized)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-900 dark:text-[#FAFAFA]">
                          {formatMoney(eomTotals.additional)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-900 dark:text-[#FAFAFA]">
                          {formatMoney(eomTotals.totalReal)}
                        </td>
                        <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-900 dark:text-[#FAFAFA]">
                          {formatMoney(eomTotals.totalAi)}
                        </td>
                        <td className="py-3 px-4" />
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-zinc-400">
              Belanja besar di awal bulan bisa membuat proyeksi terlihat tinggi — itu kecepatan bulan ini, bukan vonis.
            </p>
          </section>
        </>
      ) : (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Prediksi Pemasukan
                  <InfoHelp
                    label="Penjelasan Prediksi Pemasukan Bulan Depan"
                    title="Prediksi Pemasukan (Hybrid)"
                    plain="Angka utama adalah Prediksi AI: pemasukan rutin dari jadwal yang sudah terdeteksi, ditambah pemasukan non-rutin dari regresi. Angka Real di bawahnya adalah pembanding baseline: rutin ditambah rata-rata non-rutin."
                    formula="AI: Rutin Terjadwal + Regresi Linear Non-Rutin"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
                  {formatMoney(f.nextMonthIncome)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                Rutin {formatMoney(f.nextMonthIncomeRoutine)} + Non-rutin {formatMoney(f.nextMonthIncomeVariable)}
              </span>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                Real: {formatMoney(rva.nextReal.income)}
                {last && (
                  <>
                    {' · '}Bulan lalu: {formatMoney(last.income)}
                    <span className={momClass(momPct(f.nextMonthIncome, last.income), false)}>
                      {momText(momPct(f.nextMonthIncome, last.income))}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Prediksi Pengeluaran
                  <InfoHelp
                    label="Penjelasan Prediksi Pengeluaran Bulan Depan"
                    title="Prediksi Pengeluaran"
                    plain="Angka utama adalah Prediksi AI: tiap kategori belanja diperkirakan dari trennya sendiri, lalu semua dijumlah. Angka Real di bawahnya adalah jumlah rata-rata tiap kategori."
                    formula="AI: Σ Regresi Linear per Kategori (y = a + bx)"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 block">
                  {formatMoney(f.nextMonthExpense)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                {f.categoryForecasts.length} kategori · R² {(f.r2Expense * 100).toFixed(0)}%
              </span>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                Real: {formatMoney(rva.nextReal.expense)}
                {last && (
                  <>
                    {' · '}Bulan lalu: {formatMoney(last.expense)}
                    <span className={momClass(momPct(f.nextMonthExpense, last.expense), true)}>
                      {momText(momPct(f.nextMonthExpense, last.expense))}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Proyeksi Saldo
                  <InfoHelp
                    label="Penjelasan Proyeksi Saldo Bulan Depan"
                    title="Proyeksi Saldo Bulan Depan"
                    plain="Selisih pemasukan dan pengeluaran bulan depan menurut Prediksi AI. Angka Real di bawahnya adalah selisih menurut baseline rutin + rata-rata."
                    formula="AI: Prediksi Pemasukan − Prediksi Pengeluaran"
                  />
                </span>
                <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${f.nextMonthBalance >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatMoney(f.nextMonthBalance)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                {f.nextMonthBalance >= 0 ? 'Surplus' : 'Defisit'}
              </span>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                Real: {formatMoney(rva.nextReal.balance)}
                {last && (
                  <>
                    {' · '}Bulan lalu: {formatMoney(last.balance)}
                    <span className={momClass(momPct(f.nextMonthBalance, last.balance), false)}>
                      {momText(momPct(f.nextMonthBalance, last.balance))}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Tingkat Keyakinan
                  <InfoHelp
                    label="Penjelasan Tingkat Keyakinan"
                    title="Tingkat Keyakinan"
                    plain="Seberapa bisa dipercaya perkiraan ini, berdasarkan kelengkapan catatanmu. Makin banyak bulan penuh, makin akurat."
                    formula="Rendah: < 2 bulan · Sedang: 2–3 bulan · Tinggi: ≥ 4 bulan"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] mt-1 block">
                  {f.confidenceLevel}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                R² pemasukan {(f.r2Income * 100).toFixed(0)}%
              </span>
              <span className="text-[11px] text-zinc-400 mt-1 block">
                Selisih Real–AI: {formatMoney(Math.abs(rva.nextReal.balance - rva.nextAi.balance))}
              </span>
            </div>
          </section>

          {/* Pemasukan Rutin Terjadwal (auto-tracking) */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Pemasukan Rutin Terjadwal
              </h3>
              <InfoHelp
                label="Penjelasan Pemasukan Rutin Terjadwal"
                title="Pemasukan Rutin Terjadwal"
                plain="Sistem otomatis menemukan pemasukan yang berulang dari catatanmu (keterangan dan kategori yang sama, jarak cair teratur, nominal konsisten), lalu memperkirakan tanggal cair berikutnya."
                formula="Terdeteksi jika ≥ 3 kali cair, ≥ 2 bulan, interval 2–35 hari, nominal ±20%"
              />
            </div>

            {f.recurring.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Belum ada pemasukan berulang yang terdeteksi. Catat pemasukan yang sama beberapa kali agar jadwalnya terbaca.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                {f.recurring.map((s) => {
                  const badge = statusBadge(s);
                  return (
                    <li key={s.id} className="flex flex-col sm:flex-row sm:items-center gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-zinc-900 dark:text-[#FAFAFA] truncate">
                          {s.label}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                          {formatMoney(s.typicalAmount)} · tiap ~{s.typicalIntervalDays} hari · cair berikut {formatDateShort(s.nextExpectedDate)}
                        </p>
                      </div>
                      <span className={`inline-flex items-center self-start rounded-md border px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {s.status !== 'received' ? (
                        <button
                          type="button"
                          disabled={confirmingId === s.id}
                          onClick={() => handleConfirmRoutine(s)}
                          className="inline-flex items-center gap-1.5 self-start rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Sudah Cair? Catat</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Masuk {formatMoney(s.receivedAmountThisMonth)} bulan ini</span>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <Clock3 className="h-3.5 w-3.5 shrink-0" />
              <span>Angka rutin di atas dipakai langsung di prediksi pemasukan — tanpa dihitung ulang regresi.</span>
            </p>
          </section>

          {/* Grafik Historis & Proyeksi */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Grafik Historis &amp; Proyeksi Bulan Depan
              </h3>
              <InfoHelp
                label="Penjelasan Grafik Historis dan Proyeksi"
                title="Grafik Historis & Proyeksi"
                plain="Batang hijau dan merah adalah pemasukan dan pengeluaran nyata tiap bulan penuh. Batang bulan berjalan memakai proyeksi akhir bulan (diarsir) supaya adil dibanding bulan penuh. Batang Januari menampilkan Real (baseline rutin + rata-rata) dan AI (regresi) berdampingan."
                formula="Desember = Proyeksi Akhir Bulan (Real) · Januari: Real vs AI"
              />
            </div>

            <div className="h-72 w-full pt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartDataWithForecast}
                  margin={{ top: 10, right: 10, left: 10, bottom: 5 }}
                >
                  <defs>
                    <pattern id="hatchIncome" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                      <rect width="7" height="7" fill={incomeColor} fillOpacity={0.22} />
                      <line x1="0" y1="0" x2="0" y2="7" stroke={incomeColor} strokeWidth="1.6" />
                    </pattern>
                    <pattern id="hatchExpense" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                      <rect width="7" height="7" fill={expenseColor} fillOpacity={0.22} />
                      <line x1="0" y1="0" x2="0" y2="7" stroke={expenseColor} strokeWidth="1.6" />
                    </pattern>
                  </defs>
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
                  <Bar dataKey="income" name="income" radius={[6, 6, 0, 0]}>
                    {chartDataWithForecast.map((entry, i) => (
                      <Cell
                        key={`inc-${i}`}
                        fill={entry.isProjection && entry.income !== null ? 'url(#hatchIncome)' : incomeColor}
                      />
                    ))}
                  </Bar>
                  <Bar dataKey="expense" name="expense" radius={[6, 6, 0, 0]}>
                    {chartDataWithForecast.map((entry, i) => (
                      <Cell
                        key={`exp-${i}`}
                        fill={entry.isProjection && entry.expense !== null ? 'url(#hatchExpense)' : expenseColor}
                      />
                    ))}
                  </Bar>
                  <Bar dataKey="incomeReal" name="incomeReal" fill={incomeColor} radius={[6, 6, 0, 0]} />
                  <Bar dataKey="incomeAi" name="incomeAi" fill={incomeAiColor} radius={[6, 6, 0, 0]} />
                  <Bar dataKey="expenseReal" name="expenseReal" fill={expenseColor} radius={[6, 6, 0, 0]} />
                  <Bar dataKey="expenseAi" name="expenseAi" fill={expenseAiColor} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: incomeColor }} />
                Pemasukan
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: expenseColor }} />
                Pengeluaran
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: incomeAiColor }} />
                Pemasukan (AI)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: expenseAiColor }} />
                Pengeluaran (AI)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-dashed" style={{ borderColor: incomeColor, backgroundColor: isDark ? 'rgba(52,211,153,0.25)' : 'rgba(5,150,105,0.15)' }} />
                Proyeksi (arsir)
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              Batang {eom.periodLabel} memakai proyeksi akhir bulan (Real), bukan angka {eom.elapsedDays} hari — supaya sebanding dengan bulan penuh. Batang Januari: Real vs AI.
            </p>
          </section>

          {/* Prediksi per Kategori */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Proyeksi Pengeluaran per Kategori
              </h3>
              <InfoHelp
                label="Penjelasan Proyeksi Pengeluaran per Kategori"
                title="Proyeksi per Kategori"
                plain="Tiap kategori diperkirakan dari tren bulan-bulannya sendiri (AI). Kolom Bulan Lalu adalah pengeluaran bulan penuh terakhir. Selisih menunjukkan naik/turunnya prediksi dibanding bulan lalu. R² menunjukkan seberapa rapi tren kategori itu — makin dekat 100%, makin bisa dipercaya."
                formula="Prediksi = Regresi Linear (y = a + bx) per kategori"
              />
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/[0.08]">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
                  <tr>
                    <th className="py-3 px-4 font-medium">Kategori Pengeluaran</th>
                    <th className="py-3 px-4 font-medium text-right">Bulan Lalu</th>
                    <th className="py-3 px-4 font-medium text-right">Prediksi Bulan Depan</th>
                    <th className="py-3 px-4 font-medium text-right">Selisih</th>
                    <th className="py-3 px-4 font-medium text-right">R²</th>
                    <th className="py-3 px-4 font-medium">Tren Kategori</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {f.categoryForecasts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-zinc-500">
                        Belum cukup data kategori historis.
                      </td>
                    </tr>
                  ) : (
                    f.categoryForecasts.map((item) => {
                      const trendBadge =
                        item.trend === 'Naik'
                          ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25'
                          : item.trend === 'Turun'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
                            : 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-white/[0.08] dark:text-zinc-300 dark:border-white/[0.12]';
                      const diff = item.predicted - item.baseline;
                      const diffPct = momPct(item.predicted, item.baseline);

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
                          <td className={`py-3 px-4 font-mono-num tabular-nums text-right ${momClass(diffPct, true)}`}>
                            {diff >= 0 ? '+' : '−'}
                            {formatMoney(Math.abs(diff))}
                            {diffPct !== null && ` (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(0)}%)`}
                          </td>
                          <td className="py-3 px-4 font-mono-num tabular-nums text-right text-zinc-700 dark:text-zinc-300">
                            {item.method === 'regression' ? `${(item.r2 * 100).toFixed(0)}%` : '—'}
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
        </>
      )}
    </div>
  );
};
