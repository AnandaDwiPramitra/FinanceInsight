import {
  Account,
  AccountType,
  AccountWithBalance,
  BudgetLimit,
  PeriodOption,
  SavingsGoal,
  SavingsGoalProgress,
  Transaction,
  TransactionType,
} from '../types/finance';
import {
  computeAccountBalances,
  computeKpis,
  computeTransactionsWithBalance,
  filterTransactionsByPeriod,
  isSavingsTransaction,
  isTransferTransaction,
  KpiSummary,
} from '../utils/calculations';
import { formatMoney } from '../utils/formatMoney';
import { detectAccountTypeFromName, formatAccountBrandName } from '../context/FinanceContext';
import { formatCategoryLabel } from './importService';
import type { ScannedReceiptData } from './receiptOcrService';
export type { ScannedReceiptData } from './receiptOcrService';
export {
  prepareReceiptImage,
  saveScannedReceiptTransaction,
  scanReceiptImage,
} from './receiptOcrService';

export interface GeminiContentPart {
  text?: string;
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
  thoughtSignature?: string;
  [key: string]: unknown;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiContentPart[];
}

export interface ChatUiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  actions?: string[];
  mode?: 'gemini' | 'ocr' | 'fallback' | 'error';
  imageUrl?: string;
  receiptImageUrl?: string;
  receiptDraft?: ScannedReceiptData;
  receiptSaved?: boolean;
}

export interface FinanceAssistantHandle {
  transactions: Transaction[];
  accounts: Account[];
  accountsWithBalance: AccountWithBalance[];
  goalsProgress: SavingsGoalProgress[];
  savingsGoals: SavingsGoal[];
  savingsGoalAccounts: Record<string, string>;
  budgets: BudgetLimit[];
  autoBalanceEnabled: boolean;
  expenseCategories: string[];
  incomeCategories: string[];
  categoryExpenseData: { kategori: string; total: number }[];
  kpi: KpiSummary;
  selectedPeriod: string;
  availablePeriods: PeriodOption[];
  addTransaction: (tx: Omit<Transaction, 'id'>) => Transaction;
  updateTransaction: (tx: Transaction) => void;
  deleteTransaction: (id: number) => void;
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
}

interface WorkingState {
  transactions: Transaction[];
  accounts: Account[];
  accountsWithBalance: AccountWithBalance[];
  savingsGoals: SavingsGoal[];
  goalsProgress: SavingsGoalProgress[];
  savingsGoalAccounts: Record<string, string>;
  budgets: BudgetLimit[];
}

const VALID_METHODS = ['Tunai', 'QRIS', 'Transfer', 'E-Wallet', 'Debit'] as const;

const INDONESIAN_MONTHS: Record<string, number> = {
  januari: 1,
  jan: 1,
  january: 1,
  februari: 2,
  feb: 2,
  february: 2,
  maret: 3,
  mar: 3,
  march: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  jun: 6,
  june: 6,
  juli: 7,
  jul: 7,
  july: 7,
  agustus: 8,
  agu: 8,
  ags: 8,
  aug: 8,
  august: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  oct: 10,
  october: 10,
  november: 11,
  nov: 11,
  desember: 12,
  des: 12,
  dec: 12,
  december: 12,
};

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLastDayOfMonthIso(year: number, month1To12: number): string {
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function parseIndonesianDateOrDeadline(
  raw: unknown,
  todayIso: string,
  options?: { asDeadline?: boolean; fallbackToday?: boolean }
): string {
  const asDeadline = options?.asDeadline ?? false;
  const fallbackToday = options?.fallbackToday ?? false;
  const text = String(raw || '').trim();
  if (!text) return fallbackToday ? todayIso : '';

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  const ymMatch = text.match(/^(\d{4})-(\d{2})$/);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (month >= 1 && month <= 12) {
      return asDeadline
        ? getLastDayOfMonthIso(year, month)
        : `${year}-${String(month).padStart(2, '0')}-01`;
    }
  }

  const lower = text.toLowerCase();
  const todayDate = new Date(`${todayIso}T00:00:00Z`);

  if (/\bhari\s*ini\b|\btoday\b/.test(lower)) return todayIso;
  if (/\bkemarin\b|\byesterday\b/.test(lower)) {
    return new Date(todayDate.getTime() - 86_400_000).toISOString().slice(0, 10);
  }
  if (/\bbesok\b|\btomorrow\b/.test(lower)) {
    return new Date(todayDate.getTime() + 86_400_000).toISOString().slice(0, 10);
  }
  if (/\blusa\b/.test(lower)) {
    return new Date(todayDate.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  }
  if (/\bbulan\s*depan\b|\bnext\s*month\b/.test(lower)) {
    const nextYear =
      todayDate.getUTCMonth() === 11
        ? todayDate.getUTCFullYear() + 1
        : todayDate.getUTCFullYear();
    const nextMonth = ((todayDate.getUTCMonth() + 1) % 12) + 1;
    return getLastDayOfMonthIso(nextYear, nextMonth);
  }
  if (/\btahun\s*depan\b|\bnext\s*year\b/.test(lower)) {
    return `${todayDate.getUTCFullYear() + 1}-12-31`;
  }

  const monthWordMatch = lower.match(
    /\b(januari|january|jan|februari|february|feb|maret|march|mar|april|apr|mei|may|juni|june|jun|juli|july|jul|agustus|august|agu|ags|aug|september|sept|sep|oktober|october|okt|oct|november|nov|desember|december|des|dec)\b(?:\s+(\d{4}))?/
  );
  if (monthWordMatch) {
    const monthNum = INDONESIAN_MONTHS[monthWordMatch[1]];
    if (monthNum) {
      let year = monthWordMatch[2] ? Number(monthWordMatch[2]) : todayDate.getUTCFullYear();
      if (!monthWordMatch[2] && asDeadline && monthNum < todayDate.getUTCMonth() + 1) {
        year += 1;
      }
      return getLastDayOfMonthIso(year, monthNum);
    }
  }

  const dmyMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return fallbackToday ? todayIso : '';
}

export function parseIndonesianAmount(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  }
  const text = String(raw || '').trim().toLowerCase();
  if (!text) return 0;

  const multiplierMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb|k)\b/i);
  if (multiplierMatch) {
    const num = parseFloat(multiplierMatch[1].replace(/\./g, '').replace(',', '.'));
    if (Number.isFinite(num)) {
      const unit = multiplierMatch[2].toLowerCase();
      if (unit === 'juta' || unit === 'jt') return Math.round(num * 1_000_000);
      return Math.round(num * 1_000);
    }
  }

  const digits = text.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function refreshWorkingBalances(working: WorkingState, autoBalanceEnabled: boolean) {
  const summary = computeAccountBalances(working.accounts, working.transactions, {
    autoBalanceEnabled,
  });
  working.accountsWithBalance = summary.accountsWithBalance;
  return summary;
}

