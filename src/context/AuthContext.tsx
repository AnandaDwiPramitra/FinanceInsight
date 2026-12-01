import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ensureDemoUserExists,
  getCurrentUser,
  getStoredTheme,
  getUsers,
  saveStoredTheme,
  saveUsers,
  seedUserFinanceData,
  setCurrentUser,
} from '../services/storageService';
import { isSupabaseConfigured, supabase } from '../services/supabaseClient';
import {
  supabaseLogin,
  supabaseLogout,
  supabaseRegister,
  supabaseResetPasswordForEmail,
  supabaseSignInWithGoogle,
  supabaseUpdatePassword,
  supabaseUpdateProfileInfo,
  syncSupabaseAuthUser,
  translateSupabaseAuthError,
} from '../services/supabaseService';
import { User } from '../types/finance';
import { useToast } from './ToastContext';

function detectInitialRecoveryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const combined = `${window.location.search}${window.location.hash}`;
  return /[?&#]type=recovery(?:&|$)/i.test(combined);
}

// Tab konfirmasi ganti email: Supabase mengarahkan kembali ke Site URL
// dengan hash berisi type=email_change (aliran implicit, tanpa flowType
// khusus di supabaseClient). Dibaca SEKALI saat pertama render — sebelum
// listener auth sempat membersihkan token dari URL — supaya sinyalnya
// tidak hilang. Link kedaluwarsa/gagal datang dengan parameter error;
// itu BUKAN sukses, biarkan alur error yang sudah ada menanganinya.
function detectInitialEmailChangeUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const combined = `${window.location.search}${window.location.hash}`;
  if (!/[?&#]type=email_change(?:&|$)/i.test(combined)) return false;
  if (/[?&#](error_description|error)(=|&|$)/i.test(combined)) return false;
  return true;
}

function detectOAuthCallbackInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const combined = `${window.location.search}${window.location.hash}`;
  return /[?&#](access_token|refresh_token|code)=/i.test(combined);
}

function detectInitialAuthErrorFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const searchParams = new URLSearchParams(window.location.search);
  const hashStr = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hashParams = new URLSearchParams(hashStr.startsWith('/') ? '' : hashStr);
  const rawErr =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error') ||
    '';
  return rawErr ? translateSupabaseAuthError(rawErr) : '';
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  isEmailChangeSuccess: boolean;
  dismissEmailChangeSuccess: () => void;
  authRedirectError: string;
  clearAuthRedirectError: () => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  loginWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  loginDemo: () => Promise<{ ok: boolean; error?: string }>;
  register: (params: {
    name: string;
    email: string;
    password: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    requiresEmailConfirmation?: boolean;
    message?: string;
  }>;
  requestPasswordReset: (email: string) => Promise<{ ok: boolean; error?: string }>;
  completePasswordRecovery: (newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  cancelPasswordRecovery: () => Promise<void>;
  logout: () => Promise<void>;
  // Profil (nama+email) dan password DIPISAH. updateProfile dipertahankan
  // sebagai wrapper lama yang TIDAK menyentuh password sama sekali.
  updateProfile: (params: {
    name: string;
    email: string;
    newPassword?: string;
  }) => Promise<{ ok: boolean; error?: string; message?: string }>;
  updateProfileInfo: (params: {
    name: string;
    email: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    message?: string;
    requiresEmailConfirmation?: boolean;
  }>;
  changePassword: (newPassword: string) => Promise<{ ok: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() =>
    detectInitialRecoveryUrl()
  );
  // Layar sukses ganti email di tab konfirmasi. Dibaca sekali di awal
  // (lihat detectInitialEmailChangeUrl) supaya tetap tampil walau token
  // di URL sudah dibersihkan listener sesudahnya.
  const [isEmailChangeSuccess, setIsEmailChangeSuccess] = useState<boolean>(() =>
    detectInitialEmailChangeUrl()
  );
  // Email terakhir yang tampil di tab ini. Dipakai untuk mengenali
  // perubahan email dari tab lain (bukan sekadar login/refresh biasa).
  const lastKnownEmailRef = useRef<string | null>(null);
  const [authRedirectError, setAuthRedirectError] = useState<string>(() =>
    detectInitialAuthErrorFromUrl()
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(() => getStoredTheme());

  // Tutup layar sukses ganti email: bersihkan token dari URL lalu pindah
  // ke halaman utama DI TAB YANG SAMA. Tab tidak ditutup (browser tidak
  // mengizinkan website menutup tab yang dibuka pengguna sendiri).
  const dismissEmailChangeSuccess = useCallback(() => {
    setIsEmailChangeSuccess(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `${window.location.pathname}#/dashboard`);
    }
  }, []);

  useEffect(() => {
    if (user?.email) {
      lastKnownEmailRef.current = user.email.toLowerCase();
    }
  }, [user?.email]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveStoredTheme(theme);
  }, [theme]);

  useEffect(() => {
    let mounted = true;
    const hasRecoveryParam = detectInitialRecoveryUrl();
    const isOAuthCallback = detectOAuthCallbackInUrl();

    (async () => {
      await ensureDemoUserExists();

      if (isSupabaseConfigured) {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();

          if (!mounted) return;

          if (session?.user) {
            const synced = await syncSupabaseAuthUser(session.user);
            if (!mounted) return;
            seedUserFinanceData(synced.id, Boolean(synced.isDemo));
            setUser(synced);
            if (hasRecoveryParam) {
              setIsPasswordRecovery(true);
            }
            if (isOAuthCallback) {
              window.history.replaceState(null, '', `${window.location.pathname}#/dashboard`);
            }
            setLoading(false);
            return;
          }

          // Jika URL membawa token OAuth tetapi getSession() belum selesai memprosesnya,
          // biarkan loading tetap true agar onAuthStateChange (SIGNED_IN) yang menyelesaikannya
          if (isOAuthCallback) {
            return;
          }
        } catch {
          if (isOAuthCallback) return;
        }
      }

      const storedUser = getCurrentUser();
      if (mounted) {
        if (storedUser) {
          const allUsers = getUsers();
          const verified = allUsers.find((u) => u.id === storedUser.id) || storedUser;
          if (verified) {
            setUser(verified);
            seedUserFinanceData(verified.id, Boolean(verified.isDemo));
          } else {
            setCurrentUser(null);
          }
        }
        setLoading(false);
      }
    })();

    if (!isSupabaseConfigured) {
      return () => {
        mounted = false;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
        if (session?.user) {
          void syncSupabaseAuthUser(session.user).then((synced) => {
            if (!mounted) return;
            seedUserFinanceData(synced.id, false);
            setUser(synced);
            setLoading(false);
          });
        } else {
          setLoading(false);
        }
        return;
      }

      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        if (session?.user) {
          void syncSupabaseAuthUser(session.user).then((synced) => {
            if (!mounted) return;
            const prevEmail = lastKnownEmailRef.current;
            const nextEmail = (synced.email || '').toLowerCase();
            seedUserFinanceData(synced.id, Boolean(synced.isDemo));
            setUser(synced);
            // Email berubah — mis. dikonfirmasi dari tab lain. Beri tahu
            // user di tab ini (tab lama) tanpa reload dan tanpa pindah tab.
            // Di tab konfirmasi sendiri prevEmail masih kosong, jadi toast
            // tidak muncul dua kali (di sana sudah ada layar sukses).
            if (prevEmail && nextEmail && prevEmail !== nextEmail) {
              showToast({
                type: 'success',
                title: `Email berhasil diubah menjadi ${nextEmail}`,
              });
            }
            if (window.location.hash.includes('access_token')) {
              window.history.replaceState(null, '', `${window.location.pathname}#/dashboard`);
            }
            setLoading(false);
          });
        } else {
          setLoading(false);
        }
        return;
      }

      if (event === 'SIGNED_OUT') {
        lastKnownEmailRef.current = null;
        setCurrentUser(null);
        setUser(null);
        setIsPasswordRecovery(false);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const clearAuthRedirectError = useCallback(() => {
    setAuthRedirectError('');
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await supabaseLogin(email, password);
    if (!res.ok || !res.user) {
      return { ok: false, error: res.error || 'Gagal login.' };
    }

    setIsPasswordRecovery(false);
    seedUserFinanceData(res.user.id, Boolean(res.user.isDemo));
    setUser(res.user);
    return { ok: true };
  }, []);

  const loginWithGoogle = useCallback(async () => {
    return supabaseSignInWithGoogle();
  }, []);

  const loginDemo = useCallback(async () => {
    const users = await ensureDemoUserExists();
    const demo = users.find((u) => u.isDemo) || users[0];
    if (!demo) return { ok: false, error: 'Akun demo tidak ditemukan.' };
    setIsPasswordRecovery(false);
    setCurrentUser(demo);
    seedUserFinanceData(demo.id, true);
    setUser(demo);
    return { ok: true };
  }, []);

  const register = useCallback(
    async (params: { name: string; email: string; password: string }) => {
      const res = await supabaseRegister(params);
      if (!res.ok) {
        return { ok: false, error: res.error || 'Gagal mendaftar.' };
      }

      if (res.requiresEmailConfirmation || !res.user) {
        return {
          ok: true,
          requiresEmailConfirmation: true,
          message:
            res.message ||
            'Akun berhasil dibuat! Cek inbox atau folder spam email kamu untuk verifikasi sebelum login.',
        };
      }

      setIsPasswordRecovery(false);
      seedUserFinanceData(res.user.id, false);
      setUser(res.user);
      return { ok: true, requiresEmailConfirmation: false };
    },
    []
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    return supabaseResetPasswordForEmail(email);
  }, []);

  const completePasswordRecovery = useCallback(async (newPassword: string) => {
    const res = await supabaseUpdatePassword(newPassword);
    if (!res.ok) {
      return { ok: false, error: res.error || 'Gagal memperbarui password.' };
    }
    // JANGAN auto-login setelah reset: sesi recovery dari link email
    // adalah sesi sementara yang harus diakhiri. User WAJIB login ulang
    // manual dengan password barunya — halaman login menampilkan pesan
    // sukses dan form login biasa. Dulu, user langsung dilempar ke
    // dashboard tanpa login ulang, sehingga tidak jelas apakah password
    // baru benar-benar bisa dipakai untuk login.
    setIsPasswordRecovery(false);
    setCurrentUser(null);
    setUser(null);
    try {
      await supabaseLogout();
    } catch {
      // Abaikan jika sesi sudah berakhir
    }
    return { ok: true };
  }, []);

  const cancelPasswordRecovery = useCallback(async () => {
    setIsPasswordRecovery(false);
    setCurrentUser(null);
    setUser(null);
    await supabaseLogout();
  }, []);

  const logout = useCallback(async () => {
    setIsPasswordRecovery(false);
    setCurrentUser(null);
    setUser(null);

    if (typeof window !== 'undefined') {
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
          localStorage.removeItem(key);
        }
      });

      if (window.location.hash.includes('access_token')) {
        window.history.replaceState(null, '', window.location.pathname);
      }
      window.location.hash = '#/login';
    }

    try {
      await supabaseLogout();
    } catch {
      // Abaikan jika gagal karena sesi lokal sudah dibersihkan
    }
  }, []);

  // --- Profil (nama + email) — TERPISAH dari password ---
  const updateProfileInfo = useCallback(
    async (params: { name: string; email: string }) => {
      if (!user) return { ok: false, error: 'Tidak ada sesi aktif.' };
      const name = params.name.trim();
      const email = params.email.trim().toLowerCase();
      if (!name) return { ok: false, error: 'Nama tidak boleh kosong.' };
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, error: 'Format email tidak valid.' };
      }

      if (isSupabaseConfigured) {
        const res = await supabaseUpdateProfileInfo({ name, email });
        if (!res.ok) {
          return { ok: false, error: res.error || 'Gagal menyimpan profil.' };
        }
        if (res.user) {
          setUser(res.user);
        } else {
          const updatedUser: User = { ...user, name, email };
          setCurrentUser(updatedUser);
          setUser(updatedUser);
        }
        return {
          ok: true,
          message: res.message,
          requiresEmailConfirmation: res.requiresEmailConfirmation,
        };
      }

      // Mode lokal: simpan ke daftar users JUGA (bukan hanya current user),
      // supaya nama/email tidak balik lagi setelah refresh.
      const updatedUser: User = { ...user, name, email };
      const allUsers = getUsers();
      saveUsers(
        allUsers.some((u) => u.id === user.id)
          ? allUsers.map((u) => (u.id === user.id ? updatedUser : u))
          : [...allUsers, updatedUser]
      );
      setCurrentUser(updatedUser);
      setUser(updatedUser);
      return { ok: true };
    },
    [user]
  );

  // --- Password — TERPISAH dari profil ---
  // Dipanggil HANYA setelah user menekan "Ya, Ubah password" di popup
  // konfirmasi. Untuk akun login Google (tanpa password), ini MENAMBAH
  // password sehingga akun itu juga bisa login email+password.
  const changePassword = useCallback(async (newPassword: string) => {
    if (!user) return { ok: false, error: 'Tidak ada sesi aktif.' };
    if (newPassword.length < 6) {
      return { ok: false, error: 'Password baru minimal 6 karakter.' };
    }
    const res = await supabaseUpdatePassword(newPassword);
    if (!res.ok) {
      return { ok: false, error: res.error || 'Gagal mengubah password.' };
    }
    if (res.user) setUser(res.user);
    return { ok: true };
  }, [user]);

  // Wrapper lama: newPassword di sini sengaja DIABAIKAN — password hanya
  // berubah lewat changePassword() setelah konfirmasi. Ini mencegah
  // "sukses palsu" lama: toast sukses padahal password tidak berubah.
  const updateProfile = useCallback(
    async (params: { name: string; email: string; newPassword?: string }) => {
      void params.newPassword;
      return updateProfileInfo({ name: params.name, email: params.email });
    },
    [updateProfileInfo]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isPasswordRecovery,
        isEmailChangeSuccess,
        dismissEmailChangeSuccess,
        authRedirectError,
        clearAuthRedirectError,
        theme,
        toggleTheme,
        login,
        loginWithGoogle,
        loginDemo,
        register,
        requestPasswordReset,
        completePasswordRecovery,
        cancelPasswordRecovery,
        logout,
        updateProfile,
        updateProfileInfo,
        changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
