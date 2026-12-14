// True Offline Local AI — model AI yang benar-benar berjalan di perangkat
// pengguna lewat WebLLM (WebGPU + browser inference). Model diunduh sekali
// saat online, lalu tersimpan di cache browser (Cache API) sehingga bisa
// dipakai setelah browser direfresh dan tanpa internet sama sekali.
//
// BUKAN Ollama (tidak diwajibkan untuk pengguna publik) dan BUKAN jawaban
// template — ini model bahasa sungguhan (Qwen2.5-1.5B) yang melakukan
// inference di perangkat. Model TIDAK dimasukkan ke repository atau bundle
// aplikasi; diunduh saat runtime dari CDN dan di-cache oleh WebLLM.
//
// Keamanan: model dan inference sepenuhnya lokal — data keuangan yang
// dikirim ke Local AI tidak pernah keluar dari perangkat pengguna.

import { CreateMLCEngine, deleteModelAllInfoInCache } from '@mlc-ai/web-llm';
import type { MLCEngine } from '@mlc-ai/web-llm';

// Model default: Qwen2.5-1.5B-Instruct — paling seimbang untuk pertanyaan
// umum + Bahasa Indonesia, ukuran unduhan sekitar 1 GB (sekali saja).
// Alternatif kecil untuk perangkat rendah: Llama-3.2-1B-Instruct (~0,7 GB).
export const LOCAL_AI_MODEL_ID = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
export const LOCAL_AI_MODEL_ID_SMALL = 'Llama-3.2-1B-Instruct-q4f16_1-MLC';

export type LocalAiStatus =
  | 'unsupported' // Perangkat/browser tidak mendukung WebGPU
  | 'idle' // Belum diunduh / belum diinisialisasi
  | 'downloading' // Sedang mengunduh / memuat model
  | 'ready' // Model siap dipakai (offline pun bisa)
  | 'error'; // Gagal memuat (mis. memori tidak cukup)

export interface LocalAiProgress {
  progress: number; // 0–1
  text: string;
}

let engine: MLCEngine | null = null;
let status: LocalAiStatus = 'idle';
let statusError = '';
let initPromise: Promise<MLCEngine> | null = null;
// Pembatalan unduhan: WebLLM v0.2.89 tidak menyediakan AbortSignal untuk
// CreateMLCEngine, jadi pembatalan bersifat best-effort — unduhan yang
// sudah berjalan mungkin selesai di latar belakang, tapi hasilnya
// dibuang (engine langsung di-unload dan model tidak diaktifkan).
// Untuk membebaskan penyimpanan, pengguna memakai "Hapus model".
let cancelRequested = false;

/**
 * Minta batalkan unduhan/pemuatan model yang sedang berjalan. Hasilnya
 * dibuang begitu selesai; unduhan yang sudah terlanjur tersimpan di cache
 * bisa dibersihkan lewat deleteLocalAiModel.
 */
export function cancelLocalAiDownload(): void {
  cancelRequested = true;
}

// Penanda di localStorage bahwa model pernah berhasil dimuat di perangkat
// ini (modelnya tersimpan di cache browser WebLLM). Dipakai supaya status
// "Local AI siap" tetap tampil setelah browser direfresh, tanpa harus
// memuat ulang library WebLLM di awal.
const LOCAL_AI_MODEL_FLAG_KEY = 'fi_local_ai_model';

export function wasLocalAiDownloaded(): boolean {
  try {
    return !!localStorage.getItem(LOCAL_AI_MODEL_FLAG_KEY);
  } catch {
    return false;
  }
}

/** Cek apakah perangkat/browser mendukung WebGPU (syarat WebLLM). */
export function isWebGPUSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return 'gpu' in navigator && !!(navigator as Navigator & { gpu?: unknown }).gpu;
}

export function getLocalAiStatus(): LocalAiStatus {
  if (!isWebGPUSupported()) return 'unsupported';
  if (status === 'idle' && wasLocalAiDownloaded()) return 'ready';
  return status;
}

export function getLocalAiStatusError(): string {
  return statusError;
}

export function isLocalAiReady(): boolean {
  return engine !== null && status === 'ready';
}

/**
 * Unduh (sekali saja) dan muat model Local AI. Progress dilaporkan lewat
 * callback (0–1 + teks). Setelah selesai, model tersimpan di cache browser
 * dan init berikutnya cepat, bahkan saat offline.
 */
