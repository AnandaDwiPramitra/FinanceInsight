import React from 'react';
import { X } from 'lucide-react';

interface CaraKerjaModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeModule: 'analisis' | 'prediksi' | 'optimasi' | 'adaptif';
}

interface ModuleInfo {
  title: string;
  subtitle: string;
  desc: string;
  pillars?: { title: string; desc: string }[];
  formulas: string[];
}

export const CaraKerjaModal: React.FC<CaraKerjaModalProps> = ({
  isOpen,
  onClose,
  activeModule,
}) => {
  if (!isOpen) return null;

  const moduleDescriptions: Record<'analisis' | 'prediksi' | 'optimasi' | 'adaptif', ModuleInfo> = {
    analisis: {
      title: 'Business Intelligence Overview',
      subtitle: '4 Pilar Analisis Finansial yang Mudah Dipahami',
      desc: 'Sistem menganalisis data keuangan Anda melalui 4 pilar utama dengan bahasa yang mudah dipahami:',
      pillars: [
        {
          title: '1. Descriptive Analytics',
          desc: 'Melihat catatan uang masuk & keluar yang sudah terjadi secara nyata pada periode berjalan.',
        },
        {
          title: '2. Diagnostic Analytics',
          desc: 'Mencari tahu pos mana yang paling menguras uang dan membedakan belanja kebutuhan vs keinginan.',
        },
        {
          title: '3. Predictive Analytics',
          desc: 'Memperkirakan kondisi keuangan bulan depan berdasarkan pola pengeluaran dari bulan-bulan sebelumnya.',
        },
        {
          title: '4. Prescriptive Analytics',
          desc: 'Memberi batas aman belanja harian dan saran langkah berikutnya agar target tabungan tercapai.',
        },
      ],
      formulas: [
        'Net Cashflow = Total Pemasukan - Total Pengeluaran',
        'Financial Health Score = Skor Komposit (Likuiditas + Kontrol + Kebutuhan/Keinginan + Tabungan + Konsistensi)',
        'MoM % Shift = ((Periode Kini - Periode Lalu) / Periode Lalu) * 100',
      ],
    },
    prediksi: {
      title: 'Prediksi Keuangan (Real & AI Hybrid)',
      subtitle: 'Fakta Berjalan + Model Regresi Linear (Hybrid)',
      desc: 'Dua cara memprediksi yang saling melengkapi ditampilkan berdampingan. Prediksi Real menghitung dari fakta: realisasi + run-rate harian + jadwal pemasukan rutin yang sudah terkunci. Prediksi AI menghitung dari pola: Regresi Linear atas histori multi-bulan (pemasukan Hybrid + regresi per kategori untuk pengeluaran).',
      formulas: [
        'Prediksi Real = Tercatat + (Rata-rata Harian × Sisa Hari) + Jadwal Rutin',
        'Prediksi AI (Pemasukan) = Rutin Terjadwal + Regresi Non-Rutin',
        'Prediksi AI (Pengeluaran) = Σ Prediksi Regresi Linear per Kategori',
        'Persamaan Garis Tren: y = a + bx',
        'Koefisien Determinasi R² = 1 - (SS_residual / SS_total)',
        'MoM % = ((Bulan Ini − Bulan Lalu) / Bulan Lalu) × 100',
      ],
    },
    optimasi: {
      title: 'Optimasi Anggaran (Program Linear)',
      subtitle: 'Alokasi Pengeluaran Berbasis Pemrograman Matematis',
      desc: 'Menerapkan model optimasi Program Linear untuk memaksimalkan tabungan di bawah kendala ketat: pos wajib (Transportasi, Tagihan) dikunci minimal 95% dari baseline, sementara pos fleksibel dioptimalkan secara matematis.',
      formulas: [
        'Fungsi Tujuan: Maksimalkan Z = Prediksi Pemasukan - Σ x_i (Target Tabungan)',
        'Kendala Pos Wajib (Essential): x_i ≥ 0.95 * Baseline Regresi',
        'Kendala Pos Fleksibel: pemangkasan maks 50% dari forecast (x_i ≥ 0.50 * forecast)',
        'Batas Aman Maksimal = hemat wajar pos wajib (5%) + pangkas maks pos fleksibel (50%)',
      ],
    },
    adaptif: {
      title: 'Kontrol Harian Adaptif (Model Predictive Control / MPC)',
      subtitle: 'Siklus Kontrol Tertutup Real-Time',
      desc: 'Siklus kontrol tertutup yang menggabungkan basis Prediksi Regresi Linear dan target Program Linear dengan data pengeluaran aktual bulan berjalan, mendeteksi deviasi belanja secara dinamis, dan menghitung ulang kuota aman harian (Rp/hari) untuk sisa hari.',
      formulas: [
        'Burn Rate Aktual = Total Pengeluaran Aktual / Hari Terlewati',
        'Sisa Anggaran = Total Alokasi Optimal - Pengeluaran Aktual - Simulasi Tambahan',
        'Pos Wajib Belum Terealisasi = Σ (Alokasi Wajib - Sudah Dibelanjakan), min 0',
        'Batas Aman Harian = (Sisa Anggaran - Pos Wajib Belum Terealisasi) / Sisa Hari',
      ],
    },
  };

  const currentInfo = moduleDescriptions[activeModule];

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-[#09090B] font-bold text-xs">
              ?
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                {currentInfo.title}
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{currentInfo.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal cara kerja"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-sm text-zinc-700 dark:text-zinc-300">
          {/* Pipeline 4 Stages */}
          <div>
            <span className="text-xs font-semibold tracking-wider text-zinc-500 dark:text-zinc-400 uppercase block mb-3">
              Arsitektur Pipeline 4 Tahap
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-center">
              <div
                className={`rounded-xl border p-3 flex flex-col items-center justify-center gap-1 ${
                  activeModule === 'analisis'
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-semibold'
                    : 'border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <span className="text-[11px] font-bold opacity-75">Tahap 1</span>
                <span className="text-xs">Analisis</span>
              </div>
              <div
                className={`rounded-xl border p-3 flex flex-col items-center justify-center gap-1 ${
                  activeModule === 'prediksi'
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-semibold'
                    : 'border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <span className="text-[11px] font-bold opacity-75">Tahap 2</span>
                <span className="text-xs">Prediksi</span>
              </div>
              <div
                className={`rounded-xl border p-3 flex flex-col items-center justify-center gap-1 ${
                  activeModule === 'optimasi'
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-semibold'
                    : 'border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <span className="text-[11px] font-bold opacity-75">Tahap 3</span>
                <span className="text-xs">Optimasi</span>
              </div>
              <div
                className={`rounded-xl border p-3 flex flex-col items-center justify-center gap-1 ${
                  activeModule === 'adaptif'
                    ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-semibold'
                    : 'border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <span className="text-[11px] font-bold opacity-75">Tahap 4</span>
                <span className="text-xs">Adaptif</span>
              </div>
            </div>
          </div>

          {/* Explanation */}
          <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181B] p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Penjelasan & Logika Sistem
            </h3>
            <p className="text-xs sm:text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
              {currentInfo.desc}
            </p>
            {currentInfo.pillars && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {currentInfo.pillars.map((p, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-3 space-y-1"
                  >
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 block">
                      {p.title}
                    </span>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-snug">
                      {p.desc}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Mathematical Formulas Box */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5 space-y-2.5">
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider block">
              Formulasi & Model Matematika
            </span>
            <ul className="space-y-1.5 font-mono text-xs text-zinc-800 dark:text-zinc-200">
              {currentInfo.formulas.map((f, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">•</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="flex items-center justify-end px-6 py-4 border-t border-zinc-200 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
