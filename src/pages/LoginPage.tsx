import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, CreditCard, KeyRound, LogIn, Mail } from 'lucide-react';
import { GoogleOAuthButton } from '../components/GoogleOAuthButton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

type LoginCardMode = 'login' | 'forgot';

export const LoginPage: React.FC = () => {
  const {
    login,
    loginWithGoogle,
    requestPasswordReset,
    isPasswordRecovery,
    completePasswordRecovery,
    cancelPasswordRecovery,
    authRedirectError,
    clearAuthRedirectError,
  } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<LoginCardMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

  useEffect(() => {
    if (authRedirectError) {
      setError(authRedirectError);
      clearAuthRedirectError();
    }
  }, [authRedirectError, clearAuthRedirectError]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Masukkan alamat email yang valid.');
      return;
    }
    if (!password) {
      setError('Password wajib diisi.');
      return;
    }

    setSubmitting(true);
    const res = await login(cleanEmail, password);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || 'Gagal login.');
      return;
    }

    showToast({ type: 'success', title: 'Login berhasil' });
    navigate('/dashboard');
  };

  const handleGoogleLogin = async () => {
    setError('');
    setInfoMessage('');
    setGoogleSubmitting(true);
    const res = await loginWithGoogle();
    if (!res.ok) {
      setGoogleSubmitting(false);
      setError(res.error || 'Gagal menghubungkan ke akun Google.');
    }
  };

  const handleOpenForgot = () => {
    setError('');
    setInfoMessage('');
    setResetEmail((prev) => email.trim() || prev);
    setMode('forgot');
  };

  const handleBackToLogin = () => {
    setError('');
    setInfoMessage('');
    setMode('login');
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    const cleanEmail = resetEmail.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Masukkan alamat email yang valid.');
      return;
    }

    setSubmitting(true);
    const res = await requestPasswordReset(cleanEmail);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || 'Gagal mengirim link ubah password.');
      return;
    }

    setInfoMessage(
      `Link ubah password sudah dikirim ke ${cleanEmail}. Cek inbox atau folder spam email kamu lalu klik linknya untuk membuat password baru.`
    );
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (newPassword.length < 6) {
      setError('Password baru minimal 6 karakter.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('Password baru dan konfirmasi password tidak sama.');
      return;
    }

    setSubmitting(true);
    const res = await completePasswordRecovery(newPassword);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || 'Gagal memperbarui password.');
      return;
    }

    // TIDAK auto-login / auto-dashboard. Tampilkan info sukses di form
    // login dan minta user login ulang manual dengan password barunya.
    setNewPassword('');
    setConfirmNewPassword('');
    setMode('login');
    setInfoMessage(
      'Password berhasil diubah. Silakan login lagi dengan password barumu.'
    );
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#09090B] flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-900 dark:bg-[#18181B] text-[#FAFAFA] shadow-sm">
            <CreditCard className="h-6 w-6" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-900 dark:text-[#FAFAFA]">
            Finance Insight
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Personal Financial Management & Business Intelligence
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 sm:p-8 shadow-xs space-y-6">
          {isPasswordRecovery ? (
            <>
              <div>
                <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Buat Password Baru
                </h2>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Masukkan password baru minimal 6 karakter untuk akun kamu.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleRecoverySubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="recovery-new-password"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Password Baru (min. 6 karakter)
                  </label>
                  <input
                    id="recovery-new-password"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    required
                    minLength={6}
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="recovery-confirm-password"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Konfirmasi Password Baru
                  </label>
                  <input
                    id="recovery-confirm-password"
                    type="password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Ulangi password baru"
                    required
                    minLength={6}
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2.5 text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <KeyRound className="h-4 w-4" />
                  <span>{submitting ? 'Menyimpan...' : 'Simpan Password Baru'}</span>
                </button>
              </form>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    void cancelPasswordRecovery();
                  }}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Kembali ke Login</span>
                </button>
              </div>
            </>
          ) : mode === 'forgot' ? (
            <>
              <div>
                <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Ubah Password
                </h2>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Masukkan email akunmu untuk menerima link ubah password.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              {infoMessage && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300 flex items-start gap-2.5"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="reset-email"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Email
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="nama@email.com"
                    required
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2.5 text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Mail className="h-4 w-4" />
                  <span>{submitting ? 'Mengirim...' : 'Kirim Link Ubah Password'}</span>
                </button>
              </form>

              <div className="text-center">
                <button
                  type="button"
                  onClick={handleBackToLogin}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Kembali ke Login</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div>
                <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
                  Masuk ke Akun
                </h2>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Masuk untuk mengelola catatan transaksi dan analitik keuangan Anda.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              {infoMessage && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300 flex items-start gap-2.5"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <form onSubmit={handleLoginSubmit}>
                <div className="mb-4">
                  <label
                    htmlFor="login-email"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    required
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password"
                    required
                    className="w-full min-h-[44px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-[#FAFAFA] focus:outline-none"
                  />
                  <div className="flex justify-end mt-1.5 mb-4">
                    <button
                      type="button"
                      onClick={handleOpenForgot}
                      className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-[#FAFAFA] hover:underline cursor-pointer"
                    >
                      Lupa password?
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || googleSubmitting}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2.5 text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <LogIn className="h-4 w-4" />
                  <span>{submitting ? 'Memproses...' : 'Login'}</span>
                </button>
              </form>

              <GoogleOAuthButton
                onClick={handleGoogleLogin}
                loading={googleSubmitting}
                disabled={submitting}
              />

              <p className="text-center text-sm text-zinc-600 dark:text-zinc-400">
                Belum punya akun?{' '}
                <Link
                  to="/register"
                  className="font-semibold text-zinc-900 dark:text-[#FAFAFA] hover:underline"
                >
                  Daftar
                </Link>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
