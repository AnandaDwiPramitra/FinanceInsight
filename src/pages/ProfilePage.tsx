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
  // (ikon pensil + teks, selebar kartu), BUKAN ikon pensil kecil.
  // - Kolom password baru & konfirmasi TIDAK muncul sebelum user menekan
  // tombol besar "Ubah Password".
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
        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
          Profil Pengguna
        </h2>
        <p className="mt-1 text-xs sm:text-sm text-slate-500">
          Kelola informasi akun dan keamanan profil Anda
        </p>
      </div>

      {/* Kartu 1 — Profil. Nama & email tampil SEKALI di sini. */}
      <div className="card-glass p-6 space-y-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-brand-100 bg-brand-100/60 text-brand-600">
            <UserIcon className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-lg font-bold text-slate-900 truncate">
              {user?.name}
            </p>
            <p className="text-sm text-slate-500 truncate">
              {user?.email}
            </p>
          </div>
        </div>

        {isEditingProfile ? (
          <form onSubmit={handleProfileSubmit} className="space-y-4 pt-2 border-t border-brand-100">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Nama
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full min-h-[48px] rounded-xl border border-brand-100 bg-white px-3.5 py-2 text-base text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full min-h-[48px] rounded-xl border border-brand-100 bg-white px-3.5 py-2 text-base text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <button
                type="submit"
                disabled={savingProfile}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] px-5 py-2 text-base font-semibold disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Save className="h-5 w-5" />
                <span>{savingProfile ? 'Menyimpan...' : 'Simpan Profil'}</span>
              </button>
              <button
                type="button"
                onClick={cancelEditProfile}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-brand-200 bg-white px-5 py-2 text-base font-semibold text-slate-700 hover:bg-brand-100/60 transition-colors cursor-pointer"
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
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-brand-600 bg-white px-5 py-2 text-base font-bold text-brand-600 hover:bg-brand-50 transition-colors cursor-pointer"
          >
            <Pencil className="h-5 w-5" />
            <span>Edit Profil</span>
          </button>
        )}
      </div>

      {/* Kartu 2 — Keamanan (Password). Kolom password tersembunyi sampai
          user menekan tombol besar "Ubah Password". */}
      <div className="card-glass p-6 space-y-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-brand-100 bg-brand-100/60 text-brand-600">
            <Lock className="h-7 w-7" />
          </div>
          <div>
            <p className="font-display text-lg font-bold text-slate-900">
              Keamanan
            </p>
            <p className="text-sm text-slate-500">
              Ubah password akun Anda
            </p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-slate-500">
          Kalau kamu login dengan Google, akunmu belum punya password. Mengatur password di sini akan
          menambahkan password, sehingga kamu juga bisa login dengan email + password.
        </p>

        {isChangingPassword ? (
          <div className="space-y-4 pt-2 border-t border-brand-100">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Password Baru
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                autoComplete="new-password"
                className="w-full min-h-[48px] rounded-xl border border-brand-100 bg-white px-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Konfirmasi Password Baru
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ketik ulang password baru"
                autoComplete="new-password"
                className="w-full min-h-[48px] rounded-xl border border-brand-100 bg-white px-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handlePasswordClick}
                disabled={changingPassword}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] px-5 py-2 text-base font-semibold disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Lock className="h-5 w-5" />
                <span>{changingPassword ? 'Mengubah...' : 'Simpan Password Baru'}</span>
              </button>
              <button
                type="button"
                onClick={cancelChangePassword}
                className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-brand-200 bg-white px-5 py-2 text-base font-semibold text-slate-700 hover:bg-brand-100/60 transition-colors cursor-pointer"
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
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border-2 border-brand-600 bg-white px-5 py-2 text-base font-bold text-brand-600 hover:bg-brand-50 transition-colors cursor-pointer"
          >
            <Lock className="h-5 w-5" />
            <span>Ubah Password</span>
          </button>
        )}
      </div>

      {/* Sesi Akun & Logout */}
      <div className="card-glass p-6 space-y-3">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900">
            Sesi Akun
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Keluar dari sesi akun Anda pada perangkat ini
          </p>
        </div>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            className="min-h-[48px] inline-flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-2 text-base font-semibold text-rose-600 hover:bg-rose-500/15 transition-colors cursor-pointer"
          >
            <LogOut className="h-5 w-5" />
            <span>Logout dari Akun</span>
          </button>
        </div>
      </div>

      <p className="flex items-start gap-2 text-xs text-slate-500 px-1">
        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-slate-500" />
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
          <div className="relative z-10 w-full max-w-sm card-glass p-6 shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600">
              <LogOut className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Apakah Anda yakin ingin logout?
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Sesi akun Anda akan diakhiri dan dialihkan kembali ke halaman login.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-brand-200 bg-white text-sm font-semibold text-slate-700 hover:bg-brand-100/60 transition-colors cursor-pointer"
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
          <div className="relative z-10 w-full max-w-sm card-glass p-6 shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600">
              <Lock className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Apakah anda yakin ingin merubah password akun anda?
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Password lama tidak bisa dipakai lagi setelah diubah. Pastikan kamu ingat password barunya.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPasswordConfirm(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-brand-200 bg-white text-sm font-semibold text-slate-700 hover:bg-brand-100/60 transition-colors cursor-pointer"
              >
                Tidak
              </button>
              <button
                type="button"
                onClick={handlePasswordConfirm}
                className="flex-1 min-h-[42px] rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] text-sm font-semibold transition-colors shadow-sm cursor-pointer"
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
