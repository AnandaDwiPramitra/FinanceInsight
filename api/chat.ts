import { FunctionDeclaration, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

// Urutan model: yang tercepat dulu (target TTFT maks 5 detik). Flash-lite
// adalah model tercepat untuk pertanyaan umum; flash dipakai sebagai
// fallback kalau lite tidak tersedia. Kualitas tetap terjaga karena
// semuanya model Gemini 2.5/3.1 yang mampu menjawab universal.
const FALLBACK_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-3.1-flash-lite',
] as const;

const RETRY_DELAY_MS = 250;
const MODELS_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedDiscoveredModels: { models: string[]; fetchedAt: number } | null = null;
let lastWorkingModel: string | null = null;
const unsupportedModels = new Set<string>();

function extractGeminiErrorDetails(err: unknown): {
  httpStatus: number;
  code: string;
  message: string;
  isRetryable: boolean;
  isModelNotFound: boolean;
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

  if (/INVALID_ARGUMENT/i.test(`${code} ${message}`) && httpStatus === 500) {
    httpStatus = 400;
  } else if (/API_KEY_INVALID|API key not valid/i.test(message) && httpStatus === 500) {
    httpStatus = 400;
  } else if (/PERMISSION_DENIED/i.test(message) && httpStatus === 500) {
    httpStatus = 403;
  } else if (/NOT_FOUND/i.test(`${code} ${message}`) && httpStatus === 500) {
    httpStatus = 404;
  } else if (/UNAVAILABLE|high demand|overloaded|\b503\b/i.test(`${code} ${message}`) && httpStatus === 500) {
    httpStatus = 503;
  } else if (/RESOURCE_EXHAUSTED|quota|rate limit|\b429\b/i.test(`${code} ${message}`) && httpStatus === 500) {
    httpStatus = 429;
  }

  const isModelNotFound =
    httpStatus === 404 ||
    /NOT_FOUND|is not found|not supported for generateContent/i.test(`${code} ${message}`);

  const isRetryable =
    httpStatus === 503 ||
    httpStatus === 429 ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(`${code} ${message}`);

  return {
    httpStatus,
    code: code || 'GEMINI_API_ERROR',
    message,
    isRetryable,
    isModelNotFound,
  };
}

