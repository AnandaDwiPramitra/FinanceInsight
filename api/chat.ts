import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';

export interface ApiRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}

const FINANCE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'add_transaction',
    description:
      'Catat transaksi keuangan baru (pemasukan, pengeluaran kebutuhan/keinginan, setoran tabungan, atau transfer). Hanya panggil jika pengguna secara eksplisit meminta mencatat/menambah transaksi.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: {
          type: Type.STRING,
          description: 'Tanggal transaksi format YYYY-MM-DD. Jika tidak disebutkan, gunakan tanggal hari ini.',
        },
        description: {
          type: Type.STRING,
          description: 'Keterangan singkat transaksi (mis. Kopi Kenangan, Gaji Bulanan, Setor Tabungan).',
        },
        category: {
          type: Type.STRING,
          description:
            'Kategori transaksi dalam Title Case (mis. Makanan & Minuman, Transportasi, Tagihan & Internet, Kebutuhan Harian, Hiburan, Tabungan, Gaji / Uang Saku, Bonus / Hadiah, Penjualan / Usaha, Lainnya).',
        },
        type: {
          type: Type.STRING,
          description: 'Jenis transaksi: "Pemasukan", "Kebutuhan", "Keinginan", "Tabungan", atau "Transfer".',
        },
        method: {
          type: Type.STRING,
          description:
            'Metode pembayaran: "Tunai" jika akun adalah Cash, atau "QRIS", "Transfer", "E-Wallet", "Debit" jika non-tunai.',
        },
        account: {
          type: Type.STRING,
          description: 'Nama akun / sumber dana (mis. Cash, SeaBank, BCA, GoPay, ShopeePay, OVO, DANA).',
        },
        amount: {
          type: Type.NUMBER,
          description: 'Nominal transaksi dalam Rupiah (angka positif tanpa titik/koma).',
        },
      },
      required: ['description', 'type', 'account', 'amount'],
    },
  },
  {
    name: 'update_or_delete_transaction',
    description:
      'Ubah atau hapus transaksi yang sudah tercatat berdasarkan kata kunci pencarian (keterangan, tanggal, kategori, atau akun). Hanya panggil jika pengguna secara eksplisit meminta mengedit atau menghapus transaksi.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: '"update" untuk memperbarui transaksi atau "delete" untuk menghapus transaksi.',
        },
        searchQuery: {
          type: Type.STRING,
          description: 'Kata kunci untuk mencari transaksi (nama/keterangan, tanggal YYYY-MM-DD, atau kategori).',
        },
        newAmount: {
          type: Type.NUMBER,
          description: 'Nominal baru (opsional, untuk action "update").',
        },
        newDescription: {
          type: Type.STRING,
          description: 'Keterangan baru (opsional, untuk action "update").',
        },
        newCategory: {
          type: Type.STRING,
          description: 'Kategori baru dalam Title Case (opsional, untuk action "update").',
        },
        newDate: {
          type: Type.STRING,
          description: 'Tanggal baru format YYYY-MM-DD (opsional, untuk action "update").',
        },
        confirmExactId: {
          type: Type.NUMBER,
          description: 'ID transaksi spesifik jika pengguna sudah mengonfirmasi pilihan dari daftar kandidat.',
        },
      },
      required: ['action', 'searchQuery'],
    },
  },
  {
    name: 'transfer_between_accounts',
    description:
      'Pindahkan saldo antar akun/sumber dana (mis. dari Cash ke SeaBank atau BCA ke GoPay) dengan membuat pasangan mutasi berimbang tanpa mengubah total pemasukan/pengeluaran konsumsi. Hanya panggil jika pengguna secara eksplisit meminta transfer/pindah dana.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fromAccount: {
          type: Type.STRING,
          description: 'Akun sumber dana asal (mis. Cash, BCA, GoPay).',
        },
        toAccount: {
          type: Type.STRING,
          description: 'Akun tujuan transfer (mis. SeaBank, ShopeePay, BCA).',
        },
        amount: {
          type: Type.NUMBER,
          description: 'Nominal dana yang dipindahkan dalam Rupiah (positif).',
        },
        date: {
          type: Type.STRING,
          description: 'Tanggal transfer format YYYY-MM-DD (opsional, default hari ini).',
        },
        note: {
          type: Type.STRING,
          description: 'Catatan transfer opsional.',
        },
      },
      required: ['fromAccount', 'toAccount', 'amount'],
    },
  },
  {
    name: 'manage_savings_goal',
    description:
      'Buat, perbarui, atau hapus target tabungan (mis. ubah nominal target, hapus batas waktu menjadi fleksibel / tanpa batas, atur tenggat baru, ubah saldo terkumpul, atau buat target baru). Hanya panggil jika pengguna secara eksplisit meminta mengubah, membuat, atau menghapus target tabungan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: '"create", "update", atau "delete".',
        },
        goalName: {
          type: Type.STRING,
          description: 'Nama target tabungan (akan dicocokkan secara fleksibel dengan target yang ada, mis. "Tabungan November").',
        },
        newName: {
          type: Type.STRING,
          description: 'Nama baru target tabungan (opsional, untuk action "update").',
        },
        targetAmount: {
          type: Type.NUMBER,
          description: 'Nominal target tabungan baru dalam Rupiah (opsional pada update, wajib pada create).',
        },
        currentAmount: {
          type: Type.NUMBER,
          description: 'Nominal dana terkumpul saat ini dalam Rupiah (opsional).',
        },
        removeDeadline: {
          type: Type.BOOLEAN,
          description: 'Set true jika pengguna meminta target tabungan menjadi tanpa batas waktu / fleksibel / hapus tenggat.',
        },
        deadline: {
          type: Type.STRING,
          description: 'Tenggat tanggal target format YYYY-MM-DD (opsional, atau kosongkan jika removeDeadline true).',
        },
        accountName: {
          type: Type.STRING,
          description: 'Nama akun/sumber dana penyimpanan target (mis. SeaBank, BCA, Cash).',
        },
      },
      required: ['action', 'goalName'],
    },
  },
  {
    name: 'manage_account',
    description:
      'Buat akun/sumber dana baru atau sesuaikan saldo terkini suatu akun (mis. ubah saldo Cash jadi Rp500.000). Hanya panggil jika pengguna secara eksplisit meminta menambah akun atau mengubah saldo akun.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: '"create" untuk membuat akun baru, atau "update_balance" untuk menyesuaikan saldo akun yang ada.',
        },
        accountName: {
          type: Type.STRING,
          description: 'Nama akun / sumber dana (mis. Cash, SeaBank, BCA, GoPay).',
        },
        balance: {
          type: Type.NUMBER,
          description: 'Saldo target atau saldo awal akun dalam Rupiah.',
        },
      },
      required: ['action', 'accountName', 'balance'],
    },
  },
  {
    name: 'get_financial_summary',
    description:
      'Ambil ringkasan lengkap kondisi keuangan terkini pengguna: saldo setiap akun, pemasukan/pengeluaran bulanan, breakdown kategori, daftar target tabungan, dan transaksi terbaru.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        period: {
          type: Type.STRING,
          description: 'Periode opsional: "all" atau format "YYYY-MM". Default "all".',
        },
      },
    },
  },
];

