import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CASH_ACCOUNT } from '../data/initialData';
import {
  applyAutoBalancingToAccounts,
  buildAccountsFromTransactions,
  detectDominantSavingsAccount,
  formatCategoryLabel,
  isMatchedSavingsRow,
  isPrincipalSavingsDepositRow,
} from '../services/importService';
import {
  clearAllUserTransactionData,
  getLastImportSummary,
  getStoredSavingsGoals,
  getUserAccounts,
  getUserBudgets,
  getUserTransactions,
  resetUserDemoData,
  saveLastImportSummary,
  saveUserAccounts,
  saveUserBudgets,
  saveUserCategories,
  saveUserSavingsGoals,
  saveUserTransactions,
} from '../services/storageService';
import {
  fetchUserTransactionsFromSupabase,
  saveUserTransactionsToSupabase,
  fetchUserAccountsFromSupabase,
  saveUserAccountsToSupabase,
  fetchUserSavingsGoalsFromSupabase,
  saveUserSavingsGoalsToSupabase,
  fetchUserBudgetsFromSupabase,
  saveUserBudgetsToSupabase,
  resetAllUserDataInSupabase,
} from '../services/supabaseService';
import {
  clearPendingSync,
  getPendingSync,
  hasPendingSync,
  isNetworkErrorMessage,
  markPendingSync,
  type PendingEntity,
} from '../services/offlineSyncService';
import { patternMonthlySavingsFromDeposits } from '../services/financialPlanning';
import {
  Account,
  AccountType,
  AccountWithBalance,
  BudgetLimit,
  DatasetValidationReport,
  HealthScoreResult,
  ImportSummary,
  InsightItem,
  OptimizationResult,
  PeriodOption,
  PredictionResult,
  SavingsGoal,
  SavingsGoalProgress,
  Transaction,
  TransactionType,
  TransactionWithBalance,
} from '../types/finance';
import {
  buildCategoryExpenseData,
  buildMoneyActivityData,
  buildNeedsVsWantsData,
  buildPaymentMethodData,
  buildTrendData,
  computeAccountBalances,
  computeActualSavingsTotal,
  computeFinancialHealthScore,
  computeKpis,
  computeSavingsProgress,
  computeTransactionsWithBalance,
  filterTransactionsByPeriod,
  getAvailablePeriods,
  KpiSummary,
  resolveTransactionPeriodKey,
} from '../utils/calculations';
import { computePeriodComparison, generateFinancialInsights, PeriodComparison } from '../utils/insights';
import { computeOptimization } from '../utils/optimization';
import { computeSharedForecast, SharedForecast } from '../utils/forecast';
import { validateFinanceDataset } from '../utils/validation';
import { formatMoney, getMonthLabel, MONTH_LOOKUP } from '../utils/formatMoney';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

export const STANDARD_EXPENSE_CATEGORIES: string[] = [
  'Makanan & Minuman',
  'Transportasi',
  'Kebutuhan Harian',
  'Skincare',
  'Internet',
  'Tagihan',
  'Kesehatan',
  'Pendidikan',
  'Perbaikan',
  'Hiburan',
  'Lainnya',
];

export const STANDARD_INCOME_CATEGORIES: string[] = [
  'Gaji / Uang Saku',
  'Bonus / Hadiah',
  'Penjualan / Usaha',
  'Lainnya',
];

const TYPED_CATEGORIES_KEY = 'fi_typed_categories_by_user';
const SAVINGS_GOAL_ACCOUNTS_KEY = 'fi_savings_goal_accounts_by_user';
const AUTO_BALANCE_KEY = 'fi_autobalance_enabled_by_user';
const LAST_SYNC_KEY_PREFIX = 'fi_last_sync_';