function findAccountInWorking(rawName: string, working: WorkingState): Account | undefined {
  const cleaned = formatAccountBrandName(rawName || '').trim();
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  return working.accounts.find(
    (a) =>
      a.name.toLowerCase().trim() === lower ||
      ((lower === 'tunai' || lower === 'dompet') && a.name.toLowerCase().trim() === 'cash')
  );
}

function resolveOrCreateAccount(
  rawName: string,
  finance: FinanceAssistantHandle,
  working: WorkingState
): Account {
  const cleaned = formatAccountBrandName(rawName || 'Cash') || 'Cash';
  const existing = findAccountInWorking(cleaned, working);
  if (existing) return existing;

  const detectedType: AccountType = detectAccountTypeFromName(cleaned) || 'Bank';
  const created = finance.addAccount({
    name: detectedType === 'Cash' ? 'Cash' : cleaned,
    type: detectedType,
    initialBalance: 0,
  });
  if (!working.accounts.some((a) => a.id === created.id)) {
    working.accounts = [...working.accounts, created];
    refreshWorkingBalances(working, finance.autoBalanceEnabled);
  }
  return created;
}

function resolvePaymentMethod(
  requestedMethod: string | undefined,
  account: Account
): string {
  if (account.type === 'Cash' || account.name.toLowerCase().trim() === 'cash') {
    return 'Tunai';
  }
  const reqLower = (requestedMethod || '').trim().toLowerCase();
  const matched = VALID_METHODS.find(
    (m) => m.toLowerCase() === reqLower && m !== 'Tunai'
  );
  if (matched) return matched;
  if (reqLower.includes('qris')) return 'QRIS';
  if (reqLower.includes('debit') || reqLower.includes('kartu')) return 'Debit';
  if (reqLower.includes('ewallet') || reqLower.includes('e-wallet')) return 'E-Wallet';
  if (reqLower.includes('transfer') || reqLower.includes('tf')) return 'Transfer';
  return account.type === 'E-Wallet' ? 'E-Wallet' : 'Transfer';
}

function resolveTitleCaseCategory(
  rawCategory: string | undefined,
  txKind: string,
  finance: FinanceAssistantHandle
): string {
  if (txKind === 'Tabungan') return 'Tabungan';
  if (txKind === 'Transfer') return 'Transfer';
  const clean = (rawCategory || '').trim();
  if (!clean) {
    return txKind === 'Pemasukan' ? 'Gaji / Uang Saku' : 'Lainnya';
  }
  const pool =
    txKind === 'Pemasukan'
      ? [...finance.incomeCategories, ...finance.expenseCategories]
      : [...finance.expenseCategories, ...finance.incomeCategories];
  const exact = pool.find((c) => c.toLowerCase().trim() === clean.toLowerCase());
  if (exact) return exact;
  return formatCategoryLabel(clean) || 'Lainnya';
}