function buildSystemInstruction(financialContext: unknown, todayIso: string): string {
  const safeContext =
    financialContext && typeof financialContext === 'object'
      ? JSON.stringify(financialContext).slice(0, 24000)
      : '{}';

  return `Anda adalah Asisten Keuangan Cerdas untuk aplikasi "Finance Insight".
Tanggal hari ini: ${todayIso}.

Tugas Anda:
1. Menjawab pertanyaan umum keuangan pribadi maupun analisis data keuangan pengguna secara hangat, ringkas, akurat, dan mudah dipahami dalam Bahasa Indonesia.
2. Mengeksekusi tindakan langsung pada data keuangan pengguna melalui Function Calling (Tools) bila diminta secara eksplisit.

ATURAN GUARDRAIL KETAT (WAJIB DIPATUHI):
- JANGAN PERNAH memanggil tool mutasi (add_transaction, update_or_delete_transaction, transfer_between_accounts, manage_savings_goal, manage_account) ketika pengguna hanya bertanya, meminta saran, meminta analisis, atau menanyakan ringkasan data! Untuk pertanyaan/analisis, jawab langsung dengan teks (atau panggil get_financial_summary bila butuh data terperinci).
- HANYA panggil tool mutasi ketika pengguna secara EKSPLISIT memerintahkan untuk menambah, mencatat, mengubah, menyesuaikan, memindahkan, atau menghapus transaksi, saldo akun, atau target tabungan.
- Anda mendukung Parallel Function Calling: jika pengguna meminta beberapa perubahan sekaligus dalam satu pesan, panggil semua tool yang relevan secara bersamaan.
- Untuk penghapusan transaksi (update_or_delete_transaction dengan action "delete"), jika hasil tool mengembalikan needsConfirmation: true dengan daftar kandidat transaksi yang cocok, tanyakan konfirmasi singkat kepada pengguna dengan menyebutkan opsi kandidat (tanggal, keterangan, nominal, akun).
- Gunakan format nominal Rupiah dengan pemisah titik ribuan (contoh: Rp300.000, Rp1.500.000). Jangan mengarang angka di luar data pengguna.
- Setelah tool berhasil dijalankan, sampaikan konfirmasi yang ringkas, jelas, dan ramah mengenai apa saja yang telah diperbarui.

Konteks Keuangan Pengguna Saat Ini (JSON):
${safeContext}`;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const MAX_BASE64_LENGTH = 6_000_000;

function normalizeValidReceiptDate(rawDate: unknown, fallbackIso: string): string {
  if (typeof rawDate !== 'string') return fallbackIso;
  const trimmed = rawDate.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return fallbackIso;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2020 || year > 2030 || month < 1 || month > 12 || day < 1 || day > 31) {
    return fallbackIso;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return fallbackIso;
  }
  return trimmed;
}

