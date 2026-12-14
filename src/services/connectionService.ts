// Kualitas koneksi — BUKAN sekadar navigator.onLine.
//
// navigator.onLine hanya bilang "ada jaringan", bukan seberapa bagus
// jaringannya. Layanan ini membedakan tiga kondisi nyata:
// - offline: tidak ada jaringan sama sekali.
// - lambat: jaringan ada tapi pelan (sinyal lemah / 2G / latensi tinggi).
// - cepat: jaringan bagus.
//
// Dipakai untuk memutuskan seberapa besar konteks AI yang dikirim
// (mode hemat jaringan yang NYATA — mengurangi ukuran request, bukan
// sekadar label di tampilan) dan status apa yang ditampilkan ke pengguna
// dengan bahasa sederhana.

export type ConnectionQuality = 'fast' | 'slow' | 'offline' | 'unknown';

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  saveData?: boolean;
}

function getNetworkInfo(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { connection?: NetworkInformationLike };
  return nav.connection || null;
}

export function isDeviceOffline(): boolean {
  if (typeof navigator === 'undefined') return false;
  return !navigator.onLine;
}

/** Latensi terakhir yang terukur (ms) dari ping ringan, atau null. */
let lastMeasuredLatencyMs: number | null = null;
let lastMeasuredAtMs = 0;

export function getLastMeasuredLatencyMs(): number | null {
  return lastMeasuredLatencyMs;
}

/**
 * Ukur latensi dengan request ringan (OPTIONS ke /api/chat, tanpa body).
 * Mengembalikan ms, atau null kalau offline/gagal. Hasilnya disimpan
 * supaya penilaian kualitas tidak butuh ping baru setiap kali.
 */
export async function measureLatencyMs(timeoutMs = 4000): Promise<number | null> {
  if (isDeviceOffline()) {
    lastMeasuredLatencyMs = null;
    return null;
  }
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    await fetch('/api/chat', { method: 'OPTIONS', signal: controller.signal });
    window.clearTimeout(timer);
    lastMeasuredLatencyMs = Date.now() - started;
    lastMeasuredAtMs = Date.now();
    return lastMeasuredLatencyMs;
  } catch {
    lastMeasuredLatencyMs = null;
    return null;
  }
}

/**
 * Tentukan kualitas koneksi saat ini dari sinyal yang tersedia:
 * navigator.onLine, Network Information API (effectiveType/downlink),
 * dan latensi terakhir yang terukur. Kalau belum ada pengukuran,
 * kembalikan 'unknown' (bukan 'fast') supaya tidak berasumsi.
 */
export function getConnectionQuality(): ConnectionQuality {
  if (isDeviceOffline()) return 'offline';
  const info = getNetworkInfo();
  if (info) {
    if (info.saveData) return 'slow';
    const et = (info.effectiveType || '').toLowerCase();
    if (et === 'slow-2g' || et === '2g') return 'slow';
    if (et === '3g') return 'slow';
    if (typeof info.downlink === 'number' && info.downlink > 0 && info.downlink < 1) {
      return 'slow';
    }
    if (et === '4g') return 'fast';
  }
  // Pakai latensi terakhir kalau masih segar (5 menit).
  if (lastMeasuredLatencyMs !== null && Date.now() - lastMeasuredAtMs < 5 * 60_000) {
    if (lastMeasuredLatencyMs > 2000) return 'slow';
    return 'fast';
  }
  return 'unknown';
}

/** Pesan status koneksi dalam bahasa sederhana untuk pengguna awam. */
export function connectionStatusText(quality: ConnectionQuality): string {
  switch (quality) {
    case 'fast':
      return 'AI siap digunakan.';
    case 'slow':
      return 'Koneksi internet lambat — AI mungkin menjawab lebih lama.';
    case 'offline':
      return 'Anda sedang offline — AI tidak bisa menjawab pertanyaan baru, tapi fitur keuangan tetap bisa dipakai dari data tersimpan.';
    default:
      return 'Menghubungkan ke AI...';
  }
}
