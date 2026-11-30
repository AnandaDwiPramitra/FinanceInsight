import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  ensureDemoUserExists,
  getCurrentUser,
  getStoredTheme,
  getUsers,
  saveStoredTheme,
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
  syncSupabaseAuthUser,
  translateSupabaseAuthError,
} from '../services/supabaseService';
import { User } from '../types/finance';

function detectInitialRecoveryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const combined = `${window.location.search}${window.location.hash}`;
  return /[?&#]type=recovery(?:&|$)/i.test(combined);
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
  updateProfile: (params: {
    name: string;
    email: string;
    newPassword?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() =>
    detectInitialRecoveryUrl()
  );
  const [authRedirectError, setAuthRedirectError] = useState<string>(() =>
    detectInitialAuthErrorFromUrl()
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(() => getStoredTheme());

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
            seedUserFinanceData(synced.id, Boolean(synced.isDemo));
            setUser(synced);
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
    if (res.user) {
      seedUserFinanceData(res.user.id, Boolean(res.user.isDemo));
      setUser(res.user);
    }
    setIsPasswordRecovery(false);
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

  const updateProfile = useCallback(
    async (params: { name: string; email: string; newPassword?: string }) => {
      if (!user) return { ok: false, error: 'Tidak ada sesi aktif.' };
      const name = params.name.trim();
      const email = params.email.trim().toLowerCase();
      if (!name) return { ok: false, error: 'Nama tidak boleh kosong.' };
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, error: 'Format email tidak valid.' };
      }

      const updatedUser: User = {
        ...user,
        name,
        email,
      };

      setCurrentUser(updatedUser);
      setUser(updatedUser);
      return { ok: true };
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isPasswordRecovery,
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
