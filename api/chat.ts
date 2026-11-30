import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';

const PRIMARY_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.8-flash',
] as const;

const RETRY_DELAY_MS = 250;
let cachedDynamicModels: string[] | null = null;

function extractGeminiErrorDetails(err: unknown): {
  httpStatus: number;
  code: string;
  message: string;
  isRetryable: boolean;
} {
  const rawErr = err as {
    status?: number;
    statusCode?: number;
    message?: string;
    error?: { code?: number; message?: string; status?: string };
  };
  const message =
    rawErr?.error?.message ||
    (err instanceof Error ? err.message : String(err || 'Unexpected Gemini API error'));
  const code = String(rawErr?.error?.status || '');
  let httpStatus =
    Number(rawErr?.status || rawErr?.statusCode || rawErr?.error?.code) || 500;
  if (httpStatus < 400 || httpStatus > 599) httpStatus = 500;

  if (/UNAVAILABLE|high demand|overloaded|\b503\b/i.test(`${code} ${message}`) && httpStatus === 500) {
    httpStatus = 503;
  } else if (/RESOURCE_EXHAUSTED|quota|rate limit|\b429\b/i.test(`${code} ${message}`) && httpStatus === 500) {
    httpStatus = 429;
  } else if (/API_KEY_INVALID|API key not valid/i.test(message) && httpStatus === 500) {
    httpStatus = 400;
  } else if (/PERMISSION_DENIED/i.test(message) && httpStatus === 500) {
    httpStatus = 403;
  } else if (/NOT_FOUND/i.test(message) && httpStatus === 500) {
    httpStatus = 404;
  }

  const isRetryable =
    httpStatus === 503 ||
    httpStatus === 429 ||
    httpStatus === 404 ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND/i.test(`${code} ${message}`);

  return {
    httpStatus,
    code: code || 'GEMINI_API_ERROR',
    message,
    isRetryable,
  };
}

