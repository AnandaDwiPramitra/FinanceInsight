import {
  Account,
  AccountType,
  ExpenseNature,
  SavingsGoal,
  Transaction,
  TransactionType,
} from '../types/finance';
import { displayAccountName, formatMoney } from '../utils/formatMoney';
import { detectAccountTypeFromName, formatAccountBrandName } from '../context/FinanceContext';
import { formatCategoryLabel } from './importService';

export interface ScannedReceiptData {
  description: string;
  amount: number;
  date: string;
  type: 'Pemasukan' | 'Kebutuhan' | 'Keinginan' | 'Tabungan' | 'Transfer';
  category: string;
  items?: string[];
  account: string;
  method: string;
  confidence?: 'high' | 'medium' | 'low';
  notes?: string;
  source: 'gemini' | 'ocr' | 'fallback';
  rawOcrText?: string;
}

export interface ReceiptSaveFinanceHandle {
  accounts: Account[];
  savingsGoals: SavingsGoal[];
  expenseCategories: string[];
  incomeCategories: string[];
  addTransaction: (tx: Omit<Transaction, 'id'>) => Transaction;
  addAccount: (acc: Omit<Account, 'id'>) => Account;
  addCategory?: (name: string, tipe?: TransactionType) => void;
  linkTransactionToGoal: (goalId: string, txId: number) => void;
}

const VALID_METHODS = ['Tunai', 'QRIS', 'Transfer', 'E-Wallet', 'Debit'] as const;

/** Nama-nama yang hanya metode bayar — tidak boleh jadi sumber dana/akun. */
export const METHOD_ONLY_ACCOUNT_NAMES = ['qris'];

/** Kalau nama akun ternyata nama metode bayar, kembalikan ke Cash (Tunai). */
export function normalizeScannedAccountName(raw: string): string {
  const name = (raw || '').trim() || 'Cash';
  return METHOD_ONLY_ACCOUNT_NAMES.includes(name.toLowerCase()) ? 'Cash' : name;
}

/**
 * Hapus akhiran " - Kategori" dari keterangan hasil scan (mis.
 * "Kopi Kenangan - Makanan dan Minuman" -> "Kopi Kenangan"), karena
 * kategori sudah ada kolomnya sendiri.
 */
export function stripCategorySuffixFromDescription(
  description: string,
  category: string
): string {
  const d = (description || '').trim();
  const cat = (category || '').trim();
  if (!d || !cat) return d;
  const suffix = ` - ${cat}`.toLowerCase();
  return d.toLowerCase().endsWith(suffix)
    ? d.slice(0, d.length - suffix.length).trim()
    : d;
}

