import React from 'react';
import { CheckCircle2, Home } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

// Layar sukses di tab konfirmasi ganti email. Tampil menutupi seluruh
// layar (overlay) begitu aplikasi dibuka lewat link konfirmasi di email
// baru. Tombolnya memindahkan TAB INI ke halaman utama — tab tidak
// ditutup, karena browser tidak mengizinkan website menutup tab yang
// dibuka pengguna sendiri.
export const EmailChangeSuccessScreen: React.FC = () => {
  const { user, loading, dismissEmailChangeSuccess } = useAuth();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-50 dark:bg-[#09090B] p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 sm:p-8 shadow-xs text-center space-y-5">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-9 w-9" />
        </div>

        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Email berhasil diubah
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Email kamu sekarang:
          </p>
          <p className="mt-1 text-base font-semibold text-zinc-900 dark:text-[#FAFAFA] break-all">
            {loading ? 'Memuat...' : user?.email || '—'}
          </p>
          {!loading && !user && (
            <p className="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Sesi tidak ditemukan. Silakan login lagi untuk melihat email barumu.
            </p>
          )}
        </div>

        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Sekarang kamu bisa kembali ke halaman utama.
        </p>

        <button
          type="button"
          onClick={dismissEmailChangeSuccess}
          className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-3 text-base font-semibold transition-colors cursor-pointer"
        >
          <Home className="h-5 w-5" />
          <span>Kembali ke Halaman Utama</span>
        </button>
      </div>
    </div>
  );
};
