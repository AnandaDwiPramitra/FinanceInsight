// True Offline Local AI — model AI yang benar-benar berjalan di perangkat
// pengguna lewat Transformers.js + ONNX Runtime Web (WebGPU kalau ada,
// CPU/WASM sebagai fallback). Model diunduh sekali saat online, lalu
// tersimpan di cache browser (Cache API) sehingga bisa dipakai setelah
// browser direfresh dan tanpa internet sama sekali.
//
// BUKAN Ollama (tidak diwajibkan untuk pengguna publik) dan BUKAN jawaban
// template — ini model bahasa sungguhan yang melakukan inference di
// perangkat. Model TIDAK dimasukkan ke repository atau bundle aplikasi;
// diunduh saat runtime dari Hugging Face dan di-cache oleh Transformers.js.
//
// Keamanan: model dan inference sepenuhnya lokal — data keuangan yang
// dikirim ke Local AI tidak pernah keluar dari perangkat pengguna.
//
// MODEL — Qwen2.5-0.5B-Instruct, dipilih Ananda (23:40 WIB, 14 Des 2026)
// setelah benchmark 30+ pertanyaan. Catatan jujur dari benchmark:
// model ini TERBAIK di antara model ringan (skor kebenaran isi 24%,
// vs Gemma-3-270m 15%, SmolLM2 gagal total), tapi TIDAK memenuhi standar
// minimum AI general-purpose — jawaban umum/matematika/keuangan sering
// salah dan tidak konsisten. Karena itu perhitungan keuangan ("beli X
// aman ga") tetap dijawab fungsi kalkulasi deterministik di aiChatService,
// bukan oleh model. Model dipakai untuk percakapan umum offline.

import { pipeline, TextStreamer, env } from '@huggingface/transformers';
import type { TextGenerationPipeline } from '@huggingface/transformers';

// Model: Qwen2.5-0.5B-Instruct — model terkecil yang bisa bahasa Indonesia
// dengan lancar (benchmark 14 Des 2026). Ukuran unduhan pertama sekitar
// 483 MB (q4f16) + runtime ONNX ~24 MB.
// Alternatif yang SUDAH di-benchmark dan DITOLAK (gagal bahasa Indonesia):
// - SmolLM2-135M-Instruct (~115 MB): 'onnx-community/SmolLM2-135M-Instruct-ONNX'
// - SmolLM2-360M-Instruct (~263 MB): 'onnx-community/SmolLM2-360M-Instruct-ONNX'
// - Gemma-3-270m-it (~280 MB, skor 15%): 'onnx-community/gemma-3-270m-it-ONNX'
export const LOCAL_AI_MODEL_ID = 'onnx-community/Qwen2.5-0.5B-Instruct';
export const LOCAL_AI_MODEL_ID_SMALL = 'onnx-community/SmolLM2-135M-Instruct-ONNX';

// Perkiraan ukuran unduhan pertama (bobot + tokenizer + runtime ONNX),
// dipakai untuk memberi tahu pengguna sebelum mengunduh.
export const LOCAL_AI_MODEL_SIZE_MB = 483;
export const LOCAL_AI_MODEL_SIZE_TEXT = 'sekitar 500 MB';

// Pakai cache browser (Cache API) supaya model tersimpan dan bisa
// dipakai offline setelah diunduh sekali.
env.useBrowserCache = true;

export type LocalAiStatus =
  | 'unsupported' // Perangkat/browser tidak mendukung WebGPU maupun WASM
  | 'idle' // Belum diunduh / belum diinisialisasi
  | 'downloading' // Sedang mengunduh / memuat model
  | 'ready' // Model siap dipakai (offline pun bisa)
  | 'error'; // Gagal memuat (mis. memori tidak cukup)

export interface LocalAiProgress {
  progress: number; // 0–1
  text: string;
}

type Generator = TextGenerationPipeline;