function fuzzyMatchGoal(query: string, goals: SavingsGoalProgress[]): SavingsGoalProgress | null {
  if (goals.length === 0) return null;
  const q = query.trim().toLowerCase();
  if (!q) return goals.length === 1 ? goals[0] : null;

  const exact = goals.find((g) => g.name.trim().toLowerCase() === q);
  if (exact) return exact;

  const contains = goals.filter(
    (g) => g.name.toLowerCase().includes(q) || q.includes(g.name.toLowerCase())
  );
  if (contains.length === 1) return contains[0];

  const tokens = q.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  let best: SavingsGoalProgress | null = null;
  let bestScore = 0;

  for (const g of goals) {
    const hay = `${g.name} ${g.periodKey} ${g.targetDate}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += tok.length;
    }
    if (score > bestScore) {
      bestScore = score;
      best = g;
    }
  }

  if (best && bestScore > 0) return best;
  if (goals.length === 1 && /tabungan|target|goal/i.test(q)) return goals[0];
  return null;
}

function searchTransactions(query: string, txs: Transaction[]): Transaction[] {
  const q = query.trim().toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const scored: { tx: Transaction; score: number }[] = [];
  for (const t of txs) {
    const amt = Math.max(Number(t.masuk) || 0, Number(t.keluar) || 0);
    const hay = `${t.keterangan} ${t.kategori} ${t.akun} ${t.tanggal} ${t.jenisPengeluaran} ${amt}`.toLowerCase();
    let matchedTokens = 0;
    let score = 0;

    for (const tok of tokens) {
      const numericTok = /^\d[\d.]*$/.test(tok) ? tok.replace(/\./g, '') : tok;
      if (hay.includes(tok) || (numericTok !== tok && hay.includes(numericTok))) {
        matchedTokens += 1;
        if (t.keterangan.toLowerCase().includes(tok)) score += 4;
        else score += 2;
      }
    }

    if (matchedTokens === tokens.length) {
      scored.push({ tx: t, score });
    }
  }

  return scored
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dateCmp = b.tx.tanggal.localeCompare(a.tx.tanggal);
      if (dateCmp !== 0) return dateCmp;
      return b.tx.id - a.tx.id;
    })
    .map((s) => s.tx);
}

export function buildFinancialContextSnapshot(finance: FinanceAssistantHandle) {
  const recentTransactions = [...finance.transactions]
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.id - a.id)
    .slice(0, 30)
    .map((t) => ({
      id: t.id,
      tanggal: t.tanggal,
      tipe: t.tipe,
      jenis: t.jenisPengeluaran,
      kategori: t.kategori,
      akun: t.akun,
      metode: t.metode,
      nominal: t.masuk > 0 ? t.masuk : t.keluar,
      keterangan: t.keterangan,
      transferId: t.transferId || null,
    }));

  return {
    selectedPeriod: finance.selectedPeriod,
    autoBalanceEnabled: finance.autoBalanceEnabled,
    kpi: {
      totalIncome: finance.kpi.totalIncome,
      totalExpense: finance.kpi.totalExpense,
      consumptionExpense: finance.kpi.consumptionExpense,
      netCashflow: finance.kpi.balance,
      totalSavingsCollected: finance.kpi.savingsFromTransactions,
    },
    accounts: finance.accountsWithBalance.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currentBalance: a.currentBalance,
      initialBalance: a.initialBalance,
    })),
    savingsGoals: finance.goalsProgress.map((g) => ({
      id: g.id,
      name: g.name,
      periodKey: g.periodKey,
      targetAmount: g.targetAmount,
      collectedAmount: g.collectedAmount,
      transactionSaved: g.transactionSaved,
      manualSaved: g.manualSaved,
      targetDate: g.targetDate || 'Tanpa batas waktu',
      account: finance.savingsGoalAccounts[g.id] || 'Cash',
      percentage: g.percentage,
      status: g.status,
    })),
    budgets: finance.budgets.map((b) => ({
      id: b.id,
      category: b.category,
      monthlyLimit: b.monthlyLimit,
      periodKey: b.periodKey || 'all',
    })),
    topExpenseCategories: finance.categoryExpenseData.slice(0, 8),
    knownExpenseCategories: finance.expenseCategories,
    knownIncomeCategories: finance.incomeCategories,
    recentTransactions,
  };
}

interface ToolExecutionResult {
  response: Record<string, unknown>;
  badge?: string;
}

function getAccountBalanceFromWorking(accountName: string, working: WorkingState): number {
  const lower = accountName.trim().toLowerCase();
  const found = working.accountsWithBalance.find(
    (a) => a.name.trim().toLowerCase() === lower
  );
  return found ? found.currentBalance : 0;
}

function computeBudgetStatusList(
  budgets: BudgetLimit[],
  transactions: Transaction[],
  periodKey: string
) {
  const targetMonth =
    periodKey && /^\d{4}-\d{2}$/.test(periodKey)
      ? periodKey
      : getTodayIso().slice(0, 7);

  const monthConsumption = transactions.filter(
    (t) =>
      t.tipe === 'Pengeluaran' &&
      !isTransferTransaction(t) &&
      !isSavingsTransaction(t) &&
      t.tanggal.startsWith(targetMonth)
  );
  const totalMonthExpense = monthConsumption.reduce((s, t) => s + (Number(t.keluar) || 0), 0);
  const totalMonthSavings = transactions
    .filter((t) => isSavingsTransaction(t) && t.tanggal.startsWith(targetMonth))
    .reduce((s, t) => s + Math.max(Number(t.keluar) || 0, Number(t.masuk) || 0), 0);

  return budgets.map((b) => {
    const catLower = b.category.toLowerCase().trim();
    let spent = 0;
    if (catLower === 'keseluruhan' || catLower === 'semua' || catLower === 'total') {
      spent = totalMonthExpense;
    } else if (catLower === 'tabungan') {
      spent = totalMonthSavings;
    } else {
      spent = monthConsumption
        .filter((t) => t.kategori.toLowerCase().trim() === catLower)
        .reduce((s, t) => s + (Number(t.keluar) || 0), 0);
    }
    const pct =
      b.monthlyLimit > 0 ? Math.round((spent / b.monthlyLimit) * 1000) / 10 : 0;
    return {
      category: b.category,
      monthlyLimit: b.monthlyLimit,
      periodKey: b.periodKey || 'all',
      spentThisMonth: spent,
      remaining: Math.max(0, b.monthlyLimit - spent),
      percentageUsed: pct,
      isOverLimit: b.monthlyLimit > 0 && spent > b.monthlyLimit,
    };
  });
}

function executeFinanceToolCall(
  name: string,
  args: Record<string, unknown>,
  finance: FinanceAssistantHandle,
  working: WorkingState
): ToolExecutionResult {
  const today = getTodayIso();

  switch (name) {
    case 'add_transaction': {
      const description = String(args.description || '').trim();
      const amount = parseIndonesianAmount(args.amount);
      if (!description || amount <= 0) {
        return {
          response: { ok: false, error: 'Keterangan dan nominal positif wajib diisi.' },
        };
      }

      const rawType = String(args.type || 'Kebutuhan').trim();
      const date = parseIndonesianDateOrDeadline(args.date, today, {
        asDeadline: false,
        fallbackToday: true,
      });
      const account = resolveOrCreateAccount(String(args.account || 'Cash'), finance, working);

      if (/transfer/i.test(rawType) && typeof args.toAccount === 'string' && args.toAccount.trim()) {
        const toAcc = resolveOrCreateAccount(args.toAccount.trim(), finance, working);
        if (toAcc.name.toLowerCase() !== account.name.toLowerCase()) {
          const pair = finance.addTransferPair({
            fromAccount: account.name,
            toAccount: toAcc.name,
            amount,
            date,
            note: description,
          });
          working.transactions = [...working.transactions, pair.outgoing, pair.incoming];
          refreshWorkingBalances(working, finance.autoBalanceEnabled);
          return {
            response: {
              ok: true,
              transferId: pair.transferId,
              fromAccount: account.name,
              toAccount: toAcc.name,
              amount,
              date,
              fromBalance: getAccountBalanceFromWorking(account.name, working),
              toBalance: getAccountBalanceFromWorking(toAcc.name, working),
            },
            badge: `Transfer: ${account.name} -> ${toAcc.name} · ${formatMoney(amount)}`,
          };
        }
      }

      const method = resolvePaymentMethod(
        typeof args.method === 'string' ? args.method : undefined,
        account
      );

      let tipe: TransactionType = 'Pengeluaran';
      let jenisPengeluaran = 'Kebutuhan';
      if (/pemasukan/i.test(rawType)) {
        tipe = 'Pemasukan';
        jenisPengeluaran = 'Pemasukan';
      } else if (/keinginan/i.test(rawType)) {
        tipe = 'Pengeluaran';
        jenisPengeluaran = 'Keinginan';
      } else if (/tabungan/i.test(rawType)) {
        tipe = 'Pengeluaran';
        jenisPengeluaran = 'Tabungan';
      } else if (/transfer/i.test(rawType)) {
        tipe = 'Pengeluaran';
        jenisPengeluaran = 'Transfer';
      }

      const category = resolveTitleCaseCategory(
        typeof args.category === 'string' ? args.category : undefined,
        jenisPengeluaran,
        finance
      );

      const created = finance.addTransaction({
        tanggal: date,
        tipe,
        kategori: category,
        metode: method,
        akun: account.name,
        masuk: tipe === 'Pemasukan' ? amount : 0,
        keluar: tipe === 'Pengeluaran' ? amount : 0,
        keterangan: description,
        jenisPengeluaran,
        bulan: date.slice(0, 7),
      });

      working.transactions = [...working.transactions, created];
      refreshWorkingBalances(working, finance.autoBalanceEnabled);

      if (jenisPengeluaran === 'Tabungan') {
        const txMonth = date.slice(0, 7);
        const matchingGoal =
          fuzzyMatchGoal(description, working.goalsProgress) ||
          working.goalsProgress.find(
            (g) => g.periodKey === txMonth || (g.targetDate && g.targetDate.startsWith(txMonth))
          );
        if (matchingGoal) {
          finance.linkTransactionToGoal(matchingGoal.id, created.id);
        }
      }

      return {
        response: {
          ok: true,
          transaction: created,
          updatedAccountBalance: getAccountBalanceFromWorking(account.name, working),
          accounts: working.accountsWithBalance.map((a) => ({
            name: a.name,
            balance: a.currentBalance,
          })),
        },
        badge: `Transaksi dicatat: ${created.keterangan} · ${formatMoney(amount)} (${account.name})`,
      };
    }

    case 'update_transaction':
    case 'update_or_delete_transaction': {
      const action =
        name === 'update_transaction'
          ? 'update'
          : String(args.action || 'update').toLowerCase();
      const searchQuery = String(args.searchQuery || '').trim();
      const confirmExactId =
        typeof args.confirmExactId === 'number' && Number.isFinite(args.confirmExactId)
          ? args.confirmExactId
          : undefined;

      let matches: Transaction[] = [];
      if (confirmExactId !== undefined) {
        const exact = working.transactions.find((t) => t.id === confirmExactId);
        if (exact) matches = [exact];
      } else {
        matches = searchTransactions(searchQuery, working.transactions);
      }

      if (matches.length === 0) {
        return {
          response: {
            ok: false,
            error: `Tidak ditemukan transaksi yang cocok dengan "${searchQuery}".`,
          },
        };
      }

      const uniqueLogicalKeys = new Set(
        matches.map((m) => (m.transferId ? `trf:${m.transferId}` : `id:${m.id}`))
      );

      if (action === 'delete') {
        if (!confirmExactId && uniqueLogicalKeys.size > 1) {
          const candidates = matches.slice(0, 5).map((t) => ({
            id: t.id,
            tanggal: t.tanggal,
            keterangan: t.keterangan,
            nominal: t.masuk > 0 ? t.masuk : t.keluar,
            akun: t.akun,
            kategori: t.kategori,
          }));
          return {
            response: {
              ok: false,
              needsConfirmation: true,
              message: `Ditemukan ${uniqueLogicalKeys.size} transaksi yang cocok dengan "${searchQuery}". Tanyakan konfirmasi singkat kepada pengguna.`,
              candidates,
            },
          };
        }

        const target = matches[0];
        if (target.transferId) {
          const paired = working.transactions.filter((t) => t.transferId === target.transferId);
          paired.forEach((p) => finance.deleteTransaction(p.id));
          working.transactions = working.transactions.filter(
            (t) => t.transferId !== target.transferId
          );
        } else {
          finance.deleteTransaction(target.id);
          working.transactions = working.transactions.filter((t) => t.id !== target.id);
        }
        refreshWorkingBalances(working, finance.autoBalanceEnabled);

        const amt = target.masuk > 0 ? target.masuk : target.keluar;
        return {
          response: {
            ok: true,
            deleted: target,
            updatedAccountBalance: getAccountBalanceFromWorking(target.akun, working),
          },
          badge: `Transaksi dihapus: ${target.keterangan} · ${formatMoney(amt)}`,
        };
      }

      const target = matches[0];
      const newAmount =
        args.newAmount !== undefined ? parseIndonesianAmount(args.newAmount) : undefined;
      const newDescription =
        typeof args.newDescription === 'string' && args.newDescription.trim()
          ? args.newDescription.trim()
          : target.keterangan;

      let nextTipe: TransactionType = target.tipe;
      let nextJenis = target.jenisPengeluaran;
      if (typeof args.newType === 'string' && args.newType.trim()) {
        const rawT = args.newType.trim();
        if (/pemasukan/i.test(rawT)) {
          nextTipe = 'Pemasukan';
          nextJenis = 'Pemasukan';
        } else if (/keinginan/i.test(rawT)) {
          nextTipe = 'Pengeluaran';
          nextJenis = 'Keinginan';
        } else if (/tabungan/i.test(rawT)) {
          nextTipe = 'Pengeluaran';
          nextJenis = 'Tabungan';
        } else {
          nextTipe = 'Pengeluaran';
          nextJenis = 'Kebutuhan';
        }
      }

      const nextAccountObj =
        typeof args.newAccount === 'string' && args.newAccount.trim()
          ? resolveOrCreateAccount(args.newAccount.trim(), finance, working)
          : undefined;
      const nextAkun = nextAccountObj ? nextAccountObj.name : target.akun;
      const nextMetode = nextAccountObj
        ? resolvePaymentMethod(target.metode, nextAccountObj)
        : target.metode;

      const newCategory =
        typeof args.newCategory === 'string' && args.newCategory.trim()
          ? resolveTitleCaseCategory(args.newCategory, nextJenis, finance)
          : target.kategori;
      const parsedNewDate =
        typeof args.newDate === 'string' && args.newDate.trim()
          ? parseIndonesianDateOrDeadline(args.newDate, today, {
              asDeadline: false,
              fallbackToday: false,
            })
          : '';
      const newDate = parsedNewDate || target.tanggal;

      const nextAmount =
        newAmount && newAmount > 0 ? newAmount : target.masuk > 0 ? target.masuk : target.keluar;
      const updated: Transaction = {
        ...target,
        tipe: nextTipe,
        jenisPengeluaran: nextJenis,
        akun: nextAkun,
        metode: nextMetode,
        keterangan: newDescription,
        kategori: newCategory,
        tanggal: newDate,
        bulan: newDate.slice(0, 7),
        masuk: nextTipe === 'Pemasukan' ? nextAmount : 0,
        keluar: nextTipe === 'Pengeluaran' ? nextAmount : 0,
      };

      finance.updateTransaction(updated);
      working.transactions = working.transactions.map((t) => (t.id === updated.id ? updated : t));
      refreshWorkingBalances(working, finance.autoBalanceEnabled);

      return {
        response: {
          ok: true,
          updated,
          updatedAccountBalance: getAccountBalanceFromWorking(updated.akun, working),
        },
        badge: `Transaksi diperbarui: ${updated.keterangan} · ${formatMoney(nextAmount)}`,
      };
    }

    case 'delete_transaction': {
      const searchQuery = String(args.searchQuery || '').trim();
      const confirmExactId =
        typeof args.confirmExactId === 'number' && Number.isFinite(args.confirmExactId)
          ? args.confirmExactId
          : undefined;

      let matches: Transaction[] = [];
      if (confirmExactId !== undefined) {
        const exact = working.transactions.find((t) => t.id === confirmExactId);
        if (exact) matches = [exact];
      } else {
        matches = searchTransactions(searchQuery, working.transactions);
      }

      if (matches.length === 0) {
        return {
          response: {
            ok: false,
            error: `Tidak ditemukan transaksi yang cocok dengan "${searchQuery}".`,
          },
        };
      }

      const uniqueLogicalKeys = new Set(
        matches.map((m) => (m.transferId ? `trf:${m.transferId}` : `id:${m.id}`))
      );

      if (!confirmExactId && uniqueLogicalKeys.size > 1) {
        const candidates = matches.slice(0, 5).map((t) => ({
          id: t.id,
          tanggal: t.tanggal,
          keterangan: t.keterangan,
          nominal: t.masuk > 0 ? t.masuk : t.keluar,
          akun: t.akun,
          kategori: t.kategori,
        }));
        return {
          response: {
            ok: false,
            needsConfirmation: true,
            message: `Ditemukan ${uniqueLogicalKeys.size} transaksi yang cocok dengan "${searchQuery}". Tanyakan konfirmasi singkat kepada pengguna.`,
            candidates,
          },
        };
      }

      const target = matches[0];
      if (target.transferId) {
        const paired = working.transactions.filter((t) => t.transferId === target.transferId);
        paired.forEach((p) => finance.deleteTransaction(p.id));
        working.transactions = working.transactions.filter(
          (t) => t.transferId !== target.transferId
        );
      } else {
        finance.deleteTransaction(target.id);
        working.transactions = working.transactions.filter((t) => t.id !== target.id);
      }
      refreshWorkingBalances(working, finance.autoBalanceEnabled);

      const amt = target.masuk > 0 ? target.masuk : target.keluar;
      return {
        response: {
          ok: true,
          deleted: target,
          updatedAccountBalance: getAccountBalanceFromWorking(target.akun, working),
        },
        badge: `Transaksi dihapus: ${target.keterangan} · ${formatMoney(amt)}`,
      };
    }

    case 'transfer_between_accounts': {
      const fromAcc = resolveOrCreateAccount(String(args.fromAccount || 'Cash'), finance, working);
      const toAcc = resolveOrCreateAccount(String(args.toAccount || 'SeaBank'), finance, working);
      const amount = parseIndonesianAmount(args.amount);

      if (amount <= 0) {
        return {
          response: { ok: false, error: 'Nominal transfer harus lebih dari Rp0.' },
        };
      }
      if (fromAcc.name.toLowerCase() === toAcc.name.toLowerCase()) {
        return {
          response: { ok: false, error: 'Akun asal dan akun tujuan transfer tidak boleh sama.' },
        };
      }

      const date = parseIndonesianDateOrDeadline(args.date, today, {
        asDeadline: false,
        fallbackToday: true,
      });
      const note = typeof args.note === 'string' ? args.note.trim() : undefined;

      const pair = finance.addTransferPair({
        fromAccount: fromAcc.name,
        toAccount: toAcc.name,
        amount,
        date,
        note,
      });

      working.transactions = [...working.transactions, pair.outgoing, pair.incoming];
      refreshWorkingBalances(working, finance.autoBalanceEnabled);

      return {
        response: {
          ok: true,
          transferId: pair.transferId,
          fromAccount: fromAcc.name,
          toAccount: toAcc.name,
          amount,
          date,
          fromBalance: getAccountBalanceFromWorking(fromAcc.name, working),
          toBalance: getAccountBalanceFromWorking(toAcc.name, working),
        },
        badge: `Transfer: ${fromAcc.name} -> ${toAcc.name} · ${formatMoney(amount)}`,
      };
    }

    case 'create_account': {
      const rawAccName = String(args.accountName || '').trim();
      if (!rawAccName) {
        return { response: { ok: false, error: 'Nama akun wajib diisi.' } };
      }

      const initialBalance = parseIndonesianAmount(args.initialBalance ?? args.balance ?? 0);
      const existing = findAccountInWorking(rawAccName, working);
      if (existing) {
        const curBal = getAccountBalanceFromWorking(existing.name, working);
        if (initialBalance > 0 && curBal !== initialBalance) {
          // Adjust existing account balance if user asked to create with a specific balance
          return executeFinanceToolCall(
            'update_account_balance',
            { accountName: existing.name, balance: initialBalance },
            finance,
            working
          );
        }
        return {
          response: {
            ok: true,
            alreadyExists: true,
            account: existing,
            currentBalance: curBal,
          },
          badge: `Akun tersedia: ${existing.name} · ${formatMoney(curBal)}`,
        };
      }

      const cleanName = formatAccountBrandName(rawAccName) || rawAccName;
      const requestedType = String(args.accountType || '').trim();
      const accType: AccountType =
        requestedType === 'Cash' || requestedType === 'Bank' || requestedType === 'E-Wallet'
          ? requestedType
          : detectAccountTypeFromName(cleanName) || 'Bank';

      const created = finance.addAccount({
        name: accType === 'Cash' ? 'Cash' : cleanName,
        type: accType,
        initialBalance: finance.autoBalanceEnabled ? 0 : initialBalance,
      });
      working.accounts = [...working.accounts, created];

      if (finance.autoBalanceEnabled && initialBalance > 0) {
        const openingTx = finance.addTransaction({
          tanggal: today,
          tipe: 'Pemasukan',
          kategori: 'Saldo Awal',
          metode: created.type === 'Cash' ? 'Tunai' : 'Transfer',
          akun: created.name,
          masuk: initialBalance,
          keluar: 0,
          keterangan: `Saldo Awal ${created.name}`,
          jenisPengeluaran: 'Pemasukan',
          bulan: today.slice(0, 7),
        });
        working.transactions = [...working.transactions, openingTx];
      }

      refreshWorkingBalances(working, finance.autoBalanceEnabled);
      const actualBalance = getAccountBalanceFromWorking(created.name, working);

      return {
        response: { ok: true, account: created, currentBalance: actualBalance },
        badge: `Akun dibuat: ${created.name} · ${formatMoney(actualBalance)}`,
      };
    }

    case 'update_account_balance': {
      const rawAccName = String(args.accountName || '').trim();
      const targetBalance = parseIndonesianAmount(args.balance);
      if (!rawAccName) {
        return { response: { ok: false, error: 'Nama akun wajib diisi.' } };
      }

      const existing = findAccountInWorking(rawAccName, working);
      if (!existing) {
        return executeFinanceToolCall(
          'create_account',
          { accountName: rawAccName, initialBalance: targetBalance },
          finance,
          working
        );
      }

      const existingWithBal = working.accountsWithBalance.find((a) => a.id === existing.id);
      const currentBalance = existingWithBal ? existingWithBal.currentBalance : 0;

      if (!finance.autoBalanceEnabled) {
        const txNetDelta = currentBalance - existing.initialBalance;
        const nextInitial = targetBalance - txNetDelta;
        const updatedAcc: Account = { ...existing, initialBalance: nextInitial };
        finance.updateAccount(updatedAcc);
        working.accounts = working.accounts.map((a) => (a.id === updatedAcc.id ? updatedAcc : a));
        refreshWorkingBalances(working, false);
        const finalBal = getAccountBalanceFromWorking(updatedAcc.name, working);
        return {
          response: { ok: true, account: updatedAcc, currentBalance: finalBal },
          badge: `Saldo ${updatedAcc.name} disesuaikan: ${formatMoney(finalBal)}`,
        };
      }

      const diff = targetBalance - currentBalance;
      if (diff !== 0) {
        const isIncrease = diff > 0;
        const adjustTx = finance.addTransaction({
          tanggal: today,
          tipe: isIncrease ? 'Pemasukan' : 'Pengeluaran',
          kategori: isIncrease ? 'Saldo Awal' : 'Penyesuaian Saldo',
          metode: existing.type === 'Cash' ? 'Tunai' : 'Transfer',
          akun: existing.name,
          masuk: isIncrease ? diff : 0,
          keluar: isIncrease ? 0 : Math.abs(diff),
          keterangan: `Penyesuaian Saldo ${existing.name}`,
          jenisPengeluaran: isIncrease ? 'Pemasukan' : 'Kebutuhan',
          bulan: today.slice(0, 7),
        });
        working.transactions = [...working.transactions, adjustTx];
        refreshWorkingBalances(working, true);
      }

      const finalBal = getAccountBalanceFromWorking(existing.name, working);
      return {
        response: { ok: true, account: existing, currentBalance: finalBal },
        badge: `Saldo ${existing.name} disesuaikan: ${formatMoney(finalBal)}`,
      };
    }

    case 'delete_account': {
      const rawAccName = String(args.accountName || '').trim();
      if (!rawAccName) {
        return { response: { ok: false, error: 'Nama akun wajib diisi.' } };
      }
      const existing = findAccountInWorking(rawAccName, working);
      if (!existing) {
        return {
          response: {
            ok: false,
            error: `Akun "${rawAccName}" tidak ditemukan. Akun tersedia: ${working.accounts.map((a) => a.name).join(', ')}.`,
          },
        };
      }
      if (existing.type === 'Cash' || existing.name.toLowerCase().trim() === 'cash') {
        return {
          response: {
            ok: false,
            error: 'Akun Cash utama bersifat permanen dan tidak dapat dihapus.',
          },
        };
      }
      finance.deleteAccount(existing.id);
      working.accounts = working.accounts.filter((a) => a.id !== existing.id);
      refreshWorkingBalances(working, finance.autoBalanceEnabled);
      return {
        response: { ok: true, deletedAccountName: existing.name },
        badge: `Akun dihapus: ${existing.name}`,
      };
    }

    case 'manage_account': {
      const action = String(args.action || 'update_balance').toLowerCase();
      if (action === 'create') {
        return executeFinanceToolCall(
          'create_account',
          { accountName: args.accountName, initialBalance: args.balance },
          finance,
          working
        );
      }
      return executeFinanceToolCall(
        'update_account_balance',
        { accountName: args.accountName, balance: args.balance },
        finance,
        working
      );
    }

    case 'create_savings_goal': {
      const goalName = String(args.goalName || '').trim() || 'Target Tabungan Baru';
      const targetAmount = parseIndonesianAmount(args.targetAmount);
      if (targetAmount <= 0) {
        return {
          response: { ok: false, error: 'Nominal target tabungan harus lebih dari Rp0.' },
        };
      }

      const removeDeadline = Boolean(args.removeDeadline);
      const validDeadline = removeDeadline
        ? ''
        : parseIndonesianDateOrDeadline(args.deadline, today, {
            asDeadline: true,
            fallbackToday: false,
          });
      const currentAmount =
        args.currentAmount !== undefined ? parseIndonesianAmount(args.currentAmount) : 0;
      const accountNameRaw =
        typeof args.accountName === 'string' && args.accountName.trim()
          ? resolveOrCreateAccount(args.accountName.trim(), finance, working).name
          : 'Cash';
      const periodKey = validDeadline ? validDeadline.slice(0, 7) : 'custom';

      const res = finance.addSavingsGoal(
        {
          name: goalName,
          periodKey,
          targetAmount,
          manualSaved: currentAmount,
          targetDate: validDeadline,
        },
        accountNameRaw
      );

      if (!res.ok || !res.goal) {
        return { response: { ok: false, error: res.error || 'Gagal membuat target tabungan.' } };
      }

      working.savingsGoals = [...working.savingsGoals, res.goal];
      working.goalsProgress = [
        ...working.goalsProgress,
        {
          ...res.goal,
          transactionSaved: 0,
          collectedAmount: currentAmount,
          shortfall: Math.max(0, targetAmount - currentAmount),
          percentage: Math.min(100, Math.round((currentAmount / targetAmount) * 1000) / 10),
          status:
            currentAmount >= targetAmount
              ? 'Tercapai'
              : currentAmount > 0
                ? 'Berjalan'
                : 'Belum Dimulai',
        },
      ];

      return {
        response: {
          ok: true,
          goal: res.goal,
          targetDate: validDeadline || 'Tanpa batas waktu',
          account: accountNameRaw,
        },
        badge: `Target dibuat: ${res.goal.name} · ${formatMoney(targetAmount)}`,
      };
    }

    case 'update_savings_goal': {
      const goalName = String(args.goalName || '').trim();
      const removeDeadline = Boolean(args.removeDeadline);
      const validDeadline = removeDeadline
        ? ''
        : parseIndonesianDateOrDeadline(args.deadline, today, {
            asDeadline: true,
            fallbackToday: false,
          });
      const accountObj =
        typeof args.accountName === 'string' && args.accountName.trim()
          ? resolveOrCreateAccount(args.accountName.trim(), finance, working)
          : undefined;
      const accountNameRaw = accountObj?.name;

      // Support bulk "semua" update for deadline/target changes
      if (/^semua$/i.test(goalName) && working.goalsProgress.length > 0) {
        const updatedNames: string[] = [];
        for (const g of working.goalsProgress) {
          const updatedGoal: SavingsGoal = {
            id: g.id,
            name: g.name,
            periodKey: g.periodKey,
            targetAmount:
              args.targetAmount !== undefined && parseIndonesianAmount(args.targetAmount) > 0
                ? parseIndonesianAmount(args.targetAmount)
                : g.targetAmount,
            manualSaved: g.manualSaved,
            targetDate: removeDeadline ? '' : validDeadline || g.targetDate,
          };
          const res = finance.updateSavingsGoal(updatedGoal, accountNameRaw);
          if (res.ok) {
            updatedNames.push(updatedGoal.name);
            working.savingsGoals = working.savingsGoals.map((x) =>
              x.id === updatedGoal.id ? updatedGoal : x
            );
            working.goalsProgress = working.goalsProgress.map((x) =>
              x.id === updatedGoal.id ? { ...x, ...updatedGoal } : x
            );
          }
        }
        return {
          response: { ok: true, updatedGoals: updatedNames },
          badge: `Target diperbarui (${updatedNames.length} target)`,
        };
      }

      const matched = fuzzyMatchGoal(goalName, working.goalsProgress);
      if (!matched) {
        return {
          response: {
            ok: false,
            error: `Target tabungan "${goalName}" tidak ditemukan. Target yang tersedia: ${
              working.goalsProgress.map((g) => g.name).join(', ') || 'Belum ada target'
            }.`,
          },
        };
      }

      const addAmount =
        args.addAmount !== undefined ? parseIndonesianAmount(args.addAmount) : 0;
      let addedTxSaved = 0;

      if (addAmount > 0) {
        const sourceAccName =
          accountNameRaw || working.savingsGoalAccounts[matched.id] || 'Cash';
        const sourceAcc = resolveOrCreateAccount(sourceAccName, finance, working);
        const depositTx = finance.linkGoalDeposit(matched.id, {
          tanggal: today,
          tipe: 'Pengeluaran',
          kategori: 'Tabungan',
          metode: resolvePaymentMethod(undefined, sourceAcc),
          akun: sourceAcc.name,
          masuk: 0,
          keluar: addAmount,
          keterangan: `Setoran ${matched.name}`,
          jenisPengeluaran: 'Tabungan',
          bulan: today.slice(0, 7),
        });
        working.transactions = [...working.transactions, depositTx];
        refreshWorkingBalances(working, finance.autoBalanceEnabled);
        addedTxSaved = addAmount;
      }

      const nextName =
        typeof args.newName === 'string' && args.newName.trim()
          ? args.newName.trim()
          : matched.name;
      const nextTarget =
        args.targetAmount !== undefined && parseIndonesianAmount(args.targetAmount) > 0
          ? parseIndonesianAmount(args.targetAmount)
          : matched.targetAmount;
      const nextDeadline = removeDeadline
        ? ''
        : validDeadline
          ? validDeadline
          : matched.targetDate;

      const nextTxSaved = matched.transactionSaved + addedTxSaved;
      let nextManualSaved = matched.manualSaved;
      if (args.currentAmount !== undefined) {
        const desiredTotal = parseIndonesianAmount(args.currentAmount);
        nextManualSaved = Math.max(0, desiredTotal - nextTxSaved);
      }

      const updatedGoal: SavingsGoal = {
        id: matched.id,
        name: nextName,
        periodKey: matched.periodKey,
        targetAmount: nextTarget,
        manualSaved: nextManualSaved,
        targetDate: nextDeadline,
      };

      const res = finance.updateSavingsGoal(updatedGoal, accountNameRaw);
      if (!res.ok) {
        return { response: { ok: false, error: res.error || 'Gagal memperbarui target.' } };
      }

      const nextCollected = nextTxSaved + nextManualSaved;
      const nextPercentage =
        nextTarget > 0 ? Math.min(100, Math.round((nextCollected / nextTarget) * 1000) / 10) : 0;

      working.savingsGoals = working.savingsGoals.map((g) =>
        g.id === updatedGoal.id ? updatedGoal : g
      );
      working.goalsProgress = working.goalsProgress.map((g) =>
        g.id === updatedGoal.id
          ? {
              ...g,
              ...updatedGoal,
              transactionSaved: nextTxSaved,
              collectedAmount: nextCollected,
              shortfall: Math.max(0, nextTarget - nextCollected),
              percentage: nextPercentage,
              status:
                nextTarget > 0 && nextCollected >= nextTarget
                  ? 'Tercapai'
                  : nextCollected > 0
                    ? 'Berjalan'
                    : 'Belum Dimulai',
            }
          : g
      );

      const badgeDetail =
        addAmount > 0
          ? `+${formatMoney(addAmount)} (${nextPercentage}%)`
          : removeDeadline
            ? 'Tanpa batas waktu'
            : validDeadline
              ? `Tenggat ${validDeadline}`
              : formatMoney(nextTarget);

      return {
        response: {
          ok: true,
          goal: updatedGoal,
          addedAmount: addAmount,
          collectedAmount: nextCollected,
          percentage: nextPercentage,
        },
        badge: `Target diperbarui: ${updatedGoal.name} · ${badgeDetail}`,
      };
    }

    case 'delete_savings_goal': {
      const goalName = String(args.goalName || '').trim();
      const matched = fuzzyMatchGoal(goalName, working.goalsProgress);
      if (!matched) {
        return {
          response: {
            ok: false,
            error: `Target tabungan "${goalName}" tidak ditemukan.`,
          },
        };
      }
      finance.deleteSavingsGoal(matched.id);
      working.savingsGoals = working.savingsGoals.filter((g) => g.id !== matched.id);
      working.goalsProgress = working.goalsProgress.filter((g) => g.id !== matched.id);
      return {
        response: { ok: true, deletedGoalName: matched.name },
        badge: `Target dihapus: ${matched.name}`,
      };
    }

    case 'manage_savings_goal': {
      const action = String(args.action || 'update').toLowerCase();
      if (action === 'create') {
        return executeFinanceToolCall('create_savings_goal', args, finance, working);
      }
      if (action === 'delete') {
        return executeFinanceToolCall('delete_savings_goal', args, finance, working);
      }
      return executeFinanceToolCall('update_savings_goal', args, finance, working);
    }

    case 'set_budget_limit': {
      const category = String(args.category || '').trim() || 'Keseluruhan';
      const monthlyLimit = parseIndonesianAmount(args.monthlyLimit);
      if (monthlyLimit <= 0) {
        return {
          response: { ok: false, error: 'Nominal batas anggaran harus lebih dari Rp0.' },
        };
      }
      const periodKey =
        typeof args.periodKey === 'string' && args.periodKey.trim()
          ? args.periodKey.trim()
          : 'all';

      const saved = finance.setBudgetLimit({
        category,
        monthlyLimit,
        periodKey,
      });

      const existsIdx = working.budgets.findIndex((b) => b.id === saved.id);
      if (existsIdx >= 0) {
        working.budgets = working.budgets.map((b) => (b.id === saved.id ? saved : b));
      } else {
        working.budgets = [...working.budgets, saved];
      }

      const statusList = computeBudgetStatusList(
        [saved],
        working.transactions,
        periodKey
      );

      return {
        response: {
          ok: true,
          budget: saved,
          status: statusList[0],
        },
        badge: `Batas anggaran: ${saved.category} · ${formatMoney(saved.monthlyLimit)}/bln`,
      };
    }

    case 'delete_budget_limit': {
      const rawCat = String(args.category || '').trim();
      if (!rawCat) {
        return { response: { ok: false, error: 'Kategori anggaran wajib diisi.' } };
      }
      let targetKey = rawCat;
      const lower = rawCat.toLowerCase();
      const matched = working.budgets.find(
        (b) =>
          b.category.toLowerCase().trim() === lower ||
          b.category.toLowerCase().includes(lower) ||
          lower.includes(b.category.toLowerCase())
      );
      if (matched) targetKey = matched.id;

      const deleted = finance.deleteBudgetLimit(targetKey);
      if (!deleted) {
        return {
          response: {
            ok: false,
            error: `Batas anggaran untuk "${rawCat}" tidak ditemukan.`,
          },
        };
      }
      working.budgets = working.budgets.filter((b) => b.id !== targetKey && b.category.toLowerCase() !== lower);
      return {
        response: { ok: true, deletedCategory: matched?.category || rawCat },
        badge: `Batas anggaran dihapus: ${matched?.category || rawCat}`,
      };
    }

    case 'query_financial_summary':
    case 'get_financial_summary': {
      const period = typeof args.period === 'string' && args.period.trim() ? args.period.trim() : 'all';
      const filtered = filterTransactionsByPeriod(working.transactions, period);
      const periodKpi = computeKpis(filtered);
      const txWithBal = computeTransactionsWithBalance(filtered, 0);
      const categoryTotals = new Map<string, number>();
      filtered.forEach((t) => {
        if (
          t.tipe === 'Pengeluaran' &&
          t.jenisPengeluaran !== 'Transfer' &&
          t.jenisPengeluaran !== 'Tabungan' &&
          !t.transferId
        ) {
          categoryTotals.set(t.kategori, (categoryTotals.get(t.kategori) || 0) + (t.keluar || 0));
        }
      });

      const breakdown = Array.from(categoryTotals.entries())
        .map(([category, total]) => ({ category, total }))
        .sort((a, b) => b.total - a.total);

      const monthlyNetSavingsEstimate = Math.max(0, periodKpi.balance);
      const savingsGoalsWithEta = working.goalsProgress.map((g) => {
        const remaining = Math.max(0, g.targetAmount - g.collectedAmount);
        const estimatedMonths =
          remaining === 0
            ? 0
            : monthlyNetSavingsEstimate > 0
              ? Math.ceil(remaining / monthlyNetSavingsEstimate)
              : null;
        return {
          ...g,
          remaining,
          estimatedMonthsToComplete: estimatedMonths,
        };
      });

      return {
        response: {
          ok: true,
          period,
          income: periodKpi.totalIncome,
          expense: periodKpi.totalExpense,
          consumptionExpense: periodKpi.consumptionExpense,
          netBalance: periodKpi.balance,
          actualSavings: periodKpi.savingsFromTransactions,
          accounts: working.accountsWithBalance.map((a) => ({
            name: a.name,
            type: a.type,
            balance: a.currentBalance,
          })),
          expenseBreakdown: breakdown,
          budgets: computeBudgetStatusList(working.budgets, working.transactions, period),
          savingsGoals: savingsGoalsWithEta,
          recentTransactions: txWithBal.slice(-12).reverse(),
        },
      };
    }

    default:
      return {
        response: { ok: false, error: `Tool "${name}" tidak dikenal.` },
      };
  }
}

export async function sendFinanceAssistantMessage(params: {
  userMessage: string;
  history: GeminiContent[];
  finance: FinanceAssistantHandle;
}): Promise<{
  reply: string;
  actions: string[];
  mode: 'gemini';
  updatedHistory: GeminiContent[];
}> {
  const { userMessage, history, finance } = params;
  const trimmed = userMessage.trim();
  const todayIso = getTodayIso();

  const working: WorkingState = {
    transactions: [...finance.transactions],
    accounts: [...finance.accounts],
    accountsWithBalance: [...finance.accountsWithBalance],
    savingsGoals: [...finance.savingsGoals],
    goalsProgress: [...finance.goalsProgress],
    savingsGoalAccounts: { ...finance.savingsGoalAccounts },
    budgets: [...finance.budgets],
  };

  const workingHistory: GeminiContent[] = [
    ...history.slice(-14),
    { role: 'user', parts: [{ text: trimmed }] },
  ];

  const actionBadges: string[] = [];

  for (let round = 0; round < 4; round += 1) {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: workingHistory,
        financialContext: buildFinancialContextSnapshot(finance),
        todayIso,
      }),
    });

    if (!response.ok) {
      let errMessage = `HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as {
          error?: string;
          code?: string;
          status?: number;
        };
        if (errJson.error) {
          errMessage = `[HTTP ${errJson.status || response.status}] ${errJson.error}`;
        }
      } catch {
        const textBody = await response.text().catch(() => '');
        if (textBody) errMessage = `[HTTP ${response.status}] ${textBody.slice(0, 240)}`;
      }
      throw new Error(errMessage);
    }

    const data = (await response.json()) as {
      type: 'tool_calls' | 'text';
      functionCalls?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
      modelContent?: GeminiContent | null;
      reply?: string;
    };

    if (
      data.type === 'tool_calls' &&
      Array.isArray(data.functionCalls) &&
      data.functionCalls.length > 0
    ) {
      if (data.modelContent) {
        workingHistory.push(data.modelContent);
      } else {
        workingHistory.push({
          role: 'model',
          parts: data.functionCalls.map((fc) => ({
            functionCall: { id: fc.id, name: fc.name, args: fc.args },
          })),
        });
      }

      const functionResponseParts: GeminiContentPart[] = data.functionCalls.map((fc) => {
        const result = executeFinanceToolCall(fc.name, fc.args || {}, finance, working);
        if (result.badge) {
          actionBadges.push(result.badge);
        }
        return {
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: result.response,
          },
        };
      });

      workingHistory.push({
        role: 'user',
        parts: functionResponseParts,
      });
      continue;
    }

    const replyText =
      (data.reply || '').trim() ||
      (actionBadges.length > 0
        ? 'Perubahan data keuangan telah berhasil diterapkan.'
        : 'Saya siap membantu mengelola keuangan Anda.');

    workingHistory.push(
      data.modelContent || { role: 'model', parts: [{ text: replyText }] }
    );

    return {
      reply: replyText,
      actions: actionBadges,
      mode: 'gemini',
      updatedHistory: workingHistory,
    };
  }

  return {
    reply:
      actionBadges.length > 0
        ? 'Semua perubahan data keuangan Anda telah berhasil diproses.'
        : 'Permintaan membutuhkan terlalu banyak langkah. Silakan coba sederhanakan instruksi Anda.',
    actions: actionBadges,
    mode: 'gemini',
    updatedHistory: workingHistory,
  };
}
