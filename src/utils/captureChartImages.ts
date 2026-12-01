import { toPng } from 'html-to-image';

/**
 * Gambar-gambar grafik dashboard yang berhasil ditangkap dari layar,
 * dalam bentuk data URL PNG. Nilai `null` berarti kartu grafik itu tidak
 * ditemukan di layar atau gagal ditangkap — PDF tetap dibuat tanpa grafik
 * tersebut (tidak menggagalkan unduhan).
 */
export interface DashboardChartImages {
  trenKeuangan: string | null;
  aktivitasUang: string | null;
  pengeluaranKategori: string | null;
  proporsiMetodePembayaran: string | null;
  kebutuhanKeinginan: string | null;
  uangTunaiDigitalTabungan: string | null;
}

const CHART_TARGETS: { key: keyof DashboardChartImages; chartId: string }[] = [
  { key: 'trenKeuangan', chartId: 'tren-keuangan' },
  { key: 'aktivitasUang', chartId: 'aktivitas-uang' },
  { key: 'pengeluaranKategori', chartId: 'pengeluaran-kategori' },
  { key: 'proporsiMetodePembayaran', chartId: 'proporsi-metode-pembayaran' },
  { key: 'kebutuhanKeinginan', chartId: 'kebutuhan-keinginan' },
  { key: 'uangTunaiDigitalTabungan', chartId: 'uang-tunai-digital-tabungan' },
];

/**
 * Menangkap satu kartu grafik menjadi gambar PNG.
 * Memakai `html-to-image` (bukan html2canvas) karena grafik Recharts
 * dirender sebagai SVG dan html-to-image menanganinya dengan benar.
 * Mengembalikan `null` kalau elemen tidak ada di layar atau penangkapan gagal.
 */
async function captureOne(chartId: string): Promise<string | null> {
  const el = document.querySelector<HTMLElement>(`[data-chart-id="${chartId}"]`);
  if (!el) return null;
  try {
    return await toPng(el, {
      // Resolusi 2x supaya gambar tetap tajam saat dicetak di PDF.
      pixelRatio: 2,
      // Hindari gambar hasil cache yang kedaluwarsa.
      cacheBust: true,
    });
  } catch {
    return null;
  }
}

/**
 * Menangkap semua kartu grafik dashboard yang sedang tampil di layar.
 * Setiap grafik ditangkap secara independen: kalau satu grafik gagal,
 * grafik lain tetap ditangkap dan PDF tetap dibuat lengkap dengan tabel.
 */
export async function captureDashboardChartImages(): Promise<DashboardChartImages> {
  const result: DashboardChartImages = {
    trenKeuangan: null,
    aktivitasUang: null,
    pengeluaranKategori: null,
    proporsiMetodePembayaran: null,
    kebutuhanKeinginan: null,
    uangTunaiDigitalTabungan: null,
  };
  const captured = await Promise.all(
    CHART_TARGETS.map(async ({ key, chartId }) => {
      const image = await captureOne(chartId);
      return { key, image };
    })
  );
  for (const { key, image } of captured) {
    result[key] = image;
  }
  return result;
}
