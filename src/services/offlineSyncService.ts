// Offline sync queue — supaya transaksi yang dibuat saat offline TIDAK
// hilang. Sebelumnya, kalau simpan ke Supabase gagal (mis. offline), UI
// mengembalikan (revert) perubahan sehingga transaksi offline terhapus.
// Sekarang: kalau gagal karena jaringan, perubahan TETAP disimpan di cache
// lokal dan ditandai sebagai "menunggu sinkron"; begitu internet kembali,
// antrean diproses otomatis (event 'online').
//
// Model sinkronisasi tetap full-state replace (hapus + insert batch) seperti
// sebelumnya, jadi konflik diselesaikan dengan last-write-wins: data terbaru
// di perangkat ini yang menang saat disinkronkan. Tidak ada data yang
// dihapus dari Supabase tanpa perintah pengguna.

export type PendingEntity = 'transactions' | 'accounts' | 'savings' | 'budgets';

const QUEUE_PREFIX = 'fi_pending_sync_';

function queueKey(userId: string): string {
  return `${QUEUE_PREFIX}${userId}`;
}

function readQueue(userId: string): PendingEntity[] {
  try {
    const raw = localStorage.getItem(queueKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is PendingEntity =>
        v === 'transactions' || v === 'accounts' || v === 'savings' || v === 'budgets'
    );
  } catch {
    return [];
  }
}

function writeQueue(userId: string, queue: PendingEntity[]): void {
  try {
    localStorage.setItem(queueKey(userId), JSON.stringify(queue));
  } catch {
    // localStorage penuh / tidak tersedia — antrean tidak tersimpan.
  }
}

/** Tandai satu jenis data sebagai menunggu sinkronisasi. */
export function markPendingSync(userId: string, entity: PendingEntity): void {
  const queue = readQueue(userId);
  if (!queue.includes(entity)) {
    queue.push(entity);
    writeQueue(userId, queue);
  }
}

/** Daftar jenis data yang masih menunggu sinkronisasi. */
export function getPendingSync(userId: string): PendingEntity[] {
  return readQueue(userId);
}

export function clearPendingSync(userId: string, entity: PendingEntity): void {
  writeQueue(userId, readQueue(userId).filter((e) => e !== entity));
}

/** Apakah ada yang menunggu sinkronisasi untuk pengguna ini. */
export function hasPendingSync(userId: string): boolean {
  return readQueue(userId).length > 0;
}

/**
 * Apakah error ini kemungkinan besar karena jaringan (offline), bukan
 * karena data yang salah. Dipakai untuk memutuskan: revert perubahan
 * (error data) atau tahan perubahan dan antrekan sinkron (error jaringan).
 */
export function isNetworkErrorMessage(message: string | undefined): boolean {
  if (!message) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const m = message.toLowerCase();
  return (
    m.includes('failed to fetch') ||
    m.includes('networkerror') ||
    m.includes('network error') ||
    m.includes('network request failed') ||
    m.includes('load failed') ||
    m.includes('offline')
  );
}
