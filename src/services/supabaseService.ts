import { Account, BudgetLimit, SavingsGoal, Transaction, User } from '../types/finance';
import { isSupabaseConfigured, supabase, supabaseUrlError } from './supabaseClient';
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

export async function supabaseLogin(
  email: string,
  pass: string
): Promise<{ ok: boolean; user?: User; error?: string }> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  const normEmail = email.trim().toLowerCase();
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
      return { ok: false, error: error?.message || 'Login Supabase gagal.' };
    }

    // Ambil profil dari public.users
    const { data: profile } = await supabase
      .from('users')
      .select('*')
      .eq('id', data.user.id)
      .single();

    const userObj: User = {
      id: data.user.id,
      name: profile?.name || data.user.user_metadata?.name || 'User',
      email: data.user.email || normEmail,
      passwordHash: '',
      createdAt: profile?.created_at || data.user.created_at,
      isDemo: profile?.is_demo || false,
    };

    setCurrentUser(userObj);
    return { ok: true, user: userObj };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Kesalahan koneksi Supabase.' };
  }
}

export async function supabaseRegister(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{ ok: boolean; user?: User; error?: string }> {
  if (supabaseUrlError) {
    return { ok: false, error: supabaseUrlError };
  }
  const name = params.name.trim();
  const email = params.email.trim().toLowerCase();
  const password = params.password;

  if (USE_LOCAL_FALLBACK) {
    const users = await ensureDemoUserExists();
    if (users.some((u) => u.email.toLowerCase() === email)) {
      return { ok: false, error: 'Email sudah terdaftar.' };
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
    return { ok: true, user: newUser };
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
      return { ok: false, error: error?.message || 'Registrasi Supabase gagal.' };
    }

    const newUser: User = {
      id: data.user.id,
      name,
      email,
      passwordHash: '',
      createdAt: data.user.created_at,
      isDemo: false,
    };

    // Upsert ke tabel public.users
    await supabase.from('users').upsert({
      id: newUser.id,
      name: newUser.name,
      email: newUser.email,
      password_hash: '',
      created_at: newUser.createdAt,
      is_demo: false,
    });

    setCurrentUser(newUser);
    return { ok: true, user: newUser };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Kesalahan koneksi Supabase.' };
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
    const byId: Record<string, ReceiptMetaEntry> = {};
    const bySig: Record<string, ReceiptMetaEntry> = {};
    txs.forEach((t) => {
      const hasImg = Boolean(t.receiptImage);
      const hasItems = Array.isArray(t.receiptItems) && t.receiptItems.length > 0;
      if (hasImg || hasItems) {
        const entry: ReceiptMetaEntry = {
          ...(hasImg ? { receiptImage: t.receiptImage } : {}),
          ...(hasItems ? { receiptItems: t.receiptItems } : {}),
        };
        byId[String(t.id)] = entry;
        bySig[getReceiptSigKey(t)] = entry;
      }
    });
    if (Object.keys(byId).length === 0) {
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

    return data.map((t: any) => {
      const txId = Number(t.id) || Date.now();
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
      const sigKey = getReceiptSigKey(mapped);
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

export async function saveUserBudgetsToSupabase(userId: string, budgets: BudgetLimit[]): Promise<void> {
  saveUserBudgets(userId, budgets);
  if (USE_LOCAL_FALLBACK) return;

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
    if (delError) return;
    if (rows.length > 0) {
      await supabase.from('budgets').upsert(rows);
    }
  } catch {
    // Table may not exist yet in Supabase; local cache already persisted
  }
}
