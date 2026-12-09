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
  const ap = f.accountProjection;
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
  // akhir bulan (Real & AI) dengan arsiran, supaya adil dibanding bulan
  // penuh. Batang bulan berjalan dan bulan depan menampilkan 4 batang:
  // Real & AI untuk pemasukan dan pengeluaran.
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
    isCurrent: boolean;
  }
  const historyChartData: HistoryChartRow[] = f.history.map((m) => {
    const isCurrentPartial = m.periodKey === f.currentPeriod && m.isPartial;
    return {
      periodKey: m.periodKey,
      periodLabel: isCurrentPartial ? `${m.periodLabel} (Proyeksi)` : m.periodLabel,
      income: isCurrentPartial ? null : m.income,
      expense: isCurrentPartial ? null : m.expense,
      incomeReal: isCurrentPartial ? eom.incomeTotal : null,
      incomeAi: isCurrentPartial ? rva.eomAi.income : null,
      expenseReal: isCurrentPartial ? eom.expenseTotal : null,
      expenseAi: isCurrentPartial ? rva.eomAi.expense : null,
      isProjection: isCurrentPartial,
      isCurrent: isCurrentPartial,
    };
  });
  const chartDataWithForecast: HistoryChartRow[] = f.available
    ? [
        ...historyChartData,
        {
          periodKey: 'forecast-next',
          periodLabel: `${f.nextPeriodLabel} (Proyeksi AI)`,
          income: null,
          expense: null,
          incomeReal: rva.nextReal.income,
          incomeAi: rva.nextAi.income,
          expenseReal: rva.nextReal.expense,
          expenseAi: rva.nextAi.expense,
          isProjection: true,
          isCurrent: false,
        },
      ]
    : historyChartData;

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
  // Perubahan saldo antar periode, untuk baris kedua kartu tunai/digital
  // supaya semua kartu tingginya sama (tidak ada yang kosong).
  const balanceDeltaText = (delta: number, period: string): string => {
    const d = Math.round(delta);
    if (d === 0) return `Tidak berubah ${period}`;
    return `${d > 0 ? 'Bertambah' : 'Berkurang'} ${formatMoney(Math.abs(d))} ${period}`;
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
              Prediksi Real & AI (Hybrid) — dua metode yang saling melengkapi: Real untuk transaksi berjalan, AI untuk tren historis.
            </p>
          </div>
        </div>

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
              text="Perkiraan saldo akhir bulan dari catatan uang masuk & keluar sejauh ini ditambah jadwal rutin."
              formula="Tercatat + (Rata-rata Harian Variabel × Sisa Hari) + Jadwal Rutin"
            />
          </div>
          <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
            Hitung dari transaksi bulan ini + jadwal rutin yang pasti masuk.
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
              text="Estimasi keuangan bulan depan berdasarkan pola transaksi historis beberapa bulan terakhir."
              formula="Regresi Linear (y = a + bx) atas histori multi-bulan"
            />
          </div>
          <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
            Tebakan pola bulan depan berdasarkan kebiasaanmu bulan-bulan lalu.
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
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Prediksi Pemasukan
                  <InfoHelp
                    label="Penjelasan Prediksi Pemasukan Akhir Bulan"
                    title="Prediksi Pemasukan Akhir Bulan"
                    text="Pemasukan sampai akhir bulan ini. Angka besar dari Real, AI di bawahnya hanya pembanding."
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
                    text="Pengeluaran sampai akhir bulan ini. Biaya tetap awal bulan (kuota, skincare) dihitung sekali saja, sisanya dirata-rata per hari."
                    formula="Real: Tercatat + (Rata-rata Harian Variabel × Sisa Hari)"
                  />
                </span>
                <span className="font-mono-num tabular-nums text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 block">
                  {formatMoney(rva.eomReal.expense)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                AI: {formatMoney(rva.eomAi.expense)} · {formatMoney(eom.expenseVariableDailyAverage)}/hari
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Sisa Uang Tunai
                  <InfoHelp
                    label="Penjelasan Sisa Uang Tunai Akhir Bulan"
                    title="Sisa Uang Tunai Akhir Bulan"
                    text="Uang tunai di akhir bulan ini. Kalau akan habis, kekurangannya diambil dari saldo digital, jadi tunai tidak pernah minus."
                    formula="Tunai Sekarang + Masuk Tunai − Keluar Tunai"
                  />
                </span>
                <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${ap.eom.cash >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatMoney(ap.eom.cash)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                Sekarang {formatMoney(ap.current.cash)}
              </span>
              <span className="text-[11px] text-zinc-400 block">
                {balanceDeltaText(ap.eom.cash - ap.current.cash, 'bulan ini')}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Sisa Saldo Digital
                  <InfoHelp
                    label="Penjelasan Sisa Saldo Digital Akhir Bulan"
                    title="Sisa Saldo Digital Akhir Bulan"
                    text="Saldo digital (di luar tabungan) di akhir bulan ini."
                    formula="Digital Sekarang + Masuk Digital − Keluar Digital"
                  />
                </span>
                <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${ap.eom.digital >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatMoney(ap.eom.digital)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                Sekarang {formatMoney(ap.current.digital)}
              </span>
              <span className="text-[11px] text-zinc-400 block">
                {balanceDeltaText(ap.eom.digital - ap.current.digital, 'bulan ini')}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Sisa Hari
                  <InfoHelp
                    label="Penjelasan Sisa Hari"
                    title="Sisa Hari Bulan Ini"
                    text="Hari yang tersisa sampai akhir bulan."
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
              <span className="text-[11px] text-zinc-400 block">
                Berakhir {formatDateShort(`${f.currentPeriod}-${String(eom.daysInMonth).padStart(2, '0')}`)}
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
                text="Uang masuk dan keluar dari hari ke hari bulan ini. Garis tegas itu data tercatat, garis putus-putus itu perkiraan Real dan AI."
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
                text="Pengeluaran tiap kategori sampai akhir bulan. Kalau Real-nya melewati batas wajar, kategorinya ditandai Waspada."
                formula="Tambahan = (Realisasi − Biaya Tetap Awal Bulan) ÷ Hari Berlalu × Sisa Hari"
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
                    text="Pemasukan bulan depan, dengan AI sebagai patokan utama. Angka Real di bawahnya hanya pembanding."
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
                    text="Pengeluaran bulan depan, dihitung per kategori lalu dijumlah. Angka Real di bawahnya hanya pembanding."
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
                  Sisa Uang Tunai
                  <InfoHelp
                    label="Penjelasan Sisa Uang Tunai Bulan Depan"
                    title="Sisa Uang Tunai Bulan Depan"
                    text="Uang tunai di akhir bulan depan. Kalau akan habis, kekurangannya diambil dari saldo digital, jadi tunai tidak pernah minus."
                    formula="Tunai Akhir Bulan Ini + Masuk Tunai − Keluar Tunai"
                  />
                </span>
                <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${ap.next.cash >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatMoney(ap.next.cash)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                Akhir bulan ini {formatMoney(ap.eom.cash)}
              </span>
              <span className="text-[11px] text-zinc-400 block">
                {balanceDeltaText(ap.next.cash - ap.eom.cash, 'bulan depan')}
              </span>
            </div>
            <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
              <div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  Sisa Saldo Digital
                  <InfoHelp
                    label="Penjelasan Sisa Saldo Digital Bulan Depan"
                    title="Sisa Saldo Digital Bulan Depan"
                    text="Saldo digital (di luar tabungan) di akhir bulan depan."
                    formula="Digital Akhir Bulan Ini + Masuk Digital − Keluar Digital"
                  />
                </span>
                <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${ap.next.digital >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatMoney(ap.next.digital)}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 mt-2 block">
                Akhir bulan ini {formatMoney(ap.eom.digital)}
              </span>
              <span className="text-[11px] text-zinc-400 block">
                {balanceDeltaText(ap.next.digital - ap.eom.digital, 'bulan depan')}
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
                text="Pemasukan berulang yang ketahuan sendiri dari catatanmu, misalnya gaji. Sistem mencari pola cair teratur dengan nominal hampir sama."
                 formulaLabel="Hitungan:"
                formula="Terdeteksi jika ≥ 3 kali cair, ≥ 2 bulan, interval 1–35 hari, nominal ±20%"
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
                text="Pemasukan dan pengeluaran tiap bulan. Bulan berjalan dan bulan depan menampilkan Real dan AI. Bulan berjalan diarsir karena masih perkiraan."
                formula="Bulan berjalan & bulan depan: Real & AI"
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
                    <pattern id="hatchIncomeAi" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                      <rect width="7" height="7" fill={incomeAiColor} fillOpacity={0.22} />
                      <line x1="0" y1="0" x2="0" y2="7" stroke={incomeAiColor} strokeWidth="1.6" />
                    </pattern>
                    <pattern id="hatchExpenseAi" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                      <rect width="7" height="7" fill={expenseAiColor} fillOpacity={0.22} />
                      <line x1="0" y1="0" x2="0" y2="7" stroke={expenseAiColor} strokeWidth="1.6" />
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
                  <Bar dataKey="incomeReal" name="incomeReal" radius={[6, 6, 0, 0]}>
                    {chartDataWithForecast.map((entry, i) => (
                      <Cell
                        key={`incR-${i}`}
                        fill={entry.isCurrent && entry.incomeReal !== null ? 'url(#hatchIncome)' : incomeColor}
                      />
                    ))}
                  </Bar>
                  <Bar dataKey="incomeAi" name="incomeAi" radius={[6, 6, 0, 0]}>
                    {chartDataWithForecast.map((entry, i) => (
                      <Cell
                        key={`incA-${i}`}
                        fill={entry.isCurrent && entry.incomeAi !== null ? 'url(#hatchIncomeAi)' : incomeAiColor}
                      />
                    ))}
                  </Bar>
                  <Bar dataKey="expenseReal" name="expenseReal" radius={[6, 6, 0, 0]}>
                    {chartDataWithForecast.map((entry, i) => (
                      <Cell
                        key={`expR-${i}`}
                        fill={entry.isCurrent && entry.expenseReal !== null ? 'url(#hatchExpense)' : expenseColor}
                      />
                    ))}
                  </Bar>
                  <Bar dataKey="expenseAi" name="expenseAi" radius={[6, 6, 0, 0]}>
                    {chartDataWithForecast.map((entry, i) => (
                      <Cell
                        key={`expA-${i}`}
                        fill={entry.isCurrent && entry.expenseAi !== null ? 'url(#hatchExpenseAi)' : expenseAiColor}
                      />
                    ))}
                  </Bar>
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
              Batang {eom.periodLabel} dan {f.nextPeriodLabel} menampilkan Real & AI. {eom.periodLabel} memakai proyeksi akhir bulan, bukan angka {eom.elapsedDays} hari — supaya sebanding dengan bulan penuh.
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
                text="Pengeluaran tiap kategori bulan depan vs bulan lalu. R² menunjukkan seberapa konsisten pola belanja kategori itu."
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