async function getDynamicAvailableModels(ai: GoogleGenAI): Promise<string[]> {
  if (cachedDynamicModels && cachedDynamicModels.length > 0) {
    return cachedDynamicModels;
  }
  try {
    const pager = await ai.models.list();
    const valid: string[] = [];
    for await (const m of pager) {
      const rawName = (m.name || '').replace(/^models\//, '');
      const actions =
        (m as { supportedActions?: string[]; supportedGenerationMethods?: string[] })
          .supportedActions ||
        (m as { supportedGenerationMethods?: string[] }).supportedGenerationMethods ||
        [];
      if (
        rawName.startsWith('gemini-') &&
        !rawName.includes('embedding') &&
        !rawName.includes('imagen') &&
        !rawName.includes('veo') &&
        !rawName.includes('tts') &&
        !rawName.includes('image') &&
        (actions.length === 0 || actions.includes('generateContent'))
      ) {
        valid.push(rawName);
      }
    }
    valid.sort((a, b) => (a.includes('flash') ? 0 : 1) - (b.includes('flash') ? 0 : 1));
    cachedDynamicModels = valid;
    return valid;
  } catch {
    return [];
  }
}

async function generateContentWithFallback(
  ai: GoogleGenAI,
  request: Omit<Parameters<typeof ai.models.generateContent>[0], 'model'>
) {
  let lastError: unknown;
  const tried = new Set<string>();

  for (let i = 0; i < PRIMARY_MODELS.length; i += 1) {
    const model = PRIMARY_MODELS[i];
    tried.add(model);
    try {
      return await ai.models.generateContent({
        ...request,
        model,
      });
    } catch (err) {
      lastError = err;
      const details = extractGeminiErrorDetails(err);
      if (!details.isRetryable) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }

  const dynamicModels = await getDynamicAvailableModels(ai);
  for (const model of dynamicModels) {
    if (tried.has(model)) continue;
    tried.add(model);
    try {
      return await ai.models.generateContent({
        ...request,
        model,
      });
    } catch (err) {
      lastError = err;
      const details = extractGeminiErrorDetails(err);
      if (!details.isRetryable) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }

  throw lastError;
}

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
      'Catat transaksi keuangan baru (pemasukan, pengeluaran kebutuhan/keinginan, setoran tabungan, atau transfer). Otomatis memperbarui saldo sumber dana terkait.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: { type: Type.STRING, description: 'Tanggal transaksi YYYY-MM-DD (default hari ini).' },
        description: { type: Type.STRING, description: 'Keterangan singkat transaksi.' },
        category: { type: Type.STRING, description: 'Kategori transaksi dalam Title Case.' },
        type: { type: Type.STRING, description: '"Pemasukan", "Kebutuhan", "Keinginan", "Tabungan", atau "Transfer".' },
        method: { type: Type.STRING, description: '"Tunai", "QRIS", "Transfer", "E-Wallet", atau "Debit".' },
        account: { type: Type.STRING, description: 'Nama akun / sumber dana asal.' },
        toAccount: { type: Type.STRING, description: 'Akun tujuan opsional jika type "Transfer".' },
        amount: { type: Type.NUMBER, description: 'Nominal transaksi dalam Rupiah (25rb=25000, 1.5jt=1500000).' },
      },
      required: ['description', 'type', 'account', 'amount'],
    },
  },
  {
    name: 'update_transaction',
    description: 'Perbarui transaksi yang sudah ada berdasarkan kata kunci pencarian atau ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        searchQuery: { type: Type.STRING, description: 'Kata kunci pencarian transaksi.' },
        confirmExactId: { type: Type.NUMBER, description: 'ID transaksi spesifik jika diketahui.' },
        newAmount: { type: Type.NUMBER },
        newDescription: { type: Type.STRING },
        newCategory: { type: Type.STRING },
        newDate: { type: Type.STRING },
        newAccount: { type: Type.STRING },
        newType: { type: Type.STRING },
      },
      required: ['searchQuery'],
    },
  },
  {
    name: 'delete_transaction',
    description: 'Hapus transaksi berdasarkan kata kunci pencarian atau ID transaksi.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        searchQuery: { type: Type.STRING, description: 'Kata kunci transaksi yang akan dihapus.' },
        confirmExactId: { type: Type.NUMBER, description: 'ID transaksi spesifik jika dikonfirmasi.' },
      },
      required: ['searchQuery'],
    },
  },
  {
    name: 'transfer_between_accounts',
    description: 'Pindahkan saldo antar akun/sumber dana.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fromAccount: { type: Type.STRING },
        toAccount: { type: Type.STRING },
        amount: { type: Type.NUMBER },
        date: { type: Type.STRING },
        note: { type: Type.STRING },
      },
      required: ['fromAccount', 'toAccount', 'amount'],
    },
  },
  {
    name: 'create_account',
    description: 'Buat akun / sumber dana / dompet baru.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountName: { type: Type.STRING },
        accountType: { type: Type.STRING },
        initialBalance: { type: Type.NUMBER },
      },
      required: ['accountName'],
    },
  },
  {
    name: 'update_account_balance',
    description: 'Atur saldo terkini suatu akun/sumber dana ke nominal tepat yang diminta.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountName: { type: Type.STRING },
        balance: { type: Type.NUMBER },
      },
      required: ['accountName', 'balance'],
    },
  },
  {
    name: 'delete_account',
    description: 'Hapus akun/sumber dana non-tunai.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountName: { type: Type.STRING },
      },
      required: ['accountName'],
    },
  },
  {
    name: 'create_savings_goal',
    description: 'Buat target tabungan baru sehingga langsung tampil di halaman Tabungan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalName: { type: Type.STRING },
        targetAmount: { type: Type.NUMBER },
        currentAmount: { type: Type.NUMBER },
        deadline: { type: Type.STRING },
        removeDeadline: { type: Type.BOOLEAN },
        accountName: { type: Type.STRING },
      },
      required: ['goalName', 'targetAmount'],
    },
  },
  {
    name: 'update_savings_goal',
    description: 'Perbarui target tabungan yang sudah ada (tambah dana, ubah target, nama, atau tenggat).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalName: { type: Type.STRING },
        newName: { type: Type.STRING },
        targetAmount: { type: Type.NUMBER },
        addAmount: { type: Type.NUMBER },
        currentAmount: { type: Type.NUMBER },
        deadline: { type: Type.STRING },
        removeDeadline: { type: Type.BOOLEAN },
        accountName: { type: Type.STRING },
      },
      required: ['goalName'],
    },
  },
  {
    name: 'delete_savings_goal',
    description: 'Hapus target tabungan berdasarkan nama.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalName: { type: Type.STRING },
      },
      required: ['goalName'],
    },
  },
  {
    name: 'set_budget_limit',
    description: 'Atur atau perbarui batas anggaran bulanan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: { type: Type.STRING },
        monthlyLimit: { type: Type.NUMBER },
        periodKey: { type: Type.STRING },
      },
      required: ['category', 'monthlyLimit'],
    },
  },
  {
    name: 'delete_budget_limit',
    description: 'Hapus batas anggaran berdasarkan nama kategori.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: { type: Type.STRING },
      },
      required: ['category'],
    },
  },
  {
    name: 'query_financial_summary',
    description: 'Ambil analisis & ringkasan live kondisi keuangan pengguna.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        period: { type: Type.STRING },
        focus: { type: Type.STRING },
      },
    },
  },
];

