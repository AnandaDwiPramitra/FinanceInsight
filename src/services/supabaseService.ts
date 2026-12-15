import { DEFAULT_CASH_ACCOUNT } from '../data/initialData';
import { Account, BudgetLimit, SavingsGoal, Transaction, User } from '../types/finance';
import { isSupabaseConfigured, supabase, supabaseUrlError } from './supabaseClient';
import type {
  BudgetRecommendation,
  EmergencyFundState,
  IncomeSource,
} from './financialPlanning';
import {
  clearBudgetPlan,
  loadBudgetPlan,
  loadEmergencyFund,
  loadIncomeSources,
  saveBudgetPlan,
  saveEmergencyFund,
  saveIncomeSources,
  type SavedBudgetPlan,
} from './planningStorage';
import {
  ensureDemoUserExists,
  getCurrentUser,
  getUsers,
  getUserAccounts,
  getUserBudgets,
  getUserCategories,
  getUserSavingsGoals,
  getUserTransactions,
  saveUserAccounts,
  saveUserBudgets,
  saveUserCategories,
  saveUserSavingsGoals,
  saveUserTransactions,
  saveUsers,
  setCurrentUser,
} from './storageService';

const USE_LOCAL_FALLBACK = !isSupabaseConfigured && !supabaseUrlError;

export function translateSupabaseAuthError(rawMessage: string): string {
  const msg = (rawMessage || '').trim();
  const lower = msg.toLowerCase();

  if (!msg) return 'Terjadi kesalahan autentikasi. Coba lagi ya.';
  if (lower.includes('invalid login credentials') || lower.includes('invalid_credentials')) {
    return 'Email atau password salah. Periksa kembali lalu coba lagi.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Email belum dikonfirmasi. Cek inbox atau folder spam email kamu ya.';
  }
  if (
    lower.includes('user already registered') ||
    lower.includes('already been registered') ||
    lower.includes('already exists')
  ) {
    return 'Email ini sudah terdaftar. Silakan login atau klik Lupa password?.';
  }
  if (lower.includes('password should be at least')) {
    return 'Password minimal 6 karakter.';
  }
  if (lower.includes('new password should be different')) {
    return 'Password baru harus berbeda dari password sebelumnya.';
  }
  if (lower.includes('unable to validate email') || lower.includes('invalid email')) {
    return 'Format email tidak valid.';
  }
  if (
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('only request this after')
  ) {
    return 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi ya.';
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Login Google belum diaktifkan di konfigurasi Supabase proyek ini.';
  }
  if (lower.includes('auth session missing') || lower.includes('session_not_found')) {
    return 'Sesi reset password sudah kedaluwarsa. Silakan minta link reset baru.';
  }
  return msg;
}

export async function syncSupabaseAuthUser(authUser: {
  id: string;
  email?: string | null;
  created_at?: string;
  user_metadata?: Record<string, unknown>;
}): Promise<User> {
  const fallbackName =
    (typeof authUser.user_metadata?.full_name === 'string' && authUser.user_metadata.full_name) ||
    (typeof authUser.user_metadata?.name === 'string' && authUser.user_metadata.name) ||
    (authUser.email ? authUser.email.split('@')[0] : 'User');

  let profileName = fallbackName;
  let profileCreatedAt = authUser.created_at || new Date().toISOString();
  let isDemo = false;

  try {
    const { data: profile } = await supabase
      .from('users')
      .select('name, created_at, is_demo')
      .eq('id', authUser.id)
      .maybeSingle();

    if (profile?.name) profileName = profile.name;
    if (profile?.created_at) profileCreatedAt = profile.created_at;
    if (typeof profile?.is_demo === 'boolean') isDemo = profile.is_demo;

    if (!profile) {
      await supabase.from('users').upsert({
        id: authUser.id,
        name: profileName,
        email: (authUser.email || '').toLowerCase(),
        password_hash: '',
        created_at: profileCreatedAt,
        is_demo: false,
      });
    }
  } catch {
    // Tetap gunakan metadata auth Supabase jika tabel users belum tersedia
  }

  const userObj: User = {
    id: authUser.id,
    name: profileName,
    email: (authUser.email || '').toLowerCase(),
    passwordHash: '',
    createdAt: profileCreatedAt,
    isDemo,
  };

  setCurrentUser(userObj);
  return userObj;
}