export async function initLocalAi(
  onProgress?: (p: LocalAiProgress) => void,
  modelId: string = LOCAL_AI_MODEL_ID
): Promise<MLCEngine> {
  if (engine && status === 'ready') return engine;
  if (initPromise) return initPromise;
  if (!isWebGPUSupported()) {
    status = 'unsupported';
    throw new Error(
      'Perangkat atau browser ini tidak mendukung WebGPU, jadi Local AI tidak bisa dijalankan di sini.'
    );
  }

  status = 'downloading';
  cancelRequested = false;
  initPromise = CreateMLCEngine(modelId, {
    initProgressCallback: (report) => {
      onProgress?.({ progress: report.progress, text: report.text });
    },
  })
    .then((created) => {
      // Kalau pengguna membatalkan saat unduhan berjalan: buang hasilnya.
      if (cancelRequested) {
        created.unload().catch(() => {
          // Abaikan.
        });
        engine = null;
        status = 'idle';
        statusError = '';
        initPromise = null;
        throw new Error('Unduhan Local AI dibatalkan.');
      }
      engine = created;
      status = 'ready';
      statusError = '';
      try {
        localStorage.setItem(LOCAL_AI_MODEL_FLAG_KEY, modelId);
      } catch {
        // Abaikan.
      }
      return created;
    })
    .catch((err) => {
      // Pembatalan oleh pengguna bukan error — kembalikan ke 'idle'.
      if (cancelRequested) {
        status = 'idle';
        statusError = '';
        initPromise = null;
        throw new Error('Unduhan Local AI dibatalkan.');
      }
      status = 'error';
      statusError = err instanceof Error ? err.message : 'Gagal memuat Local AI.';
      initPromise = null;
      throw err;
    });
  return initPromise;
}

/**
 * Pastikan engine Local AI siap: kalau sudah siap, kembalikan langsung;
 * kalau belum, muat dari cache browser (cepat, kalau model pernah
 * diunduh) atau unduh dulu (butuh internet). Dipakai oleh jalur chat
 * offline supaya model tetap bisa dipakai setelah browser direfresh.
 */
export async function ensureLocalAiReady(
  onProgress?: (p: LocalAiProgress) => void,
  modelId: string = LOCAL_AI_MODEL_ID
): Promise<MLCEngine> {
  if (engine && status === 'ready') return engine;
  return initLocalAi(onProgress, modelId);
}

/** Bebaskan memori GPU (mis. saat pengguna menutup panel AI). */
export async function unloadLocalAi(): Promise<void> {
  if (engine) {
    try {
      await engine.unload();
    } catch {
      // Abaikan — engine sudah tidak aktif.
    }
  }
  engine = null;
  status = 'idle';
  initPromise = null;
}

/**
 * Hapus model Local AI dari cache browser (membebaskan ~1 GB penyimpanan).
 * Dipakai dari panel "Pengaturan AI" supaya pengguna dengan penyimpanan
 * terbatas bisa menghapus model yang sudah diunduh. Setelah dihapus,
 * status kembali ke 'idle' dan Local AI tidak lagi dianggap siap.
 */
export async function deleteLocalAiModel(
  modelId: string = LOCAL_AI_MODEL_ID
): Promise<void> {
  await unloadLocalAi();
  try {
    await deleteModelAllInfoInCache(modelId);
  } catch {
    // Abaikan — cache mungkin sudah kosong.
  }
  try {
    localStorage.removeItem(LOCAL_AI_MODEL_FLAG_KEY);
  } catch {
    // Abaikan.
  }
  status = 'idle';
  statusError = '';
}

export interface LocalAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Tanyakan sesuatu ke Local AI (streaming). Token pertama dilaporkan lewat
 * onToken begitu tiba, supaya UI bisa menampilkan jawaban bertahap.
 * Mengembalikan jawaban lengkap. System prompt + konteks keuangan lokal
 * dikirim sebagai bagian dari messages — tidak ada data yang keluar dari
 * perangkat.
 */
export async function chatWithLocalAi(
  messages: LocalAiChatMessage[],
  onToken?: (accumulatedText: string) => void
): Promise<string> {
  if (!engine || status !== 'ready') {
    throw new Error('Local AI belum siap. Unduh dan muat modelnya dulu.');
  }
  const chunks = await engine.chat.completions.create({
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    stream: true,
    temperature: 0.7,
    max_tokens: 1024,
  });
  let text = '';
  for await (const chunk of chunks) {
    const delta = chunk.choices?.[0]?.delta?.content || '';
    if (delta) {
      text += delta;
      onToken?.(text);
    }
  }
  return text;
}

/** Reset riwayat percakapan Local AI (mulai obrolan baru). */
export async function resetLocalAiChat(): Promise<void> {
  if (engine) {
    try {
      await engine.resetChat();
    } catch {
      // Abaikan.
    }
  }
}