async function discoverFallbackModels(ai: GoogleGenAI): Promise<string[]> {
  const now = Date.now();
  if (cachedDiscoveredModels && now - cachedDiscoveredModels.fetchedAt < MODELS_CACHE_TTL_MS) {
    return cachedDiscoveredModels.models.filter((m) => !unsupportedModels.has(m));
  }

  try {
    const pager = await ai.models.list();
    const collected: string[] = [];
    const seen = new Set<string>([...FALLBACK_MODELS, ...unsupportedModels]);

    const pushModel = (rawName: unknown, actions?: unknown) => {
      if (typeof rawName !== 'string') return;
      const clean = rawName.replace(/^models\//, '').trim();
      if (!clean || seen.has(clean)) return;
      if (
        !/gemini/i.test(clean) ||
        /embedding|imagen|veo|lyria|tts|live|transcribe|audio|image|robotics|computer-use|deep-research/i.test(
          clean
        )
      ) {
        return;
      }
      if (Array.isArray(actions) && actions.length > 0 && !actions.includes('generateContent')) {
        return;
      }
      seen.add(clean);
      collected.push(clean);
    };

    if (pager && typeof (pager as unknown as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
      for await (const item of pager as unknown as AsyncIterable<{ name?: string; supportedActions?: string[] }>) {
        pushModel(item?.name, item?.supportedActions);
        if (collected.length >= 12) break;
      }
    } else if (Array.isArray((pager as unknown as { page?: unknown[] })?.page)) {
      for (const item of (pager as unknown as { page: Array<{ name?: string; supportedActions?: string[] }> }).page) {
        pushModel(item?.name, item?.supportedActions);
      }
    }

    const scoreModel = (name: string) => {
      if (/flash-lite/i.test(name)) return 0;
      if (/2\.5-flash/i.test(name)) return 1;
      if (/flash/i.test(name)) return 2;
      return 3;
    };

    collected.sort((a, b) => scoreModel(a) - scoreModel(b));

    const top = collected.slice(0, 5);
    if (top.length > 0) {
      cachedDiscoveredModels = { models: top, fetchedAt: now };
    }
    return top;
  } catch {
    return [];
  }
}

function buildModelSpecificConfig(
  baseConfig: Parameters<GoogleGenAI['models']['generateContent']>[0]['config'],
  model: string,
  disableThinkingOverride = false
) {
  const nextConfig: NonNullable<
    Parameters<GoogleGenAI['models']['generateContent']>[0]['config']
  > = {
    ...baseConfig,
    maxOutputTokens: baseConfig?.maxOutputTokens ?? 768,
  };

  if (disableThinkingOverride) {
    delete nextConfig.thinkingConfig;
    return nextConfig;
  }

  if (!nextConfig.thinkingConfig) {
    if (/flash-lite/i.test(model) && /gemini-3|gemini-4/i.test(model)) {
      nextConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
    } else if (/gemini-4/i.test(model)) {
      nextConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
  }

  return nextConfig;
}

interface SanitizedPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  thoughtSignature?: string;
}

interface SanitizedTurn {
  role: 'user' | 'model';
  parts: SanitizedPart[];
}

function sanitizeGeminiContents(rawContents: unknown): SanitizedTurn[] {
  if (!Array.isArray(rawContents)) return [];

  const sanitizedTurns: SanitizedTurn[] = [];

  for (const item of rawContents) {
    if (!item || typeof item !== 'object') continue;
    const rawTurn = item as { role?: unknown; parts?: unknown };
    const role: 'user' | 'model' = rawTurn.role === 'model' ? 'model' : 'user';
    if (!Array.isArray(rawTurn.parts)) continue;

    const cleanParts: SanitizedPart[] = [];
    for (const partRaw of rawTurn.parts) {
      if (!partRaw || typeof partRaw !== 'object') continue;
      const p = partRaw as Record<string, unknown>;
      const cleanPart: SanitizedPart = {};
      let hasContent = false;

      if (typeof p.text === 'string' && p.text.trim().length > 0) {
        cleanPart.text = p.text;
        hasContent = true;
      }

      if (p.inlineData && typeof p.inlineData === 'object') {
        const idata = p.inlineData as { mimeType?: unknown; data?: unknown };
        if (
          typeof idata.mimeType === 'string' &&
          idata.mimeType.trim().length > 0 &&
          typeof idata.data === 'string' &&
          idata.data.length > 0
        ) {
          cleanPart.inlineData = { mimeType: idata.mimeType, data: idata.data };
          hasContent = true;
        }
      }

      if (p.functionCall && typeof p.functionCall === 'object') {
        const fc = p.functionCall as { id?: unknown; name?: unknown; args?: unknown };
        if (typeof fc.name === 'string' && fc.name.trim().length > 0) {
          cleanPart.functionCall = {
            ...(typeof fc.id === 'string' && fc.id ? { id: fc.id } : {}),
            name: fc.name,
            args:
              fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
                ? (fc.args as Record<string, unknown>)
                : {},
          };
          hasContent = true;
        }
      }

      if (p.functionResponse && typeof p.functionResponse === 'object') {
        const fr = p.functionResponse as { id?: unknown; name?: unknown; response?: unknown };
        if (typeof fr.name === 'string' && fr.name.trim().length > 0) {
          cleanPart.functionResponse = {
            ...(typeof fr.id === 'string' && fr.id ? { id: fr.id } : {}),
            name: fr.name,
            response:
              fr.response && typeof fr.response === 'object' && !Array.isArray(fr.response)
                ? (fr.response as Record<string, unknown>)
                : {},
          };
          hasContent = true;
        }
      }

      if (role === 'model' && typeof p.thoughtSignature === 'string' && p.thoughtSignature.length > 0) {
        cleanPart.thoughtSignature = p.thoughtSignature;
      }

      if (hasContent) {
        cleanParts.push(cleanPart);
      }
    }

    if (cleanParts.length > 0) {
      sanitizedTurns.push({ role, parts: cleanParts });
    }
  }

  const sliced = sanitizedTurns.slice(-8);
  while (sliced.length > 0) {
    const first = sliced[0];
    const hasUserTextOrMedia =
      first.role === 'user' &&
      first.parts.some((part) => Boolean(part.text) || Boolean(part.inlineData));
    if (hasUserTextOrMedia) break;
    sliced.shift();
  }

  return sliced;
}

async function generateContentWithFallback(
  ai: GoogleGenAI,
  request: Omit<Parameters<typeof ai.models.generateContent>[0], 'model'>
) {
  let lastError: unknown;
  const tried = new Set<string>();

  const runForModel = async (model: string) => {
    const built = buildModelSpecificConfig(request.config, model);
    try {
      return await ai.models.generateContent({
        ...request,
        model,
        config: built,
      });
    } catch (err) {
      const details = extractGeminiErrorDetails(err);
      if (details.httpStatus === 400 && built.thinkingConfig && !request.config?.thinkingConfig) {
        return await ai.models.generateContent({
          ...request,
          model,
          config: buildModelSpecificConfig(request.config, model, true),
        });
      }
      throw err;
    }
  };

  const primaryCandidates = [
    ...(lastWorkingModel ? [lastWorkingModel] : []),
    ...FALLBACK_MODELS,
  ].filter((model, index, arr) => arr.indexOf(model) === index && !unsupportedModels.has(model));

  for (let i = 0; i < primaryCandidates.length; i += 1) {
    const model = primaryCandidates[i];
    tried.add(model);
    try {
      const response = await runForModel(model);
      lastWorkingModel = model;
      return response;
    } catch (err) {
      lastError = err;
      const details = extractGeminiErrorDetails(err);
      if (details.isModelNotFound) {
        unsupportedModels.add(model);
        if (lastWorkingModel === model) lastWorkingModel = null;
        continue;
      }
      // 429 / RESOURCE_EXHAUSTED = kuota API key habis (dipakai bersama
      // semua model). Jangan coba model lain — semuanya kena kuota yang
      // sama, hanya membakar waktu. Lempar langsung agar pemanggil bisa
      // menampilkan analisis lokal + pesan kuota habis.
      if (details.httpStatus === 429) {
        throw err;
      }
      if (!details.isRetryable) {
        throw err;
      }
      if (i < primaryCandidates.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }

  const discovered = (await discoverFallbackModels(ai)).filter(
    (model) => !tried.has(model) && !unsupportedModels.has(model)
  );
  for (let i = 0; i < discovered.length; i += 1) {
    const model = discovered[i];
    try {
      const response = await runForModel(model);
      lastWorkingModel = model;
      return response;
    } catch (err) {
      lastError = err;
      const details = extractGeminiErrorDetails(err);
      if (details.isModelNotFound) {
        unsupportedModels.add(model);
        continue;
      }
      if (!details.isRetryable) {
        throw err;
      }
      if (i < discovered.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }

  throw lastError ?? new Error('No supported Gemini text model is available for this API key.');
}

const FIRST_BYTE_TIMEOUT_MS = 2500;
let warmUpInFlight: Promise<void> | null = null;

async function warmUpFastestModel(ai: GoogleGenAI): Promise<void> {
  if (lastWorkingModel) return;
  if (warmUpInFlight) return warmUpInFlight;

  warmUpInFlight = (async () => {
    try {
      const discovered = await discoverFallbackModels(ai);
      if (lastWorkingModel) return;
      const candidates = [...FALLBACK_MODELS, ...discovered].filter(
        (m, idx, arr) => arr.indexOf(m) === idx && !unsupportedModels.has(m)
      );
      if (candidates.length === 0) return;

      const probes = candidates.slice(0, 5).map(async (model) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('WARMUP_TIMEOUT')), 2500);
        const built = buildModelSpecificConfig({ maxOutputTokens: 1 }, model);
        try {
          await ai.models.generateContent({
            model,
            contents: 'hi',
            config: {
              ...built,
              abortSignal: controller.signal,
            },
          });
          return model;
        } catch (err) {
          const details = extractGeminiErrorDetails(err);
          if (details.httpStatus === 400 && built.thinkingConfig) {
            await ai.models.generateContent({
              model,
              contents: 'hi',
              config: {
                ...buildModelSpecificConfig({ maxOutputTokens: 1 }, model, true),
                abortSignal: controller.signal,
              },
            });
            return model;
          }
          if (details.isModelNotFound) {
            unsupportedModels.add(model);
          }
          throw err;
        } finally {
          clearTimeout(timer);
        }
      });

      const fastest = await Promise.any(probes);
      if (fastest && !lastWorkingModel) {
        lastWorkingModel = fastest;
      }
    } catch {
      // ignore warmup failures; runtime fallback handles everything
    } finally {
      warmUpInFlight = null;
    }
  })();

  return warmUpInFlight;
}

async function generateContentStreamWithFallback(
  ai: GoogleGenAI,
  request: Omit<Parameters<typeof ai.models.generateContentStream>[0], 'model'>,
  onTextDelta: (delta: string) => void
) {
  let lastError: unknown;
  const tried = new Set<string>();

  const runStreamForModel = async (model: string) => {
    let emittedAny = false;
    const consumeStream = async (disableThinkingOverride: boolean) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () => controller.abort(new Error(`FIRST_BYTE_TIMEOUT:${model}`)),
        FIRST_BYTE_TIMEOUT_MS
      );

      try {
        const stream = await ai.models.generateContentStream({
          ...request,
          model,
          config: {
            ...buildModelSpecificConfig(request.config, model, disableThinkingOverride),
            abortSignal: controller.signal,
          },
        });

        let fullText = '';
        const functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }> = [];
        const modelParts: Array<Record<string, unknown>> = [];
        let clearedTimeout = false;

        for await (const chunk of stream) {
          if (!clearedTimeout) {
            clearTimeout(timeoutId);
            clearedTimeout = true;
          }

          const chunkCalls = chunk.functionCalls || [];
          if (chunkCalls.length > 0) {
            for (const fc of chunkCalls) {
              functionCalls.push({
                id: fc.id,
                name: fc.name || '',
                args: (fc.args as Record<string, unknown>) || {},
              });
            }
          }

          const candParts = chunk.candidates?.[0]?.content?.parts;
          if (Array.isArray(candParts)) {
            for (const part of candParts) {
              if (part && typeof part === 'object') {
                modelParts.push(part as Record<string, unknown>);
              }
            }
          }

          const chunkText = typeof chunk.text === 'string' ? chunk.text : '';
          if (chunkText) {
            fullText += chunkText;
            if (functionCalls.length === 0) {
              emittedAny = true;
              onTextDelta(chunkText);
            }
          }
        }

        clearTimeout(timeoutId);
        return {
          model,
          fullText,
          functionCalls,
          modelContent:
            modelParts.length > 0
              ? { role: 'model' as const, parts: modelParts }
              : fullText
                ? { role: 'model' as const, parts: [{ text: fullText }] }
                : null,
        };
      } catch (err) {
        clearTimeout(timeoutId);
        throw err;
      }
    };

    const builtWithThinking = buildModelSpecificConfig(request.config, model, false);
    try {
      return await consumeStream(false);
    } catch (err) {
      if (emittedAny) throw err;
      const details = extractGeminiErrorDetails(err);
      if (
        details.httpStatus === 400 &&
        builtWithThinking.thinkingConfig &&
        !request.config?.thinkingConfig
      ) {
        return await consumeStream(true);
      }
      throw err;
    }
  };

  const isTimeoutErr = (err: unknown) =>
    err instanceof Error &&
    (err.name === 'AbortError' || /FIRST_BYTE_TIMEOUT|aborted/i.test(err.message));

  const primaryCandidates = [
    ...(lastWorkingModel ? [lastWorkingModel] : []),
    ...FALLBACK_MODELS,
  ].filter((model, index, arr) => arr.indexOf(model) === index && !unsupportedModels.has(model));

  for (let i = 0; i < primaryCandidates.length; i += 1) {
    const model = primaryCandidates[i];
    tried.add(model);
    try {
      const result = await runStreamForModel(model);
      lastWorkingModel = model;
      return result;
    } catch (err) {
      lastError = err;
      if (isTimeoutErr(err)) {
        if (lastWorkingModel === model) lastWorkingModel = null;
        continue;
      }
      const details = extractGeminiErrorDetails(err);
      if (details.isModelNotFound) {
        unsupportedModels.add(model);
        if (lastWorkingModel === model) lastWorkingModel = null;
        continue;
      }
      if (!details.isRetryable) {
        throw err;
      }
      if (i < primaryCandidates.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }

  const discovered = (await discoverFallbackModels(ai)).filter(
    (model) => !tried.has(model) && !unsupportedModels.has(model)
  );
  for (let i = 0; i < discovered.length; i += 1) {
    const model = discovered[i];
    try {
      const result = await runStreamForModel(model);
      lastWorkingModel = model;
      return result;
    } catch (err) {
      lastError = err;
      if (isTimeoutErr(err)) {
        continue;
      }
      const details = extractGeminiErrorDetails(err);
      if (details.isModelNotFound) {
        unsupportedModels.add(model);
        continue;
      }
      if (!details.isRetryable) {
        throw err;
      }
      if (i < discovered.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }

  throw lastError ?? new Error('No supported Gemini text model is available for this API key.');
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
  write?: (chunk: string) => boolean;
  flushHeaders?: () => void;
}

const FINANCE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'add_transaction',
    description:
      'Catat transaksi keuangan baru (pemasukan, pengeluaran kebutuhan/keinginan, setoran tabungan, atau transfer). Otomatis memperbarui saldo sumber dana terkait. Hanya panggil jika pengguna meminta mencatat/menambah transaksi.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: {
          type: Type.STRING,
          description: 'Tanggal transaksi format YYYY-MM-DD (misal: "kemarin" -> hitung dari tanggal hari ini; default hari ini).',
        },
        description: {
          type: Type.STRING,
          description: 'Keterangan singkat transaksi (mis. Beli Kopi, Gaji Bulanan, Setor Tabungan).',
        },
        category: {
          type: Type.STRING,
          description:
            'Kategori transaksi dalam Title Case (mis. Makanan dan Minuman, Transportasi, Tagihan & Internet, Belanja, Kesehatan, Hiburan, Tabungan, Gaji / Uang Saku, Bonus / Hadiah, Penjualan / Usaha, Lainnya).',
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
          description: 'Nama akun / sumber dana asal (mis. Cash, SeaBank, BCA, GoPay, ShopeePay, OVO, DANA).',
        },
        toAccount: {
          type: Type.STRING,
          description: 'Akun tujuan opsional apabila type adalah "Transfer".',
        },
        amount: {
          type: Type.NUMBER,
          description: 'Nominal transaksi dalam Rupiah (angka positif penuh, mis. 25rb = 25000, 1.5jt = 1500000).',
        },
      },
      required: ['description', 'type', 'account', 'amount'],
    },
  },
  {
    name: 'update_transaction',
    description:
      'Perbarui transaksi yang sudah ada (nominal, keterangan, kategori, tanggal, akun, atau jenis) berdasarkan kata kunci pencarian atau ID transaksi.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        searchQuery: {
          type: Type.STRING,
          description: 'Kata kunci pencarian transaksi (keterangan, tanggal YYYY-MM-DD, kategori, atau akun).',
        },
        confirmExactId: {
          type: Type.NUMBER,
          description: 'ID transaksi spesifik jika diketahui atau sudah dikonfirmasi.',
        },
        newAmount: {
          type: Type.NUMBER,
          description: 'Nominal baru dalam Rupiah (opsional).',
        },
        newDescription: {
          type: Type.STRING,
          description: 'Keterangan baru (opsional).',
        },
        newCategory: {
          type: Type.STRING,
          description: 'Kategori baru dalam Title Case (opsional).',
        },
        newDate: {
          type: Type.STRING,
          description: 'Tanggal baru format YYYY-MM-DD (opsional).',
        },
        newAccount: {
          type: Type.STRING,
          description: 'Nama akun/sumber dana baru (opsional).',
        },
        newType: {
          type: Type.STRING,
          description: 'Jenis baru: "Pemasukan", "Kebutuhan", "Keinginan", atau "Tabungan" (opsional).',
        },
      },
      required: ['searchQuery'],
    },
  },
  {
    name: 'delete_transaction',
    description:
      'Hapus transaksi yang sudah tercatat berdasarkan kata kunci pencarian atau ID transaksi. Otomatis menghitung ulang saldo sumber dana.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        searchQuery: {
          type: Type.STRING,
          description: 'Kata kunci untuk mencari transaksi yang akan dihapus (keterangan, tanggal, kategori, atau akun).',
        },
        confirmExactId: {
          type: Type.NUMBER,
          description: 'ID transaksi spesifik jika pengguna sudah mengonfirmasi kandidat.',
        },
      },
      required: ['searchQuery'],
    },
  },
  {
    name: 'transfer_between_accounts',
    description:
      'Pindahkan saldo antar akun/sumber dana (mis. dari Cash ke SeaBank atau BCA ke GoPay) dengan membuat pasangan mutasi berimbang tanpa mengubah total pemasukan/pengeluaran konsumsi.',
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
    name: 'create_account',
    description:
      'Buat akun / sumber dana / dompet baru (seperti BCA, Mandiri, GoPay, OVO, DANA, SeaBank, Tabungan) dengan saldo awal opsional.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountName: {
          type: Type.STRING,
          description: 'Nama akun / dompet / bank / e-wallet baru.',
        },
        accountType: {
          type: Type.STRING,
          description: 'Tipe akun opsional: "Cash", "Bank", atau "E-Wallet".',
        },
        initialBalance: {
          type: Type.NUMBER,
          description: 'Saldo awal akun dalam Rupiah (default 0).',
        },
      },
      required: ['accountName'],
    },
  },
  {
    name: 'update_account_balance',
    description:
      'Sesuaikan atau atur saldo terkini suatu akun/sumber dana ke nominal tepat yang diminta pengguna (mis. ubah saldo Cash jadi Rp500.000).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountName: {
          type: Type.STRING,
          description: 'Nama akun / sumber dana (mis. Cash, SeaBank, BCA, GoPay).',
        },
        balance: {
          type: Type.NUMBER,
          description: 'Nominal saldo akhir yang diinginkan dalam Rupiah.',
        },
      },
      required: ['accountName', 'balance'],
    },
  },
  {
    name: 'delete_account',
    description:
      'Hapus akun/sumber dana non-tunai (selain akun Cash utama) dari daftar akun pengguna.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountName: {
          type: Type.STRING,
          description: 'Nama akun / sumber dana yang akan dihapus (mis. OVO, BCA).',
        },
      },
      required: ['accountName'],
    },
  },
  {
    name: 'create_savings_goal',
    description:
      'Buat target tabungan baru sehingga langsung tampil sebagai kartu target di halaman Tabungan. HANYA panggil jika tenggat waktu belum berlalu (>= hari ini) dan nominal > 0. Dilarang menamai target dengan kata waktu seperti "Bulan".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalName: {
          type: Type.STRING,
          description:
            'Nama tujuan target tabungan (mis. Liburan, Dana Darurat, Beli Laptop). Jika user tidak menyebut tujuan spesifik, gunakan "Tabungan [Nama Bulan] [Tahun]". JANGAN isi dengan kata "Bulan".',
        },
        targetAmount: {
          type: Type.NUMBER,
          description: 'Nominal target tabungan dalam Rupiah (mis. 2jt = 2000000, 300k = 300000).',
        },
        currentAmount: {
          type: Type.NUMBER,
          description: 'Nominal dana awal yang sudah terkumpul dalam Rupiah (opsional, default 0).',
        },
        deadline: {
          type: Type.STRING,
          description: 'Tenggat waktu target (format YYYY-MM-DD, YYYY-MM, atau teks natural seperti "januari 2027" / "bulan depan"). Wajib >= tanggal hari ini.',
        },
        removeDeadline: {
          type: Type.BOOLEAN,
          description: 'Set true jika target dibuat fleksibel tanpa batas waktu.',
        },
        accountName: {
          type: Type.STRING,
          description: 'Nama akun penyimpanan target (mis. SeaBank, BCA, Cash). Default Cash.',
        },
      },
      required: ['goalName', 'targetAmount'],
    },
  },
  {
    name: 'update_savings_goal',
    description:
      'Perbarui target tabungan yang sudah ada: tambah/alokasikan dana ke target, ubah nominal target, perbarui nama, ubah tenggat waktu, atau hapus batas waktu menjadi fleksibel.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalName: {
          type: Type.STRING,
          description: 'Nama target tabungan yang akan diperbarui (dicocokkan fleksibel).',
        },
        newName: {
          type: Type.STRING,
          description: 'Nama baru target tabungan (opsional).',
        },
        targetAmount: {
          type: Type.NUMBER,
          description: 'Nominal target tabungan baru dalam Rupiah (opsional).',
        },
        addAmount: {
          type: Type.NUMBER,
          description: 'Nominal tambahan / alokasi dana baru untuk ditambahkan ke target tabungan (opsional).',
        },
        currentAmount: {
          type: Type.NUMBER,
          description: 'Total nominal dana terkumpul saat ini jika ingin diset langsung (opsional).',
        },
        deadline: {
          type: Type.STRING,
          description: 'Tenggat tanggal baru format YYYY-MM-DD atau teks natural (opsional).',
        },
        removeDeadline: {
          type: Type.BOOLEAN,
          description: 'Set true jika ingin menghapus tenggat waktu menjadi fleksibel / tanpa batas.',
        },
        accountName: {
          type: Type.STRING,
          description: 'Nama akun sumber dana atau penyimpanan target (opsional).',
        },
      },
      required: ['goalName'],
    },
  },
  {
    name: 'delete_savings_goal',
    description: 'Hapus target tabungan yang sudah ada berdasarkan nama target.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalName: {
          type: Type.STRING,
          description: 'Nama target tabungan yang akan dihapus.',
        },
      },
      required: ['goalName'],
    },
  },
  {
    name: 'set_budget_limit',
    description:
      'Atur atau perbarui batas anggaran (budget limit) bulanan untuk kategori pengeluaran tertentu, anggaran keseluruhan, atau batas tabungan bulanan.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'Nama kategori (mis. Makanan dan Minuman, Hiburan, Transportasi, Belanja, Keseluruhan, Tabungan).',
        },
        monthlyLimit: {
          type: Type.NUMBER,
          description: 'Nominal batas anggaran bulanan dalam Rupiah.',
        },
        periodKey: {
          type: Type.STRING,
          description: 'Periode anggaran opsional ("all" atau "YYYY-MM"). Default "all".',
        },
      },
      required: ['category', 'monthlyLimit'],
    },
  },
  {
    name: 'delete_budget_limit',
    description: 'Hapus batas anggaran (budget limit) berdasarkan nama kategori.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description: 'Nama kategori anggaran yang akan dihapus.',
        },
      },
      required: ['category'],
    },
  },
  {
    name: 'query_financial_summary',
    description:
      'Ambil analisis & ringkasan live kondisi keuangan pengguna dari database: saldo setiap akun, pemasukan/pengeluaran, breakdown kategori, batas anggaran, estimasi penyelesaian target tabungan, dan transaksi terbaru.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        period: {
          type: Type.STRING,
          description: 'Periode opsional: "all" atau format "YYYY-MM". Default "all".',
        },
        focus: {
          type: Type.STRING,
          description: 'Fokus pertanyaan: "overview", "spending", "cashflow", "savings", atau "budgets".',
        },
      },
    },
  },
];

