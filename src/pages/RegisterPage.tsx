import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, CreditCard, UserPlus } from 'lucide-react';
import { GoogleOAuthButton } from '../components/GoogleOAuthButton';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export const RegisterPage: React.FC = () => {
  const { register, loginWithGoogle } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setConfirmationMessage('');

    if (!name.trim()) {
      setError('Nama wajib diisi.');
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Masukkan alamat email yang valid.');
      return;
    }
    if (password.length < 6) {
      setError('Password minimal 6 karakter.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password dan Konfirmasi Password tidak sama.');
      return;
    }

    setSubmitting(true);
    const res = await register({ name, email, password });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || 'Gagal mendaftar.');
      return;
    }

    if (res.requiresEmailConfirmation) {
      setConfirmationMessage(
        res.message ||
          'Akun berhasil dibuat! Silakan cek inbox atau folder spam email kamu untuk mengonfirmasi akun sebelum login.'
      );
      showToast({
        type: 'info',
        title: 'Cek email kamu',
        description: 'Klik link verifikasi di email untuk mengaktifkan akun.',
      });
      return;
    }

    showToast({
      type: 'success',
      title: 'Registrasi berhasil',
      description: 'Akun baru telah dibuat dan langsung siap digunakan.',
    });
    navigate('/dashboard');
  };

  const handleGoogleRegister = async () => {
    setError('');
    setConfirmationMessage('');
    setGoogleSubmitting(true);
    const res = await loginWithGoogle();
    if (!res.ok) {
      setGoogleSubmitting(false);
      setError(res.error || 'Gagal menghubungkan ke akun Google.');
    }
  };

  return (
    <div className="min-h-screen bg-mist flex flex-col justify-center px-4 py-10">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-ink to-brand-500 text-white shadow-[0_4px_12px_rgba(67,97,238,0.35)]">
            <CreditCard className="h-6 w-6" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Finance Insight
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Personal Financial Management & Business Intelligence
          </p>
        </div>

        <div className="card-glass p-6 sm:p-8 shadow-xs space-y-6">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Buat Akun Baru
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Daftarkan akun untuk mulai mencatat transaksi dan target keuangan Anda.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
            >
              {error}
            </div>
          )}

          {confirmationMessage && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 space-y-2"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{confirmationMessage}</span>
              </div>
              <div className="pl-6">
                <Link
                  to="/login"
                  className="text-xs font-semibold underline hover:opacity-80"
                >
                  Ke halaman Login
                </Link>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="reg-name"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Nama
              </label>
              <input
                id="reg-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nama lengkap"
                required
                className="w-full min-h-[44px] rounded-xl border border-brand-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="reg-email"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Email
              </label>
              <input
                id="reg-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@email.com"
                required
                className="w-full min-h-[44px] rounded-xl border border-brand-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="reg-password"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Password (min. 6 karakter)
              </label>
              <input
                id="reg-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                required
                minLength={6}
                className="w-full min-h-[44px] rounded-xl border border-brand-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="reg-confirm"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Konfirmasi Password
              </label>
              <input
                id="reg-confirm"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi password"
                required
                minLength={6}
                className="w-full min-h-[44px] rounded-xl border border-brand-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || googleSubmitting}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] px-4 py-2.5 text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer"
            >
              <UserPlus className="h-4 w-4" />
              <span>{submitting ? 'Mendaftarkan...' : 'Daftar'}</span>
            </button>
          </form>

          <GoogleOAuthButton
            onClick={handleGoogleRegister}
            loading={googleSubmitting}
            disabled={submitting}
          />

          <p className="text-center text-sm text-slate-600">
            Sudah punya akun?{' '}
            <Link
              to="/login"
              className="font-semibold text-brand-600 hover:underline"
            >
              Login
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};