function readLastSyncedAt(userId: string): string | null {
  try {
    return localStorage.getItem(`${LAST_SYNC_KEY_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

function writeLastSyncedAt(userId: string, iso: string): void {
  try {
    localStorage.setItem(`${LAST_SYNC_KEY_PREFIX}${userId}`, iso);
  } catch {
    // Abaikan.
  }
}

const INCOME_ONLY_LOWER = new Set([
  'gaji / uang saku',
  'bonus / hadiah',
  'penjualan / usaha',
  'pemasukan',
  'tabungan',
]);

const EXPENSE_ONLY_LOWER = new Set([
  'makanan & minuman',
  'makanan dan minuman',
  'transportasi',
  'kebutuhan harian',
  'kebutuhan pribadi',
  'tagihan & internet',
  'kesehatan',
  'skincare',
  'belanja',
  'internet',
  'tabungan',
  'hiburan',
]);

export function isWorkbookSavingsTransaction(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan'>
): boolean {
  return isMatchedSavingsRow(t);
}

/**
 * Matches actual savings deposit rows (Setor Tabungan / Tabungan category),
 * excluding generic bank interest rows like Bunga Tabungan from monthly deposit targets.
 */
export function isWorkbookSavingsDepositTransaction(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan'>
): boolean {
  return isPrincipalSavingsDepositRow(t);
}

export function getLastDayOfMonthISO(periodKey: string): string {
  const match = periodKey.match(/^(\d{4})-(\d{2})$/);
  if (!match) return '';
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const lastDay = new Date(year, month, 0).getDate();
  return `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`;
}

export function inferGoalTargetMonth(params: {
  name: string;
  targetDate?: string;
  periodKey?: string;
  transactions: Transaction[];
}): string | null {
  const { name, targetDate = '', periodKey = '', transactions } = params;
  const cleanName = (name || '').trim();

  // 1. Check explicit YYYY-MM inside goal title
  const ymMatch = cleanName.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (ymMatch) {
    return `${ymMatch[1]}-${ymMatch[2].padStart(2, '0')}`;
  }

  // 2. Check month name (Indonesian or English) inside goal title (e.g. "September 2026" or "Tabungan September")
  const tokens = cleanName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let matchedMonthNum: number | null = null;
  for (const token of tokens) {
    if (MONTH_LOOKUP[token]) {
      matchedMonthNum = MONTH_LOOKUP[token];
      break;
    }
  }

  if (matchedMonthNum !== null) {
    const mm = String(matchedMonthNum).padStart(2, '0');
    const yearMatch = cleanName.match(/\b(20\d{2})\b/);
    if (yearMatch) {
      return `${yearMatch[1]}-${mm}`;
    }

    // Look for existing savings transactions in that calendar month across imported data
    const savingsYears = transactions
      .filter((t) => isWorkbookSavingsTransaction(t))
      .map((t) => resolveTransactionPeriodKey(t))
      .filter((pk) => pk.endsWith(`-${mm}`))
      .sort();
    if (savingsYears.length > 0) {
      return savingsYears[savingsYears.length - 1];
    }

    const anyTxYears = transactions
      .map((t) => resolveTransactionPeriodKey(t))
      .filter((pk) => pk.endsWith(`-${mm}`))
      .sort();
    if (anyTxYears.length > 0) {
      return anyTxYears[anyTxYears.length - 1];
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(targetDate.trim())) {
      return `${targetDate.trim().slice(0, 4)}-${mm}`;
    }
    if (/^\d{4}-\d{2}$/.test(periodKey.trim())) {
      return `${periodKey.trim().slice(0, 4)}-${mm}`;
    }
    return `${new Date().getFullYear()}-${mm}`;
  }

  // 3. Check goal deadline month (YYYY-MM-DD -> YYYY-MM)
  const cleanDeadline = targetDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDeadline)) {
    return cleanDeadline.slice(0, 7);
  }

  // 4. Check explicit periodKey (YYYY-MM)
  const cleanPeriod = periodKey.trim();
  if (/^\d{4}-\d{2}$/.test(cleanPeriod)) {
    return cleanPeriod;
  }

  return null;
}

export function getGoalChronologicalSortKey(
  goal: Pick<SavingsGoal, 'name' | 'targetDate' | 'periodKey'>,
  transactions: Transaction[] = []
): string {
  const cleanDeadline = (goal.targetDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDeadline)) {
    return cleanDeadline;
  }
  const cleanPeriod = (goal.periodKey || '').trim();
  if (/^\d{4}-\d{2}$/.test(cleanPeriod)) {
    return getLastDayOfMonthISO(cleanPeriod);
  }
  const inferred = inferGoalTargetMonth({
    name: goal.name,
    targetDate: cleanDeadline,
    periodKey: cleanPeriod,
    transactions,
  });
  if (inferred && /^\d{4}-\d{2}$/.test(inferred)) {
    return getLastDayOfMonthISO(inferred);
  }
  return '9999-12-31';
}

export function computeMatchedSavingsForMonth(
  monthKey: string,
  transactions: Transaction[]
): { amount: number; matchedTxs: Transaction[]; suggestedAccount?: string } {
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) {
    return { amount: 0, matchedTxs: [] };
  }
  const matchedTxs = transactions.filter((t) => {
    if (!isWorkbookSavingsTransaction(t)) return false;
    if (resolveTransactionPeriodKey(t) !== monthKey) return false;
    const amt = (Number(t.masuk) || 0) > 0 ? Number(t.masuk) : Number(t.keluar) || 0;
    return amt > 0;
  });

  const amount = computeSavingsRowsTotal(matchedTxs);
  const nonCash = matchedTxs.find((t) => t.akun && t.akun.trim().toLowerCase() !== 'cash');
  return {
    amount,
    matchedTxs,
    suggestedAccount: nonCash?.akun?.trim() || matchedTxs[0]?.akun?.trim(),
  };
}

export function computeSavingsRowsTotal(savingsRows: Transaction[]): number {
  if (savingsRows.length === 0) return 0;

  const byTransferId = new Map<string, Transaction[]>();
  const noTransferIdRows: Transaction[] = [];

  savingsRows.forEach((t) => {
    if (t.transferId) {
      const list = byTransferId.get(t.transferId) || [];
      list.push(t);
      byTransferId.set(t.transferId, list);
    } else {
      noTransferIdRows.push(t);
    }
  });

  let total = 0;

  // 1. Group by transferId: count once per group so debit & credit legs are not double-counted
  byTransferId.forEach((group) => {
    const bankIn = group
      .filter((g) => (Number(g.masuk) || 0) > 0)
      .reduce((s, g) => s + (Number(g.masuk) || 0), 0);
    if (bankIn > 0) {
      total += bankIn;
    } else {
      const maxSingle = group.reduce(
        (m, g) => Math.max(m, Number(g.keluar) || 0, Number(g.masuk) || 0),
        0
      );
      total += maxSingle;
    }
  });

  // 2. Unpaired rows: pair Cash out with Bank/SeaBank in on the same date and amount
  const cashOutPairs = new Map<string, number>();
  const bankInPairs = new Map<string, number>();

  noTransferIdRows.forEach((t) => {
    const akun = (t.akun || '').toLowerCase().trim();
    const isCash = akun === 'cash' || akun === 'tunai';
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    if (isCash && keluar > 0) {
      const k = `${t.tanggal}|${keluar}`;
      cashOutPairs.set(k, (cashOutPairs.get(k) || 0) + 1);
    } else if (!isCash && masuk > 0) {
      const k = `${t.tanggal}|${masuk}`;
      bankInPairs.set(k, (bankInPairs.get(k) || 0) + 1);
    }
  });

  const skipCashCount = new Map<string, number>();
  cashOutPairs.forEach((cashCount, key) => {
    const bCount = bankInPairs.get(key) || 0;
    const paired = Math.min(cashCount, bCount);
    if (paired > 0) skipCashCount.set(key, paired);
  });

  noTransferIdRows.forEach((t) => {
    const akun = (t.akun || '').toLowerCase().trim();
    const isCash = akun === 'cash' || akun === 'tunai';
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    const amt = keluar > 0 ? keluar : masuk;
    if (isCash && keluar > 0) {
      const k = `${t.tanggal}|${keluar}`;
      const skip = skipCashCount.get(k) || 0;
      if (skip > 0) {
        skipCashCount.set(k, skip - 1);
        return;
      }
    }
    total += amt;
  });

  return total;
}

function readSavingsGoalAccountsMap(): Record<string, Record<string, string>> {
  try {
    const raw = localStorage.getItem(SAVINGS_GOAL_ACCOUNTS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, Record<string, string>>;
  } catch {
    return {};
  }
}

function writeSavingsGoalAccountsForUser(
  userId: string,
  goalAccounts: Record<string, string>
): void {
  const map = readSavingsGoalAccountsMap();
  map[userId] = goalAccounts;
  localStorage.setItem(SAVINGS_GOAL_ACCOUNTS_KEY, JSON.stringify(map));
}

function readSavingsGoalTxMap(): Record<string, Record<string, number[]>> {
  try {
    const raw = localStorage.getItem('fi_savings_goal_tx_map_by_user');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeSavingsGoalTxMapForUser(userId: string, map: Record<string, number[]>): void {
  const all = readSavingsGoalTxMap();
  all[userId] = map;
  localStorage.setItem('fi_savings_goal_tx_map_by_user', JSON.stringify(all));
}

function ensurePermanentCashAccount(list: Account[]): Account[] {
  const hasCash = list.some(
    (a) => a.type === 'Cash' || a.name.trim().toLowerCase() === 'cash'
  );
  if (hasCash) {
    return [...list].sort((a, b) => {
      const aIsCash = a.type === 'Cash' || a.name.trim().toLowerCase() === 'cash';
      const bIsCash = b.type === 'Cash' || b.name.trim().toLowerCase() === 'cash';
      if (aIsCash && !bIsCash) return -1;
      if (bIsCash && !aIsCash) return 1;
      return 0;
    });
  }
  return [{ ...DEFAULT_CASH_ACCOUNT }, ...list];
}

interface StoredTypedCategories {
  expense: string[];
  income: string[];
}

function readTypedCategoriesMap(): Record<string, StoredTypedCategories> {
  try {
    const raw = localStorage.getItem(TYPED_CATEGORIES_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, StoredTypedCategories>;
  } catch {
    return {};
  }
}

function writeTypedCategoriesForUser(
  userId: string,
  expense: string[],
  income: string[]
): void {
  const map = readTypedCategoriesMap();
  map[userId] = { expense, income };
  localStorage.setItem(TYPED_CATEGORIES_KEY, JSON.stringify(map));
  saveUserCategories(userId, dedupeSimple([...expense, ...income]));
}

function wipeCustomCategoryKeysInStorage(userId: string): void {
  try {
    const map = readTypedCategoriesMap();
    delete map[userId];
    localStorage.setItem(TYPED_CATEGORIES_KEY, JSON.stringify(map));

    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && /custom.?categor/i.test(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors
  }
  saveUserCategories(userId, [...STANDARD_EXPENSE_CATEGORIES]);
}

function dedupeSimple(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  items.forEach((raw) => {
    const formatted = formatCategoryLabel(raw);
    const key = formatted.toLowerCase();
    if (!formatted || seen.has(key)) return;
    seen.add(key);
    out.push(formatted);
  });
  return out;
}

function dedupeTypedCategories(
  base: string[],
  extras: string[],
  oppositeOnlyLower: Set<string>
): string[] {
  const seen = new Set<string>();
  const core: string[] = [];
  const custom: string[] = [];

  base.forEach((item) => {
    if (item.toLowerCase() === 'lainnya') return;
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      core.push(item);
    }
  });

  extras.forEach((raw) => {
    const formatted = formatCategoryLabel(raw);
    const key = formatted.toLowerCase();
    if (!formatted || key === 'lainnya' || oppositeOnlyLower.has(key) || seen.has(key)) {
      return;
    }
    seen.add(key);
    custom.push(formatted);
  });

  return [...core, ...custom, 'Lainnya'];
}

export function parseRawNumber(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  }
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatThousands(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const digits =
    typeof value === 'number'
      ? Number.isFinite(value)
        ? String(Math.max(0, Math.round(value)))
        : ''
      : String(value).replace(/\D/g, '');
  if (!digits) return '';
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

interface FinanceContextValue {
  transactions: Transaction[];
  transactionsWithBalance: TransactionWithBalance[];
  filteredTransactions: Transaction[];
  filteredTransactionsWithBalance: TransactionWithBalance[];
  accounts: Account[];
  accountsWithBalance: AccountWithBalance[];
  cashBalance: number;
  shopeePayBalance: number;
  seaBankBalance: number;
  bankBalance: number;
  ewalletBalance: number;
  digitalBalance: number;
  liquidBalance: number;
  totalAccountBalance: number;
  /** True sampai data awal selesai dimuat dari server. Selama true dan
   * belum ada data sama sekali, halaman menampilkan layar loading —
   * bukan angka 0 palsu. */
  isDataLoading: boolean;
  /** Kapan data terakhir berhasil disinkronkan dari Supabase (ISO string),
   * atau null kalau belum pernah tersinkron di perangkat ini. Dipakai
   * untuk penanda "Data terakhir diperbarui ..." supaya data lama tidak
   * ditampilkan seolah-olah real-time. */
  lastSyncedAt: string | null;
  autoBalanceEnabled: boolean;
  setAutoBalanceEnabled: (enabled: boolean) => void;
  savingsGoals: SavingsGoal[];
  savingsGoalAccounts: Record<string, string>;
  goalsProgress: SavingsGoalProgress[];
  budgets: BudgetLimit[];
  activeSavingsTarget: number;
  activeSavingsCollected: number;
  activeSavingsPercentage: number;
  categories: string[];
  expenseCategories: string[];
  incomeCategories: string[];
  selectedPeriod: string;
  setSelectedPeriod: (period: string) => void;
  availablePeriods: PeriodOption[];
  kpi: KpiSummary;
  trendData: ReturnType<typeof buildTrendData>;
  categoryExpenseData: ReturnType<typeof buildCategoryExpenseData>;
  paymentMethodData: ReturnType<typeof buildPaymentMethodData>;
  needsVsWantsData: ReturnType<typeof buildNeedsVsWantsData>;
  moneyActivityData: ReturnType<typeof buildMoneyActivityData>;
  insights: InsightItem[];
  periodComparison: PeriodComparison;
  optimization: OptimizationResult;
  prediction: PredictionResult;
  /** Satu sumber perhitungan prediksi (hybrid + regresi) untuk semua halaman. */
  sharedForecast: SharedForecast;
  /** Target tabungan aman maksimal dari Optimasi yang diterapkan ke Adaptif. */
  safeSavingsOverride: number | null;
  setSafeSavingsOverride: (value: number | null) => void;
  healthScore: HealthScoreResult;
  validationReport: DatasetValidationReport;
  lastImportSummary: ImportSummary | null;
  addTransaction: (tx: Omit<Transaction, 'id'>) => Transaction;
  bulkImportTransactions: (
    rows: Omit<Transaction, 'id'>[],
    options?: {
      replaceExisting?: boolean;
      summary?: ImportSummary;
      savingsMode?: 'auto' | 'manual';
      balanceMode?: 'auto' | 'pure';
    }
  ) => number;
  updateTransaction: (tx: Transaction) => void;
  deleteTransaction: (id: number) => void;
  addCategory: (name: string, tipe?: TransactionType) => void;
  addAccount: (acc: Omit<Account, 'id'>) => Account;
  updateAccount: (acc: Account) => void;
  deleteAccount: (id: string) => void;
  addSavingsGoal: (
    goal: Omit<SavingsGoal, 'id'>,
    storageAccount?: string
  ) => { ok: boolean; error?: string; goal?: SavingsGoal };
  updateSavingsGoal: (
    goal: SavingsGoal,
    storageAccount?: string
  ) => { ok: boolean; error?: string };
  deleteSavingsGoal: (id: string) => void;
  setBudgetLimit: (params: {
    category: string;
    monthlyLimit: number;
    periodKey?: string;
  }) => BudgetLimit;
  deleteBudgetLimit: (categoryOrId: string) => boolean;
  linkGoalDeposit: (goalId: string, tx: Omit<Transaction, 'id'>) => Transaction;
  linkTransactionToGoal: (goalId: string, txId: number) => void;
  addTransferPair: (params: {
    fromAccount: string;
    toAccount: string;
    amount: number;
    date?: string;
    note?: string;
  }) => { outgoing: Transaction; incoming: Transaction; transferId: string };
  resetDemoData: () => void;
  resetAllData: () => Promise<{ ok: boolean; error?: string }>;
}

const FinanceContext = createContext<FinanceContextValue | undefined>(undefined);

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [savingsGoals, setSavingsGoals] = useState<SavingsGoal[]>([]);
  const [budgets, setBudgets] = useState<BudgetLimit[]>([]);
  // Mulai true supaya dasbor tidak sempat menampilkan angka 0 sebelum
  // data pertama tiba (dari cache lokal atau server).
  const [isDataLoading, setIsDataLoading] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [savingsGoalAccounts, setSavingsGoalAccounts] = useState<Record<string, string>>({});
  const [savingsGoalTxMap, setSavingsGoalTxMap] = useState<Record<string, number[]>>({});
  const [expenseCategories, setExpenseCategories] = useState<string[]>([
    ...STANDARD_EXPENSE_CATEGORIES,
  ]);
  const [incomeCategories, setIncomeCategories] = useState<string[]>([
    ...STANDARD_INCOME_CATEGORIES,
  ]);
  const [lastImportSummary, setLastImportSummary] = useState<ImportSummary | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<string>('all');
  const [autoBalanceEnabled, setAutoBalanceEnabledState] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(AUTO_BALANCE_KEY);
      if (raw !== null) return raw === 'true';
    } catch {}
    return true;
  });

  const setAutoBalanceEnabled = useCallback(
    (enabled: boolean) => {
      setAutoBalanceEnabledState(enabled);
      try {
        localStorage.setItem(AUTO_BALANCE_KEY, String(enabled));
        if (user) {
          localStorage.setItem(`${AUTO_BALANCE_KEY}_${user.id}`, String(enabled));
        }
      } catch {}
    },
    [user]
  );

  // Target tabungan aman maksimal dari halaman Optimasi yang diterapkan ke
  // halaman Adaptif (tombol "Gunakan Batas Aman Maksimal"). Disimpan per
  // pengguna di localStorage; null = pakai target tabungan aktif biasa.
  const [safeSavingsOverride, setSafeSavingsOverrideState] = useState<number | null>(null);
  useEffect(() => {
    if (!user) {
      setSafeSavingsOverrideState(null);
      return;
    }
    try {
      const raw = localStorage.getItem(`fi_safe_savings_override_${user.id}`);
      setSafeSavingsOverrideState(raw ? Number(raw) || null : null);
    } catch {
      setSafeSavingsOverrideState(null);
    }
  }, [user]);
  const setSafeSavingsOverride = useCallback(
    (value: number | null) => {
      setSafeSavingsOverrideState(value);
      if (!user) return;
      try {
        const key = `fi_safe_savings_override_${user.id}`;
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(Math.max(0, Math.round(value))));
      } catch {}
    },
    [user]
  );

  const transactionsRef = useRef<Transaction[]>(transactions);
  const accountsRef = useRef<Account[]>(accounts);
  const savingsGoalsRef = useRef<SavingsGoal[]>(savingsGoals);
  const budgetsRef = useRef<BudgetLimit[]>(budgets);
  const savingsGoalAccountsRef = useRef<Record<string, string>>(savingsGoalAccounts);
  const savingsGoalTxMapRef = useRef<Record<string, number[]>>(savingsGoalTxMap);
  const expenseCategoriesRef = useRef<string[]>(expenseCategories);
  const incomeCategoriesRef = useRef<string[]>(incomeCategories);
  const { showToast } = useToast();

  const categories = useMemo(
    () => dedupeSimple([...expenseCategories, ...incomeCategories]),
    [expenseCategories, incomeCategories]
  );

  // Turunan daftar kategori dari transaksi (dipakai jalur cache lokal
  // maupun jalur server — isinya harus sama persis di kedua jalur).
  const deriveTypedCategories = (tx: Transaction[], userId: string) => {
    const typedMap = readTypedCategoriesMap();
    const storedTyped = typedMap[userId];

    let nextExp = [...STANDARD_EXPENSE_CATEGORIES];
    let nextInc = [...STANDARD_INCOME_CATEGORIES];

    const hasLegacyOrDisallowed =
      storedTyped &&
      (storedTyped.expense.some((c) => {
        const l = c.toLowerCase();
        return l === 'uang kuliah' || l === 'makanan kucing' || l === 'tabungan';
      }) ||
        storedTyped.income.some((c) => {
          const l = c.toLowerCase();
          return l === 'uang harian' || l === 'jatah';
        }));

    if (tx.length === 0 && (!storedTyped || hasLegacyOrDisallowed)) {
      wipeCustomCategoryKeysInStorage(userId);
    } else {
      const txExpenseCats = tx
        .filter((t) => t.tipe === 'Pengeluaran')
        .map((t) => t.kategori);
      const txIncomeCats = tx
        .filter((t) => t.tipe === 'Pemasukan')
        .map((t) => t.kategori);

      nextExp = dedupeTypedCategories(
        STANDARD_EXPENSE_CATEGORIES,
        [...(storedTyped?.expense || []), ...txExpenseCats],
        INCOME_ONLY_LOWER
      );
      nextInc = dedupeTypedCategories(
        STANDARD_INCOME_CATEGORIES,
        [...(storedTyped?.income || []), ...txIncomeCats],
        EXPENSE_ONLY_LOWER
      );
      writeTypedCategoriesForUser(userId, nextExp, nextInc);
    }

    return { nextExp, nextInc };
  };

  useEffect(() => {
    let mounted = true;
    if (!user) {
      transactionsRef.current = [];
      accountsRef.current = [];
      savingsGoalsRef.current = [];
      budgetsRef.current = [];
      savingsGoalAccountsRef.current = {};
      savingsGoalTxMapRef.current = {};
      expenseCategoriesRef.current = [...STANDARD_EXPENSE_CATEGORIES];
      incomeCategoriesRef.current = [...STANDARD_INCOME_CATEGORIES];
      setTransactions([]);
      setAccounts([]);
      setSavingsGoals([]);
      setBudgets([]);
      setSavingsGoalAccounts({});
      setSavingsGoalTxMap({});
      setExpenseCategories([...STANDARD_EXPENSE_CATEGORIES]);
      setIncomeCategories([...STANDARD_INCOME_CATEGORIES]);
      setLastImportSummary(null);
      setSelectedPeriod('all');
      setIsDataLoading(false);
      return;
    }

    setIsDataLoading(true);
    // Tampilkan waktu sinkronisasi terakhir yang tersimpan (supaya penanda
    // "Data terakhir diperbarui ..." muncul walau sinkronisasi baru belum
    // selesai).
    setLastSyncedAt(readLastSyncedAt(user.id));

    // Pengaman: jangan biarkan layar loading menggantung kalau jaringan macet.
    const loadingFallbackTimer = window.setTimeout(() => {
      if (mounted) setIsDataLoading(false);
    }, 8000);

    // 1) Tampilkan dulu data dari cache lokal (sinkron, tanpa tunggu
    // jaringan). Setiap penyimpanan ke Supabase juga menulis salinan
    // lokal yang sama persis, jadi cache ini sama dengan data terakhir
    // yang tampil — bukan angka 0.
    const cachedTx = getUserTransactions(user.id);
    const cachedAcc = getUserAccounts(user.id);
    const cachedGoals = getStoredSavingsGoals(user.id);
    const cachedBudgets = getUserBudgets(user.id);
    if (
      cachedTx.length > 0 ||
      cachedAcc.length > 0 ||
      (cachedGoals && cachedGoals.length > 0) ||
      cachedBudgets.length > 0
    ) {
      const cachedUserTx = cachedTx.map((t) => {
        if (t.tipe === 'Pemasukan' && String(t.jenisPengeluaran || '').toLowerCase().trim() === 'tidak berlaku') {
          return { ...t, jenisPengeluaran: 'Pemasukan' as const };
        }
        return t;
      });
      const cachedUserAcc = ensurePermanentCashAccount(cachedAcc);
      const cachedSortedGoals = [...(cachedGoals ?? [])].sort((a, b) =>
        getGoalChronologicalSortKey(a, cachedUserTx).localeCompare(
          getGoalChronologicalSortKey(b, cachedUserTx)
        )
      );
      const { nextExp, nextInc } = deriveTypedCategories(cachedUserTx, user.id);
      const goalAccountsMap = readSavingsGoalAccountsMap()[user.id] || {};
      const goalTxMap = readSavingsGoalTxMap()[user.id] || {};

      transactionsRef.current = cachedUserTx;
      accountsRef.current = cachedUserAcc;
      savingsGoalsRef.current = cachedSortedGoals;
      budgetsRef.current = cachedBudgets;
      savingsGoalAccountsRef.current = goalAccountsMap;
      savingsGoalTxMapRef.current = goalTxMap;
      expenseCategoriesRef.current = nextExp;
      incomeCategoriesRef.current = nextInc;

      setTransactions(cachedUserTx);
      setAccounts(cachedUserAcc);
      setSavingsGoals(cachedSortedGoals);
      setBudgets(cachedBudgets);
      setSavingsGoalAccounts(goalAccountsMap);
      setSavingsGoalTxMap(goalTxMap);
      setExpenseCategories(nextExp);
      setIncomeCategories(nextInc);
      setLastImportSummary(getLastImportSummary(user.id));
      setSelectedPeriod('all');
      const userAutoBal = localStorage.getItem(`${AUTO_BALANCE_KEY}_${user.id}`);
      if (userAutoBal !== null) {
        setAutoBalanceEnabledState(userAutoBal === 'true');
      }
    }

    // 2) Ambil data terbaru dari server — keempatnya paralel (bukan
    // satu-satu) supaya tunggunya lebih singkat — lalu segarkan cache
    // lokal dengan data tersebut untuk login berikutnya.
    (async () => {
      try {
        const [rawTx, rawUserAcc, userGoals, userBudgets] = await Promise.all([
          fetchUserTransactionsFromSupabase(user.id),
          fetchUserAccountsFromSupabase(user.id),
          fetchUserSavingsGoalsFromSupabase(user.id),
          fetchUserBudgetsFromSupabase(user.id),
        ]);
        if (!mounted) return;

        const userTx = rawTx.map((t) => {
          if (t.tipe === 'Pemasukan' && String(t.jenisPengeluaran || '').toLowerCase().trim() === 'tidak berlaku') {
            return { ...t, jenisPengeluaran: 'Pemasukan' as const };
          }
          return t;
        });

        const userAcc = ensurePermanentCashAccount(rawUserAcc);
        if (userAcc.length !== rawUserAcc.length) {
          saveUserAccountsToSupabase(user.id, userAcc);
        }

        const sortedGoals = [...userGoals].sort((a, b) =>
          getGoalChronologicalSortKey(a, userTx).localeCompare(
            getGoalChronologicalSortKey(b, userTx)
          )
        );
        const goalAccountsMap = readSavingsGoalAccountsMap()[user.id] || {};
        const goalTxMap = readSavingsGoalTxMap()[user.id] || {};
        const { nextExp, nextInc } = deriveTypedCategories(userTx, user.id);
        const userImportSummary = getLastImportSummary(user.id);

        transactionsRef.current = userTx;
        accountsRef.current = userAcc;
        savingsGoalsRef.current = sortedGoals;
        budgetsRef.current = userBudgets;
        savingsGoalAccountsRef.current = goalAccountsMap;
        savingsGoalTxMapRef.current = goalTxMap;
        expenseCategoriesRef.current = nextExp;
        incomeCategoriesRef.current = nextInc;

        setTransactions(userTx);
        setAccounts(userAcc);
        setSavingsGoals(sortedGoals);
        setBudgets(userBudgets);
        setSavingsGoalAccounts(goalAccountsMap);
        setSavingsGoalTxMap(goalTxMap);
        setExpenseCategories(nextExp);
        setIncomeCategories(nextInc);
        setLastImportSummary(userImportSummary);
        setSelectedPeriod('all');
        const userAutoBal = localStorage.getItem(`${AUTO_BALANCE_KEY}_${user.id}`);
        if (userAutoBal !== null) {
          setAutoBalanceEnabledState(userAutoBal === 'true');
        }

        // Segarkan cache lokal agar login berikutnya langsung tampil.
        saveUserTransactions(user.id, userTx);
        saveUserAccounts(user.id, userAcc);
        saveUserSavingsGoals(user.id, sortedGoals);
        saveUserBudgets(user.id, userBudgets);
        // Catat waktu sinkronisasi berhasil (untuk penanda "Data terakhir
        // diperbarui ...").
        const syncedAt = new Date().toISOString();
        writeLastSyncedAt(user.id, syncedAt);
        setLastSyncedAt(syncedAt);
      } finally {
        if (mounted) setIsDataLoading(false);
      }
    })();

    return () => {
      mounted = false;
      window.clearTimeout(loadingFallbackTimer);
    };
  }, [user]);

  const persistTransactions = useCallback(
    (next: Transaction[]) => {
      const prev = transactionsRef.current;
      transactionsRef.current = next;
      setTransactions(next);
      if (user) {
        void saveUserTransactionsToSupabase(user.id, next).then((res) => {
          if (!res.ok) {
            // Gagal karena jaringan/offline: JANGAN kembalikan perubahan.
            // Transaksi tetap tersimpan di cache lokal dan diantrekan untuk
            // disinkronkan begitu internet kembali (offline-first).
            if (isNetworkErrorMessage(res.error)) {
              markPendingSync(user.id, 'transactions');
              showToast({
                type: 'info',
                title: 'Disimpan offline',
                description:
                  'Transaksi tersimpan di perangkat ini dan akan disinkronkan ke Supabase begitu internet kembali.',
              });
              return;
            }
            if (transactionsRef.current === next) {
              transactionsRef.current = prev;
              setTransactions(prev);
              saveUserTransactions(user.id, prev);
            }
            showToast({
              type: 'error',
              title: 'Gagal menyimpan transaksi ke Supabase',
              description: res.error || 'Perubahan dikembalikan ke kondisi sebelumnya.',
            });
          } else {
            clearPendingSync(user.id, 'transactions');
          }
        });
      }
    },
    [user, showToast]
  );

  const persistAccounts = useCallback(
    (next: Account[]) => {
      const prev = accountsRef.current;
      accountsRef.current = next;
      setAccounts(next);
      if (user) {
        void saveUserAccountsToSupabase(user.id, next).then((res) => {
          if (!res.ok) {
            // Gagal karena jaringan/offline: tahan perubahan di cache lokal
            // dan antrekan sinkronisasi (offline-first), jangan kembalikan.
            if (isNetworkErrorMessage(res.error)) {
              markPendingSync(user.id, 'accounts');
              showToast({
                type: 'info',
                title: 'Disimpan offline',
                description:
                  'Perubahan akun tersimpan di perangkat ini dan akan disinkronkan ke Supabase begitu internet kembali.',
              });
              return;
            }
            if (accountsRef.current === next) {
              accountsRef.current = prev;
              setAccounts(prev);
              saveUserAccounts(user.id, prev);
            }
            showToast({
              type: 'error',
              title: 'Gagal menyimpan akun ke Supabase',
              description: res.error || 'Perubahan dikembalikan ke kondisi sebelumnya.',
            });
          } else {
            clearPendingSync(user.id, 'accounts');
          }
        });
      }
    },
    [user, showToast]
  );

  const persistSavingsGoals = useCallback(
    (next: SavingsGoal[]) => {
      const prev = savingsGoalsRef.current;
      savingsGoalsRef.current = next;
      setSavingsGoals(next);
      if (user) {
        void saveUserSavingsGoalsToSupabase(user.id, next).then((res) => {
          if (!res.ok) {
            // Gagal karena jaringan/offline: tahan perubahan di cache lokal
            // dan antrekan sinkronisasi (offline-first), jangan kembalikan.
            if (isNetworkErrorMessage(res.error)) {
              markPendingSync(user.id, 'savings');
              showToast({
                type: 'info',
                title: 'Disimpan offline',
                description:
                  'Perubahan target tabungan tersimpan di perangkat ini dan akan disinkronkan ke Supabase begitu internet kembali.',
              });
              return;
            }
            if (savingsGoalsRef.current === next) {
              savingsGoalsRef.current = prev;
              setSavingsGoals(prev);
              saveUserSavingsGoals(user.id, prev);
            }
            showToast({
              type: 'error',
              title: 'Gagal menyimpan target tabungan ke Supabase',
              description: res.error || 'Perubahan dikembalikan ke kondisi sebelumnya.',
            });
          } else {
            clearPendingSync(user.id, 'savings');
          }
        });
      }
    },
    [user, showToast]
  );

  // Perbaiki target goal tabungan bulanan yang masih memakai nilai bunga saja
  // (mis. Desember 2026: Rp930 dari bunga, padahal pola 3 bulan sebelumnya
  // 300rb/bulan). Hanya menyentuh goal bulanan otomatis ("Tabungan <Bulan>")
  // yang bulan itu belum ada setorannya dan targetnya sama dengan total bunga
  // yang terkumpul (toleransi pembulatan Rp10) — jadi target yang diubah
  // manual oleh pengguna tidak ikut berubah.
  useEffect(() => {
    if (transactions.length === 0 || savingsGoals.length === 0) return;
    const depositTotals = new Map<string, number>();
    const collectedTotals = new Map<string, number>();
    const rowsByMonth = new Map<string, Transaction[]>();
    transactions.forEach((t) => {
      const mKey = resolveTransactionPeriodKey(t);
      if (!/^\d{4}-\d{2}$/.test(mKey)) return;
      const list = rowsByMonth.get(mKey) || [];
      list.push(t);
      rowsByMonth.set(mKey, list);
    });
    rowsByMonth.forEach((rows, mKey) => {
      const depositRows = rows.filter(isWorkbookSavingsDepositTransaction);
      depositTotals.set(mKey, computeSavingsRowsTotal(depositRows));
      const matchedRows = rows.filter(isWorkbookSavingsTransaction);
      collectedTotals.set(mKey, computeSavingsRowsTotal(matchedRows));
    });
    let changed = false;
    const next = savingsGoals.map((g) => {
      const mKey = g.periodKey || '';
      if (!/^\d{4}-\d{2}$/.test(mKey)) return g;
      if (!(g.name || '').startsWith('Tabungan ')) return g;
      if ((depositTotals.get(mKey) || 0) > 0) return g;
      const pattern = patternMonthlySavingsFromDeposits(depositTotals, mKey);
      if (pattern <= 0 || g.targetAmount >= pattern) return g;
      const monthCollected = collectedTotals.get(mKey) || 0;
      if (Math.abs(g.targetAmount - monthCollected) > 10) return g;
      changed = true;
      return { ...g, targetAmount: pattern };
    });
    if (changed) persistSavingsGoals(next);
  }, [transactions, savingsGoals, persistSavingsGoals]);

  const persistBudgets = useCallback(
    (next: BudgetLimit[]) => {
      budgetsRef.current = next;
      setBudgets(next);
      if (user) {
        void saveUserBudgetsToSupabase(user.id, next).then((res) => {
          if (!res.ok) {
            // Gagal karena jaringan/offline: tahan perubahan di cache lokal
            // dan antrekan sinkronisasi (offline-first).
            if (isNetworkErrorMessage(res.error)) {
              markPendingSync(user.id, 'budgets');
              return;
            }
            showToast({
              type: 'error',
              title: 'Gagal menyimpan batas anggaran ke Supabase',
              description: res.error || 'Perubahan mungkin belum tersimpan.',
            });
          } else {
            clearPendingSync(user.id, 'budgets');
          }
        });
      }
    },
    [user, showToast]
  );

  // Sinkronkan ulang data yang tertunda saat internet kembali (offline
  // queue). Mengirim ulang state lokal terbaru (full-state replace,
  // last-write-wins) untuk tiap jenis data yang masih tertunda.
  const flushPendingSync = useCallback(async () => {
    if (!user) return;
    const pending = getPendingSync(user.id);
    if (pending.length === 0) return;
    const jobs: Array<{ entity: PendingEntity; promise: Promise<{ ok: boolean; error?: string }> }> = [];
    if (pending.includes('transactions')) {
      jobs.push({
        entity: 'transactions',
        promise: saveUserTransactionsToSupabase(user.id, transactionsRef.current),
      });
    }
    if (pending.includes('accounts')) {
      jobs.push({
        entity: 'accounts',
        promise: saveUserAccountsToSupabase(user.id, accountsRef.current),
      });
    }
    if (pending.includes('savings')) {
      jobs.push({
        entity: 'savings',
        promise: saveUserSavingsGoalsToSupabase(user.id, savingsGoalsRef.current),
      });
    }
    if (pending.includes('budgets')) {
      jobs.push({
        entity: 'budgets',
        promise: saveUserBudgetsToSupabase(user.id, budgetsRef.current),
      });
    }
    const results = await Promise.all(jobs.map((j) => j.promise));
    let synced = 0;
    results.forEach((res, i) => {
      if (res.ok) {
        clearPendingSync(user.id, jobs[i].entity);
        synced += 1;
      }
    });
    if (synced > 0) {
      // Sinkronisasi antrean berhasil — perbarui penanda waktu.
      const syncedAt = new Date().toISOString();
      writeLastSyncedAt(user.id, syncedAt);
      setLastSyncedAt(syncedAt);
      showToast({
        type: 'success',
        title: 'Sinkronisasi selesai',
        description: `${synced} jenis data yang tertunda sudah tersimpan ke Supabase.`,
      });
    }
  }, [user, showToast]);

  // Saat internet kembali, otomatis sinkronkan antrean yang tertunda.
  // Juga coba sekali saat pengguna login (data sudah dimuat).
  useEffect(() => {
    const onOnline = () => {
      void flushPendingSync();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushPendingSync]);

  useEffect(() => {
    if (user && hasPendingSync(user.id) && navigator.onLine) {
      void flushPendingSync();
    }
  }, [user, flushPendingSync]);

  const persistTypedCategories = useCallback(
    (nextExp: string[], nextInc: string[]) => {
      expenseCategoriesRef.current = nextExp;
      incomeCategoriesRef.current = nextInc;
      setExpenseCategories(nextExp);
      setIncomeCategories(nextInc);
      if (user) writeTypedCategoriesForUser(user.id, nextExp, nextInc);
    },
    [user]
  );

  const persistSavingsGoalAccounts = useCallback(
    (next: Record<string, string>) => {
      savingsGoalAccountsRef.current = next;
      setSavingsGoalAccounts(next);
      if (user) writeSavingsGoalAccountsForUser(user.id, next);
    },
    [user]
  );

  const persistSavingsGoalTxMap = useCallback(
    (next: Record<string, number[]>) => {
      savingsGoalTxMapRef.current = next;
      setSavingsGoalTxMap(next);
      if (user) writeSavingsGoalTxMapForUser(user.id, next);
    },
    [user]
  );

  const addCategory = useCallback(
    (name: string, tipe: TransactionType = 'Pengeluaran') => {
      const formatted = formatCategoryLabel(name);
      if (!formatted || formatted.toLowerCase() === 'tabungan') return;

      const curExp = expenseCategoriesRef.current;
      const curInc = incomeCategoriesRef.current;
      if (tipe === 'Pemasukan') {
        const nextInc = dedupeTypedCategories(
          STANDARD_INCOME_CATEGORIES,
          [...curInc, formatted],
          EXPENSE_ONLY_LOWER
        );
        persistTypedCategories(curExp, nextInc);
      } else {
        const nextExp = dedupeTypedCategories(
          STANDARD_EXPENSE_CATEGORIES,
          [...curExp, formatted],
          INCOME_ONLY_LOWER
        );
        persistTypedCategories(nextExp, curInc);
      }
    },
    [persistTypedCategories]
  );

  const addTransaction = useCallback(
    (tx: Omit<Transaction, 'id'>) => {
      const currentTx = transactionsRef.current;
      const maxId = currentTx.reduce((max, item) => Math.max(max, item.id), 0);
      const formattedCat = tx.kategori.trim()
        ? formatCategoryLabel(tx.kategori)
        : 'Lainnya';
      const cleanItems = Array.isArray(tx.receiptItems)
        ? tx.receiptItems.map((i) => String(i).trim()).filter(Boolean)
        : undefined;
      const created: Transaction = {
        ...tx,
        kategori: formattedCat,
        id: maxId + 1,
        ...(tx.receiptImage ? { receiptImage: tx.receiptImage } : {}),
        ...(cleanItems && cleanItems.length > 0 ? { receiptItems: cleanItems } : {}),
      };
      addCategory(formattedCat, tx.tipe);
      const nextTransactions = [...currentTx, created];
      persistTransactions(nextTransactions);

      const txMonth = created.tanggal.slice(0, 7);
      if (selectedPeriod !== 'all' && selectedPeriod !== txMonth) {
        setSelectedPeriod('all');
      }

      return created;
    },
    [addCategory, persistTransactions, selectedPeriod]
  );

  const linkTransactionToGoal = useCallback(
    (goalId: string, txId: number) => {
      const currentMap = savingsGoalTxMapRef.current;
      const currentIds = currentMap[goalId] || [];
      if (currentIds.includes(txId)) return;
      persistSavingsGoalTxMap({
        ...currentMap,
        [goalId]: [...currentIds, txId],
      });
    },
    [persistSavingsGoalTxMap]
  );

  const linkGoalDeposit = useCallback(
    (goalId: string, tx: Omit<Transaction, 'id'>): Transaction => {
      const created = addTransaction(tx);
      linkTransactionToGoal(goalId, created.id);
      return created;
    },
    [addTransaction, linkTransactionToGoal]
  );

  const addTransferPair = useCallback(
    (params: {
      fromAccount: string;
      toAccount: string;
      amount: number;
      date?: string;
      note?: string;
    }) => {
      const currentTx = transactionsRef.current;
      const maxId = currentTx.reduce((max, item) => Math.max(max, item.id), 0);
      const cleanDate =
        params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date.trim())
          ? params.date.trim()
          : new Date().toISOString().slice(0, 10);
      const safeAmount = Math.max(0, Math.round(Number(params.amount) || 0));
      const fromName = params.fromAccount.trim() || 'Cash';
      // Jangan pernah menebak SeaBank sebagai tujuan transfer. Kalau
      // pemanggil tidak memberi tujuan, pakai akun non-tunai pertama yang
      // sudah ada di data user; kalau tidak ada, pakai nama generik Tabungan.
      const existingNonCash = accountsRef.current.find(
        (a) => a.name.toLowerCase().trim() !== 'cash' && a.name.toLowerCase().trim() !== fromName.toLowerCase().trim()
      );
      const toName = params.toAccount.trim() || existingNonCash?.name || 'Tabungan';
      const fromIsCash = /^(cash|tunai)$/i.test(fromName);
      const toIsCash = /^(cash|tunai)$/i.test(toName);
      const transferId = `trf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const baseNote = (params.note || '').trim();

      const outgoing: Transaction = {
        id: maxId + 1,
        tanggal: cleanDate,
        tipe: 'Pengeluaran',
        kategori: 'Transfer',
        metode: fromIsCash ? 'Tunai' : 'Transfer',
        akun: fromName,
        masuk: 0,
        keluar: safeAmount,
        keterangan: baseNote || `Transfer ke ${toName}`,
        jenisPengeluaran: 'Transfer',
        bulan: cleanDate.slice(0, 7),
        transferId,
      };

      const incoming: Transaction = {
        id: maxId + 2,
        tanggal: cleanDate,
        tipe: 'Pemasukan',
        kategori: 'Transfer',
        metode: toIsCash ? 'Tunai' : 'Transfer',
        akun: toName,
        masuk: safeAmount,
        keluar: 0,
        keterangan: baseNote || `Transfer dari ${fromName}`,
        jenisPengeluaran: 'Transfer',
        bulan: cleanDate.slice(0, 7),
        transferId,
      };

      persistTransactions([...currentTx, outgoing, incoming]);
      return { outgoing, incoming, transferId };
    },
    [persistTransactions]
  );

  const bulkImportTransactions = useCallback(
    (
      rows: Omit<Transaction, 'id'>[],
      options?: {
        replaceExisting?: boolean;
        summary?: ImportSummary;
        savingsMode?: 'auto' | 'manual';
        balanceMode?: 'auto' | 'pure';
      }
    ) => {
      if (rows.length === 0) return 0;
      const replaceExisting = Boolean(options?.replaceExisting);
      const savingsMode = options?.savingsMode || 'auto';
      const baseTransactions = replaceExisting ? [] : transactionsRef.current;
      let nextId = baseTransactions.reduce((max, item) => Math.max(max, item.id), 0) + 1;
      const newItems: Transaction[] = rows.map((r) => ({
        ...r,
        kategori: formatCategoryLabel(r.kategori),
        id: nextId++,
      }));

      if (replaceExisting && user) {
        wipeCustomCategoryKeysInStorage(user.id);
      }

      const expExtras = newItems
        .filter((item) => item.tipe === 'Pengeluaran')
        .map((item) => item.kategori);
      const incExtras = newItems
        .filter((item) => item.tipe === 'Pemasukan')
        .map((item) => item.kategori);

      const nextExp = dedupeTypedCategories(
        STANDARD_EXPENSE_CATEGORIES,
        replaceExisting ? expExtras : [...expenseCategoriesRef.current, ...expExtras],
        INCOME_ONLY_LOWER
      );
      const nextInc = dedupeTypedCategories(
        STANDARD_INCOME_CATEGORIES,
        replaceExisting ? incExtras : [...incomeCategoriesRef.current, ...incExtras],
        EXPENSE_ONLY_LOWER
      );
      persistTypedCategories(nextExp, nextInc);

      // Sinkronkan akun langsung dari hasil import
      const derivedAccounts = buildAccountsFromTransactions(newItems);
      let nextAccounts: Account[] = replaceExisting
        ? derivedAccounts
        : [...accountsRef.current];

      if (!replaceExisting) {
        derivedAccounts.forEach((acc) => {
          if (!nextAccounts.some((a) => a.name.toLowerCase().trim() === acc.name.toLowerCase().trim())) {
            nextAccounts = [...nextAccounts, acc];
          }
        });
      }

      const preparedAccounts = ensurePermanentCashAccount(nextAccounts);
      const combinedTransactions = [...baseTransactions, ...newItems];

      const isAutoBalancing =
        options?.balanceMode === 'auto'
          ? true
          : options?.balanceMode === 'pure'
            ? false
            : true;

      setAutoBalanceEnabled(isAutoBalancing);

      const finalAccounts = isAutoBalancing
        ? applyAutoBalancingToAccounts({
            accounts: preparedAccounts,
            transactions: combinedTransactions,
          })
        : preparedAccounts;

      persistAccounts(finalAccounts);
      persistTransactions(combinedTransactions);
      setSelectedPeriod('all');

      if (options?.summary && isAutoBalancing) {
        const summaryAccs = replaceExisting
          ? finalAccounts
          : applyAutoBalancingToAccounts({
              accounts: ensurePermanentCashAccount(derivedAccounts),
              transactions: newItems,
            });
        const summaryTx = replaceExisting ? combinedTransactions : newItems;
        const balancedAccSummary = computeAccountBalances(summaryAccs, summaryTx, { autoBalanceEnabled: true });
        options.summary.cashBalance = balancedAccSummary.cashBalance;
        options.summary.digitalBalance = balancedAccSummary.digitalBalance;
        options.summary.shopeePayBalance = balancedAccSummary.digitalBalance;
        options.summary.seaBankBalance = balancedAccSummary.seaBankBalance;
      }

      // Manual Savings Mode: leave savingsGoals empty upon import (when replacing) or untouched
      if (savingsMode === 'manual') {
        if (replaceExisting) {
          persistSavingsGoals([]);
          persistSavingsGoalAccounts({});
          persistSavingsGoalTxMap({});
        }
        if (options?.summary) {
          setLastImportSummary(options.summary);
          if (user) saveLastImportSummary(user.id, options.summary);
        }
        return newItems.length;
      }

      // Auto-Detect Savings Mode: unified with manual goal matcher
      // Match EVERY savings & savings-interest row per calendar month (YYYY-MM),
      // including months that only contain bank savings interest rows.
      const allMatchedSavingsItems = newItems.filter((item) => {
        if (!isWorkbookSavingsTransaction(item)) return false;
        const amt = (Number(item.masuk) || 0) > 0 ? Number(item.masuk) : Number(item.keluar) || 0;
        return amt > 0;
      });

      let explicitMonthlyTarget: number | null = null;
      let explicitAccount: string | null = null;

      if (options?.summary?.detectedSavingsTarget) {
        const dst = options.summary.detectedSavingsTarget;
        if (dst.targetAmount && dst.targetAmount > 0) {
          explicitMonthlyTarget = dst.monthlyTarget || dst.targetAmount;
          explicitAccount = dst.account || null;
        }
      }

      if (explicitMonthlyTarget === null) {
        for (const item of newItems) {
          const ket = (item.keterangan || '').toLowerCase();
          const kat = (item.kategori || '').toLowerCase();
          if (
            /target\s*tabungan|target\s*saving|rencana\s*tabungan|tabungan\s*per\s*bulan|target\s*bulanan/i.test(ket) ||
            /target\s*tabungan|target\s*saving|rencana\s*tabungan|tabungan\s*per\s*bulan|target\s*bulanan/i.test(kat)
          ) {
            const amt = (Number(item.masuk) || 0) > 0 ? Number(item.masuk) || 0 : Number(item.keluar) || 0;
            if (amt > 0) {
              explicitMonthlyTarget = amt;
              break;
            }
          }
        }
      }

      const hasSavingsTarget = explicitMonthlyTarget !== null && explicitMonthlyTarget > 0;
      const allMatchedByMonth = new Map<string, Transaction[]>();
      allMatchedSavingsItems.forEach((item) => {
        const mKey = resolveTransactionPeriodKey(item);
        if (mKey && /^\d{4}-\d{2}$/.test(mKey)) {
          const list = allMatchedByMonth.get(mKey) || [];
          list.push(item);
          allMatchedByMonth.set(mKey, list);
        }
      });

      if (allMatchedByMonth.size === 0 && !hasSavingsTarget) {
        if (replaceExisting) {
          persistSavingsGoals([]);
          persistSavingsGoalAccounts({});
          persistSavingsGoalTxMap({});
        }
        if (options?.summary) {
          setLastImportSummary(options.summary);
          if (user) saveLastImportSummary(user.id, options.summary);
        }
        return newItems.length;
      }

      const depositTotalsByMonth = new Map<string, number>();
      allMatchedByMonth.forEach((monthRows, mKey) => {
        const depositRows = monthRows.filter(isWorkbookSavingsDepositTransaction);
        depositTotalsByMonth.set(mKey, computeSavingsRowsTotal(depositRows));
      });
      const currentGoals = replaceExisting ? [] : [...savingsGoalsRef.current];
      const nextGoalAccounts = replaceExisting ? {} : { ...savingsGoalAccountsRef.current };
      const nextGoalTxMap = replaceExisting ? {} : { ...savingsGoalTxMapRef.current };

      const resolveAccountForRows = (rowsInMonth: Transaction[]): string => {
        const detected = detectDominantSavingsAccount(rowsInMonth, explicitAccount);
        const matchedExisting = nextAccounts.find(
          (a) => a.name.toLowerCase().trim() === detected.toLowerCase().trim()
        );
        return matchedExisting ? matchedExisting.name : detected;
      };

      const sortedMonthEntries = Array.from(allMatchedByMonth.entries()).sort(([a], [b]) =>
        a.localeCompare(b)
      );

      if (sortedMonthEntries.length > 0) {
        sortedMonthEntries.forEach(([monthKey, matchedMonthTxs], idx) => {
          const monthCollected = computeSavingsRowsTotal(matchedMonthTxs);
          if (monthCollected <= 0) return;

          const monthDeposit = depositTotalsByMonth.get(monthKey) || 0;
          const monthLabel = getMonthLabel(monthKey);
          const goalName = `Tabungan ${monthLabel}`;
          // Bulan yang setorannya belum masuk: target mengikuti pola setoran
          // bulan-bulan sebelumnya (median 3 bulan terakhir), bukan cuma
          // bunga yang terkumpul sejauh ini.
          const patternSavings = patternMonthlySavingsFromDeposits(depositTotalsByMonth, monthKey);
          const targetAmount =
            explicitMonthlyTarget && explicitMonthlyTarget > 0
              ? explicitMonthlyTarget
              : monthDeposit > 0
                ? monthDeposit
                : patternSavings > 0
                  ? patternSavings
                  : monthCollected;
          const targetDate = getLastDayOfMonthISO(monthKey);
          const detectedAcc = resolveAccountForRows(matchedMonthTxs);
          const txIds = matchedMonthTxs.map((t) => t.id);

          const matchedIndex = currentGoals.findIndex(
            (g) =>
              g.periodKey === monthKey ||
              g.name.toLowerCase().trim() === goalName.toLowerCase().trim()
          );

          if (matchedIndex >= 0) {
            const existing = currentGoals[matchedIndex];
            currentGoals[matchedIndex] = {
              ...existing,
              name: goalName,
              periodKey: monthKey,
              targetAmount,
              manualSaved: 0,
              targetDate,
            };
            nextGoalAccounts[existing.id] = detectedAcc;
            const prevIds = nextGoalTxMap[existing.id] || [];
            nextGoalTxMap[existing.id] = Array.from(new Set([...prevIds, ...txIds]));
          } else {
            const newId = `goal-${monthKey}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
            currentGoals.push({
              id: newId,
              name: goalName,
              periodKey: monthKey,
              targetAmount,
              manualSaved: 0,
              targetDate,
            });
            nextGoalAccounts[newId] = detectedAcc;
            nextGoalTxMap[newId] = txIds;
          }
        });
      } else if (hasSavingsTarget) {
        // Explicit target cell exists without deposit rows yet: create 1 goal for the latest workbook month
        const workbookMonths = newItems
          .map((item) => resolveTransactionPeriodKey(item))
          .filter((pk) => /^\d{4}-\d{2}$/.test(pk))
          .sort();
        const latestMonth = workbookMonths[workbookMonths.length - 1] || new Date().toISOString().slice(0, 7);
        const goalName = `Tabungan ${getMonthLabel(latestMonth)}`;
        const newId = `goal-${latestMonth}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        currentGoals.push({
          id: newId,
          name: goalName,
          periodKey: latestMonth,
          targetAmount: explicitMonthlyTarget!,
          manualSaved: 0,
          targetDate: getLastDayOfMonthISO(latestMonth),
        });
        nextGoalAccounts[newId] = resolveAccountForRows([]);
        nextGoalTxMap[newId] = [];
      }

      const combinedTx = [...baseTransactions, ...newItems];
      const sortedCurrentGoals = [...currentGoals].sort((a, b) =>
        getGoalChronologicalSortKey(a, combinedTx).localeCompare(
          getGoalChronologicalSortKey(b, combinedTx)
        )
      );

      persistSavingsGoals(sortedCurrentGoals);
      persistSavingsGoalAccounts(nextGoalAccounts);
      persistSavingsGoalTxMap(nextGoalTxMap);

      if (options?.summary) {
        setLastImportSummary(options.summary);
        if (user) saveLastImportSummary(user.id, options.summary);
      }

      return newItems.length;
    },
    [
      transactions,
      expenseCategories,
      incomeCategories,
      accounts,
      savingsGoals,
      savingsGoalAccounts,
      savingsGoalTxMap,
      user,
      persistTypedCategories,
      persistAccounts,
      persistTransactions,
      persistSavingsGoals,
      persistSavingsGoalAccounts,
      persistSavingsGoalTxMap,
    ]
  );

  const updateTransaction = useCallback(
    (updated: Transaction) => {
      const formattedCat = updated.kategori.trim()
        ? formatCategoryLabel(updated.kategori)
        : 'Lainnya';
      const normalizedTx: Transaction = { ...updated, kategori: formattedCat };
      addCategory(formattedCat, updated.tipe);
      const next = transactionsRef.current.map((t) => (t.id === normalizedTx.id ? normalizedTx : t));
      persistTransactions(next);
    },
    [addCategory, persistTransactions]
  );

  const deleteTransaction = useCallback(
    (id: number) => {
      persistTransactions(transactionsRef.current.filter((t) => t.id !== id));
    },
    [persistTransactions]
  );

  const addAccount = useCallback(
    (acc: Omit<Account, 'id'>): Account => {
      const currentAcc = accountsRef.current;
      const normalizedName = acc.name.trim().toLowerCase();
      const existing = currentAcc.find((a) => a.name.trim().toLowerCase() === normalizedName);
      if (existing) return existing;

      const created: Account = {
        ...acc,
        name: acc.name.trim(),
        id:
          normalizedName === 'cash'
            ? 'acc-cash'
            : `acc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      };
      persistAccounts(ensurePermanentCashAccount([...currentAcc, created]));
      return created;
    },
    [persistAccounts]
  );

  const updateAccount = useCallback(
    (updated: Account) => {
      const currentAcc = accountsRef.current;
      const previous = currentAcc.find((a) => a.id === updated.id);
      const isCashAcc =
        previous &&
        (previous.type === 'Cash' || previous.name.trim().toLowerCase() === 'cash');
      const safeUpdated: Account = isCashAcc
        ? { ...updated, name: 'Cash', type: 'Cash' }
        : updated;

      const nextAccounts = currentAcc.map((a) => (a.id === safeUpdated.id ? safeUpdated : a));
      persistAccounts(ensurePermanentCashAccount(nextAccounts));

      // Sinkronkan nama akun pada transaksi terkait jika nama akun berubah
      if (previous && previous.name !== safeUpdated.name) {
        const nextTx = transactionsRef.current.map((t) =>
          t.akun.toLowerCase().trim() === previous.name.toLowerCase().trim()
            ? { ...t, akun: safeUpdated.name }
            : t
        );
        persistTransactions(nextTx);
      }
    },
    [persistAccounts, persistTransactions]
  );

  const deleteAccount = useCallback(
    (id: string) => {
      const currentAcc = accountsRef.current;
      const target = currentAcc.find((a) => a.id === id);
      if (target && (target.type === 'Cash' || target.name.trim().toLowerCase() === 'cash')) {
        return; // Akun Cash bersifat permanen dan tidak boleh dihapus
      }
      persistAccounts(ensurePermanentCashAccount(currentAcc.filter((a) => a.id !== id)));
    },
    [persistAccounts]
  );

  const addSavingsGoal = useCallback(
    (
      goal: Omit<SavingsGoal, 'id'>,
      storageAccount?: string
    ): { ok: boolean; error?: string; goal?: SavingsGoal } => {
      const cleanName = goal.name.trim();
      if (!cleanName) {
        return {
          ok: false,
          error: 'Nama target tabungan wajib diisi.',
        };
      }
      const currentGoals = savingsGoalsRef.current;
      const currentTx = transactionsRef.current;
      const nameNorm = cleanName.toLowerCase();
      const duplicateName = currentGoals.some(
        (g) => g.name.trim().toLowerCase() === nameNorm
      );
      if (duplicateName) {
        return {
          ok: false,
          error: 'Nama target tabungan sudah ada. Gunakan nama yang berbeda.',
        };
      }

      const cleanDeadline = (goal.targetDate || '').trim();
      const matchedMonth = inferGoalTargetMonth({
        name: cleanName,
        targetDate: cleanDeadline,
        periodKey: goal.periodKey,
        transactions: currentTx,
      });

      const resolvedPeriodKey =
        goal.periodKey && /^\d{4}-\d{2}$/.test(goal.periodKey.trim())
          ? goal.periodKey.trim()
          : matchedMonth || (goal.periodKey || '').trim() || 'custom';

      const matchedInfo = matchedMonth
        ? computeMatchedSavingsForMonth(matchedMonth, currentTx)
        : { amount: 0, matchedTxs: [] as Transaction[] };

      const newId = `goal-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const created: SavingsGoal = {
        ...goal,
        name: cleanName,
        periodKey: resolvedPeriodKey,
        targetDate: cleanDeadline,
        id: newId,
      };

      const nextGoals = [...currentGoals, created];
      persistSavingsGoals(nextGoals);
      persistSavingsGoalAccounts({
        ...savingsGoalAccountsRef.current,
        [created.id]:
          (storageAccount || matchedInfo.suggestedAccount || 'Cash').trim() || 'Cash',
      });
      persistSavingsGoalTxMap({
        ...savingsGoalTxMapRef.current,
        [created.id]: matchedInfo.matchedTxs.map((t) => t.id),
      });
      return { ok: true, goal: created };
    },
    [
      persistSavingsGoals,
      persistSavingsGoalAccounts,
      persistSavingsGoalTxMap,
    ]
  );

  const updateSavingsGoal = useCallback(
    (updated: SavingsGoal, storageAccount?: string): { ok: boolean; error?: string } => {
      const cleanName = updated.name.trim();
      if (!cleanName) {
        return {
          ok: false,
          error: 'Nama target tabungan wajib diisi.',
        };
      }
      const currentGoals = savingsGoalsRef.current;
      const nameNorm = cleanName.toLowerCase();
      const duplicateName = currentGoals.some(
        (g) => g.id !== updated.id && g.name.trim().toLowerCase() === nameNorm
      );
      if (duplicateName) {
        return {
          ok: false,
          error: 'Nama target tabungan sudah ada. Gunakan nama yang berbeda.',
        };
      }

      const cleanDeadline = (updated.targetDate || '').trim();
      const cleanedUpdated = { ...updated, name: cleanName, targetDate: cleanDeadline };
      const nextGoals = currentGoals.map((g) => (g.id === cleanedUpdated.id ? cleanedUpdated : g));
      persistSavingsGoals(nextGoals);
      if (storageAccount !== undefined) {
        persistSavingsGoalAccounts({
          ...savingsGoalAccountsRef.current,
          [updated.id]: storageAccount.trim() || 'Cash',
        });
      }
      return { ok: true };
    },
    [
      persistSavingsGoals,
      persistSavingsGoalAccounts,
    ]
  );

  const deleteSavingsGoal = useCallback(
    (id: string) => {
      persistSavingsGoals(savingsGoalsRef.current.filter((g) => g.id !== id));
      const curGoalAccounts = savingsGoalAccountsRef.current;
      if (curGoalAccounts[id]) {
        const nextMap = { ...curGoalAccounts };
        delete nextMap[id];
        persistSavingsGoalAccounts(nextMap);
      }
      const curGoalTxMap = savingsGoalTxMapRef.current;
      if (curGoalTxMap[id]) {
        const nextTxMap = { ...curGoalTxMap };
        delete nextTxMap[id];
        persistSavingsGoalTxMap(nextTxMap);
      }
    },
    [persistSavingsGoals, persistSavingsGoalAccounts, persistSavingsGoalTxMap]
  );

  const setBudgetLimit = useCallback(
    (params: { category: string; monthlyLimit: number; periodKey?: string }): BudgetLimit => {
      const cleanCategory = formatCategoryLabel(params.category.trim() || 'Keseluruhan') || 'Keseluruhan';
      const periodKey = params.periodKey?.trim() || 'all';
      const limit = Math.max(0, Math.round(Number(params.monthlyLimit) || 0));
      const current = budgetsRef.current;
      const existing = current.find(
        (b) =>
          b.category.toLowerCase().trim() === cleanCategory.toLowerCase() &&
          (b.periodKey || 'all') === periodKey
      );
      const updatedItem: BudgetLimit = {
        id: existing?.id || `budget-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        category: cleanCategory,
        monthlyLimit: limit,
        periodKey,
        updatedAt: new Date().toISOString(),
      };
      const next = existing
        ? current.map((b) => (b.id === existing.id ? updatedItem : b))
        : [...current, updatedItem];
      persistBudgets(next);
      return updatedItem;
    },
    [persistBudgets]
  );

  const deleteBudgetLimit = useCallback(
    (categoryOrId: string): boolean => {
      const q = categoryOrId.trim().toLowerCase();
      if (!q) return false;
      const current = budgetsRef.current;
      const next = current.filter(
        (b) => b.id.toLowerCase() !== q && b.category.toLowerCase().trim() !== q
      );
      if (next.length === current.length) return false;
      persistBudgets(next);
      return true;
    },
    [persistBudgets]
  );

  const resetDemoData = useCallback(() => {
    if (!user) return;
    const restored = resetUserDemoData(user.id);
    const nextAcc = ensurePermanentCashAccount(restored.accounts);
    const nextGoals = [...(restored.savingsGoals || [])].sort((a, b) =>
      getGoalChronologicalSortKey(a, restored.transactions).localeCompare(
        getGoalChronologicalSortKey(b, restored.transactions)
      )
    );
    transactionsRef.current = restored.transactions;
    accountsRef.current = nextAcc;
    savingsGoalsRef.current = nextGoals;
    setTransactions(restored.transactions);
    setAccounts(nextAcc);
    setSavingsGoals(nextGoals);
    persistSavingsGoalAccounts({});
    persistSavingsGoalTxMap({});
    const nextExp = dedupeTypedCategories(
      STANDARD_EXPENSE_CATEGORIES,
      restored.transactions.filter((t) => t.tipe === 'Pengeluaran').map((t) => t.kategori),
      INCOME_ONLY_LOWER
    );
    const nextInc = dedupeTypedCategories(
      STANDARD_INCOME_CATEGORIES,
      restored.transactions.filter((t) => t.tipe === 'Pemasukan').map((t) => t.kategori),
      EXPENSE_ONLY_LOWER
    );
    persistTypedCategories(nextExp, nextInc);
    setLastImportSummary(null);
    setSelectedPeriod('all');
  }, [user, persistSavingsGoalAccounts, persistSavingsGoalTxMap, persistTypedCategories]);

  const resetAllData = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!user) {
      return { ok: false, error: 'Tidak ada sesi pengguna aktif.' };
    }

    const cleanAccounts: Account[] = [{ ...DEFAULT_CASH_ACCOUNT }];

    transactionsRef.current = [];
    accountsRef.current = cleanAccounts;
    savingsGoalsRef.current = [];
    budgetsRef.current = [];
    savingsGoalAccountsRef.current = {};
    savingsGoalTxMapRef.current = {};
    expenseCategoriesRef.current = [...STANDARD_EXPENSE_CATEGORIES];
    incomeCategoriesRef.current = [...STANDARD_INCOME_CATEGORIES];

    setTransactions([]);
    setAccounts(cleanAccounts);
    setSavingsGoals([]);
    setBudgets([]);
    setSavingsGoalAccounts({});
    setSavingsGoalTxMap({});
    setExpenseCategories([...STANDARD_EXPENSE_CATEGORIES]);
    setIncomeCategories([...STANDARD_INCOME_CATEGORIES]);
    setLastImportSummary(null);
    setSelectedPeriod('all');
    setAutoBalanceEnabled(true);

    writeSavingsGoalAccountsForUser(user.id, {});
    writeSavingsGoalTxMapForUser(user.id, {});
    wipeCustomCategoryKeysInStorage(user.id);
    writeTypedCategoriesForUser(user.id, [...STANDARD_EXPENSE_CATEGORIES], [...STANDARD_INCOME_CATEGORIES]);
    saveLastImportSummary(user.id, null);

    // Hapus juga cache lokal, supaya login berikutnya tidak sekilas
    // menampilkan data yang baru saja dihapus.
    saveUserTransactions(user.id, []);
    saveUserAccounts(user.id, cleanAccounts);
    saveUserSavingsGoals(user.id, []);
    saveUserBudgets(user.id, []);

    return resetAllUserDataInSupabase(user.id);
  }, [user, setAutoBalanceEnabled]);

  const availablePeriods = useMemo(() => getAvailablePeriods(transactions), [transactions]);

  useEffect(() => {
    if (
      selectedPeriod !== 'all' &&
      !availablePeriods.some((p) => p.value === selectedPeriod)
    ) {
      setSelectedPeriod('all');
    }
  }, [availablePeriods, selectedPeriod]);

  // Saldo akun kumulatif penuh dan saldo akun kumulatif carry-over s.d. akhir periode terpilih
  const accountSummary = useMemo(
    () => computeAccountBalances(accounts, transactions, { autoBalanceEnabled }),
    [accounts, transactions, autoBalanceEnabled]
  );

  const transactionsUpToPeriod = useMemo(() => {
    if (!selectedPeriod || selectedPeriod === 'all') return transactions;
    return transactions.filter((t) => {
      const pk = resolveTransactionPeriodKey(t);
      return !pk || pk <= selectedPeriod;
    });
  }, [transactions, selectedPeriod]);

  const periodAccountSummary = useMemo(() => {
    return selectedPeriod === 'all'
      ? accountSummary
      : computeAccountBalances(accounts, transactionsUpToPeriod, {
          autoBalanceEnabled,
          baseAccountOffsets: accountSummary.accountOffsets,
        });
  }, [accounts, transactionsUpToPeriod, selectedPeriod, accountSummary, autoBalanceEnabled]);

  // Saldo berjalan di daftar transaksi harus mulai dari JUMLAH saldo awal
  // semua akun — bukan dari 0. Dulu, mode auto-balance memaksa mulai dari 0,
  // sehingga saldo berjalan berakhir di arus bersih (mis. Rp28.084) padahal
  // jumlah saldo akun adalah Rp50.000. Sekarang konsisten: saldo awal +
  // arus = jumlah saldo akun.
  const totalManualInitialBalance = useMemo(
    () =>
      accountSummary.accountsWithBalance.reduce((sum, a) => sum + (Number(a.initialBalance) || 0), 0),
    [accountSummary.accountsWithBalance]
  );

  const transactionsWithBalance = useMemo(
    () => computeTransactionsWithBalance(transactions, totalManualInitialBalance),
    [transactions, totalManualInitialBalance]
  );

  const filteredTransactions = useMemo(
    () => filterTransactionsByPeriod(transactions, selectedPeriod),
    [transactions, selectedPeriod]
  );

  const filteredTransactionsWithBalance = useMemo(
    () =>
      selectedPeriod === 'all'
        ? transactionsWithBalance
        : filterTransactionsByPeriod(transactionsWithBalance, selectedPeriod) as typeof transactionsWithBalance,
    [transactionsWithBalance, selectedPeriod]
  );

  const kpi = useMemo(() => computeKpis(filteredTransactions), [filteredTransactions]);

  const savingsSummary = useMemo(() => {
    const goalTxMap = savingsGoalTxMap;
    // ID transaksi bisa berubah setelah sinkronisasi Supabase: tabel
    // transactions dihapus lalu di-insert ulang TANPA kolom id, jadi
    // Postgres memberi id baru — sementara peta goal->transaksi di
    // localStorage masih memakai id lama dari waktu import. Kalau tidak
    // satu pun id tertaut yang masih ada, JANGAN diam-diam 0%: pakai
    // pencocokan periode yang sama dengan yang dipakai import untuk
    // mendeteksi goal ini. Ini berlaku universal untuk semua file xlsx.
    const liveTxIds = new Set(transactions.map((t) => t.id));
    const rawCalculated: SavingsGoalProgress[] = savingsGoals.map((goal) => {
      const hasMapEntry = Object.prototype.hasOwnProperty.call(goalTxMap, goal.id);
      const linkedTxIds = goalTxMap[goal.id] || [];
      const hasValidLink = linkedTxIds.some((id) => liveTxIds.has(id));
      const hasExplicitPeriodMonth = Boolean(goal.periodKey && /^\d{4}-\d{2}$/.test(goal.periodKey));

      const txInPeriod = transactions.filter((t) => {
        if (linkedTxIds.length > 0 && hasValidLink) {
          return linkedTxIds.includes(t.id);
        }
        if (hasExplicitPeriodMonth) {
          return (
            isWorkbookSavingsTransaction(t) &&
            resolveTransactionPeriodKey(t) === goal.periodKey
          );
        }
        if (hasMapEntry) {
          const expectedLabel = `Setoran ${goal.name}`.toLowerCase();
          const tKet = (t.keterangan || '').toLowerCase();
          return (
            isWorkbookSavingsTransaction(t) &&
            (tKet.includes(goal.name.toLowerCase()) || tKet === expectedLabel)
          );
        }
        const expectedLabel = `Setoran ${goal.name}`.toLowerCase();
        const tKet = (t.keterangan || '').toLowerCase();
        return (
          isWorkbookSavingsTransaction(t) &&
          (tKet.includes(goal.name.toLowerCase()) || tKet === expectedLabel)
        );
      });

      const transactionSaved = computeSavingsRowsTotal(txInPeriod);
      const collectedAmount = transactionSaved + (Number(goal.manualSaved) || 0);
      const target = Math.max(0, Number(goal.targetAmount) || 0);
      const rawPct = target > 0 ? (collectedAmount / target) * 100 : 0;
      const percentage = Math.min(100, Math.round(rawPct * 10) / 10);
      const shortfall = Math.max(0, target - collectedAmount);

      let status: 'Tercapai' | 'Berjalan' | 'Belum Dimulai' = 'Belum Dimulai';
      if (target > 0 && collectedAmount >= target) {
        status = 'Tercapai';
      } else if (collectedAmount > 0) {
        status = 'Berjalan';
      }

      return {
        ...goal,
        transactionSaved,
        collectedAmount,
        shortfall,
        percentage,
        status,
      };
    });

    // Chronological Card Ordering:
    // Sort ascending by target month/deadline (oldest/earliest on the left -> newest/latest on the right),
    // keeping undated non-monthly goals appended to the right in insertion order.
    const goalsProg = [...rawCalculated].sort((a, b) =>
      getGoalChronologicalSortKey(a, transactions).localeCompare(
        getGoalChronologicalSortKey(b, transactions)
      )
    );

    const relevantGoals =
      selectedPeriod === 'all'
        ? goalsProg
        : goalsProg.filter((g) => g.periodKey === selectedPeriod || g.periodKey === 'custom' || !g.periodKey);

    const activeTargetAmount = relevantGoals.reduce((sum, g) => sum + g.targetAmount, 0);
    const activeCollectedAmount = relevantGoals.reduce((sum, g) => sum + g.collectedAmount, 0);
    const activePercentage =
      activeTargetAmount > 0
        ? Math.min(100, Math.round((activeCollectedAmount / activeTargetAmount) * 1000) / 10)
        : 0;

    return {
      goalsProgress: goalsProg,
      activeTargetAmount,
      activeCollectedAmount,
      activePercentage,
    };
  }, [savingsGoals, transactions, selectedPeriod, savingsGoalTxMap]);

  const initialAccountBalances = useMemo(() => {
    const cash = accounts
      .filter((a) => a.type === 'Cash' || a.name.toLowerCase().trim() === 'cash')
      .reduce((sum, a) => sum + (Number(a.initialBalance) || 0), 0);
    const digital = accounts
      .filter((a) => a.type !== 'Cash' && a.name.toLowerCase().trim() !== 'cash')
      .reduce((sum, a) => sum + (Number(a.initialBalance) || 0), 0);
    return { cash, shopeePay: digital };
  }, [accounts]);

  const trendData = useMemo(
    () => buildTrendData(transactions, selectedPeriod, initialAccountBalances),
    [transactions, selectedPeriod, initialAccountBalances]
  );
  const categoryExpenseData = useMemo(
    () => buildCategoryExpenseData(filteredTransactions),
    [filteredTransactions]
  );
  const paymentMethodData = useMemo(
    () => buildPaymentMethodData(filteredTransactions),
    [filteredTransactions]
  );
  const needsVsWantsData = useMemo(
    () => buildNeedsVsWantsData(filteredTransactions),
    [filteredTransactions]
  );
  const moneyActivityData = useMemo(
    () => buildMoneyActivityData(kpi, periodAccountSummary.liquidBalance),
    [kpi, periodAccountSummary.liquidBalance]
  );

  const periodComparison = useMemo(
    () => computePeriodComparison(transactions, selectedPeriod),
    [transactions, selectedPeriod]
  );

  const insights = useMemo(
    () =>
      generateFinancialInsights({
        filteredTransactions,
        allTransactions: transactions,
        selectedPeriod,
        savingsTarget: savingsSummary.activeTargetAmount,
        savingsCollected: savingsSummary.activeCollectedAmount,
        cashBalance: accountSummary.cashBalance,
        digitalBalance: accountSummary.digitalBalance,
      }),
    [filteredTransactions, transactions, selectedPeriod, savingsSummary, accountSummary]
  );

  const optimization = useMemo(
    () =>
      computeOptimization({
        transactions: filteredTransactions,
        selectedPeriod,
        savingsTarget: savingsSummary.activeTargetAmount || 300000,
      }),
    [filteredTransactions, selectedPeriod, savingsSummary.activeTargetAmount]
  );

  // SATU sumber perhitungan prediksi untuk semua halaman (Prediksi,
  // Optimasi, Adaptif, Analisis). Angka yang sama tampil di mana-mana.
  const sharedForecast = useMemo(
    () => computeSharedForecast(transactions),
    [transactions]
  );

  const prediction = useMemo((): PredictionResult => {
    const f = sharedForecast;
    const currentAccounts = {
      cash: accountSummary.cashBalance,
      shopeePay: accountSummary.shopeePayBalance,
      seaBank: accountSummary.seaBankBalance,
      digital: accountSummary.digitalBalance,
      total: accountSummary.totalAccountBalance,
    };
    const full = f.history.filter((m) => !m.isPartial);
    const incomeVals = full.map((m) => m.income);
    const expenseVals = full.map((m) => m.expense);
    const incomeMin = incomeVals.length > 0 ? Math.min(...incomeVals) : f.nextMonthIncome;
    const incomeMax = incomeVals.length > 0 ? Math.max(...incomeVals) : f.nextMonthIncome;
    const expenseMin = expenseVals.length > 0 ? Math.min(...expenseVals) : f.nextMonthExpense;
    const expenseMax = expenseVals.length > 0 ? Math.max(...expenseVals) : f.nextMonthExpense;
    const savingsBasis = full.length > 0 ? full : f.history;
    const estimatedSavings = Math.round(
      savingsBasis.reduce((s, m) => s + m.savings, 0) / Math.max(1, savingsBasis.length)
    );
    const liquidBuffer = currentAccounts.cash + currentAccounts.digital;
    const worstCaseCashWithBuffer = liquidBuffer + (incomeMin - expenseMax);
    let negativeBalanceReason: string | undefined;
    if (liquidBuffer + f.nextMonthBalance < 0) {
      negativeBalanceReason = `Pengeluaran prediksi (${formatMoney(f.nextMonthExpense)}) melebihi pemasukan prediksi (${formatMoney(f.nextMonthIncome)}), dan sisa kas likuid berjalan (${formatMoney(liquidBuffer)}) belum mencukupi untuk menutup proyeksi defisit tersebut.`;
    } else if (worstCaseCashWithBuffer < 0) {
      negativeBalanceReason = `Pada skenario rentang bawah (pemasukan ${formatMoney(incomeMin)} vs pengeluaran ${formatMoney(expenseMax)}), potensi defisit sebesar ${formatMoney(Math.abs(incomeMin - expenseMax))} melebihi penyangga saldo kas berjalan (${formatMoney(liquidBuffer)}).`;
    }
    return {
      available: f.available,
      isLimited: f.fullMonthsCount < 3,
      confidenceLevel: f.confidenceLevel,
      confidenceReason: f.confidenceReason,
      monthsCount: f.history.length,
      fullMonthsCount: f.fullMonthsCount,
      history: f.history,
      predictedIncome: f.nextMonthIncome,
      predictedExpense: f.nextMonthExpense,
      predictedBalance: f.nextMonthBalance,
      estimatedSavings,
      incomeRange: { min: incomeMin, max: incomeMax },
      expenseRange: { min: expenseMin, max: expenseMax },
      balanceRange: { min: incomeMin - expenseMax, max: incomeMax - expenseMin },
      currentAccounts,
      assumptions: [
        `Pemasukan bulan depan (Hybrid): rutin terjadwal ${formatMoney(f.nextMonthIncomeRoutine)} + non-rutin hasil Regresi Linear ${formatMoney(f.nextMonthIncomeVariable)}.`,
        `Pengeluaran bulan depan adalah jumlah prediksi Regresi Linear per kategori (${f.categoryForecasts.length} kategori).`,
        `Sisa saldo kas likuid berjalan ${formatMoney(liquidBuffer)} diperhitungkan sebagai penyangga.`,
      ],
      negativeBalanceReason,
      note: f.available
        ? `Prediksi Hybrid bulan depan (${f.nextPeriodLabel}) — keyakinan ${f.confidenceLevel}.`
        : 'Prediksi belum tersedia. Catat transaksi minimal 1 bulan dulu.',
    };
  }, [sharedForecast, accountSummary]);

  const validationReport = useMemo(
    () =>
      validateFinanceDataset(transactions, accounts, {
        skippedDuplicateCount: lastImportSummary?.skippedDuplicateCount,
      }),
    [transactions, accounts, lastImportSummary?.skippedDuplicateCount]
  );

  const healthScore = useMemo(
    () =>
      computeFinancialHealthScore(
        filteredTransactions,
        kpi,
        savingsSummary.activePercentage,
        {
          totalTarget: savingsSummary.activeTargetAmount,
          totalSaved: Math.max(
            savingsSummary.activeCollectedAmount,
            periodAccountSummary.seaBankBalance
          ),
        }
      ),
    [
      filteredTransactions,
      kpi,
      savingsSummary.activePercentage,
      savingsSummary.activeTargetAmount,
      savingsSummary.activeCollectedAmount,
      periodAccountSummary.seaBankBalance,
    ]
  );

  const value: FinanceContextValue = {
    transactions,
    transactionsWithBalance,
    filteredTransactions,
    filteredTransactionsWithBalance,
    accounts,
    accountsWithBalance: periodAccountSummary.accountsWithBalance,
    cashBalance: periodAccountSummary.cashBalance,
    shopeePayBalance: periodAccountSummary.shopeePayBalance,
    seaBankBalance: periodAccountSummary.seaBankBalance,
    bankBalance: periodAccountSummary.bankBalance,
    ewalletBalance: periodAccountSummary.ewalletBalance,
    digitalBalance: periodAccountSummary.digitalBalance,
    liquidBalance: periodAccountSummary.liquidBalance,
    totalAccountBalance: periodAccountSummary.totalAccountBalance,
    isDataLoading,
    lastSyncedAt,
    autoBalanceEnabled,
    setAutoBalanceEnabled,
    savingsGoals,
    savingsGoalAccounts,
    goalsProgress: savingsSummary.goalsProgress,
    budgets,
    activeSavingsTarget: savingsSummary.activeTargetAmount,
    activeSavingsCollected: savingsSummary.activeCollectedAmount,
    activeSavingsPercentage: savingsSummary.activePercentage,
    categories,
    expenseCategories,
    incomeCategories,
    selectedPeriod,
    setSelectedPeriod,
    availablePeriods,
    kpi,
    trendData,
    categoryExpenseData,
    paymentMethodData,
    needsVsWantsData,
    moneyActivityData,
    insights,
    periodComparison,
    optimization,
    prediction,
    sharedForecast,
    safeSavingsOverride,
    setSafeSavingsOverride,
    healthScore,
    validationReport,
    lastImportSummary,
    addTransaction,
    bulkImportTransactions,
    updateTransaction,
    deleteTransaction,
    addCategory,
    addAccount,
    updateAccount,
    deleteAccount,
    addSavingsGoal,
    updateSavingsGoal,
    deleteSavingsGoal,
    setBudgetLimit,
    deleteBudgetLimit,
    linkGoalDeposit,
    linkTransactionToGoal,
    addTransferPair,
    resetDemoData,
    resetAllData,
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
};

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used within FinanceProvider');
  return ctx;
}

export function detectAccountTypeFromName(raw: string): AccountType | null {
  const lower = raw.toLowerCase().trim();
  if (!lower) return null;

  if (/(?:^|\b)(cash|tunai)(?:\b|$)/i.test(lower)) {
    return 'Cash';
  }

  if (
    !lower.includes('danamon') &&
    /(?:^|\b)(shopeepay|shopee\s*pay|gopay|go\s*pay|ovo|dana|linkaja|link\s*aja|astrapay|astra\s*pay|isaku|i\.saku|e-wallet|ewallet)(?:\b|$)/i.test(
      lower
    )
  ) {
    return 'E-Wallet';
  }

  if (
    /(?:^|\b)(bca|bri|bni|bsi|btn|mandiri|seabank|sea\s*bank|jago|blu|cimb|danamon|permata|ocbc|tabungan|bank)(?:\b|$)/i.test(
      lower
    )
  ) {
    return 'Bank';
  }

  return null;
}

export function formatAccountBrandName(raw: string): string {
  const compact = raw.trim().replace(/\s+/g, ' ').slice(0, 25);
  if (!compact) return '';

  const phraseRules: Array<[RegExp, string]> = [
    [/\bshopee\s*pay\b/gi, 'ShopeePay'],
    [/\bgo\s*pay\b/gi, 'GoPay'],
    [/\blink\s*aja\b/gi, 'LinkAja'],
    [/\bastra\s*pay\b/gi, 'AstraPay'],
    [/\bsea\s*bank\b/gi, 'SeaBank'],
    [/\bi\.?\s*saku\b/gi, 'i.saku'],
    [/\be-?\s*wallet\b/gi, 'E-Wallet'],
    [/\bdana\b/gi, 'DANA'],
    [/\bovo\b/gi, 'OVO'],
    [/\bbca\b/gi, 'BCA'],
    [/\bbri\b/gi, 'BRI'],
    [/\bbni\b/gi, 'BNI'],
    [/\bbsi\b/gi, 'BSI'],
    [/\bbtn\b/gi, 'BTN'],
    [/\bcimb\b/gi, 'CIMB'],
    [/\bocbc\b/gi, 'OCBC'],
    [/\bblu\b/gi, 'blu'],
    [/\bcash\b/gi, 'Cash'],
    [/\btunai\b/gi, 'Tunai'],
  ];

  let formatted = compact;
  for (const [pattern, replacement] of phraseRules) {
    formatted = formatted.replace(pattern, replacement);
  }
  return formatted.slice(0, 25);
}
