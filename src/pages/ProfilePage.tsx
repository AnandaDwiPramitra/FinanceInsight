import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, LogOut, Pencil, Save, ShieldCheck, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export const ProfilePage: React.FC = () => {
  // Profil (nama+email) dan password DIPISAH total: dua form, dua tombol,
  // dua alur simpan yang berbeda. Password tidak pernah ikut terkirim
  // bersama form profil lagi.
  //
  // Tampilan dibuat ramah untuk orang tua / mata yang kurang awas:
  // - Nama & email HANYA tampil sekali (di samping avatar), tidak ganda.
  // - Edit profil memakai tombol BESAR berlabel jelas "Edit Profil"
  //   (ikon pensil + teks, selebar kartu), BUKAN ikon pensil kecil.
  // - Kolom password baru & konfirmasi TIDAK muncul sebelum user menekan
  //   tombol besar "Ubah Password".
  const { user, updateProfileInfo, changePassword, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  // Kalau nama/email berubah dari tab lain (mis. email baru dikonfirmasi
  // lewat link di tab lain), samakan isi form selagi tidak sedang diedit,
  // supaya tidak menyimpan data lama tanpa sengaja.
  useEffect(() => {
    if (!isEditingProfile) {
      setName(user?.name || '');
      setEmail(user?.email || '');
    }
  }, [user?.name, user?.email, isEditingProfile]);

  const cancelEditProfile = () => {
    setName(user?.name || '');
    setEmail(user?.email || '');
    setIsEditingProfile(false);
  };

  const cancelChangePassword = () => {
    setNewPassword('');
    setConfirmPassword('');
    setIsChangingPassword(false);
  };

  // --- Form 1: Profil (Nama + Email) ---
  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    const res = await updateProfileInfo({ name, email });
    setSavingProfile(false);

    if (!res.ok) {
      showToast({ type: 'error', title: 'Gagal memperbarui profil', description: res.error });
      return;
    }
    setIsEditingProfile(false);
    showToast({
      type: 'success',
      title: 'Profil berhasil diperbarui',
      description: res.message,
    });
  };

  // --- Form 2: Password — tombol "Ubah Password" hanya membuka kolom ---
  const handlePasswordClick = () => {
    if (newPassword.trim().length < 6) {
      showToast({ type: 'error', title: 'Password terlalu pendek', description: 'Password baru minimal 6 karakter.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast({ type: 'error', title: 'Konfirmasi tidak cocok', description: 'Password baru dan konfirmasi password harus sama.' });
      return;
    }
    setShowPasswordConfirm(true);
  };

  // Password baru benar-benar diubah HANYA setelah "Ya, Ubah password".
  const handlePasswordConfirm = async () => {
    setShowPasswordConfirm(false);
    setChangingPassword(true);
    const res = await changePassword(newPassword.trim());
    setChangingPassword(false);

    if (!res.ok) {
      showToast({ type: 'error', title: 'Gagal mengubah password', description: res.error });
      return;
    }
    setNewPassword('');
    setConfirmPassword('');
    setIsChangingPassword(false);
    showToast({ type: 'success', title: 'Password berhasil diubah', description: 'Password akun Anda sudah diperbarui.' });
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

      {/* Kartu 1 — Profil. Nama & email tampil SEKALI di sini. */}
      <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400">
            <UserIcon className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA] truncate">
              {user?.name}
            </p>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 truncate">
              {user?.email}
            </p>
          </div>
        </div>

        {isEditingProfile ? (
          <form onSubmit={handleProfileSubmit} className="space-y-4 pt-2 border-t border-zinc-200 dark:border-white/[0.08]">
            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Nama
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full min-h-[48px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-base text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full min-h-[48px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-base text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
              />
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <button
                type="submit"
                disabled={savingProfile}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-base font-semibold disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Save className="h-5 w-5" />
                <span>{savingProfile ? 'Menyimpan...' : 'Simpan Profil'}</span>
              </button>
              <button
                type="button"
                onClick={cancelEditProfile}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] px-5 py-2 text-base font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
                <span>Batal</span>
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setIsEditingProfile(true)}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-zinc-900 dark:border-[#FAFAFA] bg-white dark:bg-[#121215] px-5 py-2 text-base font-bold text-zinc-900 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <Pencil className="h-5 w-5" />
            <span>Edit Profil</span>
          </button>
        )}
      </div>

      {/* Kartu 2 — Keamanan (Password). Kolom password tersembunyi sampai
          user menekan tombol besar "Ubah Password". */}
      <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-[#18181B] text-zinc-600 dark:text-zinc-400">
            <Lock className="h-7 w-7" />
          </div>
          <div>
            <p className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Keamanan
            </p>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Ubah password akun Anda
            </p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
          Kalau kamu login dengan Google, akunmu belum punya password. Mengatur password di sini akan
          menambahkan password, sehingga kamu juga bisa login dengan email + password.
        </p>

        {isChangingPassword ? (
          <div className="space-y-4 pt-2 border-t border-zinc-200 dark:border-white/[0.08]">
            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Password Baru
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                autoComplete="new-password"
                className="w-full min-h-[48px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-base text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Konfirmasi Password Baru
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ketik ulang password baru"
                autoComplete="new-password"
                className="w-full min-h-[48px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-base text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
              />
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handlePasswordClick}
                disabled={changingPassword}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-base font-semibold disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Lock className="h-5 w-5" />
                <span>{changingPassword ? 'Mengubah...' : 'Simpan Password Baru'}</span>
              </button>
              <button
                type="button"
                onClick={cancelChangePassword}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] px-5 py-2 text-base font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="h-5 w-5" />
                <span>Batal</span>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsChangingPassword(true)}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-zinc-900 dark:border-[#FAFAFA] bg-white dark:bg-[#121215] px-5 py-2 text-base font-bold text-zinc-900 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <Lock className="h-5 w-5" />
            <span>Ubah Password</span>
          </button>
        )}
      </div>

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
            className="min-h-[48px] inline-flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-2 text-base font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
          >
            <LogOut className="h-5 w-5" />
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

      {/* Modal Konfirmasi Ubah Password — password baru diubah HANYA di sini */}
      {showPasswordConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        >
          <div
            className="fixed inset-0"
            onClick={() => setShowPasswordConfirm(false)}
          />
          <div className="relative z-10 w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#18181B] p-6 shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Lock className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Apakah anda yakin ingin merubah password akun anda?
              </h3>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Password lama tidak bisa dipakai lagi setelah diubah. Pastikan kamu ingat password barunya.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPasswordConfirm(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] text-sm font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                Tidak
              </button>
              <button
                type="button"
                onClick={handlePasswordConfirm}
                className="flex-1 min-h-[42px] rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:hover:bg-zinc-200 text-white dark:text-[#09090B] text-sm font-semibold transition-colors shadow-sm cursor-pointer"
              >
                Ya, Ubah password
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