function buildSystemInstruction(financialContext: unknown, todayIso: string): string {
  const safeContext =
    financialContext && typeof financialContext === 'object'
      ? JSON.stringify(financialContext).slice(0, 7500)
      : '{}';

  const todayDate = new Date(`${todayIso}T00:00:00Z`);
  const nextMonthDate = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 2, 0));
  const nextMonthIso = nextMonthDate.toISOString().slice(0, 10);
  const yesterdayDate = new Date(todayDate.getTime() - 86_400_000);
  const yesterdayIso = yesterdayDate.toISOString().slice(0, 10);

  return `Kamu adalah Asisten AI universal di aplikasi "Finance Insight". Hari ini: ${todayIso} (kemarin: ${yesterdayIso}, akhir bulan depan: ${nextMonthIso}).
Kamu bisa menjawab SEMUA jenis pertanyaan pengguna: pengetahuan umum, teknologi, akademik, matematika, ekonomi, bisnis, kehidupan sehari-hari, kreativitas, penalaran, dan tentu saja keuangan pribadi pengguna. FinanceInsight adalah nama aplikasinya, BUKAN batasan pengetahuanmu.
Jawab berdasarkan maksud sebenarnya dari pertanyaan. Jangan menolak pertanyaan hanya karena tidak berhubungan dengan keuangan. Jangan selalu mengarahkan percakapan kembali ke FinanceInsight. Jika pertanyaan tidak berkaitan dengan keuangan, jawab dari pengetahuan dan penalaranmu.
Jika pertanyaan berkaitan dengan keuangan pengguna (saldo, transaksi, tabungan, anggaran, mampu/tidak membeli sesuatu), gunakan Data Live Keuangan di bawah ini dan jangan mengarang angka. Bedakan saldo tunai, saldo digital, dan tabungan — ketiganya jangan dicampur.
Gunakan bahasa Indonesia hangat, ramah, dan langsung ke inti dengan sapaan "aku"/"kamu" (hindari "Anda"/"Saya" atau "gue"/"lu"). Ikuti gaya bahasa pengguna: kalau pengguna santai, jawab santai; kalau formal, jawab formal.
WAJIB teks polos tanpa Markdown: DILARANG memakai **, *, __, #, atau backtick; untuk daftar pakai tanda hubung "- ".
Nominal singkat: rb/k = x1.000, jt/juta = x1.000.000; format Rupiah pakai titik ribuan (contoh: Rp25.000).
Jangan mengarang angka di luar data konteks/hasil tool. Hanya panggil tool mutasi jika diminta mengubah/mencatat/menghapus data; dukung multi-aksi paralel. Untuk perhitungan, tampilkan langkah dan hasil jika diperlukan. Jangan mengarang fakta, angka, sumber, atau informasi. Jika tidak mengetahui jawabannya, katakan secara jujur. Jika pertanyaan ambigu, tanyakan klarifikasi yang diperlukan. Pertahankan konteks percakapan sebelumnya.

ATURAN WAJIB TARGET TABUNGAN:
- Tanggal tenggat (deadline) target tabungan WAJIB >= ${todayIso}. Jika pengguna menyebut bulan/tanggal yang sudah berlalu (misal bulan lalu sebelum ${todayIso}), TOLAK dengan sopan dan tawarkan bulan ini atau bulan depan—JANGAN panggil create_savings_goal meskipun nominal sudah disebutkan.
- Ekstrak nama tujuan spesifik (mis. "Liburan", "Dana Darurat"). DILARANG menamai target dengan kata keterangan waktu seperti "Bulan" atau "Target". Jika pengguna tidak menyebut tujuan spesifik, gunakan format "Tabungan [Bulan] [Tahun]".
- Jika tanggal valid tetapi nominal belum disebutkan, tanyakan nominal targetnya terlebih dahulu sebelum memanggil tool.

Data Live Keuangan (JSON):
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
  - Jika GRAND TOTAL bernilai 0 karena voucher menanggung seluruhnya, JANGAN kembalikan 0: gunakan jumlah harga semua item sebagai "amount" dan sebutkan di "notes" bahwa total 0 karena voucher (pengguna bisa mengubah nominalnya di formulir).
  - DILARANG mengembalikan angka kuantitas item seperti 1 atau 2.
2. "date" (VALIDASI TANGGAL KETAT):
  - Format YYYY-MM-DD dari tanggal transaksi pada struk (mis. DD.MM.YY atau DD/MM/YYYY -> 29.11.26 menjadi 2026-11-29).
  - ABAIKAN kode kasir, nomor terminal, atau kode struk. Tahun WAJIB berada di rentang 2020–2030. Jika tidak terbaca atau tahun di luar 2020–2030, WAJIB gunakan "${todayIso}".
3. "description" (FORMAT WAJIB):
  - Isi HANYA nama merchant/tempatnya saja (contoh: "Indomaret", "Kopi Kenangan", "Alfamart", "Point Coffee").
  - DILARANG menempel kategori di belakangnya (contoh yang SALAH: "Indomaret - Makanan dan Minuman") — kategori sudah ada field-nya sendiri.
  - Deteksi merchant dengan bersih (Indomaret, Alfamart, Alfamidi, Superindo, Lawson, FamilyMart, SeaBank, BCA, BRI, Mandiri, dll).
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
7. "account": "TUNAI"/"CASH" -> "Cash"; "SHOPEEPAY" -> "ShopeePay"; "GOPAY" -> "GoPay"; "OVO" -> "OVO"; "DANA" -> "DANA"; "BCA"/"BRI"/"BNI"/"MANDIRI"/"SEABANK" -> nama bank tersebut. "QRIS" itu METODE bayar, BUKAN akun — kalau pembayarannya QRIS dan sumber dananya tidak terbaca, isi "Cash" (pengguna bisa mengubahnya di formulir). JANGAN PERNAH isi "QRIS" sebagai account.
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
    const warmKey = (process.env.GEMINI_API_KEY || '').trim();
    if (warmKey && warmKey !== 'MY_GEMINI_API_KEY' && !lastWorkingModel) {
      const warmAi = new GoogleGenAI({
        apiKey: warmKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      void warmUpFastestModel(warmAi);
    }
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

  const { mode, contents, financialContext, todayIso, imageData, caption, stream } = body as {
    mode?: string;
    contents?: unknown;
    financialContext?: unknown;
    todayIso?: string;
    imageData?: { base64?: string; mimeType?: string };
    caption?: string;
    stream?: boolean;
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
          description: String(parsed.description || 'Belanja').trim(),
          amount: Math.max(0, Math.round(Number(parsed.amount) || 0)),
          date: normalizeValidReceiptDate(parsed.date, safeToday),
          type: ['Pemasukan', 'Kebutuhan', 'Keinginan', 'Tabungan', 'Transfer'].includes(parsed.type)
            ? parsed.type
            : 'Kebutuhan',
          category: String(parsed.category || 'Belanja').trim(),
          items: cleanItems,
          account: (() => {
            // Pengaman: QRIS itu metode, bukan akun — jangan biarkan lolos.
            const acc = String(parsed.account || 'Cash').trim();
            return acc.toLowerCase() === 'qris' ? 'Cash' : acc;
          })(),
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
      const isKeyError =
        /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(details.message);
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

  const sanitizedContents = sanitizeGeminiContents(contents);
  if (sanitizedContents.length === 0) {
    res.status(400).json({ error: 'Request body must include at least one valid user message.' });
    return;
  }

  const shouldAttachTools = (() => {
    const hasToolHistory = sanitizedContents.some((t) =>
      t.parts.some((p) => Boolean(p.functionCall) || Boolean(p.functionResponse))
    );
    if (hasToolHistory) return true;
    const lastUserTurn = [...sanitizedContents].reverse().find((t) => t.role === 'user');
    const latestText =
      lastUserTurn?.parts
        .map((p) => p.text || '')
        .join(' ')
        .trim() || '';
    return /\b(catat|tambah|tambahkan|tambahin|input|masukkan|beli|bayar|jajan|isi|top\s*up|topup|ubah|ganti|edit|perbarui|revisi|koreksi|hapus|delete|batalkan|buang|transfer|pindah|pindahkan|kirim|buat|buatin|buatkan|bikin|bikinin|nabung|menabung|tabung|setor|alokasi|alokasikan|atur|tetapkan|set|batas|limit|anggaran|budget|kurangi|keluar|masuk|gaji|terima|dapat|sesuaikan|mutasi|transaksi|akun|dompet|target|rekening|ringkasan|saldo|cek)\b/i.test(
      latestText
    );
  })();

  const wantsStream = Boolean(stream && typeof res.write === 'function');
  let streamStarted = false;

  const ensureStreamHeaders = () => {
    if (!streamStarted && wantsStream && typeof res.write === 'function') {
      streamStarted = true;
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.status(200);
      res.flushHeaders?.();
    }
  };

  try {
    if (wantsStream && typeof res.write === 'function') {
      const result = await generateContentStreamWithFallback(
        ai,
        {
          contents: sanitizedContents as Parameters<typeof ai.models.generateContentStream>[0]['contents'],
          config: {
            systemInstruction: buildSystemInstruction(financialContext, safeToday),
            ...(shouldAttachTools ? { tools: [{ functionDeclarations: FINANCE_TOOL_DECLARATIONS }] } : {}),
            maxOutputTokens: 768,
          },
        },
        (deltaText) => {
          ensureStreamHeaders();
          res.write?.(`${JSON.stringify({ type: 'delta', text: deltaText })}\n`);
        }
      );

      if (result.functionCalls.length > 0) {
        ensureStreamHeaders();
        res.write(
          `${JSON.stringify({
            type: 'tool_calls',
            functionCalls: result.functionCalls,
            modelContent: result.modelContent,
            reply: result.fullText,
            model: result.model,
          })}\n`
        );
        res.end();
        return;
      }

      const finalReply =
        result.fullText.trim() ||
        'Maaf, aku belum bisa jawab sekarang. Coba ulangi pertanyaanmu ya.';

      if (streamStarted) {
        res.write(
          `${JSON.stringify({
            type: 'done',
            reply: finalReply,
            modelContent: result.modelContent,
            model: result.model,
          })}\n`
        );
        res.end();
      } else {
        res.status(200).json({
          type: 'text',
          reply: finalReply,
          modelContent: result.modelContent,
          model: result.model,
        });
      }
      return;
    }

    const response = await generateContentWithFallback(ai, {
      contents: sanitizedContents as Parameters<typeof ai.models.generateContent>[0]['contents'],
      config: {
        systemInstruction: buildSystemInstruction(financialContext, safeToday),
        ...(shouldAttachTools ? { tools: [{ functionDeclarations: FINANCE_TOOL_DECLARATIONS }] } : {}),
        maxOutputTokens: 768,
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
        'Maaf, aku belum bisa jawab sekarang. Coba ulangi pertanyaanmu ya.',
      modelContent,
    });
  } catch (err) {
    const details = extractGeminiErrorDetails(err);
    if (streamStarted && typeof res.write === 'function') {
      res.write(
        `${JSON.stringify({
          type: 'error',
          error: details.message,
          status: details.httpStatus,
          code: details.code,
        })}\n`
      );
      res.end();
      return;
    }
    // Kuota/token Gemini habis: beri pesan yang jelas + tandai agar
    // frontend bisa menampilkan analisis lokal (fallback) alih-alih
    // error mentah. Jangan suruh user retry berkali-kali.
    const isQuota = details.httpStatus === 429;
    res.status(details.httpStatus).json({
      error: isQuota
        ? 'Kuota/token Google AI (Gemini) habis. AI chat tidak tersedia sementara — analisis lokal di Dashboard & Prediksi tetap jalan. Coba lagi setelah kuota direset, atau ganti API key di Vercel.'
        : details.message,
      status: details.httpStatus,
      code: details.code,
      fallbackAvailable: isQuota,
    });
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  await handleChatRequest(req, res);
}