export async function supabaseLogin(
  email: string,
  pass: string
): Promise<{ ok: boolean; user?: User; error?: string }> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  const normEmail = email.trim().toLowerCase();
  if (!normEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    return { ok: false, error: 'Masukkan alamat email yang valid.' };
  }
  if (!pass) {
    return { ok: false, error: 'Password wajib diisi.' };
  }

  if (USE_LOCAL_FALLBACK) {
    // Fallback ke local storage auth jika credentials supabase belum diset
    const users = await ensureDemoUserExists();
    const target = users.find((u) => u.email.toLowerCase() === normEmail);
    if (!target) return { ok: false, error: 'Email belum terdaftar.' };
    setCurrentUser(target);
    return { ok: true, user: target };
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normEmail,
      password: pass,
    });
    if (error || !data.user) {
      return {
        ok: false,
        error: translateSupabaseAuthError(error?.message || 'Login Supabase gagal.'),
      };
    }

    const userObj = await syncSupabaseAuthUser(data.user);
    return { ok: true, user: userObj };
  } catch (err) {
    return {
      ok: false,
      error: translateSupabaseAuthError(
        err instanceof Error ? err.message : 'Kesalahan koneksi Supabase.'
      ),
    };
  }
}

export async function supabaseRegister(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{
  ok: boolean;
  user?: User;
  requiresEmailConfirmation?: boolean;
  message?: string;
  error?: string;
}> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  const name = params.name.trim();
  const email = params.email.trim().toLowerCase();
  const password = params.password;

  if (!name) return { ok: false, error: 'Nama wajib diisi.' };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Masukkan alamat email yang valid.' };
  }
  if (password.length < 6) {
    return { ok: false, error: 'Password minimal 6 karakter.' };
  }

  if (USE_LOCAL_FALLBACK) {
    const users = await ensureDemoUserExists();
    if (users.some((u) => u.email.toLowerCase() === email)) {
      return { ok: false, error: 'Email sudah terdaftar. Silakan login.' };
    }
    const newUser: User = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      email,
      passwordHash: '',
      createdAt: new Date().toISOString(),
      isDemo: false,
    };
    saveUsers([...users, newUser]);
    setCurrentUser(newUser);
    return { ok: true, user: newUser, requiresEmailConfirmation: false };
  }

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { name },
      },
    });

    if (error || !data.user) {
      return {
        ok: false,
        error: translateSupabaseAuthError(error?.message || 'Registrasi Supabase gagal.'),
      };
    }

    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        ok: false,
        error: 'Email ini sudah terdaftar. Silakan login atau klik Lupa password?.',
      };
    }

    // Jika konfirmasi email aktif di Supabase (data.session null), tampilkan pesan cek email tanpa masuk paksa
    if (!data.session) {
      return {
        ok: true,
        requiresEmailConfirmation: true,
        message:
          'Akun berhasil dibuat! Silakan cek inbox atau folder spam email kamu untuk mengonfirmasi akun sebelum login.',
      };
    }

    const newUser: User = {
      id: data.user.id,
      name,
      email,
      passwordHash: '',
      createdAt: data.user.created_at,
      isDemo: false,
    };

    try {
      await supabase.from('users').upsert({
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        password_hash: '',
        created_at: newUser.createdAt,
        is_demo: false,
      });
    } catch {
      // Abaikan jika tabel users belum dimigrasi
    }

    setCurrentUser(newUser);
    return { ok: true, user: newUser, requiresEmailConfirmation: false };
  } catch (err) {
    return {
      ok: false,
      error: translateSupabaseAuthError(
        err instanceof Error ? err.message : 'Kesalahan koneksi Supabase.'
      ),
    };
  }
}

export async function supabaseSignInWithGoogle(): Promise<{ ok: boolean; error?: string }> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  if (USE_LOCAL_FALLBACK) {
    return {
      ok: false,
      error: 'Login Google belum tersedia karena konfigurasi Supabase belum aktif.',
    };
  }

  try {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });
    if (error) {
      return { ok: false, error: translateSupabaseAuthError(error.message) };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: translateSupabaseAuthError(
        err instanceof Error ? err.message : 'Gagal menghubungkan ke akun Google.'
      ),
    };
  }
}

export async function supabaseResetPasswordForEmail(
  email: string
): Promise<{ ok: boolean; error?: string }> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  const normEmail = email.trim().toLowerCase();
  if (!normEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    return { ok: false, error: 'Masukkan alamat email yang valid.' };
  }
  if (USE_LOCAL_FALLBACK) {
    return {
      ok: false,
      error: 'Reset password via email memerlukan konfigurasi Supabase yang aktif.',
    };
  }

  try {
    const { error } = await supabase.auth.resetPasswordForEmail(normEmail, {
      redirectTo: window.location.origin,
    });
    if (error) {
      return { ok: false, error: translateSupabaseAuthError(error.message) };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: translateSupabaseAuthError(
        err instanceof Error ? err.message : 'Gagal mengirim link reset password.'
      ),
    };
  }
}

