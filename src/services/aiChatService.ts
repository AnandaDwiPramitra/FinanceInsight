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
import { classifyAccountKind } from '../utils/forecast';
import { detectAccountTypeFromName, formatAccountBrandName } from '../context/FinanceContext';
import { formatCategoryLabel } from './importService';
import type { ScannedReceiptData } from './receiptOcrService';
export type { ScannedReceiptData } from './receiptOcrService';
export {
  prepareReceiptImage,
  saveScannedReceiptTransaction,
  scanReceiptImage,
} from './receiptOcrService';

export function sanitizeAssistantPlainText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*\*[ \t]+/gm, '- ')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?]|$)/g, '$1$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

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
  mode?: 'gemini' | 'fast' | 'local' | 'ocr' | 'fallback' | 'error';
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

function formatMonthYearIndonesian(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatFullDateIndonesian(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Jawab pertanyaan hari/tanggal sederhana langsung dari jam perangkat
 * (< 5ms, tanpa jaringan): "besok hari apa", "hari ini tanggal berapa",
 * "hari apa tanggal 25". Dipakai fast-path supaya pertanyaan sepele
 * tidak perlu menunggu Gemini 7–12 detik.
 */
function tryAnswerIndonesianDateQuestion(
  normalizedShort: string,
  todayIso: string
): string | null {
  const s = normalizedShort;
  const relMatch = s.match(
    /^(?:(besok|kemarin|lusa|hari\s+ini|sekarang)\s+(?:hari\s+apa|tanggal\s+berapa)|(hari\s+apa|tanggal\s+berapa)\s+(besok|kemarin|lusa|hari\s+ini|sekarang))(?:\s+(?:ya|dong|kah))?$/
  );
  if (relMatch) {
    const word = (relMatch[1] || relMatch[2] || '').replace(/\s+/g, ' ');
    const relKey = word === 'sekarang' ? 'hari ini' : word;
    const label =
      relKey === 'hari ini' ? 'Hari ini' : relKey.charAt(0).toUpperCase() + relKey.slice(1);
    const targetIso = parseIndonesianDateOrDeadline(relKey, todayIso, {
      asDeadline: false,
      fallbackToday: true,
    });
    return `${label}: ${formatFullDateIndonesian(targetIso)}.`;
  }
  const datedMatch = s.match(
    /^hari\s+apa\s+tanggal\s+(\d{1,2})(?:\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember))?(?:\s+(\d{4}))?(?:\s+(?:ya|dong|kah))?$/
  );
  if (datedMatch) {
    const today = new Date(`${todayIso}T00:00:00Z`);
    const day = Number(datedMatch[1]);
    const month = datedMatch[2]
      ? INDONESIAN_MONTHS[datedMatch[2]]
      : today.getUTCMonth() + 1;
    const year = datedMatch[3] ? Number(datedMatch[3]) : today.getUTCFullYear();
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCDate() !== day ||
      dt.getUTCMonth() + 1 !== month ||
      dt.getUTCFullYear() !== year
    ) {
      return null;
    }
    const full = formatFullDateIndonesian(
      `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    );
    const [weekday, rest] = full.split(', ');
    return `Tanggal ${rest} jatuh pada hari ${weekday}.`;
  }
  return null;
}

// Saldo likuid = tunai + digital (di luar tabungan). SeaBank adalah
// tabungan, jadi jangan ikut ke Saldo Digital. Dulu digitalTotal dihitung
// total - tunai sehingga SeaBank ikut masuk (mis. Saldo Digital tampil
// Rp1.321.439 padahal yang benar Rp419.000) dan "saldo kas likuid" ikut
// membengkak. Helper ini dipakai semua jalur lokal AI supaya angkanya
// sama persis dengan Dashboard.
function computeLiquidBalances(accounts: AccountWithBalance[]): {
  cash: number;
  digital: number;
  savings: number;
  liquid: number;
} {
  let cash = 0;
  let digital = 0;
  let savings = 0;
  for (const a of accounts) {
    if (a.type === 'Cash' || a.name.toLowerCase().trim() === 'cash') {
      cash += a.currentBalance;
    } else if (classifyAccountKind(a.name) === 'savings') {
      savings += a.currentBalance;
    } else {
      digital += a.currentBalance;
    }
  }
  return { cash, digital, savings, liquid: cash + digital };
}

// Jawaban instan untuk pertanyaan "aman beli X?" — mis. "kalo gw besok
// beli tiket doomsday 50k aman ga". Dijawab langsung dari saldo kas
// likuid (tunai + digital, di luar tabungan) supaya tidak perlu menunggu
// Gemini dan tetap benar walau Gemini lambat / kuota habis.
function tryAnswerAffordabilityQuestion(
  normalizedShort: string,
  working: WorkingState
): string | null {
  const lower = normalizedShort;
  // Perintah catat transaksi ("catat beli kopi 25rb") bukan pertanyaan
  // aman/tidak — jangan ditangkap di sini.
  if (/\b(catat|tambahin|tambahkan|tambah|input|masukkan)\b/.test(lower)) return null;
  const hasPurchaseVerb = /\b(beli|bayar|jajan|pesan|order|checkout)\b/.test(lower);
  const hasSafetyWord =
    /\b(aman|cukup|bisa|mampu|sanggup|kuat|nggak\s+apa|gak\s+apa|ga\s+apa|ngga\s+apa)\b/.test(
      lower
    );
  if (!hasPurchaseVerb || !hasSafetyWord) return null;

  const amounts = extractExplicitAmountMatches(lower);
  if (amounts.length === 0) return null;
  // Ambil nominal terbesar (harga barang), abaikan angka lain.
  const amount = Math.max(...amounts.map((a) => a.value));
  if (amount < 100) return null;

  const balances = computeLiquidBalances(working.accountsWithBalance);
  const liquid = balances.liquid;
  const remaining = liquid - amount;

  // Nama barang: teks di antara kata "beli" dan nominalnya.
  const itemMatch = lower.match(
    /\b(?:beli|bayar|jajan|pesan|order)\s+(.+?)\s+(?:rp\.?\s*)?\d+(?:[.,]\d+)*\s*(?:juta|jt|ribu|rb|k)?\b/
  );
  const itemName = itemMatch?.[1]?.trim();
  const itemLabel = itemName ? ` ${itemName}` : '';

  if (remaining >= 0) {
    const pct = liquid > 0 ? Math.round((amount / liquid) * 100) : 0;
    return `Aman, kok. Beli${itemLabel} seharga ${formatMoney(amount)} itu ${pct}% dari saldo kas likuidmu ${formatMoney(liquid)} (Tunai ${formatMoney(balances.cash)} + Digital ${formatMoney(balances.digital)}). Setelah beli, sisanya ${formatMoney(remaining)}. Tabunganmu ${formatMoney(balances.savings)} tidak ikut kepakai.`;
  }
  return `Belum aman. Beli${itemLabel} seharga ${formatMoney(amount)} lebih besar dari saldo kas likuidmu ${formatMoney(liquid)} (Tunai ${formatMoney(balances.cash)} + Digital ${formatMoney(balances.digital)}), kurang ${formatMoney(-remaining)}. Sebaiknya jangan pakai tabungan ${formatMoney(balances.savings)} untuk ini — tunggu pemasukan berikutnya atau cari yang lebih murah.`;
}

function buildPastDeadlineRejectionMessage(pastDeadlineIso: string, todayIso: string): string {
  const pastLabel = formatMonthYearIndonesian(pastDeadlineIso);
  const currentMonthLabel = formatMonthYearIndonesian(todayIso);
  const todayDate = new Date(`${todayIso}T00:00:00Z`);
  const nextMonthDate = new Date(
    Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, 1)
  );
  const nextMonthLabel = formatMonthYearIndonesian(nextMonthDate.toISOString().slice(0, 10));

  return `Target tabungan untuk ${pastLabel} tidak bisa dibuat karena tanggal tersebut (${pastDeadlineIso}) sudah berlalu. Mau coba buat target tabungan untuk bulan ini (${currentMonthLabel}) atau bulan depan (${nextMonthLabel})?`;
}

const GENERIC_GOAL_NAMES = new Set([
  'bulan',
  'tahun',
  'minggu',
  'hari',
  'target',
  'tabungan',
  'target tabungan',
  'target tabungan baru',
  'goal',
  'untuk',
  'buat',
  'ini',
  'depan',
  'akhir',
  'sampai',
  'hingga',
  'tanggal',
]);

function normalizeSavingsGoalName(rawName: string, deadlineIso: string, todayIso: string): string {
  let clean = (rawName || '').trim();
  clean = clean
    .replace(
      /\b(?:bulan\s+|akhir\s+|pertengahan\s+|awal\s+)?(januari|january|jan|februari|february|feb|maret|march|mar|april|apr|mei|may|juni|june|jun|juli|july|jul|agustus|august|agu|ags|aug|september|sept|sep|oktober|october|okt|oct|november|nov|desember|december|des|dec)(?:\s+\d{4})?\b/gi,
      ''
    )
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, '')
    .replace(/\b20\d{2}\b/g, '')
    .replace(
      /\b(?:akhir\s+bulan|bulan\s+ini|bulan\s+depan|tahun\s+ini|tahun\s+depan|minggu\s+depan|hari\s+ini|besok|lusa)\b/gi,
      ''
    )
    .replace(/\b(?:untuk|buat|nama|target|tabungan|sebesar|nominal|senilai|tenggat|deadline|sampai|hingga|pada|di)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean || clean.length < 2 || GENERIC_GOAL_NAMES.has(clean.toLowerCase())) {
    const refIso = deadlineIso || todayIso;
    return `Tabungan ${formatMonthYearIndonesian(refIso)}`;
  }

  return toTitleCaseWords(clean);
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
  if (/\bbulan\s*ini\b|\bthis\s*month\b/.test(lower)) {
    return getLastDayOfMonthIso(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1);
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
    .slice(0, 15)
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
      // Akun tujuan wajib disebut user — jangan pernah menebak SeaBank.
      if (!args.toAccount || !String(args.toAccount).trim()) {
        return {
          response: { ok: false, error: 'Akun tujuan transfer wajib diisi. Contoh: "transfer 200rb dari Cash ke DANA".' },
        };
      }
      const fromAcc = resolveOrCreateAccount(String(args.fromAccount || 'Cash'), finance, working);
      const toAcc = resolveOrCreateAccount(String(args.toAccount), finance, working);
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

      // Saldo awal disimpan sebagai initialBalance akun — TANPA transaksi
      // "Saldo Awal" sama sekali. Dulu, mode auto-balance membuat transaksi
      // Pemasukan fiktif yang hanya menambah kolam arus global, lalu
      // penyeimbang membagi-baginya secara proporsional ke semua akun:
      // Bank Jago Rp50rb jadi Rp39.042 dan Cash ikut berubah. Saldo awal
      // bukan pemasukan, jadi tidak boleh masuk ke laporan pemasukan juga.
      const created = finance.addAccount({
        name: accType === 'Cash' ? 'Cash' : cleanName,
        type: accType,
        initialBalance,
      });
      working.accounts = [...working.accounts, created];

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
      // Arus bersih akun ini saja (masuk - keluar), tanpa saldo awal.
      const rawFinal =
        (existingWithBal ? existingWithBal.totalIn - existingWithBal.totalOut : 0);

      // Atur saldo HANYA lewat saldo awal (initialBalance) akun ini —
      // berlaku sama di mode auto-balance maupun pure. Dulu, mode
      // auto-balance membuat transaksi penyesuaian yang masuk ke kolam
      // arus global lalu dibagi proporsional ke semua akun, sehingga
      // "ubah saldo Bank Jago jadi 50rb" malah menghasilkan Rp48.918 dan
      // Cash ikut berubah. Sekarang: saldo = saldoAwal + arus akun itu
      // sendiri, akun lain tidak tersentuh.
      //   saldoAwalBaru = target - arusBersih
      // Kalau target lebih kecil dari arus bersih (saldoAwal negatif),
      // saldo awal dijepit ke 0 dan selisihnya dicatat sebagai SATU
      // transaksi pengeluaran "Penyesuaian Saldo" di akun ini saja.
      const neededInitial = targetBalance - rawFinal;
      if (neededInitial >= 0) {
        const updatedAcc: Account = { ...existing, initialBalance: neededInitial };
        finance.updateAccount(updatedAcc);
        working.accounts = working.accounts.map((a) => (a.id === updatedAcc.id ? updatedAcc : a));
        refreshWorkingBalances(working, finance.autoBalanceEnabled);
        const finalBal = getAccountBalanceFromWorking(updatedAcc.name, working);
        return {
          response: { ok: true, account: updatedAcc, currentBalance: finalBal },
          badge: `Saldo ${updatedAcc.name} disesuaikan: ${formatMoney(finalBal)}`,
        };
      }

      const updatedAcc: Account = { ...existing, initialBalance: 0 };
      finance.updateAccount(updatedAcc);
      working.accounts = working.accounts.map((a) => (a.id === updatedAcc.id ? updatedAcc : a));
      const adjustTx = finance.addTransaction({
        tanggal: today,
        tipe: 'Pengeluaran',
        kategori: 'Penyesuaian Saldo',
        metode: existing.type === 'Cash' ? 'Tunai' : 'Transfer',
        akun: existing.name,
        masuk: 0,
        keluar: Math.abs(neededInitial),
        keterangan: `Penyesuaian Saldo ${existing.name}`,
        jenisPengeluaran: 'Kebutuhan',
        bulan: today.slice(0, 7),
      });
      working.transactions = [...working.transactions, adjustTx];
      refreshWorkingBalances(working, finance.autoBalanceEnabled);

      const finalBal = getAccountBalanceFromWorking(existing.name, working);
      return {
        response: { ok: true, account: updatedAcc, currentBalance: finalBal },
        badge: `Saldo ${updatedAcc.name} disesuaikan: ${formatMoney(finalBal)}`,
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

      // Validasi universal tanggal masa lalu untuk seluruh jalur (Fast-Path maupun Gemini Tool Call)
      if (!removeDeadline && validDeadline && validDeadline < today) {
        return {
          response: {
            ok: false,
            error: buildPastDeadlineRejectionMessage(validDeadline, today),
          },
        };
      }

      const goalName = normalizeSavingsGoalName(
        String(args.goalName || ''),
        validDeadline,
        today
      );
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

      if (!removeDeadline && validDeadline && validDeadline < today) {
        return {
          response: {
            ok: false,
            error: buildPastDeadlineRejectionMessage(validDeadline, today),
          },
        };
      }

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

interface ExecutedToolSummaryItem {
  name: string;
  args: Record<string, unknown>;
  result: ToolExecutionResult;
}

const KNOWN_WALLET_PATTERN =
  /\b(cash|tunai|dompet|gopay|go\s*pay|ovo|dana|shopeepay|spay|seabank|sea\s*bank|bca|bri|bni|mandiri|cimb|jago|blu|bsi|btn|linkaja|qris)\b/i;

function toTitleCaseWords(text: string): string {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function inferFastExpenseCategory(lowerText: string): string {
  if (
    /\b(kopi|coffee|makan|minum|sarapan|siang|malam|nasi|bakso|mie|ayam|soto|sate|jajan|snack|boba|teh|warteg|kafe|cafe|restoran|resto|roti|eskrim|pizza|burger|minuman|makanan)\b/i.test(
      lowerText
    )
  ) {
    return 'Makanan dan Minuman';
  }
  if (
    /\b(bensin|bbm|pertalite|pertamax|solar|ojol|ojek|gojek|grab|maxim|parkir|tol|kereta|krl|mrt|lrt|bus|transjakarta|angkot|grabcar|gocar|transport|transportasi)\b/i.test(
      lowerText
    )
  ) {
    return 'Transportasi';
  }
  if (
    /\b(internet|wifi|kuota|pulsa|paket\s*data|indihome|biznet)\b/i.test(
      lowerText
    )
  ) {
    return 'Internet';
  }
  if (
    /\b(listrik|token|pln|air|pdam|tagihan|sewa|kos|kontrakan|bpjs|cicilan)\b/i.test(
      lowerText
    )
  ) {
    return 'Tagihan';
  }
  if (
    /\b(obat|apotek|dokter|klinik|rumah\s*sakit|rs|vitamin|kesehatan|medis)\b/i.test(lowerText)
  ) {
    return 'Kesehatan';
  }
  if (/\b(skincare|sunscreen|serum|facial|sabun\s*muka|kosmetik|makeup)\b/i.test(lowerText)) {
    return 'Skincare';
  }
  if (
    /\b(nonton|bioskop|netflix|spotify|youtube|game|steam|hiburan|konser|tiket)\b/i.test(
      lowerText
    )
  ) {
    return 'Hiburan';
  }
  if (
    /\b(belanja|indomaret|alfamart|alfamidi|superindo|hypermart|sabun|odol|sampo|deterjen|baju|sepatu|shopee|tokopedia)\b/i.test(
      lowerText
    )
  ) {
    return 'Belanja';
  }
  return 'Lainnya';
}

function inferFastIncomeCategory(lowerText: string): string {
  if (/\b(bonus|hadiah|thr|cashback|doorprize)\b/i.test(lowerText)) {
    return 'Bonus / Hadiah';
  }
  if (/\b(jual|penjualan|usaha|bisnis|freelance|proyek|project|komisi|dagang|order)\b/i.test(lowerText)) {
    return 'Penjualan / Usaha';
  }
  return 'Gaji / Uang Saku';
}

function extractExplicitAmountMatches(text: string): Array<{ raw: string; value: number }> {
  const matches: Array<{ raw: string; value: number }> = [];
  const regex =
    /(?:rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(juta|jt|ribu|rb|k)\b|rp\.?\s*(\d+(?:[.,]\d+)*)\b|\b(\d{4,}|\d{1,3}(?:\.\d{3})+)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const raw = m[0];
    const standaloneDigits = m[4];
    if (standaloneDigits && !raw.includes('.')) {
      const n = Number(standaloneDigits);
      if (n >= 2020 && n <= 2035) continue;
    }
    const val = parseIndonesianAmount(raw);
    if (val >= 100) {
      matches.push({ raw, value: val });
    }
  }
  return matches;
}

function matchKnownAccountInPhrase(
  phrase: string,
  working: WorkingState
): string | null {
  const clean = phrase.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();

  for (const acc of working.accounts) {
    const accLower = acc.name.toLowerCase().trim();
    if (lower === accLower || lower.includes(accLower)) {
      return acc.name;
    }
  }

  const brandMatch = clean.match(KNOWN_WALLET_PATTERN);
  if (brandMatch) {
    const raw = brandMatch[1];
    if (/^(cash|tunai|dompet)$/i.test(raw)) return 'Cash';
    return formatAccountBrandName(raw) || raw;
  }

  return null;
}

function formatExecutedToolSummary(
  items: ExecutedToolSummaryItem[],
  aiIntroText?: string
): string {
  const lines: string[] = [];

  for (const item of items) {
    const { name, result } = item;
    const res = result.response;

    if (res.needsConfirmation && Array.isArray(res.candidates)) {
      const list = (res.candidates as Array<Record<string, unknown>>)
        .map(
          (c, i) =>
            `${i + 1}. ${c.tanggal} — ${c.keterangan} (${formatMoney(Number(c.nominal) || 0)}, ${c.akun})`
        )
        .join('\n');
      lines.push(
        `Ditemukan beberapa transaksi yang cocok. Sebutkan lebih spesifik transaksi mana yang ingin diproses:\n${list}`
      );
      continue;
    }

    if (!res.ok) {
      if (typeof res.error === 'string' && res.error) {
        lines.push(res.error);
      }
      continue;
    }

    switch (name) {
      case 'add_transaction': {
        if (res.transferId) {
          lines.push(
            `Transfer ${formatMoney(Number(res.amount) || 0)} dari ${res.fromAccount} ke ${res.toAccount} berhasil dicatat (saldo ${res.fromAccount}: ${formatMoney(Number(res.fromBalance) || 0)}, ${res.toAccount}: ${formatMoney(Number(res.toBalance) || 0)}).`
          );
        } else {
          const tx = res.transaction as Transaction | undefined;
          if (tx) {
            const nominal = tx.masuk > 0 ? tx.masuk : tx.keluar;
            const bal = Number(res.updatedAccountBalance) || 0;
            lines.push(
              `Transaksi ${tx.jenisPengeluaran.toLowerCase()} "${tx.keterangan}" (${tx.kategori}) sebesar ${formatMoney(nominal)} via ${tx.akun} pada ${tx.tanggal} berhasil dicatat. Saldo ${tx.akun} saat ini: ${formatMoney(bal)}.`
            );
          }
        }
        break;
      }

      case 'update_transaction':
      case 'update_or_delete_transaction': {
        if (res.deleted) {
          const del = res.deleted as Transaction;
          const nominal = del.masuk > 0 ? del.masuk : del.keluar;
          lines.push(
            `Transaksi "${del.keterangan}" sebesar ${formatMoney(nominal)} telah dihapus. Saldo ${del.akun} saat ini: ${formatMoney(Number(res.updatedAccountBalance) || 0)}.`
          );
        } else if (res.updated) {
          const upd = res.updated as Transaction;
          const nominal = upd.masuk > 0 ? upd.masuk : upd.keluar;
          lines.push(
            `Transaksi "${upd.keterangan}" (${upd.kategori}) berhasil diperbarui menjadi ${formatMoney(nominal)} (${upd.akun}, ${upd.tanggal}). Saldo ${upd.akun}: ${formatMoney(Number(res.updatedAccountBalance) || 0)}.`
          );
        }
        break;
      }

      case 'delete_transaction': {
        const del = res.deleted as Transaction | undefined;
        if (del) {
          const nominal = del.masuk > 0 ? del.masuk : del.keluar;
          lines.push(
            `Transaksi "${del.keterangan}" sebesar ${formatMoney(nominal)} (${del.akun}) berhasil dihapus. Saldo ${del.akun} saat ini: ${formatMoney(Number(res.updatedAccountBalance) || 0)}.`
          );
        }
        break;
      }

      case 'transfer_between_accounts': {
        lines.push(
          `Transfer ${formatMoney(Number(res.amount) || 0)} dari ${res.fromAccount} ke ${res.toAccount} (${res.date}) berhasil dicatat. Saldo ${res.fromAccount}: ${formatMoney(Number(res.fromBalance) || 0)}, saldo ${res.toAccount}: ${formatMoney(Number(res.toBalance) || 0)}.`
        );
        break;
      }

      case 'create_account': {
        const acc = res.account as Account | undefined;
        if (acc) {
          lines.push(
            res.alreadyExists
              ? `Akun ${acc.name} (${acc.type}) sudah tersedia dengan saldo ${formatMoney(Number(res.currentBalance) || 0)}.`
              : `Akun ${acc.name} (${acc.type}) berhasil dibuat dengan saldo ${formatMoney(Number(res.currentBalance) || 0)}.`
          );
        }
        break;
      }

      case 'update_account_balance': {
        const acc = res.account as Account | undefined;
        if (acc) {
          lines.push(
            `Saldo akun ${acc.name} berhasil disesuaikan menjadi ${formatMoney(Number(res.currentBalance) || 0)}.`
          );
        }
        break;
      }

      case 'delete_account': {
        lines.push(`Akun ${res.deletedAccountName} berhasil dihapus.`);
        break;
      }

      case 'create_savings_goal': {
        const goal = res.goal as SavingsGoal | undefined;
        if (goal) {
          lines.push(
            `Target tabungan "${goal.name}" sebesar ${formatMoney(goal.targetAmount)} (${res.targetDate}, akun ${res.account}) berhasil dibuat dan langsung tampil di halaman Tabungan.`
          );
        }
        break;
      }

      case 'update_savings_goal': {
        if (Array.isArray(res.updatedGoals)) {
          lines.push(
            `Target tabungan (${(res.updatedGoals as string[]).join(', ')}) berhasil diperbarui.`
          );
        } else {
          const goal = res.goal as SavingsGoal | undefined;
          if (goal) {
            const added = Number(res.addedAmount) || 0;
            const collected = Number(res.collectedAmount) || 0;
            const pct = Number(res.percentage) || 0;
            lines.push(
              added > 0
                ? `Setoran ${formatMoney(added)} ke target "${goal.name}" berhasil dicatat. Progres saat ini: ${formatMoney(collected)} / ${formatMoney(goal.targetAmount)} (${pct}%).`
                : `Target tabungan "${goal.name}" berhasil diperbarui (target ${formatMoney(goal.targetAmount)}, terkumpul ${formatMoney(collected)} / ${pct}%${goal.targetDate ? `, tenggat ${goal.targetDate}` : ', tanpa batas waktu'}).`
            );
          }
        }
        break;
      }

      case 'delete_savings_goal': {
        lines.push(`Target tabungan "${res.deletedGoalName}" berhasil dihapus.`);
        break;
      }

      case 'set_budget_limit': {
        const budget = res.budget as BudgetLimit | undefined;
        const st = res.status as { spentThisMonth?: number; remaining?: number } | undefined;
        if (budget) {
          lines.push(
            `Batas anggaran "${budget.category}" ditetapkan sebesar ${formatMoney(budget.monthlyLimit)}/bulan (terpakai bulan ini: ${formatMoney(Number(st?.spentThisMonth) || 0)}, sisa: ${formatMoney(Number(st?.remaining) || 0)}).`
          );
        }
        break;
      }

      case 'delete_budget_limit': {
        lines.push(`Batas anggaran untuk "${res.deletedCategory}" berhasil dihapus.`);
        break;
      }

      case 'query_financial_summary':
      case 'get_financial_summary': {
        const accs = (res.accounts as Array<{ name: string; balance: number }>) || [];
        const totalBal = accs.reduce((s, a) => s + (Number(a.balance) || 0), 0);
        const accLines = accs.map((a) => `- ${a.name}: ${formatMoney(a.balance)}`).join('\n');
        const goals = (res.savingsGoals as SavingsGoalProgress[]) || [];
        const goalLines =
          goals.length > 0
            ? goals
                .map(
                  (g) =>
                    `- ${g.name}: ${formatMoney(g.collectedAmount)} / ${formatMoney(g.targetAmount)} (${g.percentage}%)`
                )
                .join('\n')
            : 'Belum ada target tabungan aktif.';
        lines.push(
          `Ringkasan Keuanganmu:\n- Pemasukan: ${formatMoney(Number(res.income) || 0)}\n- Pengeluaran konsumsi: ${formatMoney(Number(res.consumptionExpense) || 0)}\n- Arus kas bersih: ${formatMoney(Number(res.netBalance) || 0)}\n- Total saldo akun: ${formatMoney(totalBal)}\n\nSaldo Akun:\n${accLines}\n\nTarget Tabungan:\n${goalLines}`
        );
        break;
      }

      default: {
        if (result.badge) lines.push(result.badge);
        break;
      }
    }
  }

  if (lines.length > 0) {
    return sanitizeAssistantPlainText(lines.join('\n'));
  }

  return (
    sanitizeAssistantPlainText(aiIntroText || '') ||
    'Oke, perubahan data keuanganmu sudah berhasil disimpan.'
  );
}

function tryRunInstantFastPath(
  userMessage: string,
  finance: FinanceAssistantHandle,
  working: WorkingState
): { reply: string; actions: string[] } | null {
  const trimmed = userMessage.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const normalizedShort = lower.replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();

  // 0. Instant Conversational Greetings, Identity & Capabilities (< 5ms)
  if (
    /^(?:halo+|hai+|hi+|hello+|hey+|pagi|selamat\s+pagi|siang|selamat\s+siang|sore|selamat\s+sore|malam|selamat\s+malam|permisi|assalamualaikum|p)$/i.test(
      normalizedShort
    )
  ) {
    return {
      reply:
        'Halo! Aku Asisten Keuangan AI di Finance Insight. Kamu mau catat transaksi, cek saldo, atau lihat progres tabungan hari ini?',
      actions: [],
    };
  }

  if (
    /^(?:kamu\s+siapa(?:\s+sih)?|siapa\s+kamu(?:\s+sih)?|siapa\s+ini|kamu\s+ai\s+apa|perkenalkan\s+dirimu|kenalan\s+dong|siapa\s+namamu)$/i.test(
      normalizedShort
    )
  ) {
    return {
      reply:
        'Aku Asisten Keuangan AI kamu di aplikasi Finance Insight. Aku bisa bantu catat transaksi, transfer antar akun, kelola target tabungan, atur batas anggaran, scan foto struk, sampai menganalisis arus kasmu secara langsung.',
      actions: [],
    };
  }

  if (
    /^(?:makasih|terima\s+kasih(?:\s+banyak)?|thanks|thank\s+you|thx|oke\s+makasih|siap\s+makasih)$/i.test(
      normalizedShort
    )
  ) {
    return {
      reply: 'Sama-sama! Kalau ada transaksi atau target baru yang mau dicatat, tinggal kabari aku aja ya.',
      actions: [],
    };
  }

  if (
    /^(?:kamu\s+)?(?:bisa\s+(?:bantu\s+)?apa(?:\s+aja|\s+saja)?|fitur\s+apa(?:\s+aja|\s+saja)?|bantuan|help|cara\s+pakai)$/i.test(
      normalizedShort
    )
  ) {
    return {
      reply:
        'Ini yang bisa aku bantu langsung buat kamu:\n- Catat pemasukan atau pengeluaran (contoh: "catat beli kopi 25rb pakai GoPay")\n- Transfer saldo antar akun (contoh: "transfer 200rb dari Cash ke SeaBank")\n- Buat & isi target tabungan (contoh: "buat target tabungan liburan 2jt bulan depan")\n- Atur batas anggaran kategori & cek saldo/pengeluaranmu\n- Scan foto struk belanja atau rekam perintah suara',
      actions: [],
    };
  }

  // 0b. Instant date/day questions (< 5ms, no network): "besok hari apa",
  // "hari ini tanggal berapa", "hari apa tanggal 25" — dijawab langsung
  // dari jam perangkat supaya tidak perlu menunggu Gemini.
  const dateAnswer = tryAnswerIndonesianDateQuestion(normalizedShort, getTodayIso());
  if (dateAnswer) {
    return { reply: dateAnswer, actions: [] };
  }

  // 0c. Instant affordability check (< 10ms): "beli tiket 50k aman ga?",
  // "kalo gw besok beli X 50k aman ga" — dijawab langsung dari saldo kas
  // likuid supaya tidak perlu menunggu Gemini.
  const affordAnswer = tryAnswerAffordabilityQuestion(normalizedShort, working);
  if (affordAnswer) {
    return { reply: affordAnswer, actions: [] };
  }

  // 1. Instant Read-Only Live Finance Lookups (< 10ms, real live state)
  if (
    /^(?:(?:cek|lihat|tampilkan|info|berapa)\s+)?(?:total\s+|semua\s+|sisa\s+)?saldo(?:\s+(?:semua\s+)?akun|\s+saya|\s+ku|\s+sekarang|\s+berapa)?$/i.test(
      normalizedShort
    ) ||
    /^(?:saldo\s+berapa|berapa\s+(?:total\s+|sisa\s+)?saldo(?:\s+saya|\s+ku|\s+sekarang)?)$/i.test(
      normalizedShort
    )
  ) {
    const balances = computeLiquidBalances(working.accountsWithBalance);
    const accLines = working.accountsWithBalance
      .map((a) => `- ${a.name}: ${formatMoney(a.currentBalance)}`)
      .join('\n');
    return {
      reply: `Saldo kas likuidmu sekarang: ${formatMoney(balances.liquid)} (Tunai: ${formatMoney(balances.cash)}, Saldo Digital: ${formatMoney(balances.digital)}). Tabungan: ${formatMoney(balances.savings)}.\n\nRincian akun:\n${accLines || '- Cash: Rp0'}`,
      actions: [],
    };
  }

  if (
    /^(?:ringkasan|cek|lihat|tampilkan|info|progres|progress|daftar)\s+(?:target\s+)?tabungan(?:\s+saya|\s+ku)?$/i.test(
      normalizedShort
    )
  ) {
    const goalLines =
      working.goalsProgress.length > 0
        ? working.goalsProgress
            .map(
              (g) =>
                `- ${g.name}: ${formatMoney(g.collectedAmount)} / ${formatMoney(g.targetAmount)} (${g.percentage}%${g.targetDate ? `, tenggat ${g.targetDate}` : ', tanpa batas waktu'})`
            )
            .join('\n')
        : 'Belum ada target tabungan aktif.';
    return {
      reply: `Ringkasan target tabunganmu:\n${goalLines}\n\nTotal tabungan aktual tercatat: ${formatMoney(finance.kpi.savingsFromTransactions)}.`,
      actions: [],
    };
  }

  if (
    /^(?:ringkasan|cek|lihat|info)\s+(?:keuangan|arus\s+kas|cashflow)(?:\s+saya|\s+ku)?$/i.test(
      normalizedShort
    )
  ) {
    const totalSaldo = working.accountsWithBalance.reduce((s, a) => s + a.currentBalance, 0);
    return {
      reply: `Ringkasan keuanganmu:\n- Pemasukan: ${formatMoney(finance.kpi.totalIncome)}\n- Pengeluaran konsumsi: ${formatMoney(finance.kpi.consumptionExpense)}\n- Arus kas bersih: ${formatMoney(finance.kpi.balance)}\n- Total saldo semua akun: ${formatMoney(totalSaldo)}`,
      actions: [],
    };
  }

  if (
    /^(?:(?:cek|lihat|info|berapa)\s+)?(?:total\s+)?pengeluaran(?:\s+bulan\s+ini|\s+saya|\s+ku|\s+berapa)?$/i.test(
      normalizedShort
    ) ||
    /^berapa\s+(?:total\s+)?pengeluaran(?:\s+bulan\s+ini|\s+saya|\s+ku)?$/i.test(normalizedShort)
  ) {
    const topCats = finance.categoryExpenseData
      .slice(0, 3)
      .map((c) => `- ${c.kategori}: ${formatMoney(c.total)}`)
      .join('\n');
    return {
      reply: `Total pengeluaran konsumsimu (${finance.selectedPeriod === 'all' ? 'semua periode' : finance.selectedPeriod}): ${formatMoney(finance.kpi.consumptionExpense)}.${topCats ? `\n\nKategori terbesar:\n${topCats}` : ''}`,
      actions: [],
    };
  }

  if (
    /^(?:(?:cek|lihat|info|berapa)\s+)?(?:total\s+)?pemasukan(?:\s+bulan\s+ini|\s+saya|\s+ku|\s+berapa)?$/i.test(
      normalizedShort
    ) ||
    /^berapa\s+(?:total\s+)?pemasukan(?:\s+bulan\s+ini|\s+saya|\s+ku)?$/i.test(normalizedShort)
  ) {
    return {
      reply: `Total pemasukanmu (${finance.selectedPeriod === 'all' ? 'semua periode' : finance.selectedPeriod}): ${formatMoney(finance.kpi.totalIncome)}.`,
      actions: [],
    };
  }

  if (
    /^(?:cek|lihat|daftar|info|sisa)\s+(?:batas\s+)?(?:anggaran|budget)(?:\s+saya|\s+ku)?$/i.test(
      normalizedShort
    )
  ) {
    const statuses = computeBudgetStatusList(
      working.budgets,
      working.transactions,
      finance.selectedPeriod
    );
    if (statuses.length === 0) {
      return {
        reply: 'Kamu belum mengatur batas anggaran bulanan. Kamu bisa bilang misalnya "atur batas anggaran makanan 1jt".',
        actions: [],
      };
    }
    const lines = statuses
      .map(
        (b) =>
          `- ${b.category}: terpakai ${formatMoney(b.spentThisMonth)} / ${formatMoney(b.monthlyLimit)} (${b.percentageUsed}%)`
      )
      .join('\n');
    return {
      reply: `Status batas anggaran bulan ini:\n${lines}`,
      actions: [],
    };
  }

  if (
    /^(?:daftar|cek|lihat|info)\s+(?:akun|dompet|sumber\s+dana)(?:\s+saya|\s+ku)?$/i.test(
      normalizedShort
    )
  ) {
    const accLines = working.accountsWithBalance
      .map((a) => `- ${a.name} (${a.type}): ${formatMoney(a.currentBalance)}`)
      .join('\n');
    return {
      reply: `Daftar akunmu saat ini:\n${accLines || '- Cash (Cash): Rp0'}`,
      actions: [],
    };
  }

  // 2. Strict guardrail: bypass fast-path on analytical/hypothetical/advice questions -> route to Gemini
  if (
    /\?/.test(trimmed) ||
    /\b(apa|apakah|berapa|bagaimana|gimana|kalau|jika|misal|misalnya|andaikan|seandainya|kenapa|mengapa|saran|rekomendasi|analisis|analisa|prediksi|estimasi|bandingkan|evaluasi|jelaskan|ceritakan|menurutmu|kira-kira|mending|sebaiknya|haruskah|bisakah|siapa)\b/i.test(
      lower
    )
  ) {
    return null;
  }

  // 6C. Update Savings Goal target — local fast-path (tanpa Gemini):
  // "ubah/ganti batas/nominal/target tabungan <goal> jadi <amount>".
  // Sengaja ditempatkan SEBELUM guardrail #3, karena guardrail itu
  // melempar semua kata "ubah/batas" ke Gemini — dan saat Gemini lambat,
  // perintahnya tidak pernah terlaksana (timeout 2,5 dtk -> balasan lokal
  // tanpa aksi). Eksekutor update_savings_goal sudah ada dan teruji.
  // Disyaratkan ada kata "tabungan" supaya perintah batas anggaran
  // ("ubah batas anggaran makanan...") tidak ikut tertangkap di sini.
  if (/\btabungan\b/i.test(lower)) {
    const updateGoalMatch = trimmed.match(
      /^(?:tolong\s+)?(?:ubah|ganti|edit|perbarui|revisi|koreksi|set|atur)\s+(?:batas\s+|limit\s+|nominal\s+|jumlah\s+)?(?:target\s+)?(?:tabungan\s+)?(.+)/i
    );
    if (updateGoalMatch) {
      const updateAmounts = extractExplicitAmountMatches(trimmed);
      if (updateAmounts.length === 1 && updateAmounts[0].value > 0) {
        const amtToken = updateAmounts[0];
        let rest = updateGoalMatch[1].trim();
        rest = rest.replace(amtToken.raw, '');
        rest = rest
          .replace(/\b(?:jadi|menjadi|ke|senilai|sebesar)\b/gi, ' ')
          .replace(/\b(?:batas|limit|nominal|jumlah|target|tabungan)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!rest) {
          return {
            reply: `Target tabungan yang mana yang mau diubah jadi ${formatMoney(amtToken.value)}? Yang tersedia: ${
              working.goalsProgress.map((g) => g.name).join(', ') || 'belum ada target'
            }.`,
            actions: [],
          };
        }
        const exec = executeFinanceToolCall(
          'update_savings_goal',
          { goalName: rest, targetAmount: amtToken.value },
          finance,
          working
        );
        if (exec.response.ok) {
          return {
            reply: formatExecutedToolSummary([
              { name: 'update_savings_goal', args: {}, result: exec },
            ]),
            actions: exec.badge ? [exec.badge] : [],
          };
        }
        if (typeof exec.response.error === 'string' && exec.response.error) {
          return { reply: exec.response.error, actions: [] };
        }
      }
    }
  }

  // 3. Bypass edits, deletions, budgets, and account CRUD (route to Gemini)
  if (
    /\b(ubah|ganti|edit|perbarui|revisi|koreksi|hapus|delete|batalkan|buang|batas|anggaran|budget|limit|maksimal|buat\s+akun|tambah\s+akun|hapus\s+akun|set\s+saldo)\b/i.test(
      lower
    )
  ) {
    return null;
  }

  // 4. Bypass multi-step / compound commands (route to Gemini parallel tool calling)
  const amountMatches = extractExplicitAmountMatches(trimmed);
  if (amountMatches.length >= 2) {
    return null;
  }
  if (
    /(?:,|dan|lalu|kemudian|serta)\s+(?:catat|beli|bayar|buat|buatin|buatkan|bikin|tambah|tambahkan|transfer|pindah|pindahkan|kirim|nabung|setor|alokasi|alokasikan|terima|dapat|gaji|ubah|hapus)/i.test(
      lower
    )
  ) {
    return null;
  }

  const todayIso = getTodayIso();
  const hasYesterday = /\bkemarin\b/i.test(lower);
  const parsedDate = hasYesterday
    ? parseIndonesianDateOrDeadline('kemarin', todayIso, { asDeadline: false, fallbackToday: true })
    : todayIso;

  // 5. Transfer Between Accounts
  const transferPatternA = trimmed.match(
    /^(?:tolong\s+)?(?:transfer|pindahkan|pindah|kirim)\s+(?:uang\s+|dana\s+|saldo\s+)?(?:sebesar\s+)?(?:rp\.?\s*)?([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))?)\s+dari\s+(?:akun\s+)?([a-z0-9\s.&-]+?)\s+ke\s+(?:akun\s+)?([a-z0-9\s.&-]+?)(?:\s+(?:hari\s+ini|kemarin))?$/i
  );
  const transferPatternB = !transferPatternA
    ? trimmed.match(
        /^(?:tolong\s+)?(?:transfer|pindahkan|pindah|kirim)\s+(?:uang\s+|dana\s+|saldo\s+)?dari\s+(?:akun\s+)?([a-z0-9\s.&-]+?)\s+ke\s+(?:akun\s+)?([a-z0-9\s.&-]+?)\s+(?:sebesar\s+)?(?:rp\.?\s*)?([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))?)(?:\s+(?:hari\s+ini|kemarin))?$/i
      )
    : null;

  if (transferPatternA || transferPatternB) {
    const rawAmt = transferPatternA ? transferPatternA[1] : transferPatternB![3];
    const rawFrom = (transferPatternA ? transferPatternA[2] : transferPatternB![1]).trim();
    const rawTo = (transferPatternA ? transferPatternA[3] : transferPatternB![2]).trim();
    const amount = parseIndonesianAmount(rawAmt);
    const fromMatched = matchKnownAccountInPhrase(rawFrom, working) || rawFrom;
    const toMatched = matchKnownAccountInPhrase(rawTo, working) || rawTo;

    if (
      amount > 0 &&
      fromMatched.length <= 25 &&
      toMatched.length <= 25 &&
      fromMatched.toLowerCase() !== toMatched.toLowerCase()
    ) {
      const exec = executeFinanceToolCall(
        'transfer_between_accounts',
        { fromAccount: fromMatched, toAccount: toMatched, amount, date: parsedDate },
        finance,
        working
      );
      if (exec.response.ok) {
        return {
          reply: formatExecutedToolSummary([
            { name: 'transfer_between_accounts', args: {}, result: exec },
          ]),
          actions: exec.badge ? [exec.badge] : [],
        };
      }
    }
  }

  // 6A. Create Savings Goal: "buat/buatin/tambah target tabungan <name> <amount> [deadline]"
  const createGoalMatch = trimmed.match(
    /^(?:tolong\s+)?(?:buat|buatin|buatkan|bikin|bikinin|tambah|tambahkan)\s+(?:target\s*(?:tabungan)?|goal)\s+(.+)/i
  );
  if (createGoalMatch && amountMatches.length === 1) {
    const rest = createGoalMatch[1].trim();
    const amtToken = amountMatches[0];
    const removeDeadline = /\b(tanpa\s*batas|fleksibel)\b/i.test(rest);
    const deadlineMatch = rest.match(
      /\b(20\d{2}-\d{2}-\d{2}|bulan\s+ini|bulan\s+depan|tahun\s+depan|(?:bulan\s+)?(?:januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|ags|sep|sept|okt|des)(?:\s+20\d{2})?)\b/i
    );
    const deadlineIso =
      !removeDeadline && deadlineMatch
        ? parseIndonesianDateOrDeadline(deadlineMatch[1], todayIso, {
            asDeadline: true,
            fallbackToday: false,
          })
        : '';

    const accMatch = rest.match(/\b(?:di|ke|pakai|akun)\s+([a-z0-9\s.&-]+)$/i);
    const detectedAcc = accMatch ? matchKnownAccountInPhrase(accMatch[1], working) : null;

    let rawGoalName = rest
      .replace(amtToken.raw, '')
      .replace(/\b(tanpa\s*batas(?:\s*waktu)?|fleksibel)\b/gi, '');
    if (deadlineMatch) rawGoalName = rawGoalName.replace(deadlineMatch[0], '');
    if (detectedAcc && accMatch) rawGoalName = rawGoalName.replace(accMatch[0], '');

    const normalizedGoalName = normalizeSavingsGoalName(rawGoalName, deadlineIso, todayIso);

    if (amtToken.value > 0) {
      const exec = executeFinanceToolCall(
        'create_savings_goal',
        {
          goalName: normalizedGoalName,
          targetAmount: amtToken.value,
          removeDeadline,
          ...(deadlineIso ? { deadline: deadlineIso } : {}),
          ...(detectedAcc ? { accountName: detectedAcc } : {}),
        },
        finance,
        working
      );
      if (exec.response.ok) {
        return {
          reply: formatExecutedToolSummary([
            { name: 'create_savings_goal', args: {}, result: exec },
          ]),
          actions: exec.badge ? [exec.badge] : [],
        };
      }
      if (typeof exec.response.error === 'string' && exec.response.error) {
        return {
          reply: exec.response.error,
          actions: [],
        };
      }
    }
  }

  // 6B. Top-up / Nabung to existing Savings Goal: "nabung/alokasi <amount> ke <goal>" or "nabung ke <goal> <amount>"
  const topupGoalA = trimmed.match(
    /^(?:tolong\s+)?(?:nabung|menabung|tabung|setor(?:\s+tabungan)?|alokasi|alokasikan|masukkan)\s+(?:dana\s+)?(?:rp\.?\s*)?([\d.,]+(?:\s*(?:rb|k|ribu|jt|juta))?)\s+(?:ke|untuk)\s+(?:target\s*(?:tabungan)?\s*)?(.+)/i
  );
  const topupGoalB =
    !topupGoalA && amountMatches.length === 1
      ? trimmed.match(
          /^(?:tolong\s+)?(?:nabung|menabung|tabung|setor(?:\s+tabungan)?|alokasi|alokasikan|masukkan)\s+(?:dana\s+)?(?:ke|untuk)\s+(?:target\s*(?:tabungan)?\s*)?(.+)/i
        )
      : null;

  if (topupGoalA || topupGoalB) {
    const addAmount = topupGoalA
      ? parseIndonesianAmount(topupGoalA[1])
      : amountMatches[0].value;
    let goalHint = (topupGoalA ? topupGoalA[2] : topupGoalB![1])
      .replace(topupGoalA ? '' : amountMatches[0].raw, '')
      .trim();
    const srcMatch = goalHint.match(/\b(?:dari|pakai|via)\s+([a-z0-9\s.&-]+)$/i);
    const srcAcc = srcMatch ? matchKnownAccountInPhrase(srcMatch[1], working) : null;
    if (srcAcc && srcMatch) {
      goalHint = goalHint.replace(srcMatch[0], '').trim();
    }
    const matchedGoal = fuzzyMatchGoal(goalHint, working.goalsProgress);
    if (matchedGoal && addAmount > 0) {
      const exec = executeFinanceToolCall(
        'update_savings_goal',
        {
          goalName: matchedGoal.name,
          addAmount,
          ...(srcAcc ? { accountName: srcAcc } : {}),
        },
        finance,
        working
      );
      if (exec.response.ok) {
        return {
          reply: formatExecutedToolSummary([
            { name: 'update_savings_goal', args: {}, result: exec },
          ]),
          actions: exec.badge ? [exec.badge] : [],
        };
      }
    }
  }

  // 7. Add Transaction (direct imperative verb + explicit single amount)
  const isDirectTxCommand =
    /^(?:tolong\s+)?(?:catat|tambah|tambahkan|input|masukkan|beli|bayar|jajan|makan|minum|isi|top\s*up|topup|pengeluaran|pemasukan|uang\s+masuk|uang\s+keluar|keluar|terima|dapat|gaji|gajian|bonus|nabung|menabung|tabung|setor)\b/i.test(
      trimmed
    );

  if (isDirectTxCommand && amountMatches.length === 1) {
    const amtToken = amountMatches[0];
    const isIncome =
      /\b(pemasukan|uang\s+masuk|gaji|gajian|bonus|honor|terima|dapat|penjualan|freelance|komisi|uang\s+saku)\b/i.test(
        lower
      );
    const isSavings = /\b(tabungan|nabung|menabung|setor(?:\s+tabungan)?)\b/i.test(lower);
    const isWant =
      !isIncome &&
      !isSavings &&
      /\b(kopi|coffee|boba|jajan|snack|kafe|cafe|nongkrong|hiburan|nonton|bioskop|game|skincare|kosmetik|shopee|tokopedia)\b/i.test(
        lower
      );
    const txType = isIncome
      ? 'Pemasukan'
      : isSavings
        ? 'Tabungan'
        : isWant
          ? 'Keinginan'
          : 'Kebutuhan';

    const accClauseMatch = trimmed.match(
      /\b(?:pakai|via|dari|lewat|dengan|ke|akun)\s+([a-z0-9.\s&-]+?)(?=\s+(?:hari\s+ini|kemarin|kategori|$)|$)/i
    );
    // Akun tabungan generik kalau user tidak menyebut akun: jangan
    // menebak SeaBank. Akun ini hanya dipakai kalau tidak ada akun
    // non-tunai lain di data user.
    const firstNonCash = working.accountsWithBalance.find(
      (a) => a.name.toLowerCase().trim() !== 'cash'
    );
    const matchedAccount =
      (accClauseMatch ? matchKnownAccountInPhrase(accClauseMatch[1], working) : null) ||
      matchKnownAccountInPhrase(trimmed, working) ||
      (isSavings ? firstNonCash?.name || 'Tabungan' : 'Cash');

    let descRaw = trimmed
      .replace(
        /^(?:tolong\s+)?(?:catat|tambah|tambahkan|input|masukkan)\s+(?:transaksi\s+)?(?:pengeluaran|pemasukan|setoran\s+tabungan)?\s*/i,
        ''
      )
      .replace(/^(?:pengeluaran|pemasukan|uang\s+masuk|uang\s+keluar|keluar)\s+/i, '')
      .replace(amtToken.raw, '')
      .replace(/\b(?:sebesar|senilai|nominal|rp\.?)\b/gi, '')
      .replace(/\b(?:hari\s+ini|kemarin)\b/gi, '');

    if (accClauseMatch && matchKnownAccountInPhrase(accClauseMatch[1], working)) {
      descRaw = descRaw.replace(accClauseMatch[0], '');
    }

    const category = isIncome
      ? inferFastIncomeCategory(lower)
      : isSavings
        ? 'Tabungan'
        : inferFastExpenseCategory(lower);

    const cleanedDesc = toTitleCaseWords(descRaw.replace(/\s+/g, ' ').trim());
    const finalDescription =
      cleanedDesc ||
      (isIncome
        ? category
        : isSavings
          ? `Setor Tabungan ${matchedAccount}`
          : category);

    const exec = executeFinanceToolCall(
      'add_transaction',
      {
        description: finalDescription,
        amount: amtToken.value,
        type: txType,
        category,
        account: matchedAccount,
        date: parsedDate,
      },
      finance,
      working
    );

    if (exec.response.ok) {
      return {
        reply: formatExecutedToolSummary([{ name: 'add_transaction', args: {}, result: exec }]),
        actions: exec.badge ? [exec.badge] : [],
      };
    }
  }

  return null;
}

export async function sendFinanceAssistantMessage(params: {
  userMessage: string;
  history: GeminiContent[];
  finance: FinanceAssistantHandle;
  onStreamText?: (partialText: string) => void;
  // Mode AI (Hybrid Routing): 'auto' = otomatis pilih (online -> Cloud AI,
  // offline -> Local AI); 'online' = paksa Cloud AI (Gemini); 'offline' =
  // paksa Local AI (WebLLM di perangkat). Default 'auto'.
  aiMode?: 'auto' | 'online' | 'offline';
}): Promise<{
  reply: string;
  actions: string[];
  mode: 'gemini' | 'fast' | 'local';
  updatedHistory: GeminiContent[];
}> {
  const { userMessage, history, finance, onStreamText, aiMode = 'auto' } = params;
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

  // 1. Safe Instant Local Fast-Path (< 10ms, zero network wait)
  const fastResult = tryRunInstantFastPath(trimmed, finance, working);
  if (fastResult) {
    const nextHistory: GeminiContent[] = [
      ...history.slice(-10),
      { role: 'user', parts: [{ text: trimmed }] },
      { role: 'model', parts: [{ text: fastResult.reply }] },
    ];
    return {
      reply: fastResult.reply,
      actions: fastResult.actions,
      mode: 'fast',
      updatedHistory: nextHistory,
    };
  }

  const workingHistory: GeminiContent[] = [
    ...history.slice(-6),
    { role: 'user', parts: [{ text: trimmed }] },
  ];

  const actionBadges: string[] = [];

  // Fallback JUJUR saat Gemini benar-benar tidak bisa dihubungi: katakan
  // sejujurnya dan sarankan coba lagi. JANGAN pura-pura menjawab pertanyaan
  // umum dengan data lokal (mis. menampilkan saldo) — itu bukan jawaban
  // atas pertanyaan pengguna. Satu-satunya jawaban lokal yang boleh
  // dipakai di sini adalah penilai "aman beli X?" yang memang dihitung
  // dari data pengguna dan benar-benar menjawab pertanyaannya.
  const buildHonestFallback = (intro: string, outro: string) => {
    const affordAnswer = tryAnswerAffordabilityQuestion(
      trimmed.toLowerCase().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim(),
      working
    );
    const bodyLines: string[] = affordAnswer ? [affordAnswer] : [];
    const fallbackReply = [intro, '', ...bodyLines, '', outro].join('\n');
    const nextHistory: GeminiContent[] = [
      ...history.slice(-10),
      { role: 'user', parts: [{ text: trimmed }] },
      { role: 'model', parts: [{ text: fallbackReply }] },
    ];
    return {
      reply: fallbackReply,
      actions: [] as string[],
      mode: 'fast' as const,
      updatedHistory: nextHistory,
    };
  };

  // --- HYBRID ROUTING: Cloud AI (Gemini) vs Local AI (WebLLM) ---
  // Default 'auto': internet bagus -> Cloud AI; internet terputus ->
  // Local AI (kalau sudah diunduh dan siap). Mode 'offline' memaksa Local
  // AI; mode 'online' memaksa Cloud AI. Tidak pernah mengklaim Local AI
  // kalau yang menjawab sebenarnya Cloud AI, dan sebaliknya.
  const isDeviceOffline =
    typeof navigator !== 'undefined' && !navigator.onLine;
  const shouldUseLocalAi = aiMode === 'offline' || (aiMode === 'auto' && isDeviceOffline);

  const buildLocalSystemPrompt = (): string => {
    const ctx = buildFinancialContextSnapshot(finance);
    const lines: string[] = [
      'Kamu adalah Asisten AI universal di aplikasi FinanceInsight. Jawab semua pertanyaan pengguna — keuangan, pengetahuan umum, teknologi, akademik, matematika, kehidupan sehari-hari — dengan jawaban yang relevan, akurat, dan mudah dipahami.',
      'Gunakan "aku" untuk dirimu dan "kamu" untuk pengguna. Jawab dengan teks biasa, jangan pakai Markdown.',
      'FinanceInsight adalah nama aplikasinya, BUKAN batasan pengetahuanmu.',
    ];
    if (ctx) {
      lines.push(
        'Data keuangan pengguna (dipakai HANYA kalau pertanyaan soal keuangan; jangan dicampur: uang tunai, saldo digital, dan tabungan adalah kantong yang berbeda):',
        JSON.stringify(ctx).slice(0, 4000)
      );
    }
    return lines.join('\n');
  };

  const tryLocalAiReply = async (): Promise<{
    reply: string;
    actions: string[];
    mode: 'local';
    updatedHistory: GeminiContent[];
  } | null> => {
    // Muat engine dari cache browser kalau belum aktif di sesi ini
    // (mis. setelah refresh). Kalau model belum pernah diunduh dan sedang
    // offline, init akan gagal dan kita kembalikan null (pesan jujur).
    const { ensureLocalAiReady, chatWithLocalAi } = await import('./localAiService');
    try {
      await ensureLocalAiReady();
    } catch {
      return null;
    }
    const localMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: buildLocalSystemPrompt() },
      ...history.slice(-6).map((h) => ({
        role: h.role === 'model' ? ('assistant' as const) : ('user' as const),
        content: h.parts.map((p) => p.text || '').join('\n'),
      })),
      { role: 'user' as const, content: trimmed },
    ];
    const requestStartMs = Date.now();
    let firstTokenAtMs: number | null = null;
    const replyText = await chatWithLocalAi(localMessages, (partial) => {
      if (firstTokenAtMs === null) {
        firstTokenAtMs = Date.now();
        console.info(
          `[AI perf] Local AI TTFT ${firstTokenAtMs - requestStartMs}ms (target maks 5000ms)`
        );
      }
      onStreamText?.(sanitizeAssistantPlainText(partial));
    });
    const cleanReply =
      sanitizeAssistantPlainText(replyText) ||
      'Maaf, Local AI belum bisa menjawab pertanyaan itu. Coba tanya lagi dengan kalimat yang lebih sederhana.';
    console.info(`[AI perf] Local AI total ${Date.now() - requestStartMs}ms`);
    const nextHistory: GeminiContent[] = [
      ...history.slice(-10),
      { role: 'user', parts: [{ text: trimmed }] },
      { role: 'model', parts: [{ text: cleanReply }] },
    ];
    return {
      reply: cleanReply,
      actions: [] as string[],
      mode: 'local' as const,
      updatedHistory: nextHistory,
    };
  };

  // Cloud AI gagal tapi Local AI siap: jawab pakai Local AI (di perangkat)
  // dan katakan sejujurnya di awal balasan. Kalau Local AI juga belum
  // siap, kembalikan null supaya pemanggil memakai pesan jujur.
  const tryLocalAiFallback = async (
    note: string
  ): Promise<{
    reply: string;
    actions: string[];
    mode: 'local';
    updatedHistory: GeminiContent[];
  } | null> => {
    const localReply = await tryLocalAiReply().catch(() => null);
    if (!localReply) return null;
    return { ...localReply, reply: `${note}\n\n${localReply.reply}` };
  };

  if (shouldUseLocalAi) {
    const localReply = await tryLocalAiReply().catch(() => null);
    if (localReply) return localReply;
    // Local AI diminta tapi belum siap (belum diunduh / tidak didukung):
    // beri tahu sejujurnya, jangan pura-pura menjawab.
    return buildHonestFallback(
      aiMode === 'offline'
        ? 'Kamu memilih mode Offline Local AI, tapi model Local AI belum siap di perangkat ini.'
        : 'Internet sedang terputus dan Local AI belum siap di perangkat ini.',
      'Unduh dulu model Local AI dari panel AI (saat online) supaya bisa dipakai offline, atau aktifkan internet untuk memakai Cloud AI.'
    );
  }

  // Batas waktu balasan: serverless Vercel (cold start) + Gemini butuh
  // waktu lebih lama dari 2,5 detik — timeout segitu membuat Gemini hampir
  // tidak pernah sempat menjawab dan AI selalu jatuh ke fallback. Timeout
  // 15 detik di sini memberi Gemini kesempatan nyata untuk menjawab.
  // Pengguna tetap melihat indikator "Memproses permintaan..." dan jawaban
  // streaming muncul begitu token pertama tiba, jadi tidak terasa diam.
  // Kalau percobaan pertama gagal (timeout / jaringan / 5xx / 429),
  // coba sekali lagi sebelum menyerah.
  const AI_REPLY_TIMEOUT_MS = 15000;
  const AI_MAX_ATTEMPTS = 2;

  async function callChatApi(): Promise<Response> {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= AI_MAX_ATTEMPTS; attempt += 1) {
      const abortController = new AbortController();
      const replyTimeout = setTimeout(() => abortController.abort(), AI_REPLY_TIMEOUT_MS);
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: workingHistory,
            financialContext: buildFinancialContextSnapshot(finance),
            todayIso,
            stream: Boolean(onStreamText),
          }),
          signal: abortController.signal,
        });
        clearTimeout(replyTimeout);
        if (res.ok) return res;
        // 429 / 5xx: coba sekali lagi sebelum menyerah.
        const retryable =
          res.status === 429 || [500, 502, 503, 504].includes(res.status);
        if (!retryable || attempt >= AI_MAX_ATTEMPTS) return res;
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) {
        clearTimeout(replyTimeout);
        lastError = err;
        if (attempt >= AI_MAX_ATTEMPTS) throw err;
      }
      // Jeda singkat sebelum percobaan ulang.
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw lastError ?? new Error('Gagal menghubungi AI.');
  }

  // Pengukuran performa (target TTFT maks 5 detik): catat waktu mulai
  // request dan waktu token pertama tiba, supaya kecepatan AI bisa
  // dievaluasi dari data nyata, bukan perkiraan.
  const requestStartMs = Date.now();
  let firstTokenAtMs: number | null = null;

  let response: Response;
  try {
    response = await callChatApi();
  } catch (err) {
    // Cloud AI tidak bisa dihubungi: kalau Local AI siap, jawab pakai
    // Local AI (dan katakan sejujurnya). Kalau tidak siap, pesan jujur.
    const localFallback = await tryLocalAiFallback(
      'Cloud AI sedang tidak bisa dihubungi, jadi aku jawab pakai Local AI di perangkatmu.'
    );
    if (localFallback) return localFallback;
    if (err instanceof DOMException && err.name === 'AbortError') {
      return buildHonestFallback(
        'Maaf, AI belum sempat menjawab — servernya butuh waktu lebih lama dari biasanya.',
        'Coba tanya lagi ya, biasanya percobaan kedua langsung dijawab.'
      );
    }
    // Gagal jaringan / server tidak merespons sama sekali: jangan lempar
    // error mentah ke pengguna dan jangan pura-pura menjawab.
    return buildHonestFallback(
      'Maaf, koneksi ke AI sedang bermasalah, jadi pertanyaanmu belum bisa dijawab.',
      'Coba tanya lagi sebentar lagi ya.'
    );
  }

  if (!response.ok) {
    let errMessage = `HTTP ${response.status}`;
    let isQuota = response.status === 429;
    // 5xx = layanan AI sedang bermasalah sementara (mis. Gemini 503
    // "high demand"): jangan lempar error mentah ke pengguna.
    const isTransient = [500, 502, 503, 504].includes(response.status);
    try {
      const errJson = (await response.json()) as {
        error?: string;
        code?: string;
        status?: number;
        fallbackAvailable?: boolean;
      };
      if (errJson.error) {
        errMessage = `[HTTP ${errJson.status || response.status}] ${errJson.error}`;
      }
      if (errJson.fallbackAvailable || errJson.status === 429) isQuota = true;
    } catch {
      const textBody = await response.text().catch(() => '');
      if (textBody) errMessage = `[HTTP ${response.status}] ${textBody.slice(0, 240)}`;
    }
    // Kuota/token Gemini habis: beri pesan yang jujur, jangan ganti
    // pertanyaan pengguna dengan ringkasan lokal.
    if (isQuota) {
      const localFallback = await tryLocalAiFallback(
        'Kuota Cloud AI (Gemini) sedang habis, jadi aku jawab pakai Local AI di perangkatmu.'
      );
      if (localFallback) return localFallback;
      return buildHonestFallback(
        'Kuota/token Google AI (Gemini) sedang habis, jadi pertanyaanmu belum bisa dijawab AI.',
        'Coba lagi setelah kuota direset, atau ganti API key di Vercel.'
      );
    }
    if (isTransient) {
      const localFallback = await tryLocalAiFallback(
        'Layanan Cloud AI (Gemini) sedang sibuk, jadi aku jawab pakai Local AI di perangkatmu.'
      );
      if (localFallback) return localFallback;
      return buildHonestFallback(
        'Layanan AI (Gemini) sedang sibuk, jadi pertanyaanmu belum bisa dijawab.',
        'Coba tanya lagi sebentar lagi ya.'
      );
    }
    throw new Error(errMessage);
  }

  let data: {
    type: 'tool_calls' | 'text';
    functionCalls?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
    modelContent?: GeminiContent | null;
    reply?: string;
  } = { type: 'text', reply: '' };

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/x-ndjson') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let streamedText = '';

    const processLine = (line: string) => {
      const cleanLine = line.trim();
      if (!cleanLine) return;
      const evt = JSON.parse(cleanLine) as {
        type: 'delta' | 'tool_calls' | 'done' | 'error';
        text?: string;
        functionCalls?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
        modelContent?: GeminiContent | null;
        reply?: string;
        error?: string;
        status?: number;
      };

      if (evt.type === 'delta' && evt.text) {
        if (firstTokenAtMs === null) {
          firstTokenAtMs = Date.now();
          // TTFT = waktu dari kirim sampai token pertama tampil.
          console.info(
            `[AI perf] TTFT ${firstTokenAtMs - requestStartMs}ms (target maks 5000ms)`
          );
        }
        streamedText += evt.text;
        onStreamText?.(sanitizeAssistantPlainText(streamedText));
      } else if (evt.type === 'tool_calls') {
        data = {
          type: 'tool_calls',
          functionCalls: evt.functionCalls,
          modelContent: evt.modelContent,
          reply: evt.reply,
        };
      } else if (evt.type === 'done') {
        data = {
          type: 'text',
          reply: evt.reply || streamedText,
          modelContent: evt.modelContent,
        };
      } else if (evt.type === 'error') {
        throw new Error(
          evt.status ? `[HTTP ${evt.status}] ${evt.error || 'AI error'}` : evt.error || 'AI error'
        );
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        processLine(buffer);
      }
    } catch (err) {
      // Error di tengah streaming (mis. Gemini 503 saat menjawab):
      // beri pesan jujur, bukan pura-pura menjawab dengan data lokal.
      const msg = err instanceof Error ? err.message : '';
      if (/\[HTTP\s+(500|502|503|504)\]/.test(msg)) {
        return buildHonestFallback(
          'Layanan AI (Gemini) sedang sibuk, jadi pertanyaanmu belum bisa dijawab.',
          'Coba tanya lagi sebentar lagi ya.'
        );
      }
      throw err;
    }
  } else {
    data = (await response.json()) as {
      type: 'tool_calls' | 'text';
      functionCalls?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
      modelContent?: GeminiContent | null;
      reply?: string;
    };
  }

  // 2. Single round-trip tool execution: execute optimistically and render structured Indonesian confirmation immediately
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

    const executedItems: ExecutedToolSummaryItem[] = [];
    const functionResponseParts: GeminiContentPart[] = data.functionCalls.map((fc) => {
      const args = fc.args || {};
      const result = executeFinanceToolCall(fc.name, args, finance, working);
      if (result.badge) {
        actionBadges.push(result.badge);
      }
      executedItems.push({ name: fc.name, args, result });
      return {
        functionResponse: {
          ...(fc.id ? { id: fc.id } : {}),
          name: fc.name,
          response: result.response,
        },
      };
    });

    const replyText = formatExecutedToolSummary(executedItems, data.reply);
    workingHistory.push(
      { role: 'user', parts: functionResponseParts },
      { role: 'model', parts: [{ text: replyText }] }
    );

    return {
      reply: replyText,
      actions: actionBadges,
      mode: 'gemini',
      updatedHistory: workingHistory,
    };
  }

  const replyText =
    sanitizeAssistantPlainText(data.reply || '') ||
    'Aku siap bantu kelola dan cek keuanganmu.';

  // Total waktu respons (dari kirim sampai jawaban lengkap diterima).
  console.info(
    `[AI perf] total ${Date.now() - requestStartMs}ms (TTFT ${firstTokenAtMs === null ? 'n/a' : `${firstTokenAtMs - requestStartMs}ms`})`
  );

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