let generator: Generator | null = null;
let status: LocalAiStatus = 'idle';
let statusError = '';
let initPromise: Promise<Generator> | null = null;
// Pembatalan unduhan: Transformers.js tidak menyediakan AbortSignal untuk
// pipeline(), jadi pembatalan bersifat best-effort — pemuatan yang sudah
// berjalan mungkin selesai di latar belakang, tapi hasilnya dibuang
// (generator langsung di-unload dan model tidak diaktifkan). Untuk
// membebaskan penyimpanan, pengguna memakai "Hapus model".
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
// ini (modelnya tersimpan di cache browser). Dipakai supaya status
// "Local AI siap" tetap tampil setelah browser direfresh, tanpa harus
// memuat ulang model di awal.
const LOCAL_AI_MODEL_FLAG_KEY = 'fi_local_ai_model';

export function wasLocalAiDownloaded(): boolean {
  try {
    return !!localStorage.getItem(LOCAL_AI_MODEL_FLAG_KEY);
  } catch {
    return false;
  }
}

/** Cek apakah perangkat/browser mendukung WebGPU. Bukan syarat mutlak —
// kalau tidak ada WebGPU, inference tetap bisa lewat CPU (WASM), hanya
// lebih lambat. */
export function isWebGPUSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return 'gpu' in navigator && !!(navigator as Navigator & { gpu?: unknown }).gpu;
}

/** Cek apakah perangkat/browser bisa menjalankan Local AI sama sekali.
// WASM didukung semua browser modern, jadi praktis selalu bisa — status
// 'unsupported' hanya untuk lingkungan yang sangat lama. */
export function isLocalAiSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof WebAssembly !== 'undefined';
}

export function getLocalAiStatus(): LocalAiStatus {
  if (!isLocalAiSupported()) return 'unsupported';
  if (status === 'idle' && wasLocalAiDownloaded()) return 'ready';
  return status;
}

export function getLocalAiStatusError(): string {
  return statusError;
}

export function isLocalAiReady(): boolean {
  return generator !== null && status === 'ready';
}

/**
 * Unduh (sekali saja) dan muat model Local AI. Progress dilaporkan lewat
 * callback (0–1 + teks). Setelah selesai, model tersimpan di cache browser
 * dan init berikutnya cepat, bahkan saat offline.
 *
 * Perangkat dengan WebGPU memakai dtype q4f16 (lebih cepat); perangkat
 * tanpa WebGPU memakai dtype q4 lewat CPU/WASM (lebih lambat tapi tetap
 * jalan — tidak ada perangkat yang dipaksa gagal hanya karena tidak
 * punya WebGPU).
 */