export async function supabaseUpdatePassword(
  newPassword: string
): Promise<{ ok: boolean; user?: User; error?: string }> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  if (newPassword.length < 6) {
    return { ok: false, error: 'Password baru minimal 6 karakter.' };
  }
  if (USE_LOCAL_FALLBACK) {
    return {
      ok: false,
      error: 'Pembaruan password memerlukan konfigurasi Supabase yang aktif.',
    };
  }

  try {
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      return { ok: false, error: translateSupabaseAuthError(error.message) };
    }
    if (data.user) {
      const userObj = await syncSupabaseAuthUser(data.user);
      return { ok: true, user: userObj };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: translateSupabaseAuthError(
        err instanceof Error ? err.message : 'Gagal menyimpan password baru.'
      ),
    };
  }
}

/**
 * Perbarui NAMA dan EMAIL profil (TERPISAH dari password).
 * - Nama: disimpan ke tabel `users` + user_metadata Supabase Auth.
 * - Email: lewat `supabase.auth.updateUser({ email })` — Supabase mengirim
 *   link konfirmasi ke email baru; email aktif baru berubah setelah
 *   dikonfirmasi. Kembalikan `requiresEmailConfirmation: true` dalam
 *   kasus itu, jangan klaim sukses penuh.
 * - Mode lokal (Supabase tidak terkonfigurasi): kembalikan error yang
 *   jujur, jangan pura-pura sukses.
 */
export async function supabaseUpdateProfileInfo(params: {
  name: string;
  email: string;
}): Promise<{
  ok: boolean;
  user?: User;
  error?: string;
  requiresEmailConfirmation?: boolean;
  message?: string;
}> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  const name = params.name.trim();
  const email = params.email.trim().toLowerCase();
  if (!name) return { ok: false, error: 'Nama tidak boleh kosong.' };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Format email tidak valid.' };
  }
  if (USE_LOCAL_FALLBACK) {
    return {
      ok: false,
      error: 'Perubahan profil memerlukan konfigurasi Supabase yang aktif.',
    };
  }

  try {
    const {
      data: { user: currentAuthUser },
    } = await supabase.auth.getUser();
    if (!currentAuthUser) {
      return { ok: false, error: 'Tidak ada sesi aktif. Silakan login ulang.' };
    }
    const emailChanged = (currentAuthUser.email || '').toLowerCase() !== email;

    // 1. Nama ke user_metadata (sumber fallback_name di syncSupabaseAuthUser)
    const { error: metaError } = await supabase.auth.updateUser({
      data: { full_name: name, name },
    });
    if (metaError) {
      return { ok: false, error: translateSupabaseAuthError(metaError.message) };
    }

    // 2. Nama ke tabel users
    const { error: tableError } = await supabase
      .from('users')
      .update({ name })
      .eq('id', currentAuthUser.id);
    if (tableError) {
      // Jangan gagalkan semuanya kalau tabel users belum ada / RLS;
      // metadata auth sudah tersimpan.
      console.warn('[supabase] gagal update tabel users:', tableError.message);
    }

    // 3. Email (kalau berubah): Supabase butuh konfirmasi di email baru.
    if (emailChanged) {
      const { error: emailError } = await supabase.auth.updateUser({ email });
      if (emailError) {
        return { ok: false, error: translateSupabaseAuthError(emailError.message) };
      }
      const userObj = await syncSupabaseAuthUser(currentAuthUser);
      return {
        ok: true,
        user: { ...userObj, name },
        requiresEmailConfirmation: true,
        message:
          'Nama berhasil disimpan. Link konfirmasi dikirim ke email baru — email aktif berubah setelah kamu mengonfirmasinya.',
      };
    }

    const synced = await syncSupabaseAuthUser(currentAuthUser);
    return { ok: true, user: synced };
  } catch (err) {
    return {
      ok: false,
      error: translateSupabaseAuthError(
        err instanceof Error ? err.message : 'Gagal menyimpan profil.'
      ),
    };
  }
}

export async function supabaseLogout(): Promise<void> {
  setCurrentUser(null);
  if (!USE_LOCAL_FALLBACK) {
    await supabase.auth.signOut();
  }
}