const MIN_RECEIPT_YEAR = 2020;
const MAX_RECEIPT_YEAR = 2030;

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidReceiptDate(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < MIN_RECEIPT_YEAR ||
    year > MAX_RECEIPT_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

export function sanitizeIsoDate(rawDate: unknown, fallbackIso: string): string {
  if (typeof rawDate !== 'string') return fallbackIso;
  const trimmed = rawDate.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return fallbackIso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return isValidReceiptDate(year, month, day) ? trimmed : fallbackIso;
}

export async function prepareReceiptImage(file: File): Promise<{
  apiBase64: string;
  apiMimeType: string;
  apiDataUrl: string;
  storageDataUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const originalDataUrl = String(reader.result || '');
      if (!originalDataUrl.startsWith('data:image/')) {
        reject(new Error('File yang dipilih bukan gambar valid.'));
        return;
      }

      const img = new Image();
      img.onerror = () => {
        const [, headerAndBody] = originalDataUrl.split('base64,');
        resolve({
          apiBase64: headerAndBody || '',
          apiMimeType: file.type || 'image/jpeg',
          apiDataUrl: originalDataUrl,
          storageDataUrl: originalDataUrl,
        });
      };

      img.onload = () => {
        const renderResized = (maxDimension: number, quality: number): string => {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            const ratio = Math.min(maxDimension / width, maxDimension / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return originalDataUrl;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          return canvas.toDataURL('image/jpeg', quality);
        };

        // High-detail image for Vision / Tesseract OCR (max 1400px)
        const apiDataUrl = renderResized(1400, 0.86);

        // Compressed attachment for Transaction.receiptImage (maxWidth: 640px, JPEG quality: 0.65)
        let storageWidth = img.width;
        let storageHeight = img.height;
        if (storageWidth > 640) {
          const ratio = 640 / storageWidth;
          storageWidth = 640;
          storageHeight = Math.max(1, Math.round(storageHeight * ratio));
        }
        const storageCanvas = document.createElement('canvas');
        storageCanvas.width = storageWidth;
        storageCanvas.height = storageHeight;
        const sCtx = storageCanvas.getContext('2d');
        let storageDataUrl = apiDataUrl;
        if (sCtx) {
          sCtx.fillStyle = '#FFFFFF';
          sCtx.fillRect(0, 0, storageWidth, storageHeight);
          sCtx.drawImage(img, 0, 0, storageWidth, storageHeight);
          storageDataUrl = storageCanvas.toDataURL('image/jpeg', 0.65);
        }

        const apiBase64 = apiDataUrl.split('base64,')[1] || '';
        resolve({
          apiBase64,
          apiMimeType: 'image/jpeg',
          apiDataUrl,
          storageDataUrl,
        });
      };

      img.src = originalDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function parseReceiptNumberToken(token: string): number {
  let clean = token.trim();
  if (!clean) return 0;
  // Reject parenthesized or negative discount/voucher values like (7,500) or -7.500
  if (/^\(.*\)$/.test(clean) || /^-/.test(clean)) return 0;
  clean = clean.replace(/rp\.?/gi, '').replace(/,-$/, '').trim();
  // Strip decimal suffix like .00 or ,00 (never strip Indonesian thousand .000)
  if (/[.,]\d{2}$/.test(clean) && clean.length >= 4) {
    if (/[.,]00$/.test(clean) && !/\d[.,]000$/.test(clean)) {
      clean = clean.slice(0, -3);
    }
  }
  const digits = clean.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const val = Number(digits);
  if (!Number.isFinite(val)) return 0;
  return Math.round(val);
}

function stripDiscountAndTaxTokens(line: string): string {
  return (
    line
      // Remove parenthesized discount/voucher values such as "(7,500)" or "( 7.500 )"
      .replace(/\(\s*[-+]?\s*(?:rp\.?\s*)?\d[\d.,\s]*\)/gi, ' ')
      // Remove explicit negative discount amounts such as "-7,500" or "- 7.500"
      .replace(/(?:^|\s)-\s*(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function extractMoneyCandidatesFromLine(line: string): number[] {
  const sanitized = stripDiscountAndTaxTokens(line);
  if (!sanitized) return [];
  const matches =
    sanitized.match(
      /(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|(?:rp\.?\s*)\d{3,9}|\b\d{4,8}\b/gi
    ) || [];
  const nums: number[] = [];
  for (const m of matches) {
    if (/^\d{4}$/.test(m.trim())) {
      const y = Number(m.trim());
      if (y >= 1990 && y <= 2099) continue;
    }
    const parsed = parseReceiptNumberToken(m);
    if (parsed >= 100 && parsed <= 100_000_000) {
      nums.push(parsed);
    }
  }
  return nums;
}

function extractReceiptDateFromText(text: string, fallbackIso: string): string {
  const lines = text.split(/\r?\n/);

  const monthLookup: Record<string, number> = {
    jan: 1, januari: 1, january: 1,
    feb: 2, februari: 2, february: 2,
    mar: 3, maret: 3, march: 3,
    apr: 4, april: 4,
    mei: 5, may: 5,
    jun: 6, juni: 6, june: 6,
    jul: 7, juli: 7, july: 7,
    agu: 8, agustus: 8, aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    okt: 10, oktober: 10, oct: 10, october: 10,
    nov: 11, november: 11, nop: 11,
    des: 12, desember: 12, dec: 12, december: 12,
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // Skip lines that are purely terminal/ref/npwp/phone/code identifiers
    if (/^\s*(?:npwp|telp|hp|wa|fax|trace|appr|batch|mid|tid)\b/i.test(line)) {
      continue;
    }

    // 1. YYYY-MM-DD / YYYY/MM/DD
    const isoRegex = /\b(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/g;
    let m: RegExpExecArray | null;
    while ((m = isoRegex.exec(line)) !== null) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const day = Number(m[3]);
      if (isValidReceiptDate(year, month, day)) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }

    // 2. DD.MM.YY / DD/MM/YYYY / DD-MM-YY (guard against terminal codes like 123/45/67)
    const dmyRegex =
      /(?:^|[^\d/.-])(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](20\d{2}|\d{2})(?=[\s\-:,T/]|$)/g;
    while ((m = dmyRegex.exec(line)) !== null) {
      const prefixSlice = line.slice(Math.max(0, m.index - 12), m.index);
      if (/\b(?:kasir|id|no|ref|trace|batch|pos|tr|inv)[:.#\s-]*$/i.test(prefixSlice)) {
        continue;
      }
      const day = Number(m[1]);
      const month = Number(m[2]);
      const rawYear = m[3];
      const year = rawYear.length === 2 ? Number(`20${rawYear}`) : Number(rawYear);
      if (isValidReceiptDate(year, month, day)) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }

    // 3. Indonesian / English named month: "29 Nov 2026" / "29 November 26"
    const namedRegex =
      /\b(0?[1-9]|[12]\d|3[01])\s+(jan(?:uari|uary)?|feb(?:ruari|ruary)?|mar(?:et|ch)?|apr(?:il)?|mei|may|jun(?:i|e)?|jul(?:i|y)?|agu(?:stus)?|aug(?:ust)?|sep(?:t|tember)?|okt(?:ober)?|oct(?:ober)?|nov(?:ember)?|nop|des(?:ember)?|dec(?:ember)?)\s+(20\d{2}|\d{2})\b/gi;
    while ((m = namedRegex.exec(line)) !== null) {
      const day = Number(m[1]);
      const month = monthLookup[m[2].toLowerCase()] || 0;
      const rawYear = m[3];
      const year = rawYear.length === 2 ? Number(`20${rawYear}`) : Number(rawYear);
      if (isValidReceiptDate(year, month, day)) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
  }

  return fallbackIso;
}

const KNOWN_MERCHANTS: Array<{
  pattern: RegExp;
  label: string;
  defaultSubLabel?: string;
  defaultCategory?: string;
  defaultType?: ScannedReceiptData['type'];
}> = [
  { pattern: /indomaret\s*fresh/i, label: 'Indomaret Fresh' },
  { pattern: /point\s*coffee/i, label: 'Point Coffee', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /indomaret|indomarco/i, label: 'Indomaret' },
  { pattern: /alfamart|sumber\s*alfaria/i, label: 'Alfamart' },
  { pattern: /alfamidi/i, label: 'Alfamidi' },
  { pattern: /lawson/i, label: 'Lawson', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman' },
  { pattern: /family\s*mart/i, label: 'FamilyMart', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman' },
  { pattern: /kimia\s*farma|apotek\s*k-?24|century|apotek/i, label: 'Apotek', defaultSubLabel: 'Obat & Kesehatan', defaultCategory: 'Kesehatan', defaultType: 'Kebutuhan' },
  { pattern: /kopi\s*kenangan/i, label: 'Kopi Kenangan', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /janji\s*jiwa/i, label: 'Janji Jiwa', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /fore\s*coffee/i, label: 'Fore Coffee', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /starbucks/i, label: 'Starbucks', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /mixue/i, label: 'Mixue', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /chatime/i, label: 'Chatime', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /mcdonald|\bmcd\b/i, label: "McDonald's", defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /\bkfc\b/i, label: 'KFC', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman', defaultType: 'Keinginan' },
  { pattern: /solaria/i, label: 'Solaria', defaultSubLabel: 'Makanan & Minuman', defaultCategory: 'Makanan dan Minuman' },
  { pattern: /sociolla/i, label: 'Sociolla', defaultSubLabel: 'Skincare', defaultCategory: 'Skincare', defaultType: 'Keinginan' },
  { pattern: /guardian/i, label: 'Guardian', defaultSubLabel: 'Skincare', defaultCategory: 'Skincare' },
  { pattern: /watsons/i, label: 'Watsons', defaultSubLabel: 'Skincare', defaultCategory: 'Skincare' },
  { pattern: /pertamina|spbu|shell\b/i, label: 'SPBU Pertamina', defaultSubLabel: 'Transportasi', defaultCategory: 'Transportasi', defaultType: 'Kebutuhan' },
  { pattern: /gojek|goride|gocar|grab/i, label: 'Gojek / Grab', defaultSubLabel: 'Transportasi', defaultCategory: 'Transportasi', defaultType: 'Kebutuhan' },
  { pattern: /telkomsel|indihome|biznet|xl\s*axiata|by\.u/i, label: 'Tagihan Internet', defaultSubLabel: 'Tagihan & Internet', defaultCategory: 'Internet', defaultType: 'Kebutuhan' },
];

function extractReceiptLineItems(
  normalizedLines: string[],
  merchantName: string
): string[] {
  const items: string[] = [];
  const headerSkipRegex =
    /\b(?:pt\.|cv\.|npwp|jl\.|jalan|telp|fax|kec\.|kel\.|kab\.|kota|kasir|bon|struk|tanggal|tgl|waktu|jam|selamat\s*datang|terima\s*kasih|layanan\s*konsumen|sms|email|website|www\.|member|poin|point|kode|ref|trace|appr|batch|merchant|mid|tid|terminal)\b/i;
  const summaryStopOrSkipRegex =
    /\b(?:harga\s*jual|sub\s*total|subtotal|grand\s*t[o0]tal|t[o0]tal\s*bayar|t[o0]tal\s*belanja|t[o0]tal|jumlah\s*bayar|tunai|cash|qris|kembali|kembalian|change|ppn|dpp|pajak|diskon|hemat|voucher|potongan|promo|cashback|admin|biaya\s*layanan)\b/i;

  for (let i = 0; i < normalizedLines.length; i += 1) {
    const line = normalizedLines[i];
    if (headerSkipRegex.test(line)) continue;
    if (summaryStopOrSkipRegex.test(line)) {
      // Stop collecting items once we reach summary/total section
      if (
        /\b(?:harga\s*jual|sub\s*total|subtotal|grand\s*t[o0]tal|t[o0]tal)\b/i.test(line)
      ) {
        break;
      }
      continue;
    }
    if (merchantName && line.toLowerCase() === merchantName.toLowerCase()) continue;
    // Skip pure parenthesized discount lines like "(7,500)"
    if (/^\(.*\)$/.test(line.trim())) continue;

    const cleanForMoney = stripDiscountAndTaxTokens(line);
    const hasPriceAtEnd = /\d{1,3}(?:[.,]\d{3})+/.test(cleanForMoney);

    if (hasPriceAtEnd && /[a-zA-Z]{2,}/.test(cleanForMoney)) {
      // Example: "PARACETAMOL 500MG   2   15,000   30,000" or "P/C BISCOFF MLKCHESE  1  27,000"
      const priceTokens =
        cleanForMoney.match(/(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?/gi) || [];
      const lineTotalToken = priceTokens[priceTokens.length - 1];
      const lineTotal = lineTotalToken ? parseReceiptNumberToken(lineTotalToken) : 0;

      // Remove price numbers at the end to isolate item name and optional qty
      let namePart = cleanForMoney;
      const firstPriceIdx = cleanForMoney.search(/(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+/i);
      if (firstPriceIdx > 0) {
        namePart = cleanForMoney.slice(0, firstPriceIdx).trim();
      }

      // Check trailing qty before first price (e.g. "PARACETAMOL 500mg 2" or "2x")
      let qty = 1;
      const trailingQty = namePart.match(/\s+(\d{1,2})\s*[xX*]?\s*$/);
      if (trailingQty) {
        const qVal = Number(trailingQty[1]);
        if (qVal >= 1 && qVal <= 50) {
          qty = qVal;
          namePart = namePart.slice(0, trailingQty.index).trim();
        }
      }
      const leadingQty = namePart.match(/^(\d{1,2})\s*[xX*]\s+/);
      if (leadingQty) {
        const qVal = Number(leadingQty[1]);
        if (qVal >= 1 && qVal <= 50) {
          qty = qVal;
          namePart = namePart.slice(leadingQty[0].length).trim();
        }
      }

      const cleanName = namePart.replace(/^[\d#*\-.\s]+/, '').trim().slice(0, 48);
      if (cleanName.length >= 2 && /[a-zA-Z]{2,}/.test(cleanName) && lineTotal > 0) {
        items.push(`${cleanName} (${qty}x ${formatMoney(lineTotal)})`);
      }
    } else if (
      i + 1 < normalizedLines.length &&
      /[a-zA-Z]{3,}/.test(line) &&
      !/^\d+$/.test(line) &&
      !summaryStopOrSkipRegex.test(normalizedLines[i + 1])
    ) {
      // Handle 2-line receipt layout:
      // Line 1: "PARACETAMOL 500MG"
      // Line 2: "2 x 15,000        30,000"
      const nextLine = stripDiscountAndTaxTokens(normalizedLines[i + 1]);
      const qtyPriceMatch = nextLine.match(
        /^\s*(\d{1,2})\s*[xX*@]\s*(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})*.*?(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+)\s*$/i
      );
      if (qtyPriceMatch) {
        const qty = Number(qtyPriceMatch[1]) || 1;
        const lineTotal = parseReceiptNumberToken(qtyPriceMatch[2]);
        const cleanName = line.replace(/^[\d#*\-.\s]+/, '').trim().slice(0, 48);
        if (cleanName.length >= 2 && lineTotal > 0) {
          items.push(`${cleanName} (${qty}x ${formatMoney(lineTotal)})`);
          i += 1;
        }
      }
    }

    if (items.length >= 30) break;
  }

  return items;
}

function classifyReceiptCategoryAndDescription(params: {
  combinedText: string;
  merchantName: string;
  matchedMerchantMeta?: (typeof KNOWN_MERCHANTS)[number];
  items: string[];
}): {
  type: ScannedReceiptData['type'];
  category: string;
  subLabel: string;
} {
  const { combinedText, matchedMerchantMeta, items } = params;
  const searchSpace = `${combinedText}\n${items.join(' ')}`.toLowerCase();

  if (
    /\b(pemasukan|gaji|transfer\s*masuk|dana\s*masuk|berhasil\s*diterima|terima\s*uang|bonus|honor)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Pemasukan', category: 'Pemasukan', subLabel: 'Pemasukan' };
  }

  if (
    /\b(tabung|nabung|setor\s*tabungan|deposito|reksadana|celengan|bunga\s*tabungan)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Tabungan', category: 'Tabungan', subLabel: 'Setor Tabungan' };
  }

  if (/\b(pindah\s*dana|transfer\s*antar\s*akun)\b/i.test(searchSpace)) {
    return { type: 'Transfer', category: 'Transfer', subLabel: 'Transfer Antar Akun' };
  }

  // Medicine / Health items check BEFORE generic minimarket fallback
  if (
    /\b(paracetamol|vitamin|obat|panadol|bodrex|promag|antimo|betadine|tolak\s*angin|sanmol|enervon|imboost|apotek|kimia\s*farma|k-?24|kesehatan|plester|hansaplast|masker|alkohol)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Kebutuhan', category: 'Kesehatan', subLabel: 'Obat & Kesehatan' };
  }

  // Skincare / Cosmetics
  if (
    /\b(skincare|sunscreen|serum|moisturizer|toner|facial\s*wash|micellar|cosmetic|kosmetik|sociolla|guardian|watsons|lip\s*balm|sheet\s*mask)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Keinginan', category: 'Skincare', subLabel: 'Skincare' };
  }

  // Cafe / Snacks / Drinks (Keinginan)
  if (
    /\b(kopi|coffee|cafe|kafe|biscoff|milk\s*cheese|latte|matcha|boba|tea|teh|cake|es\s*krim|gelato|snack|coklat|silverqueen|chitato|point\s*coffee|kopi\s*kenangan|starbucks|mixue|chatime|janji\s*jiwa|fore)\b/i.test(
      searchSpace
    )
  ) {
    return {
      type: 'Keinginan',
      category: 'Makanan dan Minuman',
      subLabel: 'Makanan & Minuman',
    };
  }

  // Hiburan
  if (/\b(bioskop|cgv|xxi|tiket|game|hiburan|nonton)\b/i.test(searchSpace)) {
    return { type: 'Keinginan', category: 'Hiburan', subLabel: 'Hiburan' };
  }

  // Meals & groceries food/drinks
  if (
    /\b(nasi|ayam|bakso|mie|soto|warteg|makan|restoran|warung|food|minum|indomie|susu|roti|air\s*mineral|aqua|le\s*minerale|pocari)\b/i.test(
      searchSpace
    )
  ) {
    return {
      type: 'Kebutuhan',
      category: 'Makanan dan Minuman',
      subLabel: 'Makanan & Minuman',
    };
  }

  // Transport
  if (
    /\b(bensin|pertalite|pertamax|solar|spbu|pertamina|parkir|tol|gojek|grab|kereta|bus|transport)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Kebutuhan', category: 'Transportasi', subLabel: 'Transportasi' };
  }

  // Internet / Bills
  if (
    /\b(internet|kuota|pulsa|wifi|paket\s*data|listrik|pln|token|pdam|telkomsel|indihome|biznet)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Kebutuhan', category: 'Internet', subLabel: 'Tagihan & Internet' };
  }

  // Minimarket / Daily groceries
  if (
    /\b(indomaret|alfamart|alfamidi|supermarket|minimarket|sabun|detergen|tisu|sampo|pasta\s*gigi|beras|minyak|sembako|belanja)\b/i.test(
      searchSpace
    )
  ) {
    return { type: 'Kebutuhan', category: 'Belanja', subLabel: 'Belanja Harian' };
  }

  if (matchedMerchantMeta?.defaultCategory) {
    return {
      type: matchedMerchantMeta.defaultType || 'Kebutuhan',
      category: matchedMerchantMeta.defaultCategory,
      subLabel: matchedMerchantMeta.defaultSubLabel || matchedMerchantMeta.defaultCategory,
    };
  }

  return { type: 'Kebutuhan', category: 'Belanja', subLabel: 'Belanja Harian' };
}

export function normalizeStandardReceiptCategory(rawCategory: string, type: ScannedReceiptData['type']): string {
  const lower = rawCategory.trim().toLowerCase();
  if (type === 'Tabungan' || lower === 'tabungan') return 'Tabungan';
  if (type === 'Pemasukan' || lower === 'pemasukan') return 'Pemasukan';
  if (type === 'Transfer' || lower === 'transfer') return 'Transfer';
  if (/kesehatan|obat|apotek|medis/.test(lower)) return 'Kesehatan';
  if (/makanan|minuman|kuliner|kopi|jajan/.test(lower)) return 'Makanan dan Minuman';
  if (/skincare|kosmetik|kecantikan/.test(lower)) return 'Skincare';
  if (/transport|bensin|parkir|ojek/.test(lower)) return 'Transportasi';
  if (/internet|kuota|pulsa|tagihan|listrik|wifi/.test(lower)) return 'Internet';
  if (/hiburan|game|bioskop/.test(lower)) return 'Hiburan';
  if (/belanja|kebutuhan\s*harian|minimarket|sembako|retail/.test(lower)) return 'Belanja';
  return rawCategory.trim() ? formatCategoryLabel(rawCategory) : 'Belanja';
}

export function parseIndonesianReceiptText(
  ocrText: string,
  options: { todayIso: string; caption?: string; fileName?: string }
): ScannedReceiptData {
  const { todayIso, caption, fileName = '' } = options;
  const cleanCaption = (caption || '').trim();
  const normalizedLines = ocrText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);

  const combinedText = `${ocrText}\n${cleanCaption}`;
  const lowerAll = combinedText.toLowerCase();

  // 1. Grand Total Priority (scan bottom-to-top, ignore discounts/TUNAI/KEMBALI/PPN/DPP)
  let amount = 0;

  const findLabeledTotalBottomUp = (
    labelRegex: RegExp,
    excludeRegex?: RegExp
  ): number => {
    for (let i = normalizedLines.length - 1; i >= 0; i -= 1) {
      const line = normalizedLines[i];
      if (!labelRegex.test(line)) continue;
      if (excludeRegex && excludeRegex.test(line)) continue;

      const candidates = extractMoneyCandidatesFromLine(line);
      if (candidates.length > 0) {
        return candidates[candidates.length - 1];
      }

      // Check immediate next line if total value wrapped
      if (i + 1 < normalizedLines.length) {
        const nextLine = normalizedLines[i + 1];
        if (!excludeRegex || !excludeRegex.test(nextLine)) {
          const nextCandidates = extractMoneyCandidatesFromLine(nextLine);
          if (nextCandidates.length > 0) return nextCandidates[0];
        }
      }
    }
    return 0;
  };

  const hardExclude =
    /\b(?:sub\s*t[o0]tal|subtotal|item|qty|diskon|hemat|voucher|potongan|promo|cashback|ppn|dpp|pajak|kembali|kembalian|change|tunai|cash)\b/i;

  amount =
    findLabeledTotalBottomUp(
      /\b(?:grand\s*t[o0]tal|t[o0]tal\s*bayar|t[o0]tal\s*belanja|jumlah\s*bayar|t[o0]tal\s*tagihan)\b/i,
      /\b(?:sub\s*t[o0]tal|subtotal|diskon|hemat|voucher|potongan|ppn|dpp|pajak|kembali|kembalian|change|tunai|cash)\b/i
    ) ||
    findLabeledTotalBottomUp(/\b(?:t[o0]tal)\b/i, hardExclude) ||
    findLabeledTotalBottomUp(
      /\b(?:harga\s*jual)\b/i,
      /\b(?:diskon|hemat|voucher|potongan|ppn|dpp|pajak|kembali|kembalian|change|tunai|cash)\b/i
    ) ||
    findLabeledTotalBottomUp(/\b(?:jumlah|nominal|tagihan)\b/i, hardExclude) ||
    findLabeledTotalBottomUp(
      /\b(?:sub\s*t[o0]tal|subtotal)\b/i,
      /\b(?:diskon|hemat|voucher|potongan|ppn|dpp|pajak|kembali|kembalian|change|tunai|cash)\b/i
    );

  // Digital payment tender line only if NO explicit TOTAL/HARGA JUAL existed (never match TUNAI/KEMBALI/PPN/DPP)
  if (amount <= 0) {
    amount = findLabeledTotalBottomUp(
      /\b(?:qris|shopeepay|gopay|ovo|dana|debit|edc|non\s*tunai|transfer)\b/i,
      /\b(?:kembali|kembalian|change|tunai|cash|ppn|dpp|pajak|diskon|hemat|voucher|potongan)\b/i
    );
  }

  // Last OCR numeric fallback: largest formatted Indonesian currency token on non-excluded lines
  if (amount <= 0) {
    const formattedTotals: number[] = [];
    for (const line of normalizedLines) {
      if (
        /\b(?:kembali|kembalian|change|tunai|cash|diskon|hemat|voucher|potongan|ppn|dpp|pajak|npwp|telp|hp|wa|fax|struk|bon|kasir|no\.|id)\b/i.test(
          line
        )
      ) {
        continue;
      }
      const sanitized = stripDiscountAndTaxTokens(line);
      const formattedMatches = sanitized.match(/(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+/gi) || [];
      for (const fm of formattedMatches) {
        const val = parseReceiptNumberToken(fm);
        if (val >= 500 && val <= 50_000_000) {
          formattedTotals.push(val);
        }
      }
    }
    if (formattedTotals.length > 0) {
      amount = Math.max(...formattedTotals);
    }
  }

  if (amount <= 0 && cleanCaption) {
    const capMatch = cleanCaption.match(/(\d+(?:[.,]\d+)?)\s*(juta|jt|ribu|rb|k)\b/i);
    if (capMatch) {
      const n = parseFloat(capMatch[1].replace(/\./g, '').replace(',', '.'));
      if (Number.isFinite(n)) {
        const u = capMatch[2].toLowerCase();
        amount = Math.round(u === 'juta' || u === 'jt' ? n * 1_000_000 : n * 1_000);
      }
    }
  }

  // 2. Detect Merchant Name
  let merchantName = '';
  let matchedMerchantMeta: (typeof KNOWN_MERCHANTS)[number] | undefined;
  for (const m of KNOWN_MERCHANTS) {
    if (m.pattern.test(combinedText)) {
      merchantName = m.label;
      matchedMerchantMeta = m;
      break;
    }
  }

  if (!merchantName) {
    for (const line of normalizedLines.slice(0, 6)) {
      if (
        line.length >= 3 &&
        /[a-zA-Z]{3,}/.test(line) &&
        !/\b(?:npwp|jl\.|jalan|telp|fax|kec\.|kel\.|kab\.|kota|struk|bon|terima\s*kasih|selamat|pt\.|cv\.)\b/i.test(
          line
        ) &&
        !/^\d+[./-]\d+/.test(line)
      ) {
        merchantName = line.replace(/[^a-zA-Z0-9\s&'/-]/g, '').trim().slice(0, 36);
        break;
      }
    }
  }

  // 3. Extract detailed line items for receiptItems
  const items = extractReceiptLineItems(normalizedLines, merchantName);

  // 4. Clean 3-Layer Naming & Standard Category
  const classification = classifyReceiptCategoryAndDescription({
    combinedText,
    merchantName,
    matchedMerchantMeta,
    items,
  });

  // Keterangan = nama tempat/merchant saja. Kategori sudah ada kolomnya
  // sendiri, jadi jangan ditempel lagi di keterangan (duplikasi).
  let description = cleanCaption;
  if (!description || /^(catat|scan|tolong\s*catat)$/i.test(description)) {
    if (merchantName) {
      description = merchantName;
    } else if (fileName) {
      const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const validBase =
        base && !/^(img|dsc|screenshot|photo|wa|image|scan)/i.test(base) ? base : '';
      description = validBase || 'Belanja';
    } else {
      description = 'Belanja';
    }
  }

  // 5. Valid Date Extraction (rejects years outside 2020-2030)
  const date = extractReceiptDateFromText(combinedText, todayIso);

  // 6. Account & Method inference
  let account = 'Cash';
  let method = 'Tunai';

  if (/\b(shopeepay|spay)\b/i.test(lowerAll)) {
    account = 'ShopeePay';
    method = 'E-Wallet';
  } else if (/\bgopay\b/i.test(lowerAll)) {
    account = 'GoPay';
    method = 'E-Wallet';
  } else if (/\bovo\b/i.test(lowerAll)) {
    account = 'OVO';
    method = 'E-Wallet';
  } else if (
    /\bdana\b/i.test(lowerAll) &&
    !/\bdana\s*(?:darurat|masuk|keluar|anda)\b/i.test(lowerAll)
  ) {
    account = 'DANA';
    method = 'E-Wallet';
  } else if (/\bqris\b/i.test(lowerAll)) {
    // QRIS itu metode bayar, bukan sumber dana — akun tetap default
    // (Cash). Sumber dana sebenarnya tidak bisa ditebak dari struk.
    method = 'QRIS';
  } else if (/\bseabank\b/i.test(lowerAll)) {
    account = 'SeaBank';
    method = 'Transfer';
  } else if (/\bbca\b/i.test(lowerAll)) {
    account = 'BCA';
    method = /\bdebit|edc\b/i.test(lowerAll) ? 'Debit' : 'Transfer';
  } else if (/\bbri\b/i.test(lowerAll)) {
    account = 'BRI';
    method = /\bdebit|edc\b/i.test(lowerAll) ? 'Debit' : 'Transfer';
  } else if (/\bmandiri\b/i.test(lowerAll)) {
    account = 'Mandiri';
    method = /\bdebit|edc\b/i.test(lowerAll) ? 'Debit' : 'Transfer';
  } else if (/\bbni\b/i.test(lowerAll)) {
    account = 'BNI';
    method = /\bdebit|edc\b/i.test(lowerAll) ? 'Debit' : 'Transfer';
  } else if (/\b(tunai|cash)\b/i.test(lowerAll)) {
    account = 'Cash';
    method = 'Tunai';
  } else if (/\b(transfer|tf\b|berhasil\s*ditransfer)\b/i.test(lowerAll)) {
    account = 'Bank';
    method = 'Transfer';
  }

  return {
    description,
    amount,
    date,
    type: classification.type,
    category: classification.category,
    items,
    account,
    method,
    confidence: amount > 0 && normalizedLines.length > 0 ? 'medium' : 'low',
    notes:
      amount > 0
        ? `Struk terbaca lewat OCR browser (${description} · ${formatMoney(amount)}). Periksa detail sebelum menyimpan.`
        : 'Teks struk dibaca sebagian via OCR browser — silakan lengkapi nominal total sebelum menyimpan.',
    source: normalizedLines.length > 0 ? 'ocr' : 'fallback',
    rawOcrText: ocrText.slice(0, 1500),
  };
}

async function runBrowserTesseractOcr(params: {
  imageUrl: string;
  todayIso: string;
  caption?: string;
  fileName?: string;
}): Promise<ScannedReceiptData> {
  const { imageUrl, todayIso, caption, fileName } = params;
  const { createWorker } = await import('tesseract.js');

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    try {
      worker = await createWorker('eng+ind');
    } catch {
      worker = await createWorker('eng');
    }
    const result = await worker.recognize(imageUrl);
    const ocrText = result?.data?.text || '';
    return parseIndonesianReceiptText(ocrText, {
      todayIso,
      caption,
      fileName,
    });
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // ignore worker termination errors
      }
    }
  }
}

export function sumReceiptItemPrices(items: string[]): number {
  // Jumlahkan harga item dari format "(Rp26.000)" / "(2x · Rp30.000)".
  // Dipakai sebagai fallback nominal saat total struk 0 (mis. voucher
  // menanggung seluruhnya) tapi harga tiap item masih terbaca.
  let total = 0;
  for (const item of items || []) {
    const matches = String(item).match(/Rp\s*([\d.,]+)/gi);
    if (!matches || matches.length === 0) continue;
    const last = matches[matches.length - 1];
    const digits = last.replace(/[^\d]/g, '');
    if (!digits) continue;
    const val = Number(digits);
    if (Number.isFinite(val) && val > 0 && val <= 100_000_000) {
      total += Math.round(val);
    }
  }
  return total;
}

export async function scanReceiptImage(params: {
  file: File;
  caption?: string;
  financialContext?: unknown;
}): Promise<{ receipt: ScannedReceiptData; dataUrl: string }> {
  const { file, caption, financialContext } = params;
  const todayIso = getTodayIso();
  const prepared = await prepareReceiptImage(file);

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'scan_receipt',
        imageData: {
          base64: prepared.apiBase64,
          mimeType: prepared.apiMimeType,
        },
        caption: caption?.trim() || undefined,
        todayIso,
        financialContext,
      }),
    });

    if (response.ok) {
      const data = (await response.json()) as {
        type?: string;
        receipt?: ScannedReceiptData;
      };
      if (data.type === 'receipt_scan' && data.receipt) {
        const cleanType = data.receipt.type;
        const cleanItems = Array.isArray(data.receipt.items)
          ? data.receipt.items.map((x) => String(x).trim()).filter(Boolean)
          : [];
        return {
          receipt: {
            ...data.receipt,
            description: stripCategorySuffixFromDescription(
              data.receipt.description || '',
              data.receipt.category || ''
            ),
            date: sanitizeIsoDate(data.receipt.date, todayIso),
            category: normalizeStandardReceiptCategory(data.receipt.category || '', cleanType),
            items: cleanItems,
            source: 'gemini',
          },
          dataUrl: prepared.storageDataUrl,
        };
      }
    }
  } catch {
    // Server offline or unreachable — fall through to client-side Tesseract OCR
  }

  try {
    const ocrReceipt = await runBrowserTesseractOcr({
      imageUrl: prepared.apiDataUrl,
      todayIso,
      caption,
      fileName: file.name,
    });
    return {
      receipt: ocrReceipt,
      dataUrl: prepared.storageDataUrl,
    };
  } catch {
    const fallback = parseIndonesianReceiptText('', {
      todayIso,
      caption,
      fileName: file.name,
    });
    return {
      receipt: fallback,
      dataUrl: prepared.storageDataUrl,
    };
  }
}

export function saveScannedReceiptTransaction(
  receipt: ScannedReceiptData,
  finance: ReceiptSaveFinanceHandle,
  receiptImage?: string
): { ok: boolean; transaction?: Transaction; badge?: string; error?: string } {
  // Kalau total struk 0 (mis. voucher menanggung seluruhnya) tapi harga
  // item terbaca, pakai jumlah harga item sebagai nominal.
  const itemPriceTotal = sumReceiptItemPrices(receipt.items || []);
  const effectiveAmount = Math.max(
    0,
    Math.round(Number(receipt.amount) || 0) > 0
      ? Math.round(Number(receipt.amount) || 0)
      : itemPriceTotal
  );
  const amount = effectiveAmount;
  if (amount <= 0) {
    return { ok: false, error: 'Nominal transaksi harus lebih dari Rp0.' };
  }

  const rawAccName = normalizeScannedAccountName(
    formatAccountBrandName(receipt.account || 'Cash') || 'Cash'
  );
  const lowerAcc = rawAccName.toLowerCase().trim();
  let account = finance.accounts.find(
    (a) =>
      a.name.toLowerCase().trim() === lowerAcc ||
      ((lowerAcc === 'tunai' || lowerAcc === 'cash') &&
        (a.type === 'Cash' || a.name.toLowerCase().trim() === 'cash'))
  );

  if (!account) {
    const detectedType: AccountType = detectAccountTypeFromName(rawAccName) || 'Bank';
    account = finance.addAccount({
      name: detectedType === 'Cash' ? 'Cash' : rawAccName,
      type: detectedType,
      initialBalance: 0,
      note: '',
    });
  }

  let method = 'Tunai';
  if (account.type !== 'Cash' && account.name.toLowerCase().trim() !== 'cash') {
    const reqLower = (receipt.method || '').trim().toLowerCase();
    const matchedMethod = VALID_METHODS.find((m) => m.toLowerCase() === reqLower && m !== 'Tunai');
    if (matchedMethod) method = matchedMethod;
    else if (reqLower.includes('qris')) method = 'QRIS';
    else if (reqLower.includes('debit')) method = 'Debit';
    else if (reqLower.includes('ewallet') || reqLower.includes('e-wallet')) method = 'E-Wallet';
    else method = account.type === 'E-Wallet' ? 'E-Wallet' : 'Transfer';
  }

  const isIncome = receipt.type === 'Pemasukan';
  const isSavings = receipt.type === 'Tabungan';
  const isTransfer = receipt.type === 'Transfer';
  const tipe: TransactionType = isIncome ? 'Pemasukan' : 'Pengeluaran';
  const jenisPengeluaran: ExpenseNature = isIncome
    ? 'Pemasukan'
    : isSavings
      ? 'Tabungan'
      : isTransfer
        ? 'Transfer'
        : receipt.type === 'Keinginan'
          ? 'Keinginan'
          : 'Kebutuhan';

  const normalizedCat = normalizeStandardReceiptCategory(receipt.category || '', receipt.type);
  let kategori = normalizedCat;
  if (isSavings) {
    kategori = 'Tabungan';
  } else if (isTransfer) {
    kategori = 'Transfer';
  } else if (normalizedCat.toLowerCase() !== 'tabungan') {
    const pool = isIncome
      ? [...finance.incomeCategories, ...finance.expenseCategories]
      : [...finance.expenseCategories, ...finance.incomeCategories];
    const matchedCat = pool.find((c) => c.toLowerCase().trim() === normalizedCat.toLowerCase());
    kategori = matchedCat || normalizedCat;
    if (!matchedCat) {
      finance.addCategory?.(kategori, tipe);
    }
  }

  const date = sanitizeIsoDate(receipt.date, getTodayIso());
  const cleanItems = Array.isArray(receipt.items)
    ? receipt.items.map((item) => String(item).trim()).filter((item) => item.length > 0)
    : [];

  const created = finance.addTransaction({
    tanggal: date,
    tipe,
    kategori,
    metode: method,
    akun: account.name,
    masuk: tipe === 'Pemasukan' ? amount : 0,
    keluar: tipe === 'Pengeluaran' ? amount : 0,
    keterangan: stripCategorySuffixFromDescription(
      receipt.description || 'Belanja',
      normalizedCat
    ),
    jenisPengeluaran,
    bulan: date.slice(0, 7),
    ...(receiptImage ? { receiptImage } : {}),
    ...(cleanItems.length > 0 ? { receiptItems: cleanItems } : {}),
  });

  if (!created || !created.id) {
    return { ok: false, error: 'Transaksi gagal tersimpan ke penyimpanan aplikasi.' };
  }

  if (isSavings) {
    const txMonth = date.slice(0, 7);
    const matchingGoal = finance.savingsGoals.find(
      (g) => g.periodKey === txMonth || (g.targetDate && g.targetDate.startsWith(txMonth))
    );
    if (matchingGoal) {
      finance.linkTransactionToGoal(matchingGoal.id, created.id);
    }
  }

  return {
    ok: true,
    transaction: created,
    badge: `Transaksi ditambahkan: ${created.keterangan} · ${formatMoney(amount)} (${displayAccountName(account.name)})`,
  };
}