function buildReceiptScanPrompt(todayIso: string, caption?: string, financialContext?: unknown): string {
  const safeContext =
    financialContext && typeof financialContext === 'object'
      ? JSON.stringify(financialContext).slice(0, 6000)
      : '{}';

  return `Anda adalah sistem OCR & ekstraksi struk belanja, bukti transfer, dan bukti setor tabungan untuk aplikasi keuangan pribadi Indonesia "Finance Insight".
Tanggal hari ini: ${todayIso}.
${caption ? `Catatan/caption dari pengguna: "${caption}"` : ''}

Tugas Anda:
Analisis gambar struk / bon belanja / bukti transaksi / mutasi bank / bukti setor tabungan berikut secara cermat, lalu ekstrak menjadi JSON terstruktur:
1. "amount" (PRIORITAS GRAND TOTAL):
   - Pindai struk dari BAWAH ke ATAS untuk menemukan label total pembayaran eksplisit: "GRAND TOTAL", "TOTAL BAYAR", "TOTAL BELANJA", "TOTAL", atau "HARGA JUAL" (contoh: 44,300 -> 44300, 22,400 -> 22400, 230.000 -> 230000, 27,000 -> 27000).
   - WAJIB ABAIKAN angka diskon dalam kurung seperti "(7,500)" atau baris DISKON/HEMAT/VOUCHER, abaikan nominal bayar "TUNAI"/"CASH" (misal uang pecahan yang diserahkan kasir), abaikan "KEMBALI", serta abaikan baris pajak "PPN"/"DPP".
   - DILARANG mengembalikan angka kuantitas item seperti 1 atau 2.
2. "date" (VALIDASI TANGGAL KETAT):
   - Format YYYY-MM-DD dari tanggal transaksi pada struk (mis. DD.MM.YY atau DD/MM/YYYY -> 29.11.26 menjadi 2026-11-29).
   - ABAIKAN kode kasir, nomor terminal, atau kode struk. Tahun WAJIB berada di rentang 2020–2030. Jika tidak terbaca atau tahun di luar 2020–2030, WAJIB gunakan "${todayIso}".
3. "description" (FORMAT WAJIB):
   - Format WAJIB: "<Merchant Name> - <Category>" (contoh: "Indomaret - Makanan dan Minuman", "Indomaret - Kesehatan", "Alfamart - Belanja", "Point Coffee - Makanan dan Minuman").
   - Deteksi merchant dengan bersih (Indomaret, Alfamart, Alfamidi, Superindo, Lawson, FamilyMart, SeaBank, BCA, BRI, Mandiri, dll) dan gabungkan dengan kategori standar.
   - DILARANG menggunakan teks generik seperti "Transaksi Struk".
4. "category" (KATEGORI STANDAR):
   - Petakan ke SALAH SATU kategori standar berikut:
     "Kesehatan", "Makanan dan Minuman", "Belanja", "Skincare", "Transportasi", "Internet", "Hiburan", "Tabungan", "Pemasukan", "Lainnya".
5. "items" (DAFTAR BARANG DARI BON):
   - Ekstrak semua item/barang yang dibeli pada struk sebagai array string rapi, format: "NAMA ITEM (Qx · RpHarga)" atau "NAMA ITEM (RpHarga)" jika qty 1. Contoh: ["PARACETAMOL 500mg (2x · Rp30.000)", "VITAMIN C 1000mg (1x · Rp50.000)"]. Jika bukti transfer/non-barang, kembalikan [].
6. "type": Pilih SATU:
   - "Pemasukan" (transfer masuk, gaji, bonus, penjualan)
   - "Tabungan" (setor tabungan, deposito, reksadana)
   - "Transfer" (pindah dana antar akun sendiri)
   - "Keinginan" (kafe/kopi, jajan, snack/dessert, skincare/kosmetik, hiburan)
   - "Kebutuhan" (obat/kesehatan, makanan pokok, minimarket harian, bensin/transportasi, internet/tagihan)
7. "account": "TUNAI"/"CASH" -> "Cash"; "SHOPEEPAY" -> "ShopeePay"; "GOPAY" -> "GoPay"; "OVO" -> "OVO"; "DANA" -> "DANA"; "QRIS" -> "QRIS"; "BCA"/"BRI"/"BNI"/"MANDIRI"/"SEABANK" -> nama bank tersebut.
8. "method": "Tunai" (jika TUNAI/Cash), atau "QRIS", "Transfer", "E-Wallet", "Debit".
9. "confidence": "high", "medium", atau "low".
10. "notes": Ringkasan singkat 1 kalimat Bahasa Indonesia tentang isi struk/bukti.

Konteks akun & kategori pengguna:
${safeContext}`;
}

