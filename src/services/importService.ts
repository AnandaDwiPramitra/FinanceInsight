import * as XLSX from 'xlsx';
import {
  Account,
  DetectedMonthlySavingsGoal,
  ExpenseNature,
  ImportPreviewRow,
  ImportSummary,
  Transaction,
  TransactionType,
} from '../types/finance';
import {
  computeAccountBalances,
  computeKpis,
  isSavingsTransaction,
  isTransferTransaction,
  sortTransactionsChronological,
} from '../utils/calculations';
import {
  getMonthKey,
  getMonthLabel,
  MONTH_LOOKUP,
  parseBulanToPeriodKey,
  parseCurrencyString,
} from '../utils/formatMoney';
import { validateFinanceDataset } from '../utils/validation';

const HEADER_ALIASES: Record<string, string> = {
  id: 'id',
  no_transaksi: 'id',
  transaction_id: 'id',
  kode_transaksi: 'id',

  transfer_id: 'transferId',
  transferid: 'transferId',
  id_transfer: 'transferId',
  kode_transfer: 'transferId',
  ref: 'transferId',
  no_referensi: 'transferId',
  no_ref: 'transferId',

  tanggal: 'tanggal',
  date: 'tanggal',
  tgl: 'tanggal',
  waktu: 'tanggal',
  time: 'tanggal',
  datetime: 'tanggal',
  hari_tanggal: 'tanggal',
  hari_tgl: 'tanggal',
  tgl_transaksi: 'tanggal',
  tanggal_transaksi: 'tanggal',
  tanggaltransaksi: 'tanggal',

  tipe: 'tipe',
  type: 'tipe',
  tipe_transaksi: 'tipe',
  tipetransaksi: 'tipe',
  jenis_transaksi: 'tipe',
  jenistransaksi: 'tipe',
  status_transaksi: 'tipe',
  direction: 'tipe',
  arus_kas: 'tipe',

  kategori: 'kategori',
  category: 'kategori',
  pos: 'kategori',
  pos_anggaran: 'kategori',
  kelompok: 'kategori',
  subkategori: 'kategori',
  jenis_belanja: 'kategori',

  metode: 'metode',
  method: 'metode',
  metode_pembayaran: 'metode',
  metodepembayaran: 'metode',
  metode_bayar: 'metode',
  metodebayar: 'metode',
  payment_method: 'metode',
  pembayaran: 'metode',
  cara_bayar: 'metode',
  channel: 'metode',
  via: 'metode',

  akun: 'akun',
  account: 'akun',
  dompet: 'akun',
  rekening: 'akun',
  sumber_dana: 'akun',
  sumberdana: 'akun',
  wallet: 'akun',
  bank: 'akun',
  rekening_sumber: 'akun',

  pemasukan: 'masuk',
  pemasukan_rp: 'masuk',
  masuk: 'masuk',
  masuk_rp: 'masuk',
  income: 'masuk',
  kredit: 'masuk',
  uang_masuk: 'masuk',
  uang_masuk_rp: 'masuk',
  debit_masuk: 'masuk',
  cr: 'masuk',
  inflow: 'masuk',

  pengeluaran: 'keluar',
  pengeluaran_rp: 'keluar',
  keluar: 'keluar',
  keluar_rp: 'keluar',
  expense: 'keluar',
  debit: 'keluar',
  uang_keluar: 'keluar',
  uang_keluar_rp: 'keluar',
  db: 'keluar',
  outflow: 'keluar',
  biaya_keluar: 'keluar',

  nominal: 'nominal',
  nominal_rupiah: 'nominal',
  nominalrupiah: 'nominal',
  nominal_rp: 'nominal',
  nominalrp: 'nominal',
  jumlah: 'nominal',
  jumlah_rp: 'nominal',
  jumlah_rupiah: 'nominal',
  amount: 'nominal',
  amount_rp: 'nominal',
  total: 'nominal',
  biaya: 'nominal',
  harga: 'nominal',
  nilai: 'nominal',
  rupiah: 'nominal',
  net: 'nominal',
  val: 'nominal',

  jumlah_bertanda: 'ignoredSignedAmount',
  jumlahbertanda: 'ignoredSignedAmount',
  signed_amount: 'ignoredSignedAmount',
  nominal_bertanda: 'ignoredSignedAmount',

  keterangan: 'keterangan',
  description: 'keterangan',
  catatan: 'keterangan',
  note: 'keterangan',
  uraian: 'keterangan',
  deskripsi: 'keterangan',
  rincian: 'keterangan',
  transaksi: 'keterangan',
  detail: 'keterangan',
  memo: 'keterangan',
  keperluan: 'keterangan',
  nama_transaksi: 'keterangan',
  item: 'keterangan',

  judul: 'judul',
  title: 'judul',
  nama: 'judul',

  jenispengeluaran: 'jenisPengeluaran',
  jenis_pengeluaran: 'jenisPengeluaran',
  jenis: 'jenis',
  nature: 'jenisPengeluaran',
  tipe_pengeluaran: 'jenisPengeluaran',
  sifat_pengeluaran: 'jenisPengeluaran',
  kebutuhan_keinginan: 'jenisPengeluaran',

  saldo: 'saldo',
  balance: 'saldo',
  sisa_saldo: 'saldo',
  sisasaldo: 'saldo',
  sisa: 'saldo',
  saldo_akhir: 'saldo',
  saldoakhir: 'saldo',
  saldo_berjalan: 'saldo',
  saldo_rp: 'saldo',
  sisa_saldo_rp: 'saldo',
  sisa_uang: 'saldo',
  total_saldo: 'saldo',
  saldo_kas: 'saldo',
  ending_balance: 'saldo',
  running_balance: 'saldo',

  bulan: 'bulan',
  month: 'bulan',
  periode: 'bulan',
};

function normalizeHeader(header: string): string {
  const cleaned = header
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return HEADER_ALIASES[cleaned] || cleaned;
}

function inferFallbackDateFromText(text: string): string | null {
  const cleaned = (text || '').trim();
  if (!cleaned) return null;

  const directKey = parseBulanToPeriodKey(cleaned);
  if (directKey) return `${directKey}-01`;

  const yearMatch = cleaned.match(/\b(20\d{2})\b/);
  const tokens = cleaned
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  for (const token of tokens) {
    const monthNum = MONTH_LOOKUP[token];
    if (monthNum) {
      const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
      return `${year}-${String(monthNum).padStart(2, '0')}-01`;
    }
  }
  return null;
}

function inferFallbackDateFromPreamble(matrix: unknown[][], headerIdx: number): string | null {
  for (let r = 0; r < headerIdx; r += 1) {
    const row = matrix[r] || [];
    for (const cell of row) {
      const str = String(cell ?? '').trim();
      if (!str) continue;
      const inferred = inferFallbackDateFromText(str);
      if (inferred) return inferred;
    }
  }
  return null;
}