function compactFinancialContext(financialContext: unknown): string {
  if (!financialContext || typeof financialContext !== 'object') return '{}';
  const ctx = financialContext as Record<string, unknown>;
  const slim: Record<string, unknown> = { ...ctx };
  if (Array.isArray(ctx.recentTransactions)) {
    slim.recentTransactions = ctx.recentTransactions.slice(0, 15);
  }
  if (Array.isArray(ctx.transactions)) {
    slim.transactions = ctx.transactions.slice(0, 15);
  }
  return JSON.stringify(slim).slice(0, 6500);
}

function buildSystemInstruction(financialContext: unknown, todayIso: string): string {
  const safeContext = compactFinancialContext(financialContext);
  const todayDate = new Date(`${todayIso}T00:00:00Z`);
  const nextMonthIso = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 2, 0))
    .toISOString()
    .slice(0, 10);
  const yesterdayIso = new Date(todayDate.getTime() - 86_400_000).toISOString().slice(0, 10);

  return `Anda Asisten Keuangan AI "Finance Insight" (hari ini: ${todayIso}, kemarin: ${yesterdayIso}, akhir bulan depan: ${nextMonthIso}).
- Konversi nominal: rb/k = x1.000, jt/juta = x1.000.000.
- Panggil tool mutasi (dan dukung parallel function calling untuk multi-aksi) HANYA jika pengguna meminta mencatat, membuat, mengubah, mengalokasikan, memindahkan, mengatur limit, atau menghapus data.
- Jika pengguna bertanya/minta analisis, gunakan query_financial_summary atau jawab langsung dari konteks.
- Jawab ringkas, alami dalam Bahasa Indonesia dengan format Rupiah (Rp25.000).

Konteks Live (JSON):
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
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return fallbackIso;
  }
  return trimmed;
}

function buildReceiptScanPrompt(todayIso: string, caption?: string, financialContext?: unknown): string {
  const safeContext = compactFinancialContext(financialContext).slice(0, 3000);
  return `Ekstrak struk/bukti transaksi Indonesia menjadi JSON (hari ini: ${todayIso}${caption ? `, catatan: "${caption}"` : ''}):
1. "amount": GRAND TOTAL / TOTAL BAYAR (abaikan diskon dalam kurung, tunai/kembali, pajak, atau qty item).
2. "date": YYYY-MM-DD (tahun 2020-2030, default "${todayIso}").
3. "description": "<Merchant> - <Category>" (mis. "Indomaret - Makanan dan Minuman").
4. "category": Kesehatan | Makanan dan Minuman | Belanja | Skincare | Transportasi | Internet | Hiburan | Tabungan | Pemasukan | Lainnya.
5. "items": array string "NAMA ITEM (Qx · RpHarga)", [] jika non-barang.
6. "type": Pemasukan | Tabungan | Transfer | Keinginan | Kebutuhan.
7. "account": Cash | ShopeePay | GoPay | OVO | DANA | QRIS | BCA | BRI | BNI | Mandiri | SeaBank.
8. "method": Tunai | QRIS | Transfer | E-Wallet | Debit.
9. "confidence": high | medium | low.
10. "notes": ringkasan singkat 1 kalimat.
Konteks: ${safeContext}`;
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
      status: 503,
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
      const scanResponse = await generateContentWithFallback(ai, {
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: rawMime, data: rawBase64 } },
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
          thinkingConfig: { thinkingBudget: 0 },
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
              items: { type: Type.ARRAY, items: { type: Type.STRING } },
              account: { type: Type.STRING },
              method: {
                type: Type.STRING,
                enum: ['Tunai', 'QRIS', 'Transfer', 'E-Wallet', 'Debit'],
              },
              confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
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
      const details = extractGeminiErrorDetails(err);
      const isKeyError = /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(details.message);
      res.status(isKeyError ? 401 : details.httpStatus).json({
        error: isKeyError
          ? 'Kunci API Gemini pada server tidak valid.'
          : details.message || 'Gagal memindai gambar struk. Silakan coba lagi.',
        status: isKeyError ? 401 : details.httpStatus,
        code: isKeyError ? 'API_KEY_INVALID' : details.code,
        fallbackAvailable: isKeyError,
      });
      return;
    }
  }

  if (!Array.isArray(contents) || contents.length === 0) {
    res.status(400).json({ error: 'Request body must include non-empty contents array.' });
    return;
  }

  // Batasi riwayat percakapan yang dikirim ke 8 pesan terakhir agar latency tetap cepat
  const trimmedContents = contents.slice(-8);

  try {
    const response = await generateContentWithFallback(ai, {
      contents: trimmedContents as Parameters<typeof ai.models.generateContent>[0]['contents'],
      config: {
        thinkingConfig: { thinkingBudget: 0 },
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
    const details = extractGeminiErrorDetails(err);
    res.status(details.httpStatus).json({
      error: details.message,
      status: details.httpStatus,
      code: details.code,
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleChatRequest(req, res);
}