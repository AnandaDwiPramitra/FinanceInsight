import React, { useState } from 'react';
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

  // Grafik historis + proyeksi bulan depan (sumber sama dengan kartu).
  const chartDataWithForecast = f.available
    ? [
        ...f.history,
        {
          periodKey: 'forecast-next',
          periodLabel: `${f.nextPeriodLabel} (Proyeksi)`,
          income: f.nextMonthIncome,
          expense: f.nextMonthExpense,
          balance: f.nextMonthBalance,
          savings: 0,
          latestDate: 'Proyeksi',
          daysRecorded: 30,
          daysInMonth: 30,
          isPartial: false,
        },
      ]
    : f.history;

  const confidenceBadgeClass =
    f.confidenceLevel === 'Tinggi'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25'
      : f.confidenceLevel === 'Sedang'
        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25'
        : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25';

  const historyAxis = computeNiceAxisScale(
    chartDataWithForecast.flatMap((m) => [m.income, m.expense])
  );

  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(113,113,122,0.16)';
  const axisStroke = isDark ? '#52525B' : '#A1A1AA';
  const axisTickColor = isDark ? '#A1A1AA' : '#52525B';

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
              Perkiraan uang masuk &amp; keluar, real-time.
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
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
            <div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                Prediksi Pemasukan
                <InfoHelp
                  label="Penjelasan Prediksi Pemasukan Akhir Bulan"
                  title="Prediksi Pemasukan Akhir Bulan"
                  plain="Perkiraan total uang masuk sampai akhir bulan ini: yang sudah tercatat, ditambah pemasukan rutin yang jadwalnya belum cair, ditambah perkiraan pemasukan non-rutin sisa hari."
                  formula="Tercatat + Rutin Belum Cair + (Rata-rata Non-Rutin Harian × Sisa Hari)"
                />
              </span>
              <span className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
                {formatMoney(eom.incomeTotal)}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 mt-2 block">
              Tercatat {formatMoney(eom.incomeRecorded)} + Rutin {formatMoney(eom.incomeRoutinePending)}
            </span>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
            <div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                Prediksi Pengeluaran
                <InfoHelp
                  label="Penjelasan Prediksi Pengeluaran Akhir Bulan"
                  title="Prediksi Pengeluaran Akhir Bulan"
                  plain="Perkiraan total belanja sampai akhir bulan ini: yang sudah keluar, ditambah rata-rata belanja harian dikali sisa hari."
                  formula="Tercatat + (Rata-rata Harian × Sisa Hari)"
                />
              </span>
              <span className="font-mono-num tabular-nums text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 block">
                {formatMoney(eom.expenseTotal)}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 mt-2 block">
              Tercatat {formatMoney(eom.expenseRecorded)} · {formatMoney(eom.expenseDailyAverage)}/hari
            </span>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
            <div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                Proyeksi Saldo
                <InfoHelp
                  label="Penjelasan Proyeksi Saldo Akhir Bulan"
                  title="Proyeksi Saldo Akhir Bulan"
                  plain="Selisih pemasukan dan pengeluaran akhir bulan ini. Positif berarti aman, negatif berarti defisit."
                  formula="Pemasukan Akhir Bulan − Pengeluaran Akhir Bulan"
                />
              </span>
              <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${eom.balanceProjected >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {formatMoney(eom.balanceProjected)}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 mt-2 block">
              {eom.balanceProjected >= 0 ? 'Aman' : 'Defisit'}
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
      ) : (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
            <div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                Prediksi Pemasukan
                <InfoHelp
                  label="Penjelasan Prediksi Pemasukan Bulan Depan"
                  title="Prediksi Pemasukan (Hybrid)"
                  plain="Pemasukan rutin diambil dari jadwal yang sudah terdeteksi (pasti), pemasukan non-rutin diperkirakan dari tren bulan-bulan sebelumnya. Keduanya dijumlah."
                  formula="Rutin Terjadwal + Regresi Linear Non-Rutin"
                />
              </span>
              <span className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
                {formatMoney(f.nextMonthIncome)}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 mt-2 block">
              Rutin {formatMoney(f.nextMonthIncomeRoutine)} + Non-rutin {formatMoney(f.nextMonthIncomeVariable)}
            </span>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
            <div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                Prediksi Pengeluaran
                <InfoHelp
                  label="Penjelasan Prediksi Pengeluaran Bulan Depan"
                  title="Prediksi Pengeluaran"
                  plain="Tiap kategori belanja diperkirakan dari trennya sendiri, lalu semua dijumlah. Lonjakan ekstrem satu bulan dibatasi supaya tidak membiaskan hasil."
                  formula="Σ Regresi Linear per Kategori (y = a + bx)"
                />
              </span>
              <span className="font-mono-num tabular-nums text-lg font-bold text-rose-600 dark:text-rose-400 mt-1 block">
                {formatMoney(f.nextMonthExpense)}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 mt-2 block">
              {f.categoryForecasts.length} kategori · R² {(f.r2Expense * 100).toFixed(0)}%
            </span>
          </div>
          <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 flex flex-col justify-between">
            <div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                Proyeksi Saldo
                <InfoHelp
                  label="Penjelasan Proyeksi Saldo Bulan Depan"
                  title="Proyeksi Saldo Bulan Depan"
                  plain="Selisih pemasukan dan pengeluaran bulan depan. Positif berarti ada sisa untuk ditabung."
                  formula="Prediksi Pemasukan − Prediksi Pengeluaran"
                />
              </span>
              <span className={`font-mono-num tabular-nums text-lg font-bold mt-1 block ${f.nextMonthBalance >= 0 ? 'text-sky-600 dark:text-sky-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {formatMoney(f.nextMonthBalance)}
              </span>
            </div>
            <span className="text-[11px] text-zinc-400 mt-2 block">
              {f.nextMonthBalance >= 0 ? 'Surplus' : 'Defisit'}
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
          </div>
        </section>
      )}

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

      {tab === 'next' && (
        <>
          {/* Grafik Historis & Proyeksi */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Grafik Historis &amp; Proyeksi Bulan Depan
              </h3>
              <InfoHelp
                label="Penjelasan Grafik Historis dan Proyeksi"
                title="Grafik Historis & Proyeksi"
                plain="Batang hijau dan merah adalah pemasukan dan pengeluaran nyata tiap bulan. Batang terakhir adalah perkiraan bulan depan dari model Hybrid dan Regresi Linear."
                formula="Bulan Depan = Hybrid (pemasukan) & Σ Regresi Kategori (pengeluaran)"
              />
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

          {/* Prediksi per Kategori */}
          <section className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Proyeksi Pengeluaran per Kategori
              </h3>
              <InfoHelp
                label="Penjelasan Proyeksi Pengeluaran per Kategori"
                title="Proyeksi per Kategori"
                plain="Tiap kategori diperkirakan dari tren bulan-bulannya sendiri. Baseline adalah pengeluaran bulan penuh terakhir. Angka ini sama dengan yang dipakai halaman Optimasi."
                formula="Prediksi = Regresi Linear (y = a + bx) per kategori"
              />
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
                  {f.categoryForecasts.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-zinc-500">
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
        </>
      )}
    </div>
  );
};
