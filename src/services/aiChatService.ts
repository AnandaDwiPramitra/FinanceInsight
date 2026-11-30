import {
  Account,
  AccountType,
  AccountWithBalance,
  PeriodOption,
  SavingsGoal,
  SavingsGoalProgress,
  Transaction,
  TransactionType,
} from '../types/finance';
import {
  computeKpis,
  computeTransactionsWithBalance,
  filterTransactionsByPeriod,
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
  mode?: 'gemini' | 'ocr' | 'fallback';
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
  addSavingsGoal: (
    goal: Omit<SavingsGoal, 'id'>,
    storageAccount?: string
  ) => { ok: boolean; error?: string; goal?: SavingsGoal };
  updateSavingsGoal: (
    goal: SavingsGoal,
    storageAccount?: string
  ) => { ok: boolean; error?: string };
  deleteSavingsGoal: (id: string) => void;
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
}

const VALID_METHODS = ['Tunai', 'QRIS', 'Transfer', 'E-Wallet', 'Debit'] as const;

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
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

function resolveOrCreateAccount(
  rawName: string,
  finance: FinanceAssistantHandle,
  working: WorkingState
): Account {
  const cleaned = formatAccountBrandName(rawName || 'Cash') || 'Cash';
  const lower = cleaned.toLowerCase();
  const existing = working.accounts.find(
    (a) =>
      a.name.toLowerCase().trim() === lower ||
      (lower === 'tunai' && a.name.toLowerCase().trim() === 'cash')
  );
  if (existing) return existing;

  const detectedType: AccountType = detectAccountTypeFromName(cleaned) || 'Bank';
  const created = finance.addAccount({
    name: detectedType === 'Cash' ? 'Cash' : cleaned,
    type: detectedType,
    initialBalance: 0,
  });
  if (!working.accounts.some((a) => a.id === created.id)) {
    working.accounts = [...working.accounts, created];
    working.accountsWithBalance = [
      ...working.accountsWithBalance,
      { ...created, totalIn: 0, totalOut: 0, currentBalance: created.initialBalance, transactionCount: 0 },
    ];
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
    kpi: {
      totalIncome: finance.kpi.totalIncome,
      totalExpense: finance.kpi.totalExpense,
      consumptionExpense: finance.kpi.consumptionExpense,
      netCashflow: finance.kpi.balance,
      totalSavingsCollected: finance.kpi.savingsFromTransactions,
    },
    accounts: finance.accountsWithBalance.map((a) => ({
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
      const dateRaw = String(args.date || '').trim();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : today;
      const account = resolveOrCreateAccount(String(args.account || 'Cash'), finance, working);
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

      if (jenisPengeluaran === 'Tabungan') {
        const txMonth = date.slice(0, 7);
        const matchingGoal = working.savingsGoals.find(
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
        },
        badge: `Transaksi ditambahkan: ${created.keterangan} · ${formatMoney(amount)} (${account.name})`,
      };
    }

    case 'update_or_delete_transaction': {
      const action = String(args.action || '').toLowerCase();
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

      // Group paired transfer rows as one logical entry for ambiguity detection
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

        const amt = target.masuk > 0 ? target.masuk : target.keluar;
        return {
          response: {
            ok: true,
            deleted: target,
          },
          badge: `Transaksi dihapus: ${target.keterangan} · ${formatMoney(amt)}`,
        };
      }

      if (action === 'update') {
        const target = matches[0];
        const newAmount =
          args.newAmount !== undefined ? parseIndonesianAmount(args.newAmount) : undefined;
        const newDescription =
          typeof args.newDescription === 'string' && args.newDescription.trim()
            ? args.newDescription.trim()
            : target.keterangan;
        const newCategory =
          typeof args.newCategory === 'string' && args.newCategory.trim()
            ? resolveTitleCaseCategory(args.newCategory, target.jenisPengeluaran, finance)
            : target.kategori;
        const newDateRaw = typeof args.newDate === 'string' ? args.newDate.trim() : '';
        const newDate = /^\d{4}-\d{2}-\d{2}$/.test(newDateRaw) ? newDateRaw : target.tanggal;

        const nextAmount = newAmount && newAmount > 0 ? newAmount : target.masuk > 0 ? target.masuk : target.keluar;
        const updated: Transaction = {
          ...target,
          keterangan: newDescription,
          kategori: newCategory,
          tanggal: newDate,
          bulan: newDate.slice(0, 7),
          masuk: target.tipe === 'Pemasukan' ? nextAmount : 0,
          keluar: target.tipe === 'Pengeluaran' ? nextAmount : 0,
        };

        finance.updateTransaction(updated);
        working.transactions = working.transactions.map((t) => (t.id === updated.id ? updated : t));

        return {
          response: {
            ok: true,
            updated,
          },
          badge: `Transaksi diperbarui: ${updated.keterangan} · ${formatMoney(nextAmount)}`,
        };
      }

      return {
        response: { ok: false, error: `Action transaksi "${action}" tidak dikenali.` },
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

      const dateRaw = typeof args.date === 'string' ? args.date.trim() : '';
      const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : today;
      const note = typeof args.note === 'string' ? args.note.trim() : undefined;

      const pair = finance.addTransferPair({
        fromAccount: fromAcc.name,
        toAccount: toAcc.name,
        amount,
        date,
        note,
      });

      working.transactions = [...working.transactions, pair.outgoing, pair.incoming];

      return {
        response: {
          ok: true,
          transferId: pair.transferId,
          fromAccount: fromAcc.name,
          toAccount: toAcc.name,
          amount,
          date,
        },
        badge: `Transfer: ${fromAcc.name} -> ${toAcc.name} · ${formatMoney(amount)}`,
      };
    }

    case 'manage_savings_goal': {
      const action = String(args.action || 'update').toLowerCase();
      const goalName = String(args.goalName || '').trim();
      const removeDeadline = Boolean(args.removeDeadline);
      const deadlineRaw = typeof args.deadline === 'string' ? args.deadline.trim() : '';
      const validDeadline = /^\d{4}-\d{2}-\d{2}$/.test(deadlineRaw) ? deadlineRaw : '';
      const accountNameRaw =
        typeof args.accountName === 'string' && args.accountName.trim()
          ? resolveOrCreateAccount(args.accountName.trim(), finance, working).name
          : undefined;

      if (action === 'create') {
        const cleanName = goalName || 'Target Tabungan Baru';
        const targetAmount = parseIndonesianAmount(args.targetAmount);
        if (targetAmount <= 0) {
          return {
            response: { ok: false, error: 'Nominal target tabungan harus lebih dari Rp0.' },
          };
        }
        const currentAmount =
          args.currentAmount !== undefined ? parseIndonesianAmount(args.currentAmount) : 0;
        const targetDate = removeDeadline ? '' : validDeadline;
        const periodKey = targetDate ? targetDate.slice(0, 7) : 'custom';

        const res = finance.addSavingsGoal(
          {
            name: cleanName,
            periodKey,
            targetAmount,
            manualSaved: currentAmount,
            targetDate,
          },
          accountNameRaw || 'Cash'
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
            status: currentAmount >= targetAmount ? 'Tercapai' : currentAmount > 0 ? 'Berjalan' : 'Belum Dimulai',
          },
        ];

        return {
          response: { ok: true, goal: res.goal },
          badge: `Target dibuat: ${res.goal.name} · ${formatMoney(targetAmount)}`,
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

      if (action === 'delete') {
        finance.deleteSavingsGoal(matched.id);
        working.savingsGoals = working.savingsGoals.filter((g) => g.id !== matched.id);
        working.goalsProgress = working.goalsProgress.filter((g) => g.id !== matched.id);
        return {
          response: { ok: true, deletedGoalName: matched.name },
          badge: `Target dihapus: ${matched.name}`,
        };
      }

      if (action === 'update') {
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

        let nextManualSaved = matched.manualSaved;
        if (args.currentAmount !== undefined) {
          const desiredTotal = parseIndonesianAmount(args.currentAmount);
          nextManualSaved = Math.max(0, desiredTotal - matched.transactionSaved);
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

        const nextCollected = matched.transactionSaved + nextManualSaved;
        working.savingsGoals = working.savingsGoals.map((g) =>
          g.id === updatedGoal.id ? updatedGoal : g
        );
        working.goalsProgress = working.goalsProgress.map((g) =>
          g.id === updatedGoal.id
            ? {
                ...g,
                ...updatedGoal,
                collectedAmount: nextCollected,
                shortfall: Math.max(0, nextTarget - nextCollected),
                percentage:
                  nextTarget > 0
                    ? Math.min(100, Math.round((nextCollected / nextTarget) * 1000) / 10)
                    : 0,
              }
            : g
        );

        const deadlineNote = removeDeadline
          ? 'Tanpa batas waktu'
          : validDeadline
            ? `Tenggat ${validDeadline}`
            : formatMoney(nextTarget);

        return {
          response: {
            ok: true,
            goal: updatedGoal,
            collectedAmount: nextCollected,
          },
          badge: `Target diperbarui: ${updatedGoal.name} · ${deadlineNote}`,
        };
      }

      return {
        response: { ok: false, error: `Action target tabungan "${action}" tidak dikenali.` },
      };
    }

    case 'manage_account': {
      const action = String(args.action || 'update_balance').toLowerCase();
      const rawAccName = String(args.accountName || '').trim();
      const targetBalance = parseIndonesianAmount(args.balance);

      if (!rawAccName) {
        return { response: { ok: false, error: 'Nama akun wajib diisi.' } };
      }

      const lower = rawAccName.toLowerCase();
      const existingWithBal = working.accountsWithBalance.find(
        (a) =>
          a.name.toLowerCase().trim() === lower ||
          (lower === 'tunai' && a.name.toLowerCase().trim() === 'cash')
      );

      if (action === 'create' && !existingWithBal) {
        const cleanName = formatAccountBrandName(rawAccName) || rawAccName;
        const accType: AccountType = detectAccountTypeFromName(cleanName) || 'Bank';
        const created = finance.addAccount({
          name: accType === 'Cash' ? 'Cash' : cleanName,
          type: accType,
          initialBalance: targetBalance,
        });
        working.accounts = [...working.accounts, created];
        working.accountsWithBalance = [
          ...working.accountsWithBalance,
          {
            ...created,
            totalIn: 0,
            totalOut: 0,
            currentBalance: targetBalance,
            transactionCount: 0,
          },
        ];
        return {
          response: { ok: true, account: created, currentBalance: targetBalance },
          badge: `Akun dibuat: ${created.name} · ${formatMoney(targetBalance)}`,
        };
      }

      if (existingWithBal) {
        const txNetDelta = existingWithBal.currentBalance - existingWithBal.initialBalance;
        const nextInitial = targetBalance - txNetDelta;
        const updatedAcc: Account = {
          id: existingWithBal.id,
          name: existingWithBal.name,
          type: existingWithBal.type,
          initialBalance: nextInitial,
          note: existingWithBal.note,
        };
        finance.updateAccount(updatedAcc);
        working.accounts = working.accounts.map((a) => (a.id === updatedAcc.id ? updatedAcc : a));
        working.accountsWithBalance = working.accountsWithBalance.map((a) =>
          a.id === updatedAcc.id ? { ...a, initialBalance: nextInitial, currentBalance: targetBalance } : a
        );
        return {
          response: {
            ok: true,
            account: updatedAcc,
            currentBalance: targetBalance,
          },
          badge: `Saldo ${updatedAcc.name} disesuaikan: ${formatMoney(targetBalance)}`,
        };
      }

      // Fallback if update_balance was called on a brand-new account name
      const cleanName = formatAccountBrandName(rawAccName) || rawAccName;
      const accType: AccountType = detectAccountTypeFromName(cleanName) || 'Bank';
      const created = finance.addAccount({
        name: accType === 'Cash' ? 'Cash' : cleanName,
        type: accType,
        initialBalance: targetBalance,
      });
      working.accounts = [...working.accounts, created];
      working.accountsWithBalance = [
        ...working.accountsWithBalance,
        {
          ...created,
          totalIn: 0,
          totalOut: 0,
          currentBalance: targetBalance,
          transactionCount: 0,
        },
      ];
      return {
        response: { ok: true, account: created, currentBalance: targetBalance },
        badge: `Akun & saldo disiapkan: ${created.name} · ${formatMoney(targetBalance)}`,
      };
    }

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
          savingsGoals: working.goalsProgress,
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

const MONTH_PATTERN =
  /\b(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|ags|sep|sept|okt|oct|nov|des|dec)\b/i;

function extractGoalAmountFromText(text: string): number | undefined {
  // Match amounts with currency/suffixes or >= 3 digits (avoid matching 4-digit year like 2026 unless preceded by Rp/jadi/ke)
  const candidates = Array.from(
    text.matchAll(/(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(juta|jt|ribu|rb|k)?\b/gi)
  );
  for (const m of candidates) {
    const rawNum = m[1];
    const unit = (m[2] || '').toLowerCase();
    const numeric = parseInt(rawNum.replace(/\D/g, ''), 10);
    if (!unit && numeric >= 2020 && numeric <= 2035 && !rawNum.includes('.')) {
      continue; // likely a year like 2026
    }
    const parsed = parseIndonesianAmount(m[0]);
    if (parsed > 0) return parsed;
  }
  return undefined;
}

function runClientSideFallback(
  userMessage: string,
  finance: FinanceAssistantHandle,
  working: WorkingState
): { reply: string; actions: string[] } {
  const lower = userMessage.trim().toLowerCase();
  const actions: string[] = [];

  // Strict guardrail: never mutate on questions/analysis/advice queries
  const hasExplicitCommandVerb =
    /\b(ubah|ganti|hapus|remove|delete|catat|tambah|input|masukkan|buat|bikin|transfer|pindah|kirim|sesuaikan|jadikan|set|perbarui|update|edit)\b/i.test(
      lower
    );
  const isPureQuestionOrAnalysis =
    !hasExplicitCommandVerb ||
    /^(apa|apakah|bagaimana|gimana|berapa|kenapa|mengapa|analisis|analisa|evaluasi|ringkas|ringkasan|cek|lihat|tampilkan|saran|rekomendasi|halo|hai|hi|selamat)\b/i.test(
      lower
    );

  const strongCommandStart =
    /^(ubah|ganti|hapus|catat|tambah|buat|bikin|transfer|pindahkan|pindah|kirim|sesuaikan|jadikan|set|perbarui|edit)\b/i.test(
      lower
    );

  if (isPureQuestionOrAnalysis && !strongCommandStart) {
    const totalSaldo = working.accountsWithBalance.reduce((s, a) => s + a.currentBalance, 0);
    const accSummary = working.accountsWithBalance
      .map((a) => `• ${a.name}: ${formatMoney(a.currentBalance)}`)
      .join('\n');
    const topCats = finance.categoryExpenseData
      .slice(0, 3)
      .map((c, idx) => `${idx + 1}. ${c.kategori} (${formatMoney(c.total)})`)
      .join('\n');
    const goalLines =
      working.goalsProgress.length > 0
        ? working.goalsProgress
            .map(
              (g) =>
                `• ${g.name}: ${formatMoney(g.collectedAmount)} / ${formatMoney(g.targetAmount)} (${g.percentage}%${g.targetDate ? `, tenggat ${g.targetDate}` : ', tanpa batas waktu'})`
            )
            .join('\n')
        : 'Belum ada target tabungan aktif.';

    if (/tabung|target|goal|hemat|dana darurat/i.test(lower)) {
      return {
        reply: `Ringkasan Target Tabungan Anda saat ini:\n${goalLines}\n\nTotal tabungan aktual tercatat: ${formatMoney(finance.kpi.savingsFromTransactions)}.`,
        actions,
      };
    }

    return {
      reply: `Berikut ringkasan keuangan Anda saat ini:\n• Pemasukan: ${formatMoney(finance.kpi.totalIncome)}\n• Pengeluaran konsumsi: ${formatMoney(finance.kpi.consumptionExpense)}\n• Arus kas bersih: ${formatMoney(finance.kpi.balance)}\n• Total saldo semua akun: ${formatMoney(totalSaldo)}\n\nPosisi Saldo Akun:\n${accSummary || '• Cash: Rp0'}\n\n${topCats ? `Pos Pengeluaran Terbesar:\n${topCats}\n\n` : ''}Target Tabungan:\n${goalLines}`,
      actions,
    };
  }

  // 1A. Create savings goal: "buat target dana darurat 5jt"
  const createGoalMatch = userMessage.match(
    /(?:buat|tambah|bikin)\s+(?:target\s*(?:tabungan)?|goal)\s+([a-z0-9\s&-]+?)(?:\s+(?:sebesar|nominal|target|senilai|jadi|rp\.?)?\s*([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))))/i
  );
  if (createGoalMatch) {
    const goalName = createGoalMatch[1].trim();
    const targetAmount = parseIndonesianAmount(createGoalMatch[2]);
    const removeDeadline = /tanpa\s*batas|fleksibel/i.test(lower);
    const deadlineMatch = userMessage.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    if (goalName && targetAmount > 0) {
      const res = executeFinanceToolCall(
        'manage_savings_goal',
        {
          action: 'create',
          goalName,
          targetAmount,
          removeDeadline,
          ...(deadlineMatch ? { deadline: deadlineMatch[1] } : {}),
        },
        finance,
        working
      );
      if (res.badge) actions.push(res.badge);
      if (res.response.ok) {
        return {
          reply: `Target tabungan "${goalName}" sebesar ${formatMoney(targetAmount)} berhasil dibuat.`,
          actions,
        };
      }
      if (typeof res.response.error === 'string') {
        return { reply: res.response.error, actions };
      }
    }
  }

  // 1B. Delete savings goal: "hapus target september"
  const deleteGoalMatch = userMessage.match(/(?:hapus|delete)\s+(?:target\s*(?:tabungan)?|goal)\s+(.+)/i);
  if (deleteGoalMatch) {
    const query = deleteGoalMatch[1].trim();
    const res = executeFinanceToolCall(
      'manage_savings_goal',
      { action: 'delete', goalName: query },
      finance,
      working
    );
    if (res.badge) actions.push(res.badge);
    if (res.response.ok) {
      return {
        reply: `Target tabungan "${res.response.deletedGoalName}" telah dihapus.`,
        actions,
      };
    }
  }

  // 1C. Update savings goal (nominal / deadline / tanpa batas / fuzzy month match):
  // Handles "ubah nominal oktober jadi 200k", "ubah target tabungan oktober 200rb dan tanpa batas",
  // "jadikan semua target tanpa batas waktu", etc.
  const hasSavingsContext =
    /tabung|target|goal|batas\s*waktu|tenggat|deadline|fleksibel|tanpa\s*batas|hapus\s*batas/i.test(
      lower
    ) ||
    (MONTH_PATTERN.test(lower) && !/saldo\s+(cash|bca|bri|bni|mandiri|seabank|gopay|shopeepay|ovo|dana)/i.test(lower));

  if (
    hasSavingsContext &&
    !/\b(catat|nabung|setor\s*tabungan|transfer|pindah|kirim)\b/i.test(lower)
  ) {
    if (working.goalsProgress.length === 0) {
      return {
        reply: 'Saat ini belum ada target tabungan yang tersimpan untuk diperbarui.',
        actions,
      };
    }

    const explicitAmount = extractGoalAmountFromText(userMessage);
    const removeDeadline = /tanpa\s*batas|hapus\s*batas|fleksibel|hilangkan\s*batas/i.test(lower);
    const deadlineMatch = userMessage.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    const applyAll = /\bsemua\b/i.test(lower);

    let targets: SavingsGoalProgress[] = [];
    if (applyAll) {
      targets = [...working.goalsProgress];
    } else {
      const monthMatch = lower.match(MONTH_PATTERN);
      const goalHint = monthMatch ? monthMatch[1] : userMessage;
      const matchedGoal =
        fuzzyMatchGoal(goalHint, working.goalsProgress) ||
        fuzzyMatchGoal(userMessage, working.goalsProgress) ||
        (working.goalsProgress.length === 1 ? working.goalsProgress[0] : null);
      if (matchedGoal) targets = [matchedGoal];
    }

    if (targets.length === 0) {
      return {
        reply: `Target tabungan tidak ditemukan. Target yang tersedia: ${working.goalsProgress.map((g) => g.name).join(', ')}.`,
        actions,
      };
    }

    if (explicitAmount !== undefined || removeDeadline || deadlineMatch) {
      const updatedNames: string[] = [];
      for (const goal of targets) {
        const res = executeFinanceToolCall(
          'manage_savings_goal',
          {
            action: 'update',
            goalName: goal.name,
            ...(removeDeadline ? { removeDeadline: true } : {}),
            ...(deadlineMatch ? { deadline: deadlineMatch[1] } : {}),
            ...(explicitAmount && explicitAmount > 0 ? { targetAmount: explicitAmount } : {}),
          },
          finance,
          working
        );
        if (res.badge) actions.push(res.badge);
        if (res.response.ok) updatedNames.push(goal.name);
      }

      if (updatedNames.length > 0) {
        const parts: string[] = [];
        if (explicitAmount) parts.push(`target ${formatMoney(explicitAmount)}`);
        if (removeDeadline) parts.push('tanpa batas waktu');
        if (deadlineMatch) parts.push(`tenggat ${deadlineMatch[1]}`);
        return {
          reply: `Siap, target tabungan ${updatedNames.join(', ')} berhasil diperbarui (${parts.join(', ')}).`,
          actions,
        };
      }
    }
  }

  // 2. Transfer between accounts: "transfer 100rb dari Cash ke SeaBank"
  const transferMatch = userMessage.match(
    /(?:transfer|pindah(?:kan)?|kirim)\s+(?:dana\s+)?(?:rp\.?\s*)?([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))?)\s+dari\s+([a-z0-9\s&-]+?)\s+ke\s+([a-z0-9\s&-]+)/i
  );
  if (transferMatch) {
    const amount = parseIndonesianAmount(transferMatch[1]);
    const fromAccount = transferMatch[2].trim();
    const toAccount = transferMatch[3].trim();
    const res = executeFinanceToolCall(
      'transfer_between_accounts',
      { fromAccount, toAccount, amount },
      finance,
      working
    );
    if (res.badge) actions.push(res.badge);
    if (res.response.ok) {
      return {
        reply: `Transfer sebesar ${formatMoney(amount)} dari ${res.response.fromAccount} ke ${res.response.toAccount} berhasil dicatat sebagai mutasi berimbang.`,
        actions,
      };
    }
  }

  // 3A. Create account: "buat akun OVO saldo 100rb"
  const createAccMatch = userMessage.match(
    /(?:buat|tambah)\s+akun\s+([a-z0-9\s&-]+?)(?:\s+(?:saldo|dengan\s+saldo)\s*(?:rp\.?\s*)?([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))?))?$/i
  );
  if (createAccMatch) {
    const accountName = createAccMatch[1].trim();
    const balance = createAccMatch[2] ? parseIndonesianAmount(createAccMatch[2]) : 0;
    const res = executeFinanceToolCall(
      'manage_account',
      { action: 'create', accountName, balance },
      finance,
      working
    );
    if (res.badge) actions.push(res.badge);
    if (res.response.ok) {
      return {
        reply: `Akun ${accountName} berhasil disiapkan dengan saldo ${formatMoney(balance)}.`,
        actions,
      };
    }
  }

  // 3B. Update account balance: "ubah saldo Cash jadi 500rb"
  const accBalanceMatch = userMessage.match(
    /(?:ubah|ganti|sesuaikan|set|perbarui)\s+saldo\s+(?:akun\s+)?([a-z0-9\s&-]+?)\s+(?:jadi|menjadi|ke|=)\s*(?:rp\.?\s*)?([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))?)/i
  );
  if (accBalanceMatch) {
    const accountName = accBalanceMatch[1].trim();
    const balance = parseIndonesianAmount(accBalanceMatch[2]);
    const res = executeFinanceToolCall(
      'manage_account',
      { action: 'update_balance', accountName, balance },
      finance,
      working
    );
    if (res.badge) actions.push(res.badge);
    if (res.response.ok) {
      return {
        reply: `Saldo akun ${accountName} telah disesuaikan menjadi ${formatMoney(balance)}.`,
        actions,
      };
    }
  }

  // 4. Delete transaction
  const deleteMatch = userMessage.match(/(?:hapus|delete)\s+(?:transaksi\s+)?(.+)/i);
  if (deleteMatch) {
    const query = deleteMatch[1].trim();
    const res = executeFinanceToolCall(
      'update_or_delete_transaction',
      { action: 'delete', searchQuery: query },
      finance,
      working
    );
    if (res.badge) actions.push(res.badge);
    if (res.response.ok) {
      return {
        reply: `Transaksi yang cocok dengan "${query}" berhasil dihapus.`,
        actions,
      };
    }
    if (res.response.needsConfirmation && Array.isArray(res.response.candidates)) {
      const list = (res.response.candidates as Array<Record<string, unknown>>)
        .map(
          (c, i) =>
            `${i + 1}. ${c.tanggal} — ${c.keterangan} (${formatMoney(Number(c.nominal) || 0)}, ${c.akun})`
        )
        .join('\n');
      return {
        reply: `Ditemukan beberapa transaksi yang cocok dengan "${query}". Sebutkan lebih spesifik mana yang ingin dihapus:\n${list}`,
        actions,
      };
    }
    if (typeof res.response.error === 'string') {
      return { reply: res.response.error, actions };
    }
  }

  // 5. Add transaction fallback: e.g. "Catat beli kopi 25rb pakai Cash" / "Catat nabung 300rb ke SeaBank"
  const txAmountMatch = userMessage.match(
    /(?:rp\.?\s*)?(\d+(?:[.,]\d+)*(?:\s*(?:rb|k|ribu|jt|juta))?)/i
  );
  if (
    txAmountMatch &&
    /catat|tambah|beli|bayar|makan|kopi|gaji|masuk|keluar|setor|tabung|nabung/i.test(lower)
  ) {
    const amount = parseIndonesianAmount(txAmountMatch[1]);
    if (amount > 0) {
      const isIncome = /\b(pemasukan|gaji|bonus|uang saku|dapat|terima|honor)\b/i.test(lower);
      const isSavings = /\b(setor\s*tabungan|tabungan|nabung|tabung)\b/i.test(lower);
      const accMatch = userMessage.match(/\b(?:pakai|via|dari|ke|akun)\s+([a-z0-9\s&-]+)/i);
      const accRaw = accMatch
        ? accMatch[1].trim().split(/\s+(?:kategori|tanggal|sebesar)/i)[0].trim()
        : isSavings
          ? 'SeaBank'
          : 'Cash';
      const cleanedDesc = userMessage
        .replace(
          /^(?:catat|tambah|input|masukkan)\s+(?:transaksi\s+)?(?:pengeluaran|pemasukan|setoran\s+tabungan)?\s*/i,
          ''
        )
        .replace(txAmountMatch[0], '')
        .replace(/\b(?:pakai|via|dari|ke|akun)\s+[a-z0-9\s&-]+/i, '')
        .trim();

      const finalDesc =
        cleanedDesc ||
        (isIncome
          ? 'Pemasukan Baru'
          : isSavings
            ? `Setor Tabungan ${accRaw}`
            : 'Pengeluaran Baru');

      const res = executeFinanceToolCall(
        'add_transaction',
        {
          description: finalDesc,
          type: isIncome ? 'Pemasukan' : isSavings ? 'Tabungan' : 'Kebutuhan',
          account: accRaw || 'Cash',
          amount,
        },
        finance,
        working
      );
      if (res.badge) actions.push(res.badge);
      if (res.response.ok) {
        return {
          reply: `Transaksi "${finalDesc}" sebesar ${formatMoney(amount)} berhasil dicatat ke akun ${accRaw || 'Cash'}.`,
          actions,
        };
      }
    }
  }

  return {
    reply:
      'Saya dapat membantu menganalisis ringkasan saldo/pengeluaran, mencatat transaksi (mis. "Catat beli kopi 20rb pakai Cash"), transfer antar akun ("Transfer 100rb dari Cash ke SeaBank"), atau mengubah target tabungan ("Ubah target Oktober jadi 200rb dan tanpa batas").',
    actions,
  };
}

export async function sendFinanceAssistantMessage(params: {
  userMessage: string;
  history: GeminiContent[];
  finance: FinanceAssistantHandle;
}): Promise<{
  reply: string;
  actions: string[];
  mode: 'gemini' | 'fallback';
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
  };

  const workingHistory: GeminiContent[] = [
    ...history.slice(-14),
    { role: 'user', parts: [{ text: trimmed }] },
  ];

  const actionBadges: string[] = [];

  try {
    for (let round = 0; round < 3; round += 1) {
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
        let errJson: { code?: string; error?: string; fallbackAvailable?: boolean } = {};
        try {
          errJson = (await response.json()) as typeof errJson;
        } catch {
          // ignore
        }

        if (
          response.status === 503 ||
          response.status === 404 ||
          errJson.code === 'NO_API_KEY' ||
          errJson.fallbackAvailable
        ) {
          const fallback = runClientSideFallback(trimmed, finance, working);
          const nextHistory: GeminiContent[] = [
            ...workingHistory,
            { role: 'model', parts: [{ text: fallback.reply }] },
          ];
          return {
            reply: fallback.reply,
            actions: [...actionBadges, ...fallback.actions],
            mode: 'fallback',
            updatedHistory: nextHistory,
          };
        }

        throw new Error(errJson.error || `HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        type: 'tool_calls' | 'text';
        functionCalls?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
        modelContent?: GeminiContent | null;
        reply?: string;
      };

      if (data.type === 'tool_calls' && Array.isArray(data.functionCalls) && data.functionCalls.length > 0) {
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
          ? 'Perubahan yang Anda minta telah berhasil diproses.'
          : 'Maaf, permintaan membutuhkan terlalu banyak langkah. Silakan coba sederhanakan perintah Anda.',
      actions: actionBadges,
      mode: 'gemini',
      updatedHistory: workingHistory,
    };
  } catch (err) {
    // Network / unexpected server fallback safety
    const fallback = runClientSideFallback(trimmed, finance, working);
    const errMsg = err instanceof Error ? err.message : '';
    const reply =
      fallback.actions.length > 0 || !errMsg
        ? fallback.reply
        : `${fallback.reply}`;

    return {
      reply,
      actions: [...actionBadges, ...fallback.actions],
      mode: 'fallback',
      updatedHistory: [
        ...workingHistory,
        { role: 'model', parts: [{ text: reply }] },
      ],
    };
  }
}