export async function initLocalAi(
  onProgress?: (p: LocalAiProgress) => void,
  modelId: string = LOCAL_AI_MODEL_ID
): Promise<Generator> {
  if (generator && status === 'ready') return generator;
  if (initPromise) return initPromise;
  if (!isLocalAiSupported()) {
    status = 'unsupported';
    throw new Error(
      'Perangkat atau browser ini tidak mendukung Local AI.'
    );
  }

  status = 'downloading';
  cancelRequested = false;
  const useWebGPU = isWebGPUSupported();
  const device = useWebGPU ? 'webgpu' : 'wasm';
  const dtype = useWebGPU ? 'q4f16' : 'q4';
  onProgress?.({
    progress: 0,
    text: useWebGPU
      ? 'Menyiapkan AI Offline…'
      : 'Menyiapkan AI Offline (mode CPU, mungkin lebih lambat)…',
  });

  initPromise = pipeline('text-generation', modelId, {
    device,
    dtype,
    progress_callback: (report: { status?: string; progress?: number; file?: string }) => {
      if (typeof report.progress === 'number') {
        onProgress?.({
          progress: Math.min(1, Math.max(0, report.progress / 100)),
          text: report.file ? `Mengunduh ${report.file}…` : 'Mengunduh model…',
        });
      }
    },
  } as Parameters<typeof pipeline>[2])
    .then((created) => {
      // Kalau pengguna membatalkan saat unduhan berjalan: buang hasilnya.
      if (cancelRequested) {
        disposeGenerator(created);
        generator = null;
        status = 'idle';
        statusError = '';
        initPromise = null;
        throw new Error('Unduhan Local AI dibatalkan.');
      }
      generator = created as Generator;
      status = 'ready';
      statusError = '';
      try {
        localStorage.setItem(LOCAL_AI_MODEL_FLAG_KEY, modelId);
      } catch {
        // Abaikan.
      }
      onProgress?.({ progress: 1, text: 'AI Offline siap.' });
      return generator;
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
 * Pastikan generator Local AI siap: kalau sudah siap, kembalikan langsung;
 * kalau belum, muat dari cache browser (cepat, kalau model pernah
 * diunduh) atau unduh dulu (butuh internet). Dipakai oleh jalur chat
 * offline supaya model tetap bisa dipakai setelah browser direfresh.
 */
export async function ensureLocalAiReady(
  onProgress?: (p: LocalAiProgress) => void,
  modelId: string = LOCAL_AI_MODEL_ID
): Promise<Generator> {
  if (generator && status === 'ready') return generator;
  return initLocalAi(onProgress, modelId);
}

function disposeGenerator(gen: unknown): void {
  try {
    const g = gen as { dispose?: () => Promise<void> | void };
    if (typeof g.dispose === 'function') void g.dispose();
  } catch {
    // Abaikan.
  }
}

/** Bebaskan memori (mis. saat pengguna menutup panel AI). */
export async function unloadLocalAi(): Promise<void> {
  if (generator) {
    disposeGenerator(generator);
  }
  generator = null;
  status = 'idle';
  initPromise = null;
}

/**
 * Hapus model Local AI dari cache browser (membebaskan ~500 MB
 * penyimpanan). Dipakai dari panel "Pengaturan AI" supaya pengguna dengan
 * penyimpanan terbatas bisa menghapus model yang sudah diunduh. Setelah
 * dihapus, status kembali ke 'idle' dan Local AI tidak lagi dianggap siap.
 *
 * Transformers.js menyimpan model di Cache API; hapus entri cache yang
 * berkaitan dengan model ini (best-effort — nama cache dikelola library,
 * jadi hapus semua cache yang namanya mengandung 'transformers' atau
 * id model).
 */
export async function deleteLocalAiModel(
  modelId: string = LOCAL_AI_MODEL_ID
): Promise<void> {
  await unloadLocalAi();
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      const modelSlug = modelId.toLowerCase();
      await Promise.all(
        names
          .filter(
            (n) =>
              n.toLowerCase().includes('transformers') ||
              n.toLowerCase().includes(modelSlug)
          )
          .map((n) => caches.delete(n).catch(() => false))
      );
    }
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
 *
 * Perhitungan keuangan (mis. "apakah saya mampu beli X?") sebaiknya
 * dijawab oleh fungsi kalkulasi deterministik di aiChatService sebelum
 * sampai ke model, supaya angkanya akurat — model kecil bisa salah
 * hitung (benchmark: 250.000/5 pernah dijawab 100.000).
 */
export async function chatWithLocalAi(
  messages: LocalAiChatMessage[],
  onToken?: (accumulatedText: string) => void
): Promise<string> {
  if (!generator || status !== 'ready') {
    throw new Error('Local AI belum siap. Unduh dan muat modelnya dulu.');
  }
  let text = '';
  const streamer = new TextStreamer(generator.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (chunk: string) => {
      text += chunk;
      onToken?.(text);
    },
  });
  const out = await generator(messages, {
    max_new_tokens: 512,
    temperature: 0.7,
    top_p: 0.9,
    do_sample: true,
    streamer,
    return_full_text: false,
  } as Parameters<Generator>[1]);
  const raw = (out as Array<{ generated_text?: unknown }>)?.[0]?.generated_text;
  if (typeof raw === 'string') {
    text = raw.trim();
  } else if (Array.isArray(raw)) {
    const last = [...raw].reverse().find((m) => m && m.role === 'assistant');
    text = String(last?.content ?? '').trim();
  }
  return text;
}

/** Reset riwayat percakapan Local AI (mulai obrolan baru). Transformers.js
 * tidak menyimpan state percakapan di dalam pipeline — riwayat dikelola
 * oleh pemanggil lewat array messages — jadi tidak ada yang perlu
 * direset di sini. */
export async function resetLocalAiChat(): Promise<void> {
  // Tidak ada state internal yang perlu direset.
}