function normalizeDate(raw: unknown, fallbackYear?: number): string {
  if (raw === null || raw === undefined || raw === '') return '';

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Excel serial number date (including fractional time part)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000 && raw < 200000) {
    const parsed = XLSX.SSF.parse_date_code(Math.floor(raw));
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }

  let str = String(raw).trim();
  if (!str || str === '-') return '';

  // Numeric string representing Excel serial date
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const serial = Math.floor(Number(str));
    if (serial > 1000 && serial < 200000) {
      const parsed = XLSX.SSF.parse_date_code(serial);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
  }

  // Strip optional Indonesian/English weekday prefix e.g. "Senin, 16 November 2026"
  str = str.replace(/^[a-zA-Z]+,\s*/, '');

  const resolvedFallbackYear = String(fallbackYear || new Date().getFullYear());

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s.*)?$/);
  if (dmyMatch) {
    const part1 = parseInt(dmyMatch[1], 10);
    const part2 = parseInt(dmyMatch[2], 10);
    let year = dmyMatch[3];
    if (year.length === 2) year = `20${year}`;

    // Standard Indonesian DD/MM/YYYY; if part2 > 12 and part1 <= 12, swap as MM/DD/YYYY
    let day = part1;
    let month = part2;
    if (month > 12 && day <= 12) {
      day = part2;
      month = part1;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD/MM or DD-MM without year (e.g. "16/11")
  const dmOnlyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (dmOnlyMatch) {
    const part1 = parseInt(dmOnlyMatch[1], 10);
    const part2 = parseInt(dmOnlyMatch[2], 10);
    let day = part1;
    let month = part2;
    if (month > 12 && day <= 12) {
      day = part2;
      month = part1;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${resolvedFallbackYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Indonesian or English month name: "16 November 2026", "16 Nov 2026", "16-Nov-2026"
  const dMonthY = str.match(/^(\d{1,2})[\s-]+([a-zA-Z]+)[\s,-]+(\d{2,4})/);
  if (dMonthY) {
    const day = parseInt(dMonthY[1], 10);
    const monthNum = MONTH_LOOKUP[dMonthY[2].toLowerCase()];
    let year = dMonthY[3];
    if (year.length === 2) year = `20${year}`;
    if (monthNum && day >= 1 && day <= 31) {
      return `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Day + Month without year: "16 November", "16-Nov"
  const dMonthOnly = str.match(/^(\d{1,2})[\s-]+([a-zA-Z]+)$/);
  if (dMonthOnly) {
    const day = parseInt(dMonthOnly[1], 10);
    const monthNum = MONTH_LOOKUP[dMonthOnly[2].toLowerCase()];
    if (monthNum && day >= 1 && day <= 31) {
      return `${resolvedFallbackYear}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Month Day, Year: "November 16, 2026"
  const monthDY = str.match(/^([a-zA-Z]+)\s+(\d{1,2})[,\s]+(\d{4})/);
  if (monthDY) {
    const monthNum = MONTH_LOOKUP[monthDY[1].toLowerCase()];
    const day = parseInt(monthDY[2], 10);
    const year = monthDY[3];
    if (monthNum && day >= 1 && day <= 31) {
      return `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsedDate = new Date(str);
  if (!Number.isNaN(parsedDate.getTime())) {
    const y = parsedDate.getFullYear();
    const m = String(parsedDate.getMonth() + 1).padStart(2, '0');
    const d = String(parsedDate.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return '';
}

function isTotalRow(values: unknown[]): boolean {
  return values.some((val) => {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim().toLowerCase().replace(/\s+/g, ' ');
    return (
      trimmed === 'total' ||
      trimmed === 'grand total' ||
      trimmed === 'jumlah total' ||
      trimmed === 'subtotal' ||
      trimmed === 'ringkasan' ||
      trimmed === 'sisa' ||
      trimmed === 'sisa saldo' ||
      trimmed === 'koreksi saldo' ||
      trimmed.startsWith('total:') ||
      /^total\s+(pemasukan|pengeluaran|transaksi|saldo|keseluruhan|akhir|semua|masuk|keluar|belanja|biaya|nominal|debit|kredit|keseluruhan|bulanan|harian)/i.test(
        trimmed
      ) ||
      trimmed.startsWith('grand total') ||
      trimmed.startsWith('sisa saldo') ||
      trimmed.startsWith('koreksi saldo')
    );
  });
}

function isSummaryFieldKeyword(val: unknown): boolean {
  const upper = String(val ?? '').trim().toUpperCase();
  if (!upper) return false;
  return (
    upper.includes('TOTAL') ||
    upper.includes('SISA') ||
    upper.includes('RINGKASAN') ||
    upper.includes('KOREKSI SALDO')
  );
}

function findHeaderRowIndex(matrix: unknown[][]): number {
  const limit = Math.min(20, matrix.length);
  for (let i = 0; i < limit; i += 1) {
    const row = matrix[i] || [];
    const normalized = row.map((cell) => normalizeHeader(String(cell ?? '')));
    const hasTanggal = normalized.includes('tanggal');
    const hasFinancialCol =
      normalized.includes('masuk') ||
      normalized.includes('keluar') ||
      normalized.includes('nominal') ||
      normalized.includes('keterangan') ||
      normalized.includes('judul') ||
      normalized.includes('kategori') ||
      normalized.includes('tipe') ||
      normalized.includes('jenis');
    if (hasTanggal && hasFinancialCol) {
      return i;
    }
  }
  return -1;
}

function parseSemicolonCsvFallback(text: string): unknown[][] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ';' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

/**
 * Tanda pengenal satu baris transaksi untuk dedup (hindari import ganda).
 *
 * SENGAJA TIDAK memakai kategori & sifat pengeluaran (jenisPengeluaran):
 * keduanya adalah hasil normalisasi yang bisa berubah kalau aturan
 * pemetaan kategori diperbaiki. Kalau keduanya ikut dalam tanda ini,
 * import ulang file yang sama setelah perbaikan pemetaan akan dianggap
 * transaksi baru (tanda lamanya beda dengan tanda barunya) dan masuk
 * dua kali. Kombinasi tanggal + tipe + metode + akun + nominal +
 * keterangan sudah cukup spesifik untuk membedakan transaksi asli.
 */
function buildRowSignature(row: {
  tanggal: string;
  tipe: TransactionType;
  kategori: string;
  jenisPengeluaran: string;
  metode: string;
  akun: string;
  masuk: number;
  keluar: number;
  keterangan: string;
}): string {
  void row.kategori;
  void row.jenisPengeluaran;
  return [
    row.tanggal,
    row.tipe,
    row.metode.toLowerCase().trim(),
    row.akun.toLowerCase().trim(),
    Number(row.masuk) || 0,
    Number(row.keluar) || 0,
    row.keterangan.toLowerCase().trim(),
  ].join('|');
}

/**
 * Format label kategori agar selalu rapi dalam Title Case
 * (mis. "jajan" -> "Jajan", "perbaikan" -> "Perbaikan", "ponsel cloud" -> "Ponsel & Cloud").
 */
export function formatCategoryLabel(raw: string): string {
  const cleaned = (raw || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'Lainnya';

  const lower = cleaned.toLowerCase();
  if (/^ponsel\s*(&|dan)?\s*cloud$/i.test(lower)) return 'Ponsel & Cloud';
  if (/^makanan\s*(dan|&)\s*minuman$/i.test(lower)) return 'Makanan & Minuman';
  if (/^tagihan\s*(dan|&)\s*internet$/i.test(lower)) return 'Tagihan & Internet';
  if (/^kebutuhan\s*harian$/i.test(lower)) return 'Kebutuhan Harian';
  if (/^gaji\s*(\/|atau|&|dan)?\s*uang\s*saku$/i.test(lower)) return 'Gaji / Uang Saku';
  if (/^bonus\s*(\/|atau|&|dan)?\s*hadiah$/i.test(lower)) return 'Bonus / Hadiah';
  if (/^penjualan\s*(\/|atau|&|dan)?\s*usaha$/i.test(lower)) return 'Penjualan / Usaha';
  if (/^tranport$/i.test(lower)) return 'Transport';

  const lowercaseWords = new Set(['dan', 'atau', 'di', 'ke', 'dari', 'untuk', 'yang']);
  const specialWords: Record<string, string> = {
    bbm: 'BBM',
    pln: 'PLN',
    pdam: 'PDAM',
    atm: 'ATM',
    bpjs: 'BPJS',
    wifi: 'WiFi',
    tv: 'TV',
    sim: 'SIM',
    tranport: 'Transport',
  };

  const formatSingleToken = (token: string, idx: number): string => {
    if (token === '&' || token === '-' || token === '/') return token;
    const wLower = token.toLowerCase();
    if (specialWords[wLower]) return specialWords[wLower];
    if (idx > 0 && lowercaseWords.has(wLower)) return wLower;
    return wLower.charAt(0).toUpperCase() + wLower.slice(1);
  };

  return cleaned
    .split(' ')
    .map((word, idx) => {
      if (word.includes('/') && word.length > 1) {
        return word
          .split('/')
          .map((part, pIdx) => formatSingleToken(part, idx + pIdx))
          .join('/');
      }
      return formatSingleToken(word, idx);
    })
    .join(' ');
}

/**
 * Kategori dari aplikasi pencatat keuangan (mis. Cashew) yang terlalu
 * umum sehingga tidak memberi tahu apa-apa tentang transaksinya.
 * "Tagihan & Biaya" adalah contoh paling sering: itu kategori tangkapan
 * Cashew untuk SEMUA pengeluaran yang tidak dikelompokkan pengguna —
 * di dalamnya bisa ada bensin, gym, fotokopi, sampai bayar kuliah.
 * Kategori seperti ini JANGAN dipetakan langsung ke 'Tagihan & Internet';
 * perlakukan sebagai "tidak diketahui" dan tebak dari Judul, atau
 * kembalikan 'Lainnya' bila Judul juga tidak memberi petunjuk.
 */
const GENERIC_SOURCE_CATEGORIES = new Set([
  '',
  'lainnya',
  'lain-lain',
  'umum',
  'random',
  'sementara',
  '-',
  'misc',
  'uncategorized',
  'tidak ada kategori',
  'other',
  'tagihan & biaya',
  'tagihan dan biaya',
  'biaya',
  'pemasukan',
  'pengeluaran',
  'income',
  'expense',
]);

/** Kata kunci yang menandakan pembayaran/pemberian utang (bukan belanja). */
const DEBT_KEYWORDS = /utang|hutang|minjem|pinjam/i;

/**
 * Tebak kategori dari Judul/keterangan transaksi (bukan dari kategori
 * bawaan file). Dipakai kalau kategori bawaan file terlalu umum
 * (lihat GENERIC_SOURCE_CATEGORIES). Urutan penting: aturan yang lebih
 * spesifik dicek dulu — mis. "Makanan kucing" harus jadi Kebutuhan
 * Harian (pakan hewan), bukan Makanan & Minuman.
 */
function inferCategoryFromDescription(lowerKet: string): string {
  // Transportasi (termasuk isi bensin & kendaraan umum)
  if (
    /bensin|bbm|pertalite|pertamax|solar|parkir|\btol\b|toll|ojek|ojol|grab|gojek|kapal|feri|pesawat|kereta|\bbus\b|angkot|taksi|bahan bakar/i.test(
      lowerKet
    )
  ) {
    return 'Transportasi';
  }
  // Pakan & keperluan hewan peliharaan adalah kebutuhan rumah tangga,
  // bukan makanan/minuman untuk dimakan manusia.
  if (/kucing|anjing|hewan|pakan|petshop/i.test(lowerKet)) {
    return 'Kebutuhan Harian';
  }
  // Makanan & Minuman (termasuk bahan makanan & jajanan)
  if (
    /makan|sarapan|nasi|warteg|resto|bakso|\bmie\b|kopi|kafe|cafe|jajan|snack|ayam|daging|ikan|telur|sayur|buah|beras|sembako|cilor|cilok|kebab|geprek|ketoprak|goreng|roti|aqua|pocari|minum/i.test(
      lowerKet
    )
  ) {
    return 'Makanan & Minuman';
  }
  // Kesehatan (termasuk gym & olahraga)
  if (
    /gym|fitness|olahraga|yoga|kesehatan|dokter|obat|apotek|klinik|puskesmas|rumah sakit|periksa|vitamin/i.test(
      lowerKet
    )
  ) {
    return 'Kesehatan';
  }
  // Pendidikan (termasuk bayar kuliah & sekolah)
  if (/kuliah|sekolah|spp|pendidikan|\bles\b|kursus|bimbel|ujian/i.test(lowerKet)) {
    return 'Pendidikan';
  }
  // Internet (kuota, paket data, wifi, pulsa) — dipisah dari tagihan
  // utilitas, karena tagihan tiap orang beda-beda (listrik, air).
  if (
    /paket data|kuota|internet|pulsa|wifi|indihome|biznet/i.test(
      lowerKet
    )
  ) {
    return 'Internet';
  }
  // Tagihan utilitas (listrik, air) — bukan internet.
  if (/listrik|pln|pdam|tagihan|langganan/i.test(lowerKet)) {
    return 'Tagihan';
  }
  // Perbaikan & servis (mis. servis laptop)
  if (/servis|service|reparasi|perbaikan|bengkel/i.test(lowerKet)) {
    return 'Perbaikan';
  }
  // Cetak/print — ikut 'Belanja', sama seperti kebiasaan pengguna
  // sendiri yang mencatat "Fotokopi" di bawah kategori Belanja.
  if (/print|fotokopi|fotocopy|cetak|ngeprint/i.test(lowerKet)) {
    return 'Belanja';
  }
  // Hiburan
  if (/game|steam|bioskop|netflix|spotify|hiburan|biliar|nonton|karaoke/i.test(lowerKet)) {
    return 'Hiburan';
  }
  // Belanja
  if (/belanja|baju|pakaian|sepatu|tas|aksesoris|elektronik/i.test(lowerKet)) {
    return 'Belanja';
  }
  // Skincare (sunscreen, sabun cuci muka, moisturizer, serum, dsb.) —
  // perawatan muka punya kategori sendiri, bukan kebutuhan harian
  // rumah tangga.
  if (/skincare|skin care|sunscreen|sunblock|tabir surya|cuci muka|facial|serum|toner|moist|pelembab/i.test(lowerKet)) {
    return 'Skincare';
  }
  // Kebutuhan Harian
  if (/sabun|sampo|odol|laundry/i.test(lowerKet)) {
    return 'Kebutuhan Harian';
  }
  // Tabungan
  if (/tabungan|seabank|nabung/i.test(lowerKet)) {
    return 'Tabungan';
  }
  // Transfer
  if (/top up|topup|transfer/i.test(lowerKet)) {
    return 'Transfer';
  }
  // Gaji / Uang Saku
  if (/gaji|salary|uang saku|upah/i.test(lowerKet)) {
    return 'Gaji / Uang Saku';
  }
  // Bonus / Hadiah
  if (/bonus|hadiah/i.test(lowerKet)) {
    return 'Bonus / Hadiah';
  }
  // Penjualan / Usaha
  if (/penjualan|usaha|omset/i.test(lowerKet)) {
    return 'Penjualan / Usaha';
  }
  return 'Lainnya';
}

/**
 * Normalisasi variasi nama kategori menjadi standar rapi aplikasi.
 *
 * Urutan penentuan (berdasarkan DATA file, bukan nama file):
 * 0. Semua yang terkait pemasukan masuk kategori "Pemasukan" saja —
 *    apa pun kategori bawaannya (gaji, bonus, bunga, pemasukan rutin,
 *    penghasilan, ...). Pengecualian: setoran tabungan (tetap
 *    "Tabungan") dan transfer (tetap "Transfer") — keduanya bukan
 *    pemasukan, melainkan perpindahan uang.
 * 1. Judul yang jelas-jelas soal utang selalu jadi 'Lainnya' — bayar
 *    utang bukan belanja, apa pun kategori bawaannya.
 * 2. Kategori bawaan yang terlalu umum (mis. "Tagihan & Biaya") tidak
 *    dipetakan langsung — kategorinya ditebak dari Judul.
 * 3. Kategori bawaan yang spesifik dipetakan langsung.
 * 4. Selain itu, label aslinya dipertahankan (dirapikan tulisannya).
 */
export function normalizeImportedCategory(
  rawCat: string,
  rawKet: string,
  tipe: TransactionType
): string {
  const catTrim = (rawCat || '').trim();
  const lowerCat = catTrim.toLowerCase();
  const lowerKet = (rawKet || '').toLowerCase();

  // 0. Utang bukan belanja — selalu 'Lainnya'.
  if (DEBT_KEYWORDS.test(lowerKet)) {
    return 'Lainnya';
  }

  // 0b. Aturan umum Ananda: semua yang terkait pemasukan masuk kategori
  // "Pemasukan" saja — apa pun kategori bawaannya. Pengecualian:
  // setoran tabungan (tetap "Tabungan") dan transfer (tetap
  // "Transfer") — keduanya bukan pemasukan, melainkan perpindahan uang.
  if (tipe === 'Pemasukan') {
    const isTransferRow =
      /^(transfer|mutasi|pindah\s*dana|top\s*up)/i.test(lowerCat) ||
      /top up|topup|transfer/i.test(lowerKet);
    const isSavingsDepositRow =
      /^(tabungan|saving|investasi|reksadana|deposito|seabank|tabung)/i.test(lowerCat) ||
      (/tabungan|seabank|nabung/i.test(lowerKet) && !/bunga|cashback/i.test(lowerKet));
    if (!isTransferRow && !isSavingsDepositRow) {
      return 'Pemasukan';
    }
    // Setoran/transfer jatuh ke logika lama di bawah (Tabungan/Transfer).
  }

  // 1. Kategori bawaan terlalu umum: tebak dari Judul.
  if (GENERIC_SOURCE_CATEGORIES.has(lowerCat)) {
    return inferCategoryFromDescription(lowerKet);
  }

  // 2. Pemetaan kategori langsung (kategori bawaan yang spesifik).
  if (
    /^(bensin|uang\s*bensin|bbm|pertalite|pertamax|solar|parkir|ongkir|transport|tranport|transportasi|ojol|grab|gojek|toll|tol|bepergian|travel|perjalanan)/i.test(
      lowerCat
    )
  ) {
    return 'Transportasi';
  }
  if (
    /^(bahan makanan|sembako|groceries|jajan|snack|camilan|makanan|makan|minuman|minum|kuliner|konsumsi|food|beverage|makanan\s*(dan|&)\s*minuman)/i.test(
      lowerCat
    )
  ) {
    return 'Makanan & Minuman';
  }
  if (
    /^(kesehatan|gym|fitness|olahraga|dokter|obat|apotek|klinik|puskesmas|rumah sakit)/i.test(
      lowerCat
    )
  ) {
    return 'Kesehatan';
  }
  if (/^(pendidikan|kuliah|sekolah|spp|les|kursus|bimbel|ujian)/i.test(lowerCat)) {
    return 'Pendidikan';
  }
  if (/^(servis|service|reparasi|perbaikan|bengkel)/i.test(lowerCat)) {
    return 'Perbaikan';
  }
  if (
    /^(internet|kuota|kuota\s*internet|paket\s*data|pulsa|wifi|indihome|biznet)/i.test(
      lowerCat
    )
  ) {
    return 'Internet';
  }
  if (
    /^(pln|listrik|pdam|air|tagihan|utilitas|langganan|subscription)/i.test(
      lowerCat
    )
  ) {
    return 'Tagihan';
  }
  if (/^(skincare|skin\s*care)/i.test(lowerCat)) {
    return 'Skincare';
  }
  if (
    /^(perawatan|sabun|sampo|odol|kebersihan|laundry|kebutuhan\s*(pribadi|harian)|personal\s*care)/i.test(
      lowerCat
    )
  ) {
    return 'Kebutuhan Harian';
  }
  if (
    /^(hiburan|entertainment|bioskop|nonton|game|gaming|topup\s*game|steam|wisata|rekreasi|hobi)/i.test(
      lowerCat
    )
  ) {
    return 'Hiburan';
  }
  if (
    /^(belanja|shopping|baju|pakaian|sepatu|tas|aksesoris|elektronik)/i.test(lowerCat)
  ) {
    return 'Belanja';
  }
  if (
    /^(tabungan|saving|investasi|reksadana|deposito|seabank|tabung)/i.test(lowerCat)
  ) {
    return 'Tabungan';
  }
  if (/^(transfer|mutasi|pindah\s*dana|top\s*up)/i.test(lowerCat)) {
    return 'Transfer';
  }
  if (
    /^(gaji|salary|uang\s*saku|gaji\s*\/\s*uang\s*saku)/i.test(lowerCat)
  ) {
    return 'Gaji / Uang Saku';
  }
  if (/^(bonus|hadiah|thr|bonus\s*\/\s*hadiah)/i.test(lowerCat)) {
    return 'Bonus / Hadiah';
  }
  if (/^(penjualan|usaha|omset|penjualan\s*\/\s*usaha)/i.test(lowerCat)) {
    return 'Penjualan / Usaha';
  }
  if (/^(honor|freelance)/i.test(lowerCat)) {
    return formatCategoryLabel(catTrim);
  }

  return formatCategoryLabel(catTrim);
}

/**
 * Normalisasi dan inferensi pintar sifat pengeluaran (Kebutuhan vs Keinginan vs Tabungan/Transfer).
 */
export function normalizeExpenseNatureFromImport(params: {
  rawJenis: string;
  kategori: string;
  keterangan: string;
  tipe: TransactionType;
}): ExpenseNature {
  const { rawJenis, kategori, keterangan, tipe } = params;
  const katLower = kategori.toLowerCase().trim();
  const jenisLower = (rawJenis || '').toLowerCase().trim();
  const ketLower = (keterangan || '').toLowerCase().trim();

  if (katLower === 'transfer' || jenisLower === 'transfer') return 'Transfer';
  if (katLower === 'tabungan' || jenisLower === 'tabungan') return 'Tabungan';
  if (tipe === 'Pemasukan') return 'Pemasukan';

  if (jenisLower === 'kebutuhan') return 'Kebutuhan';
  if (jenisLower === 'keinginan') return 'Keinginan';
  if (jenisLower === 'pemasukan') return 'Pemasukan';
  if (jenisLower === 'perlu ditinjau' || jenisLower === 'tidak jelas') return 'Perlu Ditinjau';

  // Smart inference bila kolom Jenis tidak diisi:
  // Kategori diskresioner (Keinginan):
  if (
    katLower === 'hiburan' ||
    katLower === 'belanja' ||
    /jajan|kopi|cafe|kafe|starbucks|boba|nongkrong|game|steam|topup game|snack|chatime|mixue/i.test(
      ketLower
    ) ||
    /jajan|kopi|nongkrong|game/i.test(katLower)
  ) {
    return 'Keinginan';
  }

  // Kategori esensial (Kebutuhan):
  if (
    katLower === 'transportasi' ||
    katLower === 'tagihan & internet' ||
    katLower === 'internet' ||
    katLower === 'tagihan' ||
    katLower === 'skincare' ||
    katLower === 'kebutuhan pribadi' ||
    katLower === 'kebutuhan harian' ||
    katLower === 'kesehatan' ||
    katLower === 'pendidikan' ||
    /bensin|pertalite|pertamax|parkir|kuota|internet|pulsa|listrik|air|pdam|kos|sewa|skincare|sabun/i.test(
      ketLower
    )
  ) {
    return 'Kebutuhan';
  }

  // Makanan pokok adalah Kebutuhan
  if (katLower === 'makanan dan minuman' || katLower === 'makanan & minuman') {
    return 'Kebutuhan';
  }

  return 'Kebutuhan';
}

const GENERIC_PAYMENT_TERMS = new Set([
  'cash',
  'tunai',
  'uang tunai',
  'transfer',
  'tf',
  'bank transfer',
  'transfer bank',
  'qris',
  'e-wallet',
  'ewallet',
  'e wallet',
  'debit',
  'kartu debit',
  'kredit',
  'kartu kredit',
  'credit',
  'va',
  'virtual account',
]);

const UPPERCASE_BANK_ACRONYMS = new Set([
  'BCA',
  'BRI',
  'BNI',
  'BTN',
  'BSI',
  'BJB',
  'BNC',
  'BPD',
  'CIMB',
  'OCBC',
  'CCB',
  'DBS',
  'HSBC',
  'UOB',
  'KB',
  'MNC',
  'DKI',
  'NTB',
  'NTT',
  'DIY',
  'OVO',
  'DANA',
  'QRIS',
]);

const BRAND_CASING_MAP: Record<string, string> = {
  shopeepay: 'ShopeePay',
  'shopee pay': 'ShopeePay',
  spay: 'ShopeePay',
  gopay: 'GoPay',
  'go pay': 'GoPay',
  'go-pay': 'GoPay',
  linkaja: 'LinkAja',
  'link aja': 'LinkAja',
  astrapay: 'AstraPay',
  'astra pay': 'AstraPay',
  'i.saku': 'i.saku',
  isaku: 'i.saku',
  'i saku': 'i.saku',
  seabank: 'SeaBank',
  'sea bank': 'SeaBank',
  neobank: 'Neobank',
  'neo bank': 'Neobank',
  motionbank: 'MotionBank',
  'motion bank': 'MotionBank',
  digibank: 'digibank',
  hibank: 'hibank',
  'hi bank': 'hibank',
  blu: 'blu',
  superbank: 'Superbank',
  jenius: 'Jenius',
  'allo bank': 'Allo Bank',
  allobank: 'Allo Bank',
  'krom bank': 'Krom Bank',
  'rekening & e-wallet': 'Rekening & E-Wallet',
  'rekening dan e-wallet': 'Rekening & E-Wallet',
};

const BANK_STOP_WORDS = new Set([
  'untuk',
  'ke',
  'dari',
  'di',
  'via',
  'oleh',
  'pada',
  'dengan',
  'ini',
  'itu',
  'lain',
  'lainnya',
  'transfer',
  'tf',
  'admin',
  'biaya',
  'bunga',
  'tarik',
  'setor',
  'atm',
  'masuk',
  'keluar',
  'tunai',
  'saldo',
  'bulanan',
  'harian',
  'lokal',
  'nasional',
  'daerah',
  'umum',
  'digital',
  'syariah',
  'saya',
  'anda',
  'baru',
  'lama',
  'utama',
  'cadangan',
  'tabungan',
  'dan',
  'atau',
  'yang',
  'apa',
  'mana',
  'semua',
]);

const EWALLET_LOWER_SET = new Set([
  'gopay',
  'ovo',
  'dana',
  'shopeepay',
  'linkaja',
  'astrapay',
  'i.saku',
  'rekening & e-wallet',
]);

function formatAccountDisplayName(raw: string): string {
  const cleaned = (raw || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (BRAND_CASING_MAP[lower]) return BRAND_CASING_MAP[lower];

  return cleaned
    .split(' ')
    .map((word) => {
      if (word === '&' || word === '-' || word === '/') return word;
      const wLower = word.toLowerCase();
      if (BRAND_CASING_MAP[wLower]) return BRAND_CASING_MAP[wLower];
      const upper = word.toUpperCase();
      if (UPPERCASE_BANK_ACRONYMS.has(upper)) return upper;
      return wLower.charAt(0).toUpperCase() + wLower.slice(1);
    })
    .join(' ');
}

export function isCashAccountNameOrMethod(accountName: string, paymentMethod?: string): boolean {
  const cleanName = (accountName || '').trim().replace(/\s+/g, ' ');
  const cleanMethod = (paymentMethod || '').trim().replace(/\s+/g, ' ');
  const isExplicitDigitalBrand = (val: string) =>
    /\b(gopay|go\s*pay|ovo|dana|shopeepay|spay|linkaja|astrapay|i\.?saku|e-?wallet|digital|qris|seabank|bca|bri|bni|mandiri|cimb|jago|blu)\b/i.test(
      val
    );

  if (cleanName) {
    if (isExplicitDigitalBrand(cleanName)) return false;
    if (/cash|tunai|dompet/i.test(cleanName)) return true;
    return false;
  }

  if (cleanMethod) {
    if (isExplicitDigitalBrand(cleanMethod)) return false;
    if (/cash|tunai|dompet/i.test(cleanMethod)) return true;
  }
  return false;
}

export function classifyAccountType(accountName: string, paymentMethod?: string): Account['type'] {
  const lower = (accountName || '').trim().toLowerCase();
  if (!lower && !paymentMethod) return 'Cash';
  if (isCashAccountNameOrMethod(accountName, paymentMethod)) {
    return 'Cash';
  }
  if (EWALLET_LOWER_SET.has(lower)) {
    return 'E-Wallet';
  }
  if (/\b(gopay|ovo|dana|shopeepay|spay|linkaja|astrapay|i\.?saku|e-?wallet)\b/i.test(lower)) {
    return 'E-Wallet';
  }
  if (
    /\b(bank|bpd|seabank|jenius|btpn|neobank|bnc|blu|allo|krom|hibank|motionbank|digibank|superbank|bca|bri|mandiri|bni|btn|cimb|permata|danamon|ocbc|maybank|panin|ccb|bsi|bjb|jago|saqu|tabungan)\b/i.test(
      lower
    )
  ) {
    return 'Bank';
  }
  return 'E-Wallet';
}

function detectBankOrWalletFromText(
  text: string,
  options: { allowBareDana?: boolean } = {}
): { akun: string; type: Account['type'] } | null {
  const cleaned = (text || '').trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  // 1. Keyword matching untuk bank digital, bank konvensional, BPD populer, dan e-wallet
  if (/\b(seabank|sea\s*bank)\b/i.test(lower)) return { akun: 'SeaBank', type: 'Bank' };
  if (/\b(jenius|btpn)\b/i.test(lower)) return { akun: 'Jenius', type: 'Bank' };
  if (/\b(neobank|neo\s*bank|bank\s+neo(?:\s+commerce)?|bnc)\b/i.test(lower))
    return { akun: 'Neobank', type: 'Bank' };
  if (/\b(blu(?:\s+by\s+bca(?:\s+digital)?)?|bca\s+digital)\b/i.test(lower))
    return { akun: 'blu', type: 'Bank' };
  if (/\b(allo\s*bank|allobank)\b/i.test(lower)) return { akun: 'Allo Bank', type: 'Bank' };
  if (/\b(krom\s*bank|krom)\b/i.test(lower)) return { akun: 'Krom Bank', type: 'Bank' };
  if (/\b(hibank|hi\s*bank)\b/i.test(lower)) return { akun: 'hibank', type: 'Bank' };
  if (/\b(motion\s*bank|motionbank)\b/i.test(lower)) return { akun: 'MotionBank', type: 'Bank' };
  if (/\b(digibank|dbs)\b/i.test(lower)) return { akun: 'digibank', type: 'Bank' };
  if (/\b(bank\s+jago|jago)\b/i.test(lower)) return { akun: 'Bank Jago', type: 'Bank' };
  if (/\b(bank\s+saqu|saqu)\b/i.test(lower)) return { akun: 'Bank Saqu', type: 'Bank' };
  if (/\b(superbank|super\s+bank)\b/i.test(lower)) return { akun: 'Superbank', type: 'Bank' };

  if (/\b(mybca|bca\s+mobile|klikbca|bca)\b/i.test(lower)) return { akun: 'BCA', type: 'Bank' };
  if (/\b(brimo|bri)\b/i.test(lower)) return { akun: 'BRI', type: 'Bank' };
  if (/\b(livin(?:\s+by\s+mandiri)?|bank\s+mandiri|mandiri)\b/i.test(lower))
    return { akun: 'Mandiri', type: 'Bank' };
  if (/\b(wondr|bni)\b/i.test(lower)) return { akun: 'BNI', type: 'Bank' };
  if (/\b(btn(?:\s+mobile)?)\b/i.test(lower)) return { akun: 'BTN', type: 'Bank' };
  if (/\b(cimb\s+niaga|octo(?:\s+mobile)?)\b/i.test(lower))
    return { akun: 'CIMB Niaga', type: 'Bank' };
  if (/\b(cimb)\b/i.test(lower)) return { akun: 'CIMB', type: 'Bank' };
  if (/\b(permatame|bank\s+permata|permata)\b/i.test(lower))
    return { akun: 'Permata', type: 'Bank' };
  if (/\b(d-bank|bank\s+danamon|danamon)\b/i.test(lower))
    return { akun: 'Danamon', type: 'Bank' };
  if (/\b(ocbc(?:\s+nisp)?)\b/i.test(lower)) return { akun: 'OCBC', type: 'Bank' };
  if (/\b(maybank)\b/i.test(lower)) return { akun: 'Maybank', type: 'Bank' };
  if (/\b(bank\s+panin|panin)\b/i.test(lower)) return { akun: 'Panin', type: 'Bank' };
  if (/\b(ccb(?:\s+indonesia)?)\b/i.test(lower)) return { akun: 'CCB', type: 'Bank' };
  if (/\b(bank\s+syariah\s+indonesia|bsi)\b/i.test(lower)) return { akun: 'BSI', type: 'Bank' };
  if (/\b(bank\s+bjb|bjb)\b/i.test(lower)) return { akun: 'BJB', type: 'Bank' };

  // E-Wallet keywords
  if (/\b(gopay|go\s*pay|go-pay)\b/i.test(lower)) return { akun: 'GoPay', type: 'E-Wallet' };
  if (/\b(ovo)\b/i.test(lower)) return { akun: 'OVO', type: 'E-Wallet' };
  if (/\b(shopeepay|shopee\s*pay|spay)\b/i.test(lower))
    return { akun: 'ShopeePay', type: 'E-Wallet' };
  if (/\b(linkaja|link\s*aja)\b/i.test(lower)) return { akun: 'LinkAja', type: 'E-Wallet' };
  if (/\b(astrapay|astra\s*pay)\b/i.test(lower)) return { akun: 'AstraPay', type: 'E-Wallet' };
  if (/(?:^|\b)(i\.?\s*saku)(?:\b|$)/i.test(lower)) return { akun: 'i.saku', type: 'E-Wallet' };

  if (options.allowBareDana) {
    if (/\b(dana)\b/i.test(lower)) return { akun: 'DANA', type: 'E-Wallet' };
  } else if (
    /\b(e-?wallet\s+dana|dompet\s+dana|saldo\s+dana|top\s*up\s+dana|via\s+dana|bayar\s+dana|pakai\s+dana)\b/i.test(
      lower
    ) ||
    (/\bdana\b/i.test(lower) &&
      !/\bdana\s+(darurat|pensiun|bos|talangan|masuk|keluar|tunai|pribadi|tambahan|sisa|awal|akhir|operasional|bulanan|harian|kas|tabungan)\b/i.test(
        lower
      ) &&
      !/\b(sumber|tarik|setor)\s+dana\b/i.test(lower))
  ) {
    return { akun: 'DANA', type: 'E-Wallet' };
  }

  // 2. Dynamic regex untuk menangkap "Bank [Nama]" atau "BPD [Nama]" apapun (termasuk bank daerah/BPD)
  const multiWordBankMatch = cleaned.match(/\bbank\s+(bumi\s+arta|central\s+asia|rakyat\s+indonesia|negara\s+indonesia|tabungan\s+negara|sahabat\s+sampoerna|bukopin|kaltimtara|sumsel\s+babel|sulselbar)\b/i);
  if (multiWordBankMatch) {
    return {
      akun: formatAccountDisplayName(`Bank ${multiWordBankMatch[1]}`),
      type: 'Bank',
    };
  }

  const dynamicBankMatch = cleaned.match(/\bbank\s+([a-z0-9]+)/i);
  if (dynamicBankMatch) {
    const candidate = dynamicBankMatch[1].toLowerCase();
    if (!BANK_STOP_WORDS.has(candidate) && candidate.length >= 2) {
      return {
        akun: formatAccountDisplayName(`Bank ${dynamicBankMatch[1]}`),
        type: 'Bank',
      };
    }
  }

  const dynamicBpdMatch = cleaned.match(/\bbpd\s+([a-z0-9]+)/i);
  if (dynamicBpdMatch) {
    const candidate = dynamicBpdMatch[1].toLowerCase();
    if (!BANK_STOP_WORDS.has(candidate) && candidate.length >= 2) {
      return {
        akun: formatAccountDisplayName(`BPD ${dynamicBpdMatch[1]}`),
        type: 'Bank',
      };
    }
  }

  return null;
}

/**
 * Normalisasi nama metode pembayaran agar seragam (mis. QRIS + qris -> "QRIS",
 * cash/tunai -> "Cash", transfer/tf -> "Transfer").
 */
export function normalizePaymentMethod(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Cash';
  const lower = trimmed.toLowerCase();

  if (lower.includes('qris')) return 'QRIS';
  if (lower === 'cash' || lower === 'tunai' || lower === 'uang tunai') return 'Cash';
  if (
    lower === 'transfer' ||
    lower === 'tf' ||
    lower === 'bank transfer' ||
    lower === 'transfer bank'
  ) {
    return 'Transfer';
  }
  if (lower === 'e-wallet' || lower === 'ewallet' || lower === 'e wallet') return 'E-Wallet';
  if (BRAND_CASING_MAP[lower]) return BRAND_CASING_MAP[lower];

  return formatAccountDisplayName(trimmed);
}

export function isDigitalPaymentMethod(metode: string): boolean {
  const norm = normalizePaymentMethod(metode).toLowerCase();
  return norm !== 'cash';
}

/**
 * Saldo Balancing: memastikan Uang Tunai dan Saldo Digital tidak pernah bernilai negatif
 * apabila total arus kas bersih likuid/keseluruhan positif (menutup defisit dari ember surplus).
 */
export function rebalanceLiquidBalances(params: {
  cashBalance: number;
  digitalBalance: number;
  seaBankBalance?: number;
  netCashflow?: number;
}): { cashBalance: number; digitalBalance: number; seaBankBalance: number; liquidBalance: number } {
  // DULU fungsi ini memaksa total saldo = netCashflow (arus bersih) dengan
  // menimpa saldo Cash/Digital — itu akar kedua bug "saldo menular":
  // mengubah satu akun ikut mengubah akun lain. netCashflow adalah ARUS
  // (masuk - keluar), bukan SALDO, jadi tidak boleh dipakai untuk
  // menggeser saldo per akun. Sekarang fungsi ini hanya menjepit nilai
  // negatif ke 0 dan mengembalikan saldo apa adanya, per akun.
  void params.netCashflow;
  const rawCash = Math.max(0, Number(params.cashBalance) || 0);
  const rawDigital = Math.max(0, Number(params.digitalBalance) || 0);
  const rawSeaBank = Math.min(
    Math.max(0, Number(params.seaBankBalance) || 0),
    rawDigital
  );
  return {
    cashBalance: rawCash,
    digitalBalance: rawDigital,
    seaBankBalance: rawSeaBank,
    liquidBalance: rawCash + rawDigital,
  };
}

/**
 * Universal payment method & account detection for Indonesian banks, BPDs, e-wallets, and cash.
 */
export interface DetectedPaymentAccount {
  akun: string;
  metode: string;
}

export function detectPaymentAndAccount(params: {
  akunRaw: string;
  metodeRaw: string;
  keterangan: string;
  judul?: string;
  kategori: string;
  masuk: number;
  keluar: number;
}): DetectedPaymentAccount {
  const { akunRaw, metodeRaw, keterangan, judul = '' } = params;
  const cleanAkun = (akunRaw || '').trim().replace(/\s+/g, ' ');
  const cleanMetode = (metodeRaw || '').trim().replace(/\s+/g, ' ');
  const ket = (keterangan || '').toLowerCase();
  const met = cleanMetode.toLowerCase();
  const akunLower = cleanAkun.toLowerCase();

  const isQris =
    met.includes('qris') ||
    akunLower === 'qris' ||
    ket.includes('qris') ||
    judul.toLowerCase().includes('qris');
  const finalMetode = normalizePaymentMethod(cleanMetode || (isQris ? 'QRIS' : cleanAkun || 'Cash'));

  // Rule A: Kolom Akun eksplisit (pertahankan seluruh nama akun unik, normalisasi Cash/Tunai/Dompet)
  if (cleanAkun) {
    if (/^(cash|tunai|uang\s*tunai)$/i.test(cleanAkun)) {
      return {
        akun: 'Cash',
        metode: cleanMetode ? finalMetode : 'Cash',
      };
    }

    const directFormatted = formatAccountDisplayName(cleanAkun);
    const directMatched = detectBankOrWalletFromText(cleanAkun, { allowBareDana: true });
    const finalAkun =
      directMatched && akunLower === directMatched.akun.toLowerCase()
        ? directMatched.akun
        : directFormatted;

    return {
      akun: finalAkun,
      metode: cleanMetode ? finalMetode : finalAkun,
    };
  }

  // Rule B: Jika kolom Akun kosong, jatuh balik (fallback) ke kolom Metode
  if (cleanMetode) {
    if (/^(cash|tunai|uang\s*tunai)$/i.test(cleanMetode)) {
      return { akun: 'Cash', metode: 'Cash' };
    }

    const detectedFromMetode = detectBankOrWalletFromText(cleanMetode, { allowBareDana: true });
    if (detectedFromMetode) {
      return {
        akun: detectedFromMetode.akun,
        metode: finalMetode || detectedFromMetode.akun,
      };
    }

    const formattedFromMetode = formatAccountDisplayName(cleanMetode);
    return {
      akun: formattedFromMetode,
      metode: finalMetode || formattedFromMetode,
    };
  }

  // Rule C: Jika kolom Akun dan Metode sama-sama kosong, gunakan 'Cash'
  return { akun: 'Cash', metode: 'Cash' };
}

export interface DetectedSavingsTarget {
  targetName: string;
  targetAmount: number;
  monthlyTarget?: number;
  distinctMonthCount?: number;
  targetDate?: string;
  account?: string;
}

/**
 * Scan all sheets in the Excel/CSV workbook for explicit savings target cells/labels.
 * Checks for labels matching /target|rencana|alokasi/i paired with /tabungan|saving|dana\s*darurat/i
 * in the same cell, row - 1, or col - 1, and extracts numeric values cleanly.
 */
export function scanWorkbookForSavingsTarget(workbook: XLSX.WorkBook): DetectedSavingsTarget | null {
  if (!workbook || !workbook.SheetNames || workbook.SheetNames.length === 0) return null;

  const targetKeywords = /target|rencana|alokasi/i;
  const savingsKeywords = /tabungan|saving|dana\s*darurat/i;

  const cleanNumericCandidate = (val: unknown): number => {
    if (typeof val === 'number') {
      return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
    }
    if (val === null || val === undefined) return 0;
    const str = String(val).trim();
    if (!str || str === '-' || str === ':') return 0;

    // Reject ISO dates or dates with slashes/dots like "2026-11-01" or "01/11/2026"
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(str) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(str)) {
      return 0;
    }

    const parsed = parseCurrencyString(str);
    if (parsed > 0) {
      if (parsed >= 2020 && parsed <= 2030 && !str.includes('.') && !str.includes(',') && !/rp|idr/i.test(str)) {
        return 0;
      }
      return parsed;
    }

    const match = str.match(/(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d{4,})/i);
    if (match && match[1]) {
      const fromMatch = parseCurrencyString(match[1]);
      if (fromMatch > 0) {
        if (fromMatch >= 2020 && fromMatch <= 2030 && !match[1].includes('.') && !match[1].includes(',') && !/rp|idr/i.test(str)) {
          return 0;
        }
        return fromMatch;
      }
    }
    return 0;
  };

  const getAdjacentAmount = (matrix: unknown[][], r: number, c: number): number => {
    const row = matrix[r] || [];

    // 1. Right cell (c + 1)
    let amt = cleanNumericCandidate(row[c + 1]);
    if (amt > 0) return amt;

    // 2. Right cell past colon/whitespace (c + 2)
    const nextValStr = String(row[c + 1] ?? '').trim();
    if (nextValStr === ':' || nextValStr === '') {
      amt = cleanNumericCandidate(row[c + 2]);
      if (amt > 0) return amt;
    }

    // 3. Below cell (r + 1, c)
    if (r + 1 < matrix.length) {
      const nextRow = matrix[r + 1] || [];
      amt = cleanNumericCandidate(nextRow[c]);
      if (amt > 0) return amt;

      // 4. Diagonal below-right (r + 1, c + 1)
      amt = cleanNumericCandidate(nextRow[c + 1]);
      if (amt > 0) return amt;

      // Below past colon
      if (String(nextRow[c] ?? '').trim() === ':') {
        amt = cleanNumericCandidate(nextRow[c + 1]);
        if (amt > 0) return amt;
      }
    }

    // 5. Check row - 1 right cell if label was in current row
    if (r - 1 >= 0) {
      const prevRow = matrix[r - 1] || [];
      amt = cleanNumericCandidate(prevRow[c + 1]);
      if (amt > 0) return amt;
    }

    return 0;
  };

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: true,
    });
    if (!matrix || matrix.length === 0) continue;

    for (let r = 0; r < matrix.length; r += 1) {
      const row = matrix[r];
      if (!row || !Array.isArray(row)) continue;

      for (let c = 0; c < row.length; c += 1) {
        const cellVal = String(row[c] ?? '').trim();
        if (!cellVal) continue;

        let isMatch = false;
        let matchedTitle = '';

        // Case 1: Same cell has both keywords
        if (targetKeywords.test(cellVal) && savingsKeywords.test(cellVal)) {
          isMatch = true;
          matchedTitle = cellVal;
        }
        // Case 2: Header row above (r - 1) paired with current row (r)
        else if (r > 0 && matrix[r - 1]) {
          const aboveVal = String(matrix[r - 1]?.[c] ?? '').trim();
          if (
            (targetKeywords.test(aboveVal) && savingsKeywords.test(cellVal)) ||
            (savingsKeywords.test(aboveVal) && targetKeywords.test(cellVal))
          ) {
            isMatch = true;
            matchedTitle = `${aboveVal} ${cellVal}`;
          }
        }
        // Case 3: Label cell to the left (c - 1) paired with current cell (c)
        if (!isMatch && c > 0) {
          const leftVal = String(row[c - 1] ?? '').trim();
          if (
            (targetKeywords.test(leftVal) && savingsKeywords.test(cellVal)) ||
            (savingsKeywords.test(leftVal) && targetKeywords.test(cellVal))
          ) {
            isMatch = true;
            matchedTitle = `${leftVal} ${cellVal}`;
          }
        }

        if (isMatch) {
          // Check if cell itself has the amount (e.g. "Target Tabungan: 300.000")
          let amount = 0;
          if (/(?:rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+/i.test(cellVal)) {
            amount = cleanNumericCandidate(cellVal);
          }

          // Otherwise look at adjacent cells (col + 1 or row + 1)
          if (amount <= 0) {
            amount = getAdjacentAmount(matrix, r, c);
          }

          if (amount > 0) {
            let cleanTitle = matchedTitle
              .replace(/[:=].*$/, '')
              .replace(/\(rp\)/gi, '')
              .replace(/\b(rp|idr)\b/gi, '')
              .replace(/\s+/g, ' ')
              .trim();

            if (!cleanTitle || cleanTitle.length > 40) {
              cleanTitle = 'Target Tabungan Bulanan';
            } else {
              cleanTitle = formatCategoryLabel(cleanTitle);
              if (!/target|rencana/i.test(cleanTitle)) {
                cleanTitle = `Target ${cleanTitle}`;
              }
            }

            return {
              targetName: cleanTitle || 'Target Tabungan Bulanan',
              targetAmount: amount,
              monthlyTarget: amount,
            };
          }
        }
      }
    }
  }

  return null;
}

export interface ParsedImportResult {
  fileName: string;
  fileType: 'XLSX' | 'XLS' | 'CSV';
  sheetName?: string;
  totalRowsRead: number;
  rows: ImportPreviewRow[];
  failedRows: { rowNumber: number; reason: string }[];
  error?: string;
  detectedSavingsTarget?: DetectedSavingsTarget;
}

export async function parseImportFile(
  file: File,
  existingTransactions: Transaction[] = []
): Promise<ParsedImportResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!['xlsx', 'xls', 'csv'].includes(ext)) {
    return {
      fileName: file.name,
      fileType: 'CSV',
      totalRowsRead: 0,
      rows: [],
      failedRows: [],
      error: 'Format file tidak didukung. Gunakan file .xlsx, .xls, atau .csv.',
    };
  }

  const fileType = ext === 'xlsx' ? 'XLSX' : ext === 'xls' ? 'XLS' : 'CSV';

  try {
    const sheetsToParse: { sheetName: string; matrix: unknown[][] }[] = [];
    let detectedSavingsTarget: DetectedSavingsTarget | null = null;

    if (fileType === 'CSV') {
      const text = await file.text();
      const workbook = XLSX.read(text, { type: 'string', raw: true });
      detectedSavingsTarget = scanWorkbookForSavingsTarget(workbook);
      const firstSheet = workbook.SheetNames[0];
      let matrix: unknown[][] = [];
      if (firstSheet) {
        matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[firstSheet], {
          header: 1,
          defval: '',
          raw: true,
        });
      }

      if (
        matrix.length > 0 &&
        matrix[0].length === 1 &&
        String(matrix[0][0] || '').includes(';')
      ) {
        matrix = parseSemicolonCsvFallback(text);
      }
      if (matrix.length > 0) {
        sheetsToParse.push({ sheetName: firstSheet || 'CSV Data', matrix });
      }
    } else {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
      detectedSavingsTarget = scanWorkbookForSavingsTarget(workbook);
      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        return {
          fileName: file.name,
          fileType,
          totalRowsRead: 0,
          rows: [],
          failedRows: [],
          error: 'Workbook Excel kosong atau tidak memiliki sheet.',
        };
      }

      // Prioritaskan sheet Transaksi/Transactions dan lewati sheet ringkasan/agregasi (Ringkasan, Per Hari, Summary, Rekap)
      const isSummarySheetName = (name: string) =>
        /summary|rekap|ringkasan|per\s*hari|per\s*bulan|harian|bulanan|dashboard|laporan|grafik|chart|kpi|overview|pivot/i.test(
          name.trim()
        );
      const isTransactionSheetName = (name: string) =>
        /^(transaksi|transactions|data\s*transaksi|detail\s*transaksi|riwayat\s*transaksi)$/i.test(
          name.trim()
        );

      const nonSummarySheets = workbook.SheetNames.filter((name) => !isSummarySheetName(name));
      const explicitTxSheets = nonSummarySheets.filter(isTransactionSheetName);
      const targetSheets =
        explicitTxSheets.length > 0
          ? explicitTxSheets
          : nonSummarySheets.length > 0
            ? nonSummarySheets
            : workbook.SheetNames;

      for (const sheetName of targetSheets) {
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) continue;
        const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: '',
          raw: true,
        });
        if (matrix && matrix.length > 0) {
          sheetsToParse.push({ sheetName, matrix });
        }
      }
    }

    if (sheetsToParse.length === 0) {
      return {
        fileName: file.name,
        fileType,
        totalRowsRead: 0,
        rows: [],
        failedRows: [],
        error: 'Tidak ditemukan sheet data yang dapat dibaca di dalam file.',
      };
    }

    const seenExplicitIds = new Set<string>();
    const existingOccurrenceCounts = new Map<string, number>();
    const existingSaldoSignatures = new Set<string>();
    existingTransactions.forEach((tx) => {
      const sig = buildRowSignature({
        tanggal: tx.tanggal,
        tipe: tx.tipe,
        kategori: tx.kategori,
        jenisPengeluaran: String(tx.jenisPengeluaran || ''),
        metode: tx.metode,
        akun: tx.akun,
        masuk: tx.masuk,
        keluar: tx.keluar,
        keterangan: tx.keterangan,
      });
      existingOccurrenceCounts.set(sig, (existingOccurrenceCounts.get(sig) || 0) + 1);
      if (typeof tx.importedSaldo === 'number' && !Number.isNaN(tx.importedSaldo)) {
        existingSaldoSignatures.add(`${sig}|${tx.importedSaldo}`);
      }
    });

    const fileOccurrenceCounts = new Map<string, number>();
    const previewRows: ImportPreviewRow[] = [];
    const failedRows: { rowNumber: number; reason: string }[] = [];
    const processedSheetNames: string[] = [];
    let totalRowsRead = 0;

    for (const { sheetName, matrix } of sheetsToParse) {
      if (!matrix || matrix.length < 2) continue;

      const headerIdx = findHeaderRowIndex(matrix);
      if (headerIdx === -1) {
        // Bukan tabel transaksi atau tidak memiliki header tanggal & kolom nominal/masuk/keluar
        continue;
      }

      const rawHeaders = (matrix[headerIdx] || []).map((h) => String(h ?? ''));
      const normalizedHeaders = rawHeaders.map(normalizeHeader);

      const hasTanggal = normalizedHeaders.includes('tanggal');
      const hasKeterangan =
        normalizedHeaders.includes('keterangan') || normalizedHeaders.includes('judul');
      const hasMasuk = normalizedHeaders.includes('masuk');
      const hasKeluar = normalizedHeaders.includes('keluar');
      const hasNominal = normalizedHeaders.includes('nominal');

      if (!hasTanggal || (!hasMasuk && !hasKeluar && !hasNominal)) {
        continue;
      }

      processedSheetNames.push(sheetName);
      let lastValidDate: string | null = null;
      const sheetFallbackDate =
        inferFallbackDateFromText(sheetName) || inferFallbackDateFromPreamble(matrix, headerIdx);
      const hasTypeColumn =
        normalizedHeaders.includes('tipe') || normalizedHeaders.includes('jenis');

      for (let i = headerIdx + 1; i < matrix.length; i += 1) {
        const rowValues = matrix[i];
        if (!rowValues || rowValues.every((v) => String(v ?? '').trim() === '')) {
          continue;
        }

        if (isTotalRow(rowValues)) {
          continue;
        }

        const record: Record<string, unknown> = {};
        normalizedHeaders.forEach((key, idx) => {
          if (key) record[key] = rowValues[idx];
        });

        const isAdjustmentRow = (val: unknown): boolean => {
          const lower = String(val ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
          if (!lower) return false;
          return (
            lower === 'transfer & koreksi' ||
            lower === 'transfer dan koreksi' ||
            lower.includes('transfer & koreksi') ||
            lower.includes('koreksi saldo')
          );
        };

        // Saring ketat baris ringkasan / koreksi saldo / transfer & koreksi sebelum menyentuh lastValidDate
        if (
          isSummaryFieldKeyword(record.tanggal) ||
          isSummaryFieldKeyword(record.kategori) ||
          isSummaryFieldKeyword(record.tipe) ||
          isSummaryFieldKeyword(record.jenis) ||
          isAdjustmentRow(record.tipe) ||
          isAdjustmentRow(record.jenis) ||
          isAdjustmentRow(record.jenisPengeluaran) ||
          isAdjustmentRow(record.kategori)
        ) {
          continue;
        }

        totalRowsRead += 1;

        const issues: string[] = [];

        const isIncomeTypeVal = (val: string): boolean => {
          const v = val.trim().toLowerCase();
          if (!v) return false;
          return (
            v === 'pemasukan' ||
            v === 'masuk' ||
            v === 'income' ||
            v === 'in' ||
            v === 'kredit' ||
            v === 'credit' ||
            /^(pemasukan|masuk|income|kredit|credit|\+|in\b|terima|diterima)$/i.test(v) ||
            /\b(pemasukan|masuk|income|kredit)\b/i.test(v)
          );
        };

        const isExpenseTypeVal = (val: string): boolean => {
          const v = val.trim().toLowerCase();
          if (!v) return false;
          return (
            v === 'pengeluaran' ||
            v === 'keluar' ||
            v === 'expense' ||
            v === 'out' ||
            v === 'debit' ||
            v === 'debet' ||
            /^(pengeluaran|keluar|expense|debit|debet|-|out\b|bayar|beli|potong)$/i.test(v) ||
            /\b(pengeluaran|keluar|expense|debit|debet)\b/i.test(v)
          );
        };

        const rawTipeVal = String(record.tipe ?? '').trim();
        const rawJenisColVal = String(record.jenis ?? '').trim();
        const rawJenisPengVal = String(record.jenisPengeluaran ?? '').trim();
        const effectiveRawTipe =
          rawTipeVal ||
          (isIncomeTypeVal(rawJenisColVal) || isExpenseTypeVal(rawJenisColVal)
            ? rawJenisColVal
            : '');

        let masuk = hasMasuk ? parseCurrencyString(record.masuk) : 0;
        let keluar = hasKeluar ? parseCurrencyString(record.keluar) : 0;

        // Auto-split nominal rupiah tunggal (Nominal / Jumlah / Amount).
        // Universal: kalau kolom Jenis tidak jelas, pakai tanda Jumlah
        // Bertanda (ekspor Cashew: + = pemasukan, - = pengeluaran) sebagai
        // penentu — sebelumnya kolom ini diabaikan total (ignoredSignedAmount).
        if (hasNominal && masuk === 0 && keluar === 0) {
          const nomVal = parseCurrencyString(record.nominal);
          const signedRaw = record.ignoredSignedAmount;
          const signedVal =
            typeof signedRaw === 'number'
              ? signedRaw
              : parseCurrencyString(signedRaw, true);

          if (isIncomeTypeVal(effectiveRawTipe)) {
            masuk = nomVal;
            keluar = 0;
          } else if (isExpenseTypeVal(effectiveRawTipe)) {
            keluar = nomVal;
            masuk = 0;
          } else if (signedVal > 0) {
            masuk = nomVal;
            keluar = 0;
          } else if (signedVal < 0) {
            keluar = nomVal;
            masuk = 0;
          } else {
            const katLower = String(record.kategori || '').toLowerCase().trim();
            if (/gaji|pemasukan|salary|income|uang saku|bonus/.test(katLower)) {
              masuk = nomVal;
              keluar = 0;
            } else {
              keluar = nomVal;
              masuk = 0;
            }
          }
        }

        const hasValidAmount = masuk > 0 || keluar > 0;
        const hasValidType =
          isIncomeTypeVal(effectiveRawTipe) ||
          isExpenseTypeVal(effectiveRawTipe) ||
          (hasMasuk && masuk > 0) ||
          (hasKeluar && keluar > 0) ||
          (!hasTypeColumn && hasValidAmount);

        const activeFallbackDate: string | null = lastValidDate || sheetFallbackDate;
        const activeFallbackYear: number = activeFallbackDate
          ? Number(activeFallbackDate.slice(0, 4))
          : new Date().getFullYear();

        const rawTanggalStr = String(record.tanggal ?? '').trim();
        const isBlankTanggal = rawTanggalStr === '' || rawTanggalStr === '-';
        let tanggal: string = isBlankTanggal
          ? ''
          : normalizeDate(record.tanggal, activeFallbackYear);

        if (tanggal) {
          lastValidDate = tanggal;
        } else if (isBlankTanggal && hasValidAmount && hasValidType) {
          // Forward-fill sel tanggal yang digabung (merged cells) atau kosong dari transaksi valid sebelumnya
          tanggal = lastValidDate || sheetFallbackDate || '';
          if (!lastValidDate && tanggal) {
            lastValidDate = tanggal;
          }
        }

        if (!tanggal) {
          issues.push(`Tanggal tidak valid (${String(record.tanggal || 'kosong')})`);
        }

        if (masuk === 0 && keluar === 0) {
          issues.push('Pemasukan dan Pengeluaran bernilai 0');
        }

        let tipe: TransactionType = 'Pengeluaran';
        if (isIncomeTypeVal(effectiveRawTipe)) {
          tipe = 'Pemasukan';
        } else if (isExpenseTypeVal(effectiveRawTipe)) {
          tipe = 'Pengeluaran';
        } else if (masuk > 0 && keluar === 0) {
          tipe = 'Pemasukan';
        } else {
          tipe = 'Pengeluaran';
        }

        const rawKetCol = String(record.keterangan ?? '').trim();
        const judulRaw = String(record.judul ?? '').trim();
        const keteranganRaw = rawKetCol || judulRaw;

        // Kategori dinormalisasi rapi
        const rawCat = String(record.kategori ?? '').trim();
        const kategori = normalizeImportedCategory(rawCat, keteranganRaw || judulRaw, tipe);

        // Deteksi metode pembayaran & akun universal
        const akunRaw = String(record.akun ?? '').trim();
        const metodeRaw = String(record.metode ?? '').trim();
        const paymentAcc = detectPaymentAndAccount({
          akunRaw,
          metodeRaw,
          keterangan: keteranganRaw,
          judul: judulRaw,
          kategori,
          masuk,
          keluar,
        });

        const akun = paymentAcc.akun;
        const metode = paymentAcc.metode;

        const keterangan =
          rawKetCol && judulRaw && rawKetCol.toLowerCase() !== judulRaw.toLowerCase()
            ? `${judulRaw} - ${rawKetCol}`
            : keteranganRaw || kategori;
        if (!hasKeterangan || !keteranganRaw) {
          issues.push('Keterangan kosong');
        }

        const rawJenis =
          rawJenisPengVal ||
          (!isIncomeTypeVal(rawJenisColVal) && !isExpenseTypeVal(rawJenisColVal)
            ? rawJenisColVal
            : '');
        const jenisPengeluaran = normalizeExpenseNatureFromImport({
          rawJenis,
          kategori,
          keterangan,
          tipe,
        });

        const rawBulan = String(record.bulan ?? '').trim();
        const bulanKeyFromRaw = rawBulan ? parseBulanToPeriodKey(rawBulan) : '';
        const monthKey = getMonthKey(tanggal) || bulanKeyFromRaw;
        const bulan = rawBulan || (monthKey ? getMonthLabel(monthKey) : '');

        const importedSaldo =
          record.saldo !== undefined && String(record.saldo).trim() !== ''
            ? parseCurrencyString(record.saldo, true)
            : undefined;

        const transferIdRaw = String(record.transferId ?? '').trim();
        const explicitId = String(record.id ?? '').trim();

        const rowSig = buildRowSignature({
          tanggal: tanggal || '-',
          tipe,
          kategori,
          jenisPengeluaran: String(jenisPengeluaran),
          metode,
          akun,
          masuk,
          keluar,
          keterangan,
        });
        const occCount = (fileOccurrenceCounts.get(rowSig) || 0) + 1;
        fileOccurrenceCounts.set(rowSig, occCount);

        const existingCount = existingOccurrenceCounts.get(rowSig) || 0;
        const saldoDup =
          typeof importedSaldo === 'number' &&
          !Number.isNaN(importedSaldo) &&
          existingSaldoSignatures.has(`${rowSig}|${importedSaldo}`);

        let isDuplicate = false;
        if (explicitId) {
          if (seenExplicitIds.has(explicitId)) {
            isDuplicate = true;
            issues.push(`ID duplikat (${explicitId})`);
          } else {
            seenExplicitIds.add(explicitId);
          }
        }
        if (!isDuplicate && (existingCount >= occCount || saldoDup)) {
          isDuplicate = true;
          issues.push('Transaksi duplikat (sudah tersimpan sebelumnya)');
        }

        let status: ImportPreviewRow['status'] = 'Valid';
        if (!tanggal) {
          status = 'Invalid';
          failedRows.push({
            rowNumber: previewRows.length + failedRows.length + 1,
            reason: `[${sheetName}] Tanggal tidak terbaca: "${String(record.tanggal ?? '')}"`,
          });
        } else if (masuk === 0 && keluar === 0) {
          status = 'Invalid';
          failedRows.push({
            rowNumber: previewRows.length + failedRows.length + 1,
            reason: `[${sheetName}] Nominal pemasukan dan pengeluaran keduanya 0`,
          });
        } else if (issues.length > 0) {
          status = 'Warning';
        }

        previewRows.push({
          rowNumber: previewRows.length + failedRows.length + 1,
          tanggal: tanggal || '-',
          tipe,
          kategori,
          metode,
          akun,
          masuk,
          keluar,
          keterangan,
          jenisPengeluaran,
          bulan,
          importedSaldo,
          transferId: transferIdRaw || undefined,
          status,
          issues,
          isDuplicate,
        });
      }
    }

    if (previewRows.length === 0) {
      return {
        fileName: file.name,
        fileType,
        sheetName: processedSheetNames.join(', ') || undefined,
        totalRowsRead,
        rows: [],
        failedRows,
        error:
          'Import gagal: kolom "Tanggal", "Keterangan", "Pemasukan", "Pengeluaran", atau "Nominal" tidak ditemukan pada sheet data.',
      };
    }

    // Pasangkan baris Transfer / Setor Tabungan dengan transferId yang sama tanpa menambah baris baru
    const validRows = previewRows.filter((r) => r.status !== 'Invalid');
    const unmatchedTransferOut: ImportPreviewRow[] = [];
    const unmatchedSavingsOut: ImportPreviewRow[] = [];
    let trfSeq = 1;
    let savSeq = 1;

    validRows.forEach((row) => {
      if (row.transferId) return;
      const jenisLower = String(row.jenisPengeluaran).toLowerCase();
      const katLower = row.kategori.toLowerCase();
      const ketLower = row.keterangan.toLowerCase();
      const akunCompact = row.akun.toLowerCase().replace(/\s+/g, '');

      const isTransfer =
        jenisLower === 'transfer' || katLower === 'transfer' || ketLower.includes('top up');
      const isSavings =
        jenisLower === 'tabungan' ||
        katLower === 'tabungan' ||
        katLower.includes('tabungan') ||
        ketLower.includes('setor tabungan') ||
        ketLower.includes('tabungan');

      if (isTransfer) {
        if (akunCompact === 'cash' && row.keluar > 0 && row.masuk === 0) {
          unmatchedTransferOut.push(row);
        } else if (
          // Generik: tujuan transfer adalah akun non-tunai mana pun,
          // bukan hanya ShopeePay / Rekening & E-Wallet.
          akunCompact !== 'cash' &&
          row.masuk > 0 &&
          row.keluar === 0
        ) {
          const matchIdx = unmatchedTransferOut.findIndex(
            (src) => src.tanggal === row.tanggal && src.keluar === row.masuk && !src.transferId
          );
          if (matchIdx >= 0) {
            const pairId = `TRF-${row.tanggal.replace(/-/g, '')}-${row.masuk}-${trfSeq++}`;
            unmatchedTransferOut[matchIdx].transferId = pairId;
            row.transferId = pairId;
          }
        }
      } else if (isSavings) {
        if (akunCompact === 'cash' && row.keluar > 0 && row.masuk === 0) {
          unmatchedSavingsOut.push(row);
        } else if (
          // Generik: tujuan setor tabungan adalah akun non-tunai mana pun
          // yang tertulis di file (BCA, DANA, SeaBank, dsb.) — jangan
          // pernah menebak SeaBank kalau file tidak menyebutnya.
          akunCompact !== 'cash' &&
          row.masuk > 0 &&
          row.keluar === 0
        ) {
          const matchIdx = unmatchedSavingsOut.findIndex(
            (src) => src.tanggal === row.tanggal && src.keluar === row.masuk && !src.transferId
          );
          if (matchIdx >= 0) {
            const pairId = `SAV-${row.tanggal.replace(/-/g, '')}-${row.masuk}-${savSeq++}`;
            unmatchedSavingsOut[matchIdx].transferId = pairId;
            row.transferId = pairId;
          }
        }
      }
    });

    return {
      fileName: file.name,
      fileType,
      sheetName: processedSheetNames.join(', ') || undefined,
      totalRowsRead,
      rows: previewRows,
      failedRows,
      detectedSavingsTarget: detectedSavingsTarget || undefined,
    };
  } catch (err) {
    return {
      fileName: file.name,
      fileType,
      totalRowsRead: 0,
      rows: [],
      failedRows: [],
      error: `Gagal membaca file: ${err instanceof Error ? err.message : 'Kesalahan tidak diketahui'}`,
    };
  }
}

export function buildAccountsFromTransactions(
  rows: (Pick<Transaction, 'akun' | 'kategori' | 'jenisPengeluaran' | 'keterangan'> &
    Partial<Pick<Transaction, 'metode' | 'masuk' | 'keluar'>>)[]
): Account[] {
  const result: Account[] = [];
  const seen = new Set<string>();

  const addAcc = (name: string, type: Account['type'], note: string) => {
    const key = name.toLowerCase().trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push({
      id: key === 'cash' ? 'acc-cash' : `acc-${key.replace(/[^a-z0-9]+/g, '-')}`,
      name,
      type,
      initialBalance: 0,
      note,
    });
  };

  rows.forEach((r) => {
    const rawAkun = (r.akun || '').trim().replace(/\s+/g, ' ');
    const rawMetode = (r.metode || '').trim().replace(/\s+/g, ' ');
    const candidate = rawAkun || rawMetode || 'Cash';
    const lower = candidate.toLowerCase();

    if (/^(cash|tunai|uang\s*tunai)$/i.test(lower)) {
      addAcc('Cash', 'Cash', 'Dompet tunai harian');
      return;
    }

    const formatted = formatAccountDisplayName(candidate);
    const type = classifyAccountType(formatted, rawMetode);
    const note =
      type === 'Cash'
        ? 'Dompet tunai harian'
        : type === 'Bank'
          ? `Rekening bank ${formatted}`
          : `Dompet / akun digital ${formatted}`;
    addAcc(formatted, type, note);
  });

  // Urutkan akun bertipe Cash di awal, lalu semua akun digital/bank lainnya sesuai urutan kemunculan
  return result.sort((a, b) => {
    if (a.type === 'Cash' && b.type !== 'Cash') return -1;
    if (b.type === 'Cash' && a.type !== 'Cash') return 1;
    return 0;
  });
}

/**
 * Auto-Balancing Per-Account Running-Balance Floor:
 * Menghitung running balance kronologis (kumulatif Pemasukan - Pengeluaran) secara independen
 * untuk SETIAP akun (Cash dan seluruh akun digital/bank/e-wallet).
 * Jika suatu akun pernah menyentuh angka negatif pada titik terendahnya (`minRunningBalance < 0`)
 * atau berakhir negatif (`endingBalance < 0`), saldo awal akun (`initialBalance`) otomatis dinaikkan
 * sebesar `Math.max(0, -minRunningBalance, -endingBalance)` tanpa menyuntikkan transaksi fiktif.
 */
export function applyAutoBalancingToAccounts(params: {
  accounts: Account[];
  transactions: Transaction[];
}): Account[] {
  const { accounts, transactions } = params;
  const sorted = sortTransactionsChronological(transactions);
  const runningMap = new Map<string, number>();
  const minRunningMap = new Map<string, number>();
  const totalInMap = new Map<string, number>();
  const totalOutMap = new Map<string, number>();

  accounts.forEach((acc) => {
    const key = acc.name.toLowerCase().trim();
    runningMap.set(key, 0);
    minRunningMap.set(key, 0);
    totalInMap.set(key, 0);
    totalOutMap.set(key, 0);
  });

  const applyDelta = (rawAccountName: string, delta: number, masuk: number, keluar: number) => {
    if (!delta && !masuk && !keluar) return;
    const trimmed = (rawAccountName || '').trim().replace(/\s+/g, ' ');
    const resolvedName =
      !trimmed || /^(cash|tunai|uang\s*tunai)$/i.test(trimmed) ? 'Cash' : formatAccountDisplayName(trimmed);
    const key = resolvedName.toLowerCase().trim();
    
    if (!runningMap.has(key)) {
      runningMap.set(key, 0);
      minRunningMap.set(key, 0);
      totalInMap.set(key, 0);
      totalOutMap.set(key, 0);
    }

    const nextVal = (runningMap.get(key) ?? 0) + delta;
    runningMap.set(key, nextVal);
    const prevMin = minRunningMap.get(key) ?? 0;
    if (nextVal < prevMin) {
      minRunningMap.set(key, nextVal);
    }
    totalInMap.set(key, (totalInMap.get(key) ?? 0) + masuk);
    totalOutMap.set(key, (totalOutMap.get(key) ?? 0) + keluar);
  };

  const transferIdGroups = new Map<string, Transaction[]>();
  sorted.forEach((t) => {
    if (t.transferId) {
      const arr = transferIdGroups.get(t.transferId) || [];
      arr.push(t);
      transferIdGroups.set(t.transferId, arr);
    }
  });

  const isDigitalBucketKey = (k: string) =>
    k === 'rekening&e-wallet' ||
    k === 'rekening&ewallet' ||
    k === 'rekeningewallet' ||
    k === 'shopeepay';

  const defaultDigitalAccName =
    accounts.find((a) => isDigitalBucketKey(a.name.toLowerCase().replace(/\s+/g, '')))?.name ||
    'Rekening & E-Wallet';

  const transferInPool = new Map<string, number>();
  sorted.forEach((t) => {
    if (t.transferId) return;
    const akunKey = (t.akun || '').toLowerCase().replace(/\s+/g, '');
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    if (isTransferTransaction(t) && isDigitalBucketKey(akunKey) && masuk > 0 && keluar === 0) {
      const k = `${t.tanggal}|${masuk}`;
      transferInPool.set(k, (transferInPool.get(k) || 0) + 1);
    }
  });
  const remainingTransferInForCash = new Map(transferInPool);

  sorted.forEach((t) => {
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    const akunRaw = (t.akun || '').trim().replace(/\s+/g, ' ');
    const metodeRaw = (t.metode || '').trim().replace(/\s+/g, ' ');

    if (t.transferId) {
      const group = transferIdGroups.get(t.transferId) || [];
      if (group.length >= 2) {
        applyDelta(akunRaw || metodeRaw || 'Cash', masuk - keluar, masuk, keluar);
        return;
      }
    }

    if (
      isTransferTransaction(t) &&
      (t.keterangan || '').toLowerCase().includes('top up shopeepay') &&
      keluar > 0 &&
      masuk === 0
    ) {
      applyDelta(akunRaw || metodeRaw || 'Cash', -keluar, 0, keluar);
      const key = `${t.tanggal}|${keluar}`;
      const pairedIn = remainingTransferInForCash.get(key) || 0;
      if (pairedIn > 0) {
        remainingTransferInForCash.set(key, pairedIn - 1);
      } else {
        applyDelta(defaultDigitalAccName, keluar, keluar, 0);
      }
      return;
    }

    applyDelta(akunRaw || metodeRaw || 'Cash', masuk - keluar, masuk, keluar);
  });

  const totalUangMasuk = transactions
    .filter((t) => !isTransferTransaction(t) && !isSavingsTransaction(t))
    .reduce((sum, t) => sum + (Number(t.masuk) || 0), 0);
  const totalUangKeluar = transactions
    .filter((t) => !isTransferTransaction(t) && !isSavingsTransaction(t))
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);
  const totalNet = Math.max(0, totalUangMasuk - totalUangKeluar);

  interface AccountImportItem {
    id: string;
    name: string;
    type: Account['type'];
    key: string;
    baseInitial: number;
    rawFinal: number;
    note: string;
  }

  const allItems: AccountImportItem[] = [];
  const processedKeys = new Set<string>();

  accounts.forEach((acc) => {
    const key = acc.name.toLowerCase().trim();
    processedKeys.add(key);
    const rawFinal = (totalInMap.get(key) ?? 0) - (totalOutMap.get(key) ?? 0);
    allItems.push({
      id: acc.id,
      name: acc.name,
      type: acc.type,
      key,
      baseInitial: Number(acc.initialBalance) || 0,
      rawFinal,
      note: acc.note || (acc.type === 'Cash' ? 'Dompet tunai harian' : `Akun ${acc.name}`),
    });
  });

  runningMap.forEach((_, key) => {
    if (processedKeys.has(key)) return;
    processedKeys.add(key);
    const rawFinal = (totalInMap.get(key) ?? 0) - (totalOutMap.get(key) ?? 0);
    const originalName = key === 'cash' ? 'Cash' : formatAccountDisplayName(key);
    const type = key === 'cash' || /cash|tunai|dompet/i.test(key) ? 'Cash' : classifyAccountType(originalName);
    allItems.push({
      id: key === 'cash' ? 'acc-cash' : `acc-${key.replace(/[^a-z0-9]+/g, '-')}`,
      name: originalName,
      type,
      key,
      baseInitial: 0,
      rawFinal,
      note: type === 'Cash' ? 'Dompet tunai harian' : `Akun ${type} ${originalName}`,
    });
  });

  const effectiveBalances = new Map<string, number>();

  if (totalNet === 0) {
    allItems.forEach((item) => {
      effectiveBalances.set(item.key, 0);
    });
  } else {
    // 1. Deficit accounts are clamped to 0
    allItems.forEach((item) => {
      if (item.rawFinal <= 0) {
        effectiveBalances.set(item.key, 0);
      }
    });

    // 2. Surplus accounts get proportional allocation of totalNet via Largest Remainder Method
    const surplusItems = allItems.filter((item) => item.rawFinal > 0);
    const sumSurplus = surplusItems.reduce((sum, item) => sum + item.rawFinal, 0);

    if (sumSurplus > 0) {
      interface RemainderEntry {
        key: string;
        floor: number;
        remainder: number;
        index: number;
      }

      const entries: RemainderEntry[] = surplusItems.map((item, idx) => {
        const exactQuota = (item.rawFinal / sumSurplus) * totalNet;
        const floor = Math.floor(exactQuota);
        const remainder = exactQuota - floor;
        return { key: item.key, floor, remainder, index: idx };
      });

      const sumFloors = entries.reduce((sum, e) => sum + e.floor, 0);
      let remainderDiff = Math.max(0, Math.round(totalNet - sumFloors));

      entries.sort((a, b) => {
        if (b.remainder !== a.remainder) return b.remainder - a.remainder;
        return a.index - b.index;
      });

      entries.forEach((entry) => {
        let allocated = entry.floor;
        if (remainderDiff > 0) {
          allocated += 1;
          remainderDiff -= 1;
        }
        effectiveBalances.set(entry.key, allocated);
      });
    } else {
      const cashItem = allItems.find((item) => item.key === 'cash') || allItems[0];
      if (cashItem) {
        effectiveBalances.set(cashItem.key, totalNet);
      }
    }
  }

  const resultAccounts: Account[] = allItems.map((item) => {
    const effective = effectiveBalances.get(item.key) ?? 0;
    const initialBalance = Math.max(0, effective - item.rawFinal);
    return {
      id: item.id,
      name: item.name,
      type: item.type,
      initialBalance,
      note: item.note,
    };
  });

  return resultAccounts.sort((a, b) => {
    if (a.type === 'Cash' && b.type !== 'Cash') return -1;
    if (b.type === 'Cash' && a.type !== 'Cash') return 1;
    return a.name.localeCompare(b.name);
  });
}

export function isMatchedSavingsRow(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan'>
): boolean {
  const kat = (t.kategori || '').toLowerCase().trim();
  const jenis = String(t.jenisPengeluaran || '').toLowerCase().trim();
  const ket = (t.keterangan || '').toLowerCase().trim();

  if (kat === 'tabungan' || jenis === 'tabungan') {
    return true;
  }

  // Exclude general salary, revenue, or payroll unless explicitly marked as savings/investment
  if (
    /\b(gaji|salary|uang\s*saku|omset|penjualan|thr)\b/i.test(ket) &&
    !/tabungan|saving|deposito|reksadana/i.test(ket)
  ) {
    return false;
  }
  if (
    /\b(gaji|salary|omset|penjualan)\b/i.test(kat) &&
    !/tabungan|saving|deposito|reksadana/i.test(kat)
  ) {
    return false;
  }

  return (
    kat.includes('tabungan') ||
    kat.includes('saving') ||
    kat.includes('deposito') ||
    kat.includes('reksadana') ||
    /tabungan|saving|bunga\s*tabungan|deposito|reksadana/i.test(ket) ||
    isSavingsTransaction(t)
  );
}

export function isPrincipalSavingsDepositRow(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan'>
): boolean {
  const kat = (t.kategori || '').toLowerCase().trim();
  const jenis = String(t.jenisPengeluaran || '').toLowerCase().trim();
  const ket = (t.keterangan || '').toLowerCase().trim();

  if (
    /\b(bunga|interest|pajak\s*bunga|adm\s*bank|biaya\s*admin)\b/i.test(ket) ||
    /\b(bunga|interest|pajak\s*bunga)\b/i.test(kat)
  ) {
    return false;
  }
  if (
    /\b(gaji|salary|uang\s*saku|omset|penjualan|thr|cashback|bonus|hadiah)\b/i.test(ket) &&
    !/setor\s*tabungan|deposito|reksadana/i.test(ket)
  ) {
    return false;
  }
  if (
    /\b(gaji|salary|omset|penjualan)\b/i.test(kat) &&
    !/tabungan|saving|deposito|reksadana/i.test(kat)
  ) {
    return false;
  }

  return (
    kat === 'tabungan' ||
    kat.includes('tabungan') ||
    kat.includes('saving') ||
    kat.includes('deposito') ||
    kat.includes('reksadana') ||
    jenis === 'tabungan' ||
    /tabungan|saving|deposito|reksadana|dana\s*darurat/i.test(ket) ||
    isSavingsTransaction(t)
  );
}

export function dedupeSavingsDepositTotal(
  rows: (Pick<Transaction, 'tanggal' | 'akun' | 'masuk' | 'keluar'> & { transferId?: string })[]
): number {
  if (rows.length === 0) return 0;
  const byTransferId = new Map<string, typeof rows>();
  const noTransferId: typeof rows = [];

  rows.forEach((r) => {
    if (r.transferId) {
      const list = byTransferId.get(r.transferId) || [];
      list.push(r);
      byTransferId.set(r.transferId, list);
    } else {
      noTransferId.push(r);
    }
  });

  let total = 0;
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

  const cashOutPairs = new Map<string, number>();
  const bankInPairs = new Map<string, number>();

  noTransferId.forEach((r) => {
    const akun = (r.akun || '').toLowerCase().trim();
    const isCash = akun === 'cash' || akun === 'tunai';
    const masuk = Number(r.masuk) || 0;
    const keluar = Number(r.keluar) || 0;
    if (isCash && keluar > 0) {
      const k = `${r.tanggal}|${keluar}`;
      cashOutPairs.set(k, (cashOutPairs.get(k) || 0) + 1);
    } else if (!isCash && masuk > 0) {
      const k = `${r.tanggal}|${masuk}`;
      bankInPairs.set(k, (bankInPairs.get(k) || 0) + 1);
    }
  });

  const skipCashCount = new Map<string, number>();
  cashOutPairs.forEach((cashCount, key) => {
    const bCount = bankInPairs.get(key) || 0;
    const paired = Math.min(cashCount, bCount);
    if (paired > 0) skipCashCount.set(key, paired);
  });

  noTransferId.forEach((r) => {
    const akun = (r.akun || '').toLowerCase().trim();
    const isCash = akun === 'cash' || akun === 'tunai';
    const masuk = Number(r.masuk) || 0;
    const keluar = Number(r.keluar) || 0;
    const amt = keluar > 0 ? keluar : masuk;
    if (isCash && keluar > 0) {
      const k = `${r.tanggal}|${keluar}`;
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

export function computeTypicalMonthlyDepositTarget(depositTotals: number[]): number {
  const positives = depositTotals.filter((v) => Number.isFinite(v) && v > 0);
  if (positives.length === 0) return 0;

  const freq = new Map<number, number>();
  positives.forEach((v) => {
    freq.set(v, (freq.get(v) || 0) + 1);
  });

  let bestVal = positives[positives.length - 1];
  let bestCount = 0;
  freq.forEach((count, val) => {
    if (count > bestCount || (count === bestCount && val > bestVal)) {
      bestCount = count;
      bestVal = val;
    }
  });
  return bestVal;
}

export function detectDominantSavingsAccount(
  rows: Pick<Transaction, 'akun' | 'masuk' | 'keluar'>[],
  explicitAccount?: string | null
): string {
  if (explicitAccount && explicitAccount.trim()) {
    return formatAccountDisplayName(explicitAccount.trim());
  }
  if (!rows || rows.length === 0) return 'Cash';

  const stats = new Map<
    string,
    { displayName: string; count: number; volume: number; isCash: boolean }
  >();

  rows.forEach((r) => {
    const raw = (r.akun || '').trim();
    if (!raw) return;
    const lower = raw.toLowerCase();
    const isCashTerm = lower === 'cash' || lower === 'tunai' || lower === 'uang tunai';
    if (!isCashTerm && GENERIC_PAYMENT_TERMS.has(lower)) {
      return;
    }
    const displayName = isCashTerm ? 'Cash' : formatAccountDisplayName(raw);
    const normKey = displayName.toLowerCase();
    const isCash = normKey === 'cash';
    const amt = Math.max(0, Number(r.masuk) || 0, Number(r.keluar) || 0);
    const prev = stats.get(normKey);
    if (prev) {
      prev.count += 1;
      prev.volume += amt;
    } else {
      stats.set(normKey, { displayName, count: 1, volume: amt, isCash });
    }
  });

  if (stats.size === 0) return 'Cash';

  const ranked = Array.from(stats.values()).sort((a, b) => {
    const aGenericTabungan = a.displayName.toLowerCase() === 'tabungan';
    const bGenericTabungan = b.displayName.toLowerCase() === 'tabungan';
    if (aGenericTabungan !== bGenericTabungan) return aGenericTabungan ? 1 : -1;

    if (b.count !== a.count) return b.count - a.count;
    if (b.volume !== a.volume) return b.volume - a.volume;
    if (a.isCash !== b.isCash) return a.isCash ? 1 : -1;
    return 0;
  });

  return ranked[0]?.displayName || 'Cash';
}

export function buildImportSummary(params: {
  parsed: ParsedImportResult;
  importedRows: ImportPreviewRow[];
  skippedDuplicateCount?: number;
  balanceMode?: 'auto' | 'pure';
}): ImportSummary {
  const { parsed, importedRows, skippedDuplicateCount = 0, balanceMode = 'pure' } = params;
  const dates = importedRows
    .map((r) => r.tanggal)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const earliestDate = dates[0] || '-';
  const latestDate = dates[dates.length - 1] || '-';

  const monthCountsMap = new Map<string, number>();
  importedRows.forEach((r) => {
    const mk = getMonthKey(r.tanggal) || parseBulanToPeriodKey(r.bulan);
    if (mk) {
      monthCountsMap.set(mk, (monthCountsMap.get(mk) || 0) + 1);
    }
  });

  const tempTx: Transaction[] = importedRows.map((r, idx) => ({
    id: idx + 1,
    tanggal: r.tanggal,
    tipe: r.tipe,
    kategori: r.kategori,
    metode: r.metode,
    akun: r.akun,
    masuk: r.masuk,
    keluar: r.keluar,
    keterangan: r.keterangan,
    jenisPengeluaran: r.jenisPengeluaran,
    bulan: r.bulan,
    importedSaldo: r.importedSaldo,
    transferId: r.transferId,
  }));

  const rawDerivedAccounts = buildAccountsFromTransactions(tempTx);
  const derivedAccounts =
    balanceMode === 'auto'
      ? applyAutoBalancingToAccounts({ accounts: rawDerivedAccounts, transactions: tempTx })
      : rawDerivedAccounts;
  const accSummary = computeAccountBalances(derivedAccounts, tempTx, {
    autoBalanceEnabled: balanceMode === 'auto',
  });
  const kpi = computeKpis(tempTx);
  const balanced = rebalanceLiquidBalances({
    cashBalance: accSummary.cashBalance,
    digitalBalance: accSummary.digitalBalance,
    seaBankBalance: accSummary.seaBankBalance,
    netCashflow: kpi.balance,
  });
  const validation = validateFinanceDataset(tempTx, derivedAccounts, { skippedDuplicateCount });

  const perMonthCounts = Array.from(monthCountsMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([periodKey, count]) => ({
      periodKey,
      periodLabel: getMonthLabel(periodKey),
      count,
    }));

  const getLastDayOfMonthISO = (periodKey: string): string => {
    const match = periodKey.match(/^(\d{4})-(\d{2})$/);
    if (!match) return '';
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const lastDay = new Date(year, month, 0).getDate();
    return `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`;
  };

  // Unified savings-row matcher: matches Kategori/Jenis = Tabungan OR Keterangan matching savings/interest/deposito/reksadana
  const detectedSavingsRows = importedRows.filter((r) => {
    const amt = (Number(r.masuk) || 0) > 0 ? Number(r.masuk) : Number(r.keluar) || 0;
    return amt > 0 && isMatchedSavingsRow(r);
  });
  const explicitMonthlyTarget =
    parsed.detectedSavingsTarget && parsed.detectedSavingsTarget.targetAmount > 0
      ? parsed.detectedSavingsTarget.monthlyTarget || parsed.detectedSavingsTarget.targetAmount
      : 0;

  const byMonth = new Map<string, ImportPreviewRow[]>();
  detectedSavingsRows.forEach((r) => {
    const mk = getMonthKey(r.tanggal) || parseBulanToPeriodKey(r.bulan);
    if (mk && /^\d{4}-\d{2}$/.test(mk)) {
      const list = byMonth.get(mk) || [];
      list.push(r);
      byMonth.set(mk, list);
    }
  });

  const depositTotalsByMonth = new Map<string, number>();
  byMonth.forEach((monthRows, periodKey) => {
    const depositRows = monthRows.filter(isPrincipalSavingsDepositRow);
    depositTotalsByMonth.set(periodKey, dedupeSavingsDepositTotal(depositRows));
  });
  const detectedMonthlyGoals: DetectedMonthlySavingsGoal[] = Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([periodKey, monthRows]) => {
      const currentAmount = dedupeSavingsDepositTotal(monthRows);
      const monthDeposit = depositTotalsByMonth.get(periodKey) || 0;
      // Bulan tanpa setoran pokok (mis. hanya bunga tabungan yang masuk):
      // JANGAN pakai target bulanan biasa dari bulan lain — targetnya =
      // yang masuk bulan itu, jadi progresnya 100%, bukan 0%.
      const targetAmount =
        explicitMonthlyTarget > 0
          ? explicitMonthlyTarget
          : monthDeposit > 0
            ? monthDeposit
            : currentAmount;
      const detectedAccount = detectDominantSavingsAccount(
        monthRows,
        parsed.detectedSavingsTarget?.account
      );
      return {
        periodKey,
        name: `Tabungan ${getMonthLabel(periodKey)}`,
        targetAmount,
        currentAmount,
        targetDate: getLastDayOfMonthISO(periodKey),
        account: detectedAccount,
      };
    })
    .filter((g) => g.currentAmount > 0 || g.targetAmount > 0);

  const resolvedSavingsTarget: DetectedSavingsTarget | undefined =
    explicitMonthlyTarget > 0
      ? {
          targetName: parsed.detectedSavingsTarget?.targetName || 'Target Tabungan Bulanan',
          targetAmount: explicitMonthlyTarget,
          monthlyTarget: explicitMonthlyTarget,
          account: parsed.detectedSavingsTarget?.account,
          targetDate: '',
        }
      : undefined;

  return {
    fileName: parsed.fileName,
    fileType: parsed.fileType,
    sheetName: parsed.sheetName,
    totalRowsRead: parsed.totalRowsRead,
    importedCount: importedRows.length,
    skippedDuplicateCount,
    failedCount: parsed.failedRows.length,
    failedReasons: parsed.failedRows,
    earliestDate,
    latestDate,
    perMonthCounts,
    cashBalance: balanced.cashBalance,
    shopeePayBalance: balanced.digitalBalance,
    seaBankBalance: balanced.seaBankBalance,
    digitalBalance: balanced.digitalBalance,
    totalSavings: balanced.seaBankBalance || kpi.savingsFromTransactions,
    validation,
    importedAt: new Date().toISOString(),
    detectedSavingsTarget: resolvedSavingsTarget,
    detectedMonthlyGoals,
  };
}

export function exportTransactionsToCsv(
  transactions: Transaction[],
  filename = 'finance-insight-transaksi.csv'
): void {
  const headers = [
    'Tanggal',
    'Keterangan',
    'Kategori',
    'Jenis',
    'Metode',
    'Akun',
    'Pemasukan',
    'Pengeluaran',
    'Bulan',
    'ID Transfer',
  ];
  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.join(','),
    ...transactions.map((t) =>
      [
        t.tanggal,
        t.keterangan,
        t.kategori,
        t.jenisPengeluaran,
        t.metode,
        t.akun,
        t.masuk,
        t.keluar,
        t.bulan || getMonthLabel(getMonthKey(t.tanggal)),
        t.transferId || '',
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportTransactionsToExcel(
  transactions: Transaction[],
  filename = 'finance-insight-transaksi.xlsx'
): void {
  const rows = transactions.map((t) => ({
    Tanggal: t.tanggal,
    Keterangan: t.keterangan,
    Kategori: t.kategori,
    Jenis: t.jenisPengeluaran,
    Metode: t.metode,
    Akun: t.akun,
    Pemasukan: t.masuk,
    Pengeluaran: t.keluar,
    Bulan: t.bulan || getMonthLabel(getMonthKey(t.tanggal)),
    'ID Transfer': t.transferId || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Data Keuangan');
  XLSX.writeFile(workbook, filename);
}

/**
 * Ekstraksi Spreadsheet ID dan GID opsional dari URL Google Sheets.
 * Mendukung format URL edit, view, pubhtml, atau query parameters.
 */
export function extractGoogleSheetsInfo(url: string): {
  spreadsheetId: string | null;
  gid: string | null;
} {
  const trimmed = url.trim();
  const idMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const spreadsheetId = idMatch ? idMatch[1] : null;

  let gid: string | null = null;
  const gidMatch = trimmed.match(/[?&#]gid=([0-9]+)/);
  if (gidMatch) {
    gid = gidMatch[1];
  }

  return { spreadsheetId, gid };
}

/**
 * Mengambil workbook Google Sheets langsung dalam format .xlsx (multi-sheet support)
 * atau fallback .csv jika diperlukan.
 */
export async function fetchGoogleSheetAsFile(url: string): Promise<File> {
  const { spreadsheetId, gid } = extractGoogleSheetsInfo(url);
  if (!spreadsheetId) {
    throw new Error('Link Google Sheets tidak valid. Pastikan menyalin URL lengkap dari browser.');
  }

  const xlsxUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=xlsx`;

  let response: Response;
  try {
    response = await fetch(xlsxUrl, { redirect: 'follow' });
  } catch {
    throw new Error(
      'Gagal mengakses Google Sheets. Pastikan izin berbagi sudah diubah ke "Siapa saja yang memiliki link (Viewer)" dan koneksi internet stabil.'
    );
  }

  if (!response.ok) {
    if (gid) {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${gid}`;
      try {
        const csvResponse = await fetch(csvUrl, { redirect: 'follow' });
        if (csvResponse.ok) {
          const blob = await csvResponse.blob();
          return new File([blob], `GoogleSheet-${spreadsheetId}.csv`, { type: 'text/csv' });
        }
      } catch {
        // Abaikan dan gunakan pesan error di bawah
      }
    }

    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw new Error(
        'Gagal mengakses Google Sheets. Pastikan izin berbagi sudah diubah ke "Siapa saja yang memiliki link (Viewer)".'
      );
    }

    throw new Error(
      `Gagal mengunduh Google Sheets (Status ${response.status}). Pastikan dokumen tidak terkunci dan tautan masih aktif.`
    );
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error(
      'Gagal mengakses Google Sheets. Dokumen bersifat privat. Pastikan izin berbagi sudah diubah ke "Siapa saja yang memiliki link (Viewer)".'
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength < 50) {
    const textPreview = new TextDecoder().decode(arrayBuffer);
    if (textPreview.includes('<html') || textPreview.includes('<!DOCTYPE')) {
      throw new Error(
        'Gagal mengakses Google Sheets. Dokumen bersifat privat. Pastikan izin berbagi sudah diubah ke "Siapa saja yang memiliki link (Viewer)".'
      );
    }
  }

  let fileName = `GoogleSheet-${spreadsheetId}.xlsx`;
  const disposition = response.headers.get('content-disposition');
  if (disposition) {
    const fnMatch = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    if (fnMatch && fnMatch[1]) {
      try {
        fileName = decodeURIComponent(fnMatch[1].trim());
      } catch {
        fileName = fnMatch[1].trim();
      }
      if (!fileName.toLowerCase().endsWith('.xlsx') && !fileName.toLowerCase().endsWith('.csv')) {
        fileName += '.xlsx';
      }
    }
  }

  return new File([arrayBuffer], fileName, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * Mengunduh dan langsung mem-parsing Google Sheets via URL menggunakan parser pintar aplikasi.
 */
export async function parseGoogleSheetUrl(
  url: string,
  existingTransactions: Transaction[] = []
): Promise<ParsedImportResult> {
  try {
    const file = await fetchGoogleSheetAsFile(url);
    const parsed = await parseImportFile(file, existingTransactions);
    return parsed;
  } catch (err) {
    return {
      fileName: 'Google Sheets',
      fileType: 'XLSX',
      totalRowsRead: 0,
      rows: [],
      failedRows: [],
      error: err instanceof Error ? err.message : 'Gagal memproses link Google Sheets.',
    };
  }
}
