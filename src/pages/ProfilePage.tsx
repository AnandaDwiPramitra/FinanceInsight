import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Save, ShieldCheck, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export const ProfilePage: React.FC = () => {
  const { user, updateProfile, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [newPassword, setNewPassword] = useState('');
  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await updateProfile({
      name,
      email,
      newPassword: newPassword.trim() ? newPassword : undefined,
    });
    setSaving(false);

    if (!res.ok) {
      showToast({ type: 'error', title: 'Gagal memperbarui profil', description: res.error });
      return;
    }
    setNewPassword('');
    setShowPasswordChange(false);
    showToast({ type: 'success', title: 'Profil berhasil diperbarui' });
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
          Profil Pengguna
        </h2>
        <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
          Kelola informasi akun dan keamanan profil Anda
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-4"
      >
        <div className="flex items-center gap-3 pb-4 border-b border-zinc-200 dark:border-white/[0.08]">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400">
            <UserIcon className="h-5 w-5" />
          </div>
          <div>
            <p className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
              {user?.name}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {user?.email}
            </p>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
            Nama
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
            Email
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
          />
        </div>

        {showPasswordChange ? (
          <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-white/[0.08]">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Password Baru
              </label>
              <button
                type="button"
                onClick={() => {
                  setShowPasswordChange(false);
                  setNewPassword('');
                }}
                className="text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 font-medium cursor-pointer"
              >
                Batal
              </button>
            </div>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimal 6 karakter"
              className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
            />
          </div>
        ) : (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowPasswordChange(true)}
              className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
            >
              + Ubah Password
            </button>
          </div>
        )}

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
          </button>
        </div>
      </form>

      {/* Sesi Akun & Logout */}
      <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-3">
        <div>
          <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Sesi Akun
          </h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Keluar dari sesi akun Anda pada perangkat ini
          </p>
        </div>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>Logout dari Akun</span>
          </button>
        </div>
      </div>

      <p className="flex items-start gap-2 text-xs text-zinc-500 dark:text-zinc-400 px-1">
        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-zinc-500 dark:text-zinc-400" />
        <span>
          Privasi Terjaga: Seluruh data keuangan dan catatan transaksi Anda tersimpan aman langsung di perangkat ini tanpa dikirim ke server pihak ketiga. Gunakan fitur Export Data secara berkala untuk mencadangkan catatan Anda.
        </span>
      </p>

      {/* Modal Konfirmasi Logout */}
      {showLogoutConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        >
          <div
            className="fixed inset-0"
            onClick={() => setShowLogoutConfirm(false)}
          />
          <div className="relative z-10 w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#18181B] p-6 shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <LogOut className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Apakah Anda yakin ingin logout?
              </h3>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Sesi akun Anda akan diakhiri dan dialihkan kembali ke halaman login.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  logout();
                  navigate('/login');
                }}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors shadow-sm cursor-pointer"
              >
                Ya, Logout
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