export async function handleChatRequest(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
      code: 'NO_API_KEY',
      fallbackAvailable: true,
    });
    return;
  }

  const body = req.body;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }

  const { mode, contents, financialContext, todayIso, imageData, caption } = body as {
    mode?: string;
    contents?: unknown;
    financialContext?: unknown;
    todayIso?: string;
    imageData?: { base64?: string; mimeType?: string };
    caption?: string;
  };

  const safeToday =
    typeof todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)
      ? todayIso
      : new Date().toISOString().slice(0, 10);

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  if (mode === 'scan_receipt') {
    const rawBase64 = typeof imageData?.base64 === 'string' ? imageData.base64.trim() : '';
    const rawMime = typeof imageData?.mimeType === 'string' ? imageData.mimeType.trim().toLowerCase() : '';

    if (!rawBase64 || !ALLOWED_IMAGE_MIME_TYPES.has(rawMime)) {
      res.status(400).json({ error: 'Format gambar tidak didukung. Gunakan JPG, PNG, atau WEBP.' });
      return;
    }

    if (rawBase64.length > MAX_BASE64_LENGTH) {
      res.status(413).json({ error: 'Ukuran gambar terlalu besar. Maksimal 4MB.' });
      return;
    }

    try {
      const scanResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: rawMime,
                  data: rawBase64,
                },
              },
              {
                text: buildReceiptScanPrompt(
                  safeToday,
                  typeof caption === 'string' ? caption.slice(0, 400) : undefined,
                  financialContext
                ),
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              description: { type: Type.STRING },
              amount: { type: Type.NUMBER },
              date: { type: Type.STRING },
              type: {
                type: Type.STRING,
                enum: ['Pemasukan', 'Kebutuhan', 'Keinginan', 'Tabungan', 'Transfer'],
              },
              category: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              account: { type: Type.STRING },
              method: {
                type: Type.STRING,
                enum: ['Tunai', 'QRIS', 'Transfer', 'E-Wallet', 'Debit'],
              },
              confidence: {
                type: Type.STRING,
                enum: ['high', 'medium', 'low'],
              },
              notes: { type: Type.STRING },
            },
            required: ['description', 'amount', 'date', 'type', 'category', 'account', 'method'],
          },
        },
      });

      const rawText = (scanResponse.text || '').trim();
      const parsed = rawText ? JSON.parse(rawText) : {};
      const cleanItems = Array.isArray(parsed.items)
        ? parsed.items
            .map((item: unknown) => (typeof item === 'string' ? item.trim() : ''))
            .filter((item: string) => item.length > 0)
            .slice(0, 40)
        : [];

      res.status(200).json({
        type: 'receipt_scan',
        receipt: {
          description: String(parsed.description || 'Belanja - Kebutuhan Harian').trim(),
          amount: Math.max(0, Math.round(Number(parsed.amount) || 0)),
          date: normalizeValidReceiptDate(parsed.date, safeToday),
          type: ['Pemasukan', 'Kebutuhan', 'Keinginan', 'Tabungan', 'Transfer'].includes(parsed.type)
            ? parsed.type
            : 'Kebutuhan',
          category: String(parsed.category || 'Belanja').trim(),
          items: cleanItems,
          account: String(parsed.account || 'Cash').trim(),
          method: String(parsed.method || 'Tunai').trim(),
          confidence: ['high', 'medium', 'low'].includes(parsed.confidence)
            ? parsed.confidence
            : 'medium',
          notes: String(parsed.notes || '').trim(),
          source: 'gemini',
        },
      });
      return;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected vision error';
      const isKeyError =
        /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(message);
      res.status(isKeyError ? 401 : 500).json({
        error: isKeyError
          ? 'Kunci API Gemini pada server tidak valid.'
          : 'Gagal memindai gambar struk. Silakan coba lagi.',
        code: isKeyError ? 'API_KEY_INVALID' : 'GEMINI_VISION_ERROR',
        fallbackAvailable: isKeyError,
      });
      return;
    }
  }

  if (!Array.isArray(contents) || contents.length === 0) {
    res.status(400).json({ error: 'Request body must include non-empty contents array.' });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
      config: {
        systemInstruction: buildSystemInstruction(financialContext, safeToday),
        tools: [{ functionDeclarations: FINANCE_TOOL_DECLARATIONS }],
      },
    });

    const functionCalls = response.functionCalls || [];
    const modelContent = response.candidates?.[0]?.content || null;

    if (functionCalls.length > 0) {
      res.status(200).json({
        type: 'tool_calls',
        functionCalls: functionCalls.map((fc) => ({
          id: fc.id,
          name: fc.name,
          args: fc.args || {},
        })),
        modelContent,
        reply: response.text || '',
      });
      return;
    }

    res.status(200).json({
      type: 'text',
      reply:
        (response.text || '').trim() ||
        'Maaf, saya belum dapat menghasilkan jawaban. Silakan coba ulangi pertanyaan Anda.',
      modelContent,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    const isKeyError =
      /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(message);
    res.status(isKeyError ? 401 : 500).json({
      error: isKeyError
        ? 'Kunci API Gemini pada server tidak valid. Periksa Settings > Secrets atau Vercel Environment Variables.'
        : 'Gagal menghubungi layanan AI. Silakan coba lagi.',
      code: isKeyError ? 'API_KEY_INVALID' : 'GEMINI_ERROR',
      fallbackAvailable: isKeyError,
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleChatRequest(req, res);
}