const RECEIPT_IMAGE_MAP_PREFIX = 'fi_receipt_images_';
const RECEIPT_META_MAP_PREFIX = 'fi_receipt_meta_';

interface ReceiptMetaEntry {
  receiptImage?: string;
  receiptItems?: string[];
}

function getReceiptSigKey(t: Pick<Transaction, 'tanggal' | 'keterangan' | 'masuk' | 'keluar'>): string {
  return `${t.tanggal}|${(t.keterangan || '').trim().toLowerCase()}|${Number(t.masuk) || 0}|${Number(t.keluar) || 0}`;
}

function loadLocalReceiptMetaMap(userId: string): {
  byId: Record<string, ReceiptMetaEntry>;
  bySig: Record<string, ReceiptMetaEntry>;
} {
  const byId: Record<string, ReceiptMetaEntry> = {};
  const bySig: Record<string, ReceiptMetaEntry> = {};

  try {
    const legacyRaw = localStorage.getItem(`${RECEIPT_IMAGE_MAP_PREFIX}${userId}`);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as {
        byId?: Record<string, string>;
        bySig?: Record<string, string>;
      };
      Object.entries(legacy?.byId || {}).forEach(([k, img]) => {
        if (img) byId[k] = { receiptImage: img };
      });
      Object.entries(legacy?.bySig || {}).forEach(([k, img]) => {
        if (img) bySig[k] = { receiptImage: img };
      });
    }
  } catch {
    // ignore legacy parse error
  }

  try {
    const raw = localStorage.getItem(`${RECEIPT_META_MAP_PREFIX}${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        byId?: Record<string, ReceiptMetaEntry>;
        bySig?: Record<string, ReceiptMetaEntry>;
      };
      Object.entries(parsed?.byId || {}).forEach(([k, val]) => {
        byId[k] = { ...(byId[k] || {}), ...(val || {}) };
      });
      Object.entries(parsed?.bySig || {}).forEach(([k, val]) => {
        bySig[k] = { ...(bySig[k] || {}), ...(val || {}) };
      });
    }
  } catch {
    // ignore parse error
  }

  return { byId, bySig };
}

function saveLocalReceiptMetaMap(userId: string, txs: Transaction[]): void {
  try {
    // Gabungkan dengan peta yang sudah tersimpan, JANGAN dibangun ulang
    // dari nol: foto struk hanya hidup di localStorage (kolom
    // receipt_image tidak ikut terkirim ke Supabase), dan id transaksi
    // berubah setiap sinkronisasi (Supabase memberi id baru). Kalau peta
    // dibangun ulang dari daftar transaksi yang fotonya belum ditempel
    // ulang, foto yang tadinya ada akan hilang permanen.
    const existing = loadLocalReceiptMetaMap(userId);
    const byId: Record<string, ReceiptMetaEntry> = { ...existing.byId };
    const bySig: Record<string, ReceiptMetaEntry> = { ...existing.bySig };

    const currentIds = new Set(txs.map((t) => String(t.id)));
    const currentSigs = new Set(txs.map((t) => getReceiptSigKey(t)));

    txs.forEach((t) => {
      const hasImg = Boolean(t.receiptImage);
      const hasItems = Array.isArray(t.receiptItems) && t.receiptItems.length > 0;
      const sig = getReceiptSigKey(t);
      if (hasImg || hasItems) {
        const entry: ReceiptMetaEntry = {
          ...(hasImg ? { receiptImage: t.receiptImage } : {}),
          ...(hasItems ? { receiptItems: t.receiptItems } : {}),
        };
        byId[String(t.id)] = entry;
        bySig[sig] = entry;
      } else {
        // Transaksi ini ada tapi fotonya tidak ikut di objek saat ini
        // (mis. baru dimuat dari Supabase sebelum foto ditempel ulang):
        // pertahankan foto lama dari peta berdasarkan tanda tangan, dan
        // perbaiki kunci id-nya ke id transaksi saat ini.
        const kept = bySig[sig];
        if (kept) {
          byId[String(t.id)] = kept;
        }
      }
    });

    // Buang entri yang tidak lagi cocok dengan transaksi mana pun
    // (mis. transaksi sudah dihapus).
    Object.keys(byId).forEach((k) => {
      if (!currentIds.has(k)) delete byId[k];
    });
    Object.keys(bySig).forEach((k) => {
      if (!currentSigs.has(k)) delete bySig[k];
    });

    if (Object.keys(byId).length === 0 && Object.keys(bySig).length === 0) {
      localStorage.removeItem(`${RECEIPT_META_MAP_PREFIX}${userId}`);
      localStorage.removeItem(`${RECEIPT_IMAGE_MAP_PREFIX}${userId}`);
    } else {
      localStorage.setItem(`${RECEIPT_META_MAP_PREFIX}${userId}`, JSON.stringify({ byId, bySig }));
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export async function fetchUserTransactionsFromSupabase(userId: string): Promise<Transaction[]> {
  if (USE_LOCAL_FALLBACK) {
    return getUserTransactions(userId);
  }
  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('tanggal', { ascending: true });

    if (error || !data) return getUserTransactions(userId);

    const localMeta = loadLocalReceiptMetaMap(userId);
    const localTxs = getUserTransactions(userId);
    const localById = new Map<number, ReceiptMetaEntry>();
    localTxs.forEach((lt) => {
      if (lt.receiptImage || (lt.receiptItems && lt.receiptItems.length > 0)) {
        localById.set(lt.id, {
          receiptImage: lt.receiptImage,
          receiptItems: lt.receiptItems,
        });
      }
    });

    // ID stabil: server memberi id baru setiap kali seluruh tabel
    // dihapus + dimasukkan ulang (save), jadi id server TIDAK boleh
    // dipakai sebagai identitas di aplikasi — kalau dipakai, halaman
    // detail (URL /transactions/:id), tautan target tabungan, dan peta
    // foto struk bisa kehilangan jejak setelah sinkronisasi (mis.
    // setelah pindah aplikasi lalu sesi disegarkan). Cocokkan tiap
    // baris server dengan transaksi lokal lewat signature
    // (tanggal|keterangan|masuk|keluar) dan pakai id lokalnya; baris
    // yang tidak cocok mendapat id baru yang berlanjut dari id lokal
    // terbesar.
    const localBySig = new Map<string, Transaction[]>();
    localTxs.forEach((lt) => {
      const k = getReceiptSigKey(lt);
      const arr = localBySig.get(k);
      if (arr) arr.push(lt);
      else localBySig.set(k, [lt]);
    });
    const usedLocalIds = new Set<number>();
    let nextFreshId =
      localTxs.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;

    return data.map((t: any) => {
      const sigKey = getReceiptSigKey({
        tanggal: t.tanggal,
        keterangan: t.keterangan,
        masuk: Number(t.masuk) || 0,
        keluar: Number(t.keluar) || 0,
      });
      const candidates = localBySig.get(sigKey) || [];
      const match = candidates.find((c) => !usedLocalIds.has(Number(c.id)));
      let txId: number;
      if (match) {
        txId = Number(match.id);
        usedLocalIds.add(txId);
      } else {
        txId = nextFreshId;
        nextFreshId += 1;
      }
      const mapped: Transaction = {
        id: txId,
        tanggal: t.tanggal,
        tipe: t.tipe,
        kategori: t.kategori,
        metode: t.metode,
        akun: t.akun,
        masuk: Number(t.masuk) || 0,
        keluar: Number(t.keluar) || 0,
        keterangan: t.keterangan,
        jenisPengeluaran: t.jenis_pengeluaran || 'Kebutuhan',
        bulan: t.bulan,
        importedSaldo: t.imported_saldo !== null ? Number(t.imported_saldo) : undefined,
        transferId: t.transfer_id || undefined,
      };
      const localEntry = localById.get(txId);
      const idEntry = localMeta.byId[String(txId)];
      const sigEntry = localMeta.bySig[sigKey];

      const attachedImg =
        (typeof t.receipt_image === 'string' && t.receipt_image) ||
        localEntry?.receiptImage ||
        idEntry?.receiptImage ||
        sigEntry?.receiptImage;
      if (attachedImg) {
        mapped.receiptImage = attachedImg;
      }

      const attachedItems =
        (Array.isArray(t.receipt_items) && t.receipt_items.length > 0
          ? t.receipt_items
          : undefined) ||
        localEntry?.receiptItems ||
        idEntry?.receiptItems ||
        sigEntry?.receiptItems;
      if (attachedItems && attachedItems.length > 0) {
        mapped.receiptItems = attachedItems;
      }

      return mapped;
    });
  } catch {
    return getUserTransactions(userId);
  }
}

export async function saveUserTransactionsToSupabase(
  userId: string,
  txs: Transaction[]
): Promise<{ ok: boolean; error?: string }> {
  saveUserTransactions(userId, txs); // sinkron ke local cache
  saveLocalReceiptMetaMap(userId, txs);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const rows = txs.map((t) => ({
      user_id: userId,
      tanggal: t.tanggal,
      tipe: t.tipe,
      kategori: t.kategori,
      metode: t.metode,
      akun: t.akun,
      masuk: t.masuk,
      keluar: t.keluar,
      keterangan: t.keterangan,
      jenis_pengeluaran: t.jenisPengeluaran,
      bulan: t.bulan || null,
      imported_saldo: t.importedSaldo ?? null,
      transfer_id: t.transferId || null,
    }));

    // Hapus data lama user ini lalu masukkan batch baru
    const { error: delError } = await supabase
      .from('transactions')
      .delete()
      .eq('user_id', userId);
    if (delError) {
      return { ok: false, error: delError.message };
    }
    if (rows.length > 0) {
      const { error: insError } = await supabase.from('transactions').insert(rows);
      if (insError) {
        return { ok: false, error: insError.message };
      }
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron transaksi ke Supabase';
    console.error('Gagal sync transaksi ke Supabase:', err);
    return { ok: false, error: message };
  }
}

export async function fetchUserAccountsFromSupabase(userId: string): Promise<Account[]> {
  if (USE_LOCAL_FALLBACK) {
    return getUserAccounts(userId);
  }
  try {
    const { data, error } = await supabase
      .from('accounts')
      .select('*')
      .eq('user_id', userId);

    if (error || !data || data.length === 0) {
      return getUserAccounts(userId);
    }

    return data.map((a: any) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      initialBalance: Number(a.initial_balance) || 0,
      note: a.note || '',
    }));
  } catch {
    return getUserAccounts(userId);
  }
}

export async function saveUserAccountsToSupabase(
  userId: string,
  accs: Account[]
): Promise<{ ok: boolean; error?: string }> {
  saveUserAccounts(userId, accs);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const rows = accs.map((a) => ({
      id: a.id,
      user_id: userId,
      name: a.name,
      type: a.type,
      initial_balance: a.initialBalance,
      note: a.note || null,
    }));

    const { error: delError } = await supabase
      .from('accounts')
      .delete()
      .eq('user_id', userId);
    if (delError) {
      return { ok: false, error: delError.message };
    }
    if (rows.length > 0) {
      const { error: upsertError } = await supabase.from('accounts').upsert(rows);
      if (upsertError) {
        return { ok: false, error: upsertError.message };
      }
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron akun ke Supabase';
    console.error('Gagal sync akun ke Supabase:', err);
    return { ok: false, error: message };
  }
}

export async function fetchUserSavingsGoalsFromSupabase(userId: string): Promise<SavingsGoal[]> {
  if (USE_LOCAL_FALLBACK) {
    return getUserSavingsGoals(userId);
  }
  try {
    const { data, error } = await supabase
      .from('savings_goals')
      .select('*')
      .eq('user_id', userId);

    if (error || !data) return getUserSavingsGoals(userId);

    return data.map((g: any) => ({
      id: g.id,
      name: g.name,
      periodKey: g.period_key,
      targetAmount: Number(g.target_amount) || 0,
      manualSaved: Number(g.manual_saved) || 0,
      targetDate: g.target_date,
    }));
  } catch {
    return getUserSavingsGoals(userId);
  }
}

export async function saveUserSavingsGoalsToSupabase(
  userId: string,
  goals: SavingsGoal[]
): Promise<{ ok: boolean; error?: string }> {
  saveUserSavingsGoals(userId, goals);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const rows = goals.map((g) => ({
      id: g.id,
      user_id: userId,
      name: g.name,
      period_key: g.periodKey,
      target_amount: g.targetAmount,
      manual_saved: g.manualSaved,
      target_date: g.targetDate,
    }));

    const { error: delError } = await supabase
      .from('savings_goals')
      .delete()
      .eq('user_id', userId);
    if (delError) {
      return { ok: false, error: delError.message };
    }
    if (rows.length > 0) {
      const { error: upsertError } = await supabase.from('savings_goals').upsert(rows);
      if (upsertError) {
        return { ok: false, error: upsertError.message };
      }
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron target tabungan ke Supabase';
    console.error('Gagal sync savings goals ke Supabase:', err);
    return { ok: false, error: message };
  }
}

export async function fetchUserBudgetsFromSupabase(userId: string): Promise<BudgetLimit[]> {
  if (USE_LOCAL_FALLBACK) {
    return getUserBudgets(userId);
  }
  try {
    const { data, error } = await supabase
      .from('budgets')
      .select('*')
      .eq('user_id', userId);

    if (error || !data) return getUserBudgets(userId);

    return data.map((b: any) => ({
      id: String(b.id),
      category: String(b.category || 'Keseluruhan'),
      monthlyLimit: Number(b.monthly_limit) || 0,
      periodKey: b.period_key || 'all',
      updatedAt: b.updated_at || new Date().toISOString(),
    }));
  } catch {
    return getUserBudgets(userId);
  }
}

export async function saveUserBudgetsToSupabase(
  userId: string,
  budgets: BudgetLimit[]
): Promise<{ ok: boolean; error?: string }> {
  saveUserBudgets(userId, budgets);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const rows = budgets.map((b) => ({
      id: b.id,
      user_id: userId,
      category: b.category,
      monthly_limit: b.monthlyLimit,
      period_key: b.periodKey || 'all',
      updated_at: b.updatedAt,
    }));

    const { error: delError } = await supabase.from('budgets').delete().eq('user_id', userId);
    if (delError) return { ok: false, error: delError.message };
    if (rows.length > 0) {
      const { error: upsertError } = await supabase.from('budgets').upsert(rows);
      if (upsertError) return { ok: false, error: upsertError.message };
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron anggaran ke Supabase';
    return { ok: false, error: message };
  }
}

// ---------- Perencanaan Keuangan (Supabase + fallback lokal) ----------
// Dipakai banyak pengguna: data perencanaan tersimpan di Supabase per user_id
// supaya bisa dibuka dari perangkat mana saja. Kalau tabelnya belum dibuat
// di Supabase (404) atau tidak ada internet, otomatis pakai data lokal di
// perangkat — aplikasi tetap jalan, dan mulai tersinkron begitu tabelnya ada.
// Tabel: income_sources, emergency_fund, budget_plans.

export async function fetchIncomeSourcesFromSupabase(userId: string): Promise<IncomeSource[]> {
  if (USE_LOCAL_FALLBACK) return loadIncomeSources(userId);
  try {
    const { data, error } = await supabase
      .from('income_sources')
      .select('*')
      .eq('user_id', userId);

    if (error || !data) return loadIncomeSources(userId);

    return data.map((r: any) => ({
      id: String(r.id),
      name: String(r.name || 'Pendapatan'),
      amount: Number(r.amount) || 0,
      frequency: r.frequency || 'monthly',
      receiveDate: r.receive_date || undefined,
      isFixed: r.is_fixed !== false,
      isRoutine: r.is_routine !== false,
      category: String(r.category || 'Lainnya'),
      note: r.note || undefined,
      createdAt: r.created_at || new Date().toISOString(),
    }));
  } catch {
    return loadIncomeSources(userId);
  }
}

export async function saveIncomeSourcesToSupabase(
  userId: string,
  sources: IncomeSource[]
): Promise<{ ok: boolean; error?: string }> {
  saveIncomeSources(userId, sources);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const rows = sources.map((s) => ({
      id: s.id,
      user_id: userId,
      name: s.name,
      amount: s.amount,
      frequency: s.frequency,
      receive_date: s.receiveDate || null,
      is_fixed: s.isFixed,
      is_routine: s.isRoutine,
      category: s.category,
      note: s.note || null,
      created_at: s.createdAt,
    }));

    const { error: delError } = await supabase
      .from('income_sources')
      .delete()
      .eq('user_id', userId);
    if (delError) return { ok: false, error: delError.message };
    if (rows.length > 0) {
      const { error: upsertError } = await supabase.from('income_sources').upsert(rows);
      if (upsertError) return { ok: false, error: upsertError.message };
    }
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron sumber pendapatan ke Supabase';
    return { ok: false, error: message };
  }
}

export async function fetchEmergencyFundFromSupabase(
  userId: string
): Promise<EmergencyFundState | null> {
  if (USE_LOCAL_FALLBACK) return loadEmergencyFund(userId);
  try {
    const { data, error } = await supabase
      .from('emergency_fund')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return loadEmergencyFund(userId);

    return {
      targetMonths: Number(data.target_months) || 6,
      mandatoryMonthly: Number(data.mandatory_monthly) || 0,
      currentAmount: Number(data.current_amount) || 0,
      monthlyContribution: Number(data.monthly_contribution) || 0,
      history: Array.isArray(data.history) ? data.history : [],
      updatedAt: data.updated_at || new Date().toISOString(),
    };
  } catch {
    return loadEmergencyFund(userId);
  }
}

export async function saveEmergencyFundToSupabase(
  userId: string,
  state: EmergencyFundState
): Promise<{ ok: boolean; error?: string }> {
  saveEmergencyFund(userId, state);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const { error } = await supabase.from('emergency_fund').upsert({
      user_id: userId,
      target_months: state.targetMonths,
      mandatory_monthly: state.mandatoryMonthly,
      current_amount: state.currentAmount,
      monthly_contribution: state.monthlyContribution,
      history: state.history,
      updated_at: state.updatedAt,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron dana darurat ke Supabase';
    return { ok: false, error: message };
  }
}

export async function fetchBudgetPlanFromSupabase(
  userId: string
): Promise<SavedBudgetPlan | null> {
  if (USE_LOCAL_FALLBACK) return loadBudgetPlan(userId);
  try {
    const { data, error } = await supabase
      .from('budget_plans')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return loadBudgetPlan(userId);

    if (!Array.isArray(data.categories)) return loadBudgetPlan(userId);
    return {
      categories: data.categories,
      totalAllocated: Number(data.total_allocated) || 0,
      incomeUsed: Number(data.income_used) || 0,
      remaining: Number(data.remaining) || 0,
      updatedAt: data.updated_at || new Date().toISOString(),
    };
  } catch {
    return loadBudgetPlan(userId);
  }
}

export async function saveBudgetPlanToSupabase(
  userId: string,
  rec: BudgetRecommendation
): Promise<{ ok: boolean; error?: string }> {
  saveBudgetPlan(userId, rec);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const { error } = await supabase.from('budget_plans').upsert({
      user_id: userId,
      categories: rec.categories,
      total_allocated: rec.totalAllocated,
      income_used: rec.incomeUsed,
      remaining: rec.remaining,
      updated_at: new Date().toISOString(),
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal sinkron rencana anggaran ke Supabase';
    return { ok: false, error: message };
  }
}

export async function deleteBudgetPlanFromSupabase(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  clearBudgetPlan(userId);
  if (USE_LOCAL_FALLBACK) return { ok: true };

  try {
    const { error } = await supabase.from('budget_plans').delete().eq('user_id', userId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menghapus rencana anggaran di Supabase';
    return { ok: false, error: message };
  }
}

export async function resetAllUserDataInSupabase(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanAccounts: Account[] = [{ ...DEFAULT_CASH_ACCOUNT }];

  saveUserTransactions(userId, []);
  saveLocalReceiptMetaMap(userId, []);
  saveUserAccounts(userId, cleanAccounts);
  saveUserSavingsGoals(userId, []);
  saveUserBudgets(userId, []);
  saveIncomeSources(userId, []);
  saveEmergencyFund(userId, {
    targetMonths: 6,
    mandatoryMonthly: 0,
    currentAmount: 0,
    monthlyContribution: 0,
    history: [],
    updatedAt: new Date().toISOString(),
  });
  clearBudgetPlan(userId);

  if (USE_LOCAL_FALLBACK) {
    return { ok: true };
  }

  try {
    const [txRes, goalsRes, accRes] = await Promise.all([
      supabase.from('transactions').delete().eq('user_id', userId),
      supabase.from('savings_goals').delete().eq('user_id', userId),
      supabase.from('accounts').delete().eq('user_id', userId),
    ]);

    if (txRes.error) return { ok: false, error: txRes.error.message };
    if (goalsRes.error) return { ok: false, error: goalsRes.error.message };
    if (accRes.error) return { ok: false, error: accRes.error.message };

    const { error: defaultAccErr } = await supabase.from('accounts').upsert([
      {
        id: DEFAULT_CASH_ACCOUNT.id,
        user_id: userId,
        name: DEFAULT_CASH_ACCOUNT.name,
        type: DEFAULT_CASH_ACCOUNT.type,
        initial_balance: DEFAULT_CASH_ACCOUNT.initialBalance,
        note: DEFAULT_CASH_ACCOUNT.note || null,
      },
    ]);
    if (defaultAccErr) return { ok: false, error: defaultAccErr.message };

    // Budgets table may be optional depending on schema migration; ignore missing-table errors safely
    try {
      await supabase.from('budgets').delete().eq('user_id', userId);
    } catch {
      // ignore optional budgets table error
    }

    // Tabel perencanaan juga opsional (dibuat belakangan); abaikan kalau belum ada.
    try {
      await supabase.from('income_sources').delete().eq('user_id', userId);
      await supabase.from('emergency_fund').delete().eq('user_id', userId);
      await supabase.from('budget_plans').delete().eq('user_id', userId);
    } catch {
      // ignore optional planning tables error
    }

    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mereset data di Supabase';
    return { ok: false, error: message };
  }
}
