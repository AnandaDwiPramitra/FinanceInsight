import { jsPDF } from 'jspdf';
import autoTable, { CellHookData } from 'jspdf-autotable';
import {
  formatCategoryLabel,
  normalizePaymentMethod,
  rebalanceLiquidBalances,
} from '../services/importService';
import { buildFallbackAiAnalysis } from '../services/aiService';
import {
  AccountWithBalance,
  HealthScoreResult,
  InsightItem,
  SavingsGoalProgress,
  Transaction,
} from '../types/finance';
import {
  isSavingsTransaction,
  isTransferTransaction,
  KpiSummary,
  TrendDataPoint,
} from './calculations';
import {
  computeNiceAxisScale,
  formatDateShort,
  formatMoney,
  getMonthKey,
  getMonthLabel,
} from './formatMoney';
import { PeriodComparison } from './insights';
import { computeLinearProgrammingOptimization } from './linearProgrammingOptimization';
import {
  computeAdaptiveDailyQuotas,
  computeSharedForecast,
  daysInMonthOf,
} from './forecast';
import { computeOptimization } from './optimization';
import { computeMovingAveragePrediction } from './prediction';

export interface PdfReportInput {
  selectedPeriod: string;
  availablePeriods: { value: string; label: string }[];
  transactions: Transaction[];
  filteredTransactions: Transaction[];
  kpi: KpiSummary;
  cashBalance: number;
  digitalBalance: number;
  liquidBalance: number;
  seaBankBalance: number;
  accountsWithBalance: AccountWithBalance[];
  goalsProgress: SavingsGoalProgress[];
  activeSavingsTarget: number;
  activeSavingsCollected: number;
  activeSavingsPercentage: number;
  categoryExpenseData: { kategori: string; total: number }[];
  paymentMethodData: { name: string; value: number }[];
  periodComparison: PeriodComparison;
  insights: InsightItem[];
  healthMode: 'manual' | 'ai';
  activeHealthScore: HealthScoreResult & { aiAnalysis?: string; isLimitedData?: boolean };
  manualMaxWants: number;
  manualMinSavings: number;
  /** Data deret waktu harian untuk grafik Tren Keuangan (rentang penuh). */
  trendData: TrendDataPoint[];
  /** Arus kas Masuk / Keluar / Sisa untuk grafik Aktivitas Uang. */
  moneyActivityData: { name: string; nominal: number }[];
  /** Alokasi Kebutuhan / Keinginan (bisa ada irisan 'Perlu Ditinjau'). */
  needsVsWantsData: { name: string; value: number; percentage: number }[];
  /** Laju tabungan bulanan pengguna (pilihan tersimpan, kalau tidak ada pola setoran dari riwayat). */
  monthlySavingsRate?: number;
}

type JsPdfWithAutoTable = jsPDF & {
  lastAutoTable?: { finalY: number };
};

type ColAlign = 'left' | 'center' | 'right';

function sanitizePdfText(text: string): string {
  return String(text || '')
    .replace(/\bMoM\b/gi, 'dibanding bulan lalu')
    .replace(/±/g, '+/-')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/[–—]/g, '-')
    .replace(/•/g, '-')
    .replace(/·/g, '|')
    .replace(/[^\x20-\xFF\n]/g, '');
}

function humanizeHealthFactorLabel(label: string): string {
  return sanitizePdfText(label).replace(/Tren Pengeluaran\s+dibanding bulan lalu/i, 'Tren Pengeluaran Bulan Lalu');
}

function getFutureDateLabel(monthsAhead: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + monthsAhead);
  const mNames = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  return `${mNames[d.getMonth()]} ${d.getFullYear()}`;
}

function buildAlignedParseCellHook(
  aligns: ColAlign[],
  extraHandler?: (data: CellHookData) => void
) {
  return (data: CellHookData) => {
    const colAlign = aligns[data.column.index];
    if (colAlign) {
      data.cell.styles.halign = colAlign;
    }
    if (extraHandler) {
      extraHandler(data);
    }
  };
}

export function generatePdfReport(input: PdfReportInput): void {
  const {
    selectedPeriod,
    availablePeriods,
    transactions,
    filteredTransactions,
    kpi,
    cashBalance: rawCashBalance,
    digitalBalance: rawDigitalBalance,
    seaBankBalance: rawSeaBankBalance,
    accountsWithBalance,
    goalsProgress,
    activeSavingsTarget,
    activeSavingsCollected,
    activeSavingsPercentage,
    categoryExpenseData,
    paymentMethodData,
    periodComparison,
    insights,
    healthMode,
    activeHealthScore,
    manualMaxWants,
    manualMinSavings,
    trendData,
    moneyActivityData,
    needsVsWantsData,
    monthlySavingsRate = 0,
  } = input;

  // Saldo Balancing: memastikan Uang Tunai dan Saldo Digital tidak negatif saat total arus kas positif
  const balanced = rebalanceLiquidBalances({
    cashBalance: rawCashBalance,
    digitalBalance: rawDigitalBalance,
    seaBankBalance: rawSeaBankBalance,
    netCashflow: kpi.balance,
  });
  const cashBalance = balanced.cashBalance;
  const digitalBalance = balanced.digitalBalance;
  const liquidBalance = balanced.liquidBalance;
  const seaBankBalance = balanced.seaBankBalance;

  // Saldo Digital mentah SUDAH berisi SeaBank (semua akun non-tunai masuk
  // ke digitalBalance, dan liquidBalance = tunai + digital). Supaya grafik
  // dan tabel tidak menghitung tabungan dua kali, pisahkan dulu: digital
  // di luar tabungan, kas likuid = tunai + digital di luar tabungan,
  // total aset = kas likuid + tabungan (nilainya sama dengan liquidBalance,
  // tapi jalurnya benar dan batangnya bisa dijumlah).
  const digitalExSavings = Math.max(0, digitalBalance - seaBankBalance);
  const liquidExSavings = cashBalance + digitalExSavings;
  const totalAssets = liquidExSavings + seaBankBalance;

  // Gabungkan metode pembayaran (mis. QRIS + qris -> QRIS, cash/tunai -> Cash)
  const mergedPaymentMap = new Map<string, number>();
  paymentMethodData.forEach((m) => {
    const normalizedName = normalizePaymentMethod(m.name);
    mergedPaymentMap.set(normalizedName, (mergedPaymentMap.get(normalizedName) || 0) + m.value);
  });
  const unifiedPaymentMethods = Array.from(mergedPaymentMap.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  // Format kategori dengan Title Case yang rapi dan gabungkan jika sama
  const mergedCategoryMap = new Map<string, number>();
  categoryExpenseData.forEach((c) => {
    const label = formatCategoryLabel(c.kategori);
    mergedCategoryMap.set(label, (mergedCategoryMap.get(label) || 0) + c.total);
  });
  const unifiedCategoryExpenses = Array.from(mergedCategoryMap.entries())
    .map(([kategori, total]) => ({ kategori, total }))
    .sort((a, b) => b.total - a.total);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  }) as JsPdfWithAutoTable;

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm on A4 portrait
  const bottomSafeMargin = 18;
  let y = 16;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - bottomSafeMargin) {
      doc.addPage();
      y = 16;
    }
  };

  const drawSectionHeading = (title: string, keepWithNextMm = 0) => {
    // Cadangan ruang dijaga kecil (16mm) supaya judul tidak selalu
    // melompat ke halaman baru dan menyisakan ruang kosong besar,
    // tapi judul tetap tidak pernah tertinggal sendirian di bawah halaman.
    // keepWithNextMm: tinggi blok pertama sesudah judul (mis. grafik) —
    // judul baru bertahan di halaman ini kalau blok itu ikut muat.
    // (Kasus nyata: judul Bagian 3 di y≈220 hlm 2, grafik Tren butuh
    // 60mm sehingga lompat ke hlm 3 dan hlm 2 kosong separuh.)
    ensureSpace(16 + keepWithNextMm);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(title), marginX, y);
    y += 2.2;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.4);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 5;
  };

  const drawEmptyNote = (msg = 'Belum ada data pada bagian ini') => {
    ensureSpace(10);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(msg), marginX, y);
    y += 7;
  };

  const getLastY = (fallback: number) => (doc.lastAutoTable?.finalY ?? fallback) + 6;

  /** Penjelasan metode singkat di bawah judul analisis (Bahasa Indonesia sederhana). */
  const drawMethodNote = (text: string) => {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    const wrapped = doc.splitTextToSize(sanitizePdfText(text), contentWidth);
    ensureSpace(wrapped.length * 4 + 3);
    doc.text(wrapped, marginX, y);
    y += wrapped.length * 3.8 + 2.5;
  };

  /** Sub-judul di dalam sebuah bagian (mis. tiap kartu analisis). */
  const drawSubHeading = (title: string) => {
    ensureSpace(10);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(title), marginX, y);
    y += 5;
  };

  /** Paragraf isi yang mengalir (otomatis pindah halaman bila perlu). */
  const drawBodyText = (text: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    const wrapped = doc.splitTextToSize(sanitizePdfText(text), contentWidth);
    ensureSpace(wrapped.length * 4 + 2);
    doc.text(wrapped, marginX, y);
    y += wrapped.length * 3.8 + 2;
  };

  /** Daftar berpoin (dipakai Risiko & Rekomendasi pada Ringkasan Pintar). */
  const drawBulletList = (items: string[]) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    items.forEach((item) => {
      const wrapped = doc.splitTextToSize(sanitizePdfText(item), contentWidth - 5);
      ensureSpace(wrapped.length * 4 + 2);
      wrapped.forEach((line, i) => {
        if (i === 0) doc.text('-', marginX, y);
        doc.text(line, marginX + 4, y);
        y += 3.8;
      });
      y += 1.2;
    });
  };

  /** Satu baris label - nilai (dipakai kartu Prediksi & Optimasi). */
  const drawKeyValueLine = (label: string, value: string, valueBold = true) => {
    ensureSpace(6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(sanitizePdfText(label), marginX, y);
    doc.setFont('helvetica', valueBold ? 'bold' : 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(value), pageWidth - marginX, y, { align: 'right' });
    y += 5;
  };

  // =========================================================
  // GRAFIK NATIVE (vektor, digambar langsung dari data)
  // Semua grafik digambar dengan primitif jsPDF (garis, persegi,
  // irisan lingkaran, teks) dari data yang sama dengan dashboard —
  // tajam di semua zoom, tanpa tangkapan layar, tanpa tombol
  // zoom/slider. Ukuran dibuat ringkas dan seimbang dengan tabel
  // di sekitarnya: bar horizontal 6mm, donat diameter 34mm,
  // line chart ~58mm, sehingga tiap halaman memuat 2 grafik
  // (atau lebih) dan tidak ada grafik yang mendominasi satu
  // halaman sendirian. Setiap grafik memanggil ensureSpace dulu,
  // jadi tidak pernah terpotong halaman.
  // =========================================================
  const hexToRgb = (hex: string): [number, number, number] => {
    const h = hex.replace('#', '');
    const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(v, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };

  const PAYMENT_COLORS = ['#0369A1', '#0F766E', '#B45309', '#6D28D9', '#BE123C', '#4338CA'];

  /** Judul grafik (bold 9pt). Menggeser y ke bawah judul. */
  const drawChartTitle = (title: string) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(title), marginX, y + 3.5);
    y += 5.5;
  };

  /** Potong teks dengan ellipsis supaya muat di lebar tertentu. */
  const truncateText = (text: string, maxWidth: number, fontSize = 8) => {
    doc.setFontSize(fontSize);
    if (doc.getTextWidth(text) <= maxWidth) return text;
    let t = text;
    while (t.length > 1 && doc.getTextWidth(`${t}...`) > maxWidth) {
      t = t.slice(0, -1);
    }
    return `${t}...`;
  };

  /** Gridlines horizontal + label sumbu Y (dipakai grafik garis & bar vertikal). */
  const drawYGrid = (
    plotX: number,
    plotW: number,
    plotY: number,
    plotH: number,
    ticks: number[],
    yAt: (v: number) => number
  ) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.setLineDashPattern([1.2, 1.2], 0);
    doc.setLineWidth(0.2);
    ticks.forEach((t) => {
      const ty = yAt(t);
      doc.setDrawColor(226, 232, 240);
      doc.line(plotX, ty, plotX + plotW, ty);
      doc.text(formatMoney(t), plotX - 2, ty + 1.2, { align: 'right' });
    });
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(161, 161, 170);
    doc.setLineWidth(0.3);
    doc.line(plotX, plotY, plotX, plotY + plotH);
    doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);
  };

  /** 1. Tren Keuangan — line chart 4 seri dari trendData (rentang penuh). */
  const drawTrendChart = () => {
    if (!trendData || trendData.length < 2) return;
    const PLOT_H = 40;
    ensureSpace(60);
    drawChartTitle('Tren Keuangan');

    const series: {
      key: 'pemasukan' | 'pengeluaran' | 'uangTunai' | 'shopeePay';
      name: string;
      color: string;
    }[] = [
      { key: 'pemasukan', name: 'Pemasukan', color: '#10B981' },
      { key: 'pengeluaran', name: 'Pengeluaran', color: '#F43F5E' },
      { key: 'uangTunai', name: 'Uang Tunai', color: '#F59E0B' },
      { key: 'shopeePay', name: 'ShopeePay', color: '#38BDF8' },
    ];
    const scale = computeNiceAxisScale(
      trendData.flatMap((d) => [d.pemasukan, d.pengeluaran, d.uangTunai, d.shopeePay])
    );
    const [dMin, dMax] = scale.domain;
    const plotX = marginX + 26;
    const plotW = contentWidth - 28;
    const plotY = y;
    const xAt = (i: number) => plotX + (i * plotW) / (trendData.length - 1);
    const yAt = (v: number) => plotY + PLOT_H - ((v - dMin) / (dMax - dMin)) * PLOT_H;

    drawYGrid(plotX, plotW, plotY, PLOT_H, scale.ticks, yAt);

    series.forEach((s) => {
      const [r, g, b] = hexToRgb(s.color);
      doc.setDrawColor(r, g, b);
      doc.setLineWidth(0.6);
      for (let i = 0; i < trendData.length - 1; i++) {
        doc.line(xAt(i), yAt(trendData[i][s.key]), xAt(i + 1), yAt(trendData[i + 1][s.key]));
      }
    });

    // Label sumbu X (maks. 8 titik, merata)
    const n = trendData.length;
    const tickCount = Math.min(8, n);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    for (let k = 0; k < tickCount; k++) {
      const idx = tickCount === 1 ? 0 : Math.round((k * (n - 1)) / (tickCount - 1));
      doc.text(trendData[idx].label, xAt(idx), plotY + PLOT_H + 3.8, { align: 'center' });
    }

    // Legenda
    let lx = marginX;
    const legendLineY = plotY + PLOT_H + 8.3;
    doc.setFontSize(7.5);
    series.forEach((s) => {
      const [r, g, b] = hexToRgb(s.color);
      doc.setDrawColor(r, g, b);
      doc.setLineWidth(0.7);
      doc.line(lx, legendLineY, lx + 5, legendLineY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(63, 63, 70);
      doc.text(s.name, lx + 6.5, legendLineY + 1.2);
      lx += 6.5 + doc.getTextWidth(s.name) + 6;
    });

    y = plotY + PLOT_H + 4.5 + 5 + 3;
  };

  /** 2. Aktivitas Uang — bar vertikal Masuk / Keluar / Sisa. */
  const drawMoneyActivityChart = () => {
    if (!moneyActivityData || moneyActivityData.length === 0) return;
    const PLOT_H = 34;
    ensureSpace(5.5 + PLOT_H + 8 + 2);
    drawChartTitle('Aktivitas Uang');

    const maxVal = Math.max(0, ...moneyActivityData.map((d) => d.nominal));
    const scale = computeNiceAxisScale([0, Math.round(maxVal * 1.18)]);
    const [dMin, dMax] = scale.domain;
    const span = Math.max(1, dMax - dMin);
    const plotX = marginX + 26;
    const plotW = contentWidth - 28;
    const plotY = y;
    const yAt = (v: number) => plotY + PLOT_H - ((v - dMin) / span) * PLOT_H;

    drawYGrid(plotX, plotW, plotY, PLOT_H, scale.ticks, yAt);

    const slotW = plotW / moneyActivityData.length;
    const barW = Math.min(26, slotW * 0.45);
    moneyActivityData.forEach((d, i) => {
      const cx = plotX + slotW * (i + 0.5);
      const color = d.name === 'Masuk' ? '#10B981' : d.name === 'Keluar' ? '#F43F5E' : '#0EA5E9';
      const h = Math.max(0, ((d.nominal - dMin) / span) * PLOT_H);
      const [r, g, b] = hexToRgb(color);
      doc.setFillColor(r, g, b);
      if (h > 0) {
        doc.roundedRect(cx - barW / 2, plotY + PLOT_H - h, barW, h, 1.5, 1.5, 'F');
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(formatMoney(d.nominal), cx, plotY + PLOT_H - h - 2, { align: 'center' });
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(63, 63, 70);
      doc.text(d.name, cx, plotY + PLOT_H + 4, { align: 'center' });
    });

    y = plotY + PLOT_H + 8;
  };

  /** Bar horizontal ramping (dipakai grafik kategori & grafik saldo). */
  interface HBarRow {
    label: string;
    value: number;
    color: string;
  }

  const drawHorizontalBarChart = (title: string, rows: HBarRow[], labelWidth: number) => {
    if (rows.length === 0) return;
    const BAR_H = 6;
    const GAP = 3;
    const totalH = 5.5 + rows.length * (BAR_H + GAP) - GAP + 4;
    ensureSpace(totalH + 2);
    drawChartTitle(title);
    const maxVal = Math.max(1, ...rows.map((r) => Math.max(0, r.value)));
    const barX = marginX + labelWidth;
    const barW = contentWidth - labelWidth - 28;
    rows.forEach((row, i) => {
      const rowY = y + i * (BAR_H + GAP);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text(truncateText(row.label, labelWidth - 3), barX - 2, rowY + 4.3, { align: 'right' });
      doc.setFillColor(226, 232, 240);
      doc.roundedRect(barX, rowY, barW, BAR_H, 1.2, 1.2, 'F');
      const w = Math.max(1.8, (barW * Math.max(0, row.value)) / maxVal);
      const [r, g, b] = hexToRgb(row.color);
      doc.setFillColor(r, g, b);
      doc.roundedRect(barX, rowY, w, BAR_H, 1.2, 1.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(30, 41, 59);
      doc.text(formatMoney(row.value), barX + barW + 2, rowY + 4.3);
    });
    y += rows.length * (BAR_H + GAP) - GAP + 4;
  };

  /** 3. Pengeluaran per Kategori — bar horizontal, terbesar ke terkecil. */
  const drawCategoryBarChart = () => {
    const MAX_ROWS = 12;
    const rows = unifiedCategoryExpenses.slice(0, MAX_ROWS);
    drawHorizontalBarChart(
      'Pengeluaran per Kategori' +
        (unifiedCategoryExpenses.length > MAX_ROWS ? ' (12 Terbesar)' : ''),
      rows.map((c) => ({ label: c.kategori, value: c.total, color: '#0F766E' })),
      50
    );
  };

  /** 6. Uang Tunai vs Digital & Tabungan — bar horizontal ramping. */
  const drawAccountBarChart = () => {
    // Bar Tabungan hanya muncul kalau akun tabungan itu benar-benar ada
    // (logika yang sama dengan dashboard).
    const savingsAccount = accountsWithBalance.find(
      (a) => a.name.toLowerCase().replace(/\s+/g, '') === 'seabank'
    );
    const hasSavingsAccount = Boolean(
      savingsAccount && (savingsAccount.transactionCount > 0 || savingsAccount.currentBalance !== 0)
    );
    const colorForAccount = (name: string) => {
      const lower = name.toLowerCase();
      if (lower.includes('tabungan') || lower.includes('seabank')) return '#F59E0B';
      if (lower.includes('total')) return '#8B5CF6';
      if (lower.includes('sisa') || lower.includes('likuid')) return '#0EA5E9';
      if (lower.includes('digital') || lower.includes('shopee')) return '#6366F1';
      return '#0D9488';
    };
    const rows = [
      { label: 'Uang Tunai', value: cashBalance },
      { label: 'Saldo Digital', value: digitalExSavings },
      { label: 'Sisa Kas Likuid', value: liquidExSavings },
      ...(hasSavingsAccount ? [{ label: 'Tabungan (SeaBank)', value: seaBankBalance }] : []),
      { label: 'Total Aset', value: totalAssets },
    ];
    drawHorizontalBarChart(
      'Uang Tunai vs Digital & Tabungan',
      rows.map((r) => ({ ...r, color: colorForAccount(r.label) })),
      42
    );
  };

  /** Donat (dipakai grafik metode pembayaran & kebutuhan-keinginan).
      Dibuat lebih ringkas dari sebelumnya (diameter 34mm, bukan 42mm)
      supaya tidak mendominasi satu halaman sendirian dan halaman
      berikutnya bisa terisi. */
  const drawDonutChart = (
    title: string,
    slices: { name: string; value: number; percentage: number; color: string }[]
  ) => {
    const total = slices.reduce((s, x) => s + x.value, 0);
    const shown = slices.filter((s) => s.value > 0);
    if (shown.length === 0 || total <= 0) return;
    const R_OUT = 17;
    const R_IN = 10.5;
    const legendH = 5 + shown.length * 6 + 3;
    const BLOCK_H = Math.max(40, legendH);
    ensureSpace(5.5 + BLOCK_H + 2);
    drawChartTitle(title);

    const cx = marginX + 22;
    const cy = y + BLOCK_H / 2;
    const GAP = (2.5 * Math.PI) / 180;
    const STEP = (3 * Math.PI) / 180;
    let angle = -Math.PI / 2;
    shown.forEach((s) => {
      const sweep = (s.value / total) * Math.PI * 2;
      const a0 = angle + (shown.length > 1 ? GAP / 2 : 0);
      const a1 = angle + sweep - (shown.length > 1 ? GAP / 2 : 0);
      if (a1 > a0) {
        const [r, g, b] = hexToRgb(s.color);
        doc.setFillColor(r, g, b);
        const pts: [number, number][] = [];
        for (let a = a0; a < a1; a += STEP) {
          pts.push([cx + R_OUT * Math.cos(a), cy + R_OUT * Math.sin(a)]);
        }
        pts.push([cx + R_OUT * Math.cos(a1), cy + R_OUT * Math.sin(a1)]);
        const segs: [number, number][] = [];
        let px = cx;
        let py = cy;
        for (const [qx, qy] of pts) {
          segs.push([qx - px, qy - py]);
          px = qx;
          py = qy;
        }
        doc.lines(segs, cx, cy, [1, 1], 'F', true);
      }
      angle += sweep;
    });

    // Lubang tengah + total
    doc.setFillColor(255, 255, 255);
    doc.circle(cx, cy, R_IN, 'F');
    const totalText = formatMoney(total);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    if (doc.getTextWidth(totalText) > 20) doc.setFontSize(7);
    doc.setTextColor(15, 23, 42);
    doc.text(totalText, cx, cy - 0.5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Total', cx, cy + 3.5, { align: 'center' });

    // Legenda di kanan: titik warna + nama (persen) + nominal
    const lx = marginX + 46;
    const valueX = pageWidth - marginX;
    shown.forEach((s, i) => {
      const rowY = y + 5 + i * 6;
      const [r, g, b] = hexToRgb(s.color);
      doc.setFillColor(r, g, b);
      doc.circle(lx + 1.6, rowY - 1, 1.6, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text(sanitizePdfText(`${s.name} (${s.percentage.toFixed(1)}%)`), lx + 5, rowY);
      doc.setFont('helvetica', 'bold');
      doc.text(formatMoney(s.value), valueX, rowY, { align: 'right' });
    });

    y += BLOCK_H + 2;
  };

  /** 4. Proporsi Metode Pembayaran — donat. */
  const drawPaymentDonut = () => {
    if (unifiedPaymentMethods.length === 0) return;
    const total = unifiedPaymentMethods.reduce((s, m) => s + m.value, 0);
    drawDonutChart(
      'Proporsi Metode Pembayaran',
      unifiedPaymentMethods.map((m, i) => ({
        name: m.name,
        value: m.value,
        percentage: total > 0 ? Math.round((m.value / total) * 1000) / 10 : 0,
        color: PAYMENT_COLORS[i % PAYMENT_COLORS.length],
      }))
    );
  };

  /** 5. Kebutuhan vs Keinginan — donat (termasuk 'Perlu Ditinjau' bila ada). */
  const drawNeedsWantsDonut = () => {
    if (!needsVsWantsData || needsVsWantsData.length === 0) return;
    const colorFor = (name: string) => {
      const lower = name.toLowerCase();
      if (lower.includes('kebutuhan')) return '#10B981';
      if (lower.includes('keinginan')) return '#F59E0B';
      return '#71717A';
    };
    drawDonutChart(
      'Kebutuhan vs Keinginan',
      needsVsWantsData.map((d) => ({ ...d, color: colorFor(d.name) }))
    );
  };

  const periodLabel = getMonthLabel(selectedPeriod);
  const printDateStr = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  // =========================================================
  // HEADER BANNER
  // =========================================================
  doc.setFillColor(15, 23, 42);
  doc.rect(marginX, y - 4, contentWidth, 24, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(52, 211, 153);
  doc.text('FINANCE INSIGHT | LAPORAN KEUANGAN PRIBADI', marginX + 4, y + 2);

  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text('LAPORAN KEUANGAN & BUSINESS INTELLIGENCE', marginX + 4, y + 9);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    sanitizePdfText(`Periode Terpilih: ${periodLabel}   |   Tanggal Cetak: ${printDateStr}`),
    marginX + 4,
    y + 15.5
  );

  y += 26;

  // =========================================================
  // 1. RINGKASAN KONDISI KEUANGAN & SKOR KESEHATAN
  // =========================================================
  drawSectionHeading('1. Ringkasan Kondisi Keuangan & Skor Kesehatan');

  if (filteredTransactions.length === 0) {
    drawEmptyNote();
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 3,
      },
      bodyStyles: {
        fontSize: 8.5,
        textColor: [30, 41, 59],
        cellPadding: 3,
      },
      head: [['Indikator Keuangan Utama', 'Nominal', 'Keterangan']],
      body: [
        ['Total Pemasukan', formatMoney(kpi.totalIncome), 'Pendapatan nyata periode terpilih'],
        ['Total Pengeluaran', formatMoney(kpi.totalExpense), 'Pengeluaran konsumsi nyata'],
        [
          'Arus Kas Bersih',
          formatMoney(kpi.balance),
          kpi.balance >= 0 ? 'Surplus periode berjalan' : 'Defisit periode berjalan',
        ],
        ['Sisa Saldo', formatMoney(liquidExSavings), 'Total kas tunai & digital di luar tabungan'],
        ['Total Tabungan', formatMoney(seaBankBalance), 'Akumulasi dana tabungan'],
        ['Total Aset', formatMoney(totalAssets), 'Total kas tunai, digital & tabungan'],
      ],
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 54 },
        1: { fontStyle: 'bold', cellWidth: 42 },
        2: { cellWidth: 86 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'right', 'left']),
    });
    y = getLastY(y);

    // Health Score Card + Progress Bar
    const modeLabel = healthMode === 'ai' ? 'Bantuan AI' : 'Manual';
    const score = activeHealthScore.score;

    const healthSummaryNote =
      healthMode === 'ai'
        ? activeHealthScore.aiAnalysis ||
          'Evaluasi otomatis berdasarkan tren pengeluaran dibanding bulan lalu, proyeksi bulan depan, dan kecepatan tabungan.'
        : `Standar pribadi: Batas Maksimal Keinginan ${manualMaxWants}% | Target Minimal Tabungan ${manualMinSavings}%.`;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    const wrappedNote = doc.splitTextToSize(sanitizePdfText(healthSummaryNote), contentWidth - 7);
    const healthBoxHeight = Math.max(22, 14.5 + wrappedNote.length * 3.8 + 2.5);

    ensureSpace(healthBoxHeight + 12);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(marginX, y, contentWidth, healthBoxHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      sanitizePdfText(`Skor Kesehatan Keuangan (Mode: ${modeLabel})`),
      marginX + 3.5,
      y + 5.5
    );

    const scoreColor: [number, number, number] =
      score >= 80 ? [5, 150, 105] : score >= 65 ? [2, 132, 199] : score >= 45 ? [217, 119, 6] : [225, 29, 72];
    doc.setTextColor(...scoreColor);
    doc.text(
      sanitizePdfText(`${score}/100 (${activeHealthScore.label})`),
      pageWidth - marginX - 3.5,
      y + 5.5,
      { align: 'right' }
    );

    // Horizontal progress bar
    const barX = marginX + 3.5;
    const barY = y + 8.5;
    const barW = contentWidth - 7;
    doc.setFillColor(226, 232, 240);
    doc.roundedRect(barX, barY, barW, 3.2, 1.5, 1.5, 'F');
    doc.setFillColor(...scoreColor);
    if (score > 0) {
      doc.roundedRect(barX, barY, Math.max(2, (barW * Math.min(100, score)) / 100), 3.2, 1.5, 1.5, 'F');
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text(wrappedNote, marginX + 3.5, y + 15.5);

    y += healthBoxHeight + 3;

    // 4 Sub-scores table
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'striped',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 3,
      },
      bodyStyles: {
        fontSize: 8,
        textColor: [30, 41, 59],
        cellPadding: 3,
      },
      head: [['Sub-Skor Kesehatan', 'Nilai', 'Penjelasan']],
      body: activeHealthScore.factors.slice(0, 4).map((f) => [
        humanizeHealthFactorLabel(f.label),
        `${f.score}/${f.maxScore}`,
        sanitizePdfText(f.detail),
      ]),
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 48 },
        1: { fontStyle: 'bold', cellWidth: 22 },
        2: { cellWidth: 112 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'right', 'left']),
    });
    y = getLastY(y);
  }

  // =========================================================
  // 2. RINCIAN SUMBER DANA, KOMPOSISI ASET & TARGET TABUNGAN
  // =========================================================
  drawSectionHeading('2. Rincian Sumber Dana, Komposisi Aset & Target Tabungan');

  const hasAnyAssetOrGoal =
    accountsWithBalance.length > 0 ||
    goalsProgress.length > 0 ||
    totalAssets > 0 ||
    unifiedPaymentMethods.length > 0;

  if (!hasAnyAssetOrGoal) {
    drawEmptyNote();
  } else {
    const pctOfAssets = (val: number) =>
      totalAssets > 0 ? `${((val / totalAssets) * 100).toFixed(1)}%` : '0.0%';

    // Komposisi Aset & Sumber Dana
    const assetRows: string[][] = [
      ['Uang Tunai (Kas tunai aktif)', formatMoney(cashBalance), pctOfAssets(cashBalance)],
      ['Saldo Digital (Rekening & e-wallet aktif, di luar tabungan)', formatMoney(digitalExSavings), pctOfAssets(digitalExSavings)],
      ['Sisa Saldo (Total kas tunai & digital di luar tabungan)', formatMoney(liquidExSavings), pctOfAssets(liquidExSavings)],
      ['Total Tabungan (Akumulasi dana tabungan)', formatMoney(seaBankBalance), pctOfAssets(seaBankBalance)],
      ['Total Aset', formatMoney(totalAssets), '100.0%'],
    ];

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 3,
      },
      bodyStyles: {
        fontSize: 8,
        textColor: [30, 41, 59],
        cellPadding: 3,
      },
      head: [['Komposisi Aset & Sumber Dana', 'Nominal', 'Porsi dari Total Aset']],
      body: assetRows,
      columnStyles: {
        0: { cellWidth: 80 },
        1: { fontStyle: 'bold', cellWidth: 52 },
        2: { cellWidth: 50 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'right', 'right'], (data) => {
        if (data.section === 'body' && data.row.index === assetRows.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
        }
      }),
    });
    y = getLastY(y);

    // Grafik native: Uang Tunai vs Digital & Tabungan (bar horizontal ramping)
    drawAccountBarChart();

    // Proporsi Metode Pembayaran
    if (unifiedPaymentMethods.length > 0) {
      ensureSpace(12);
      const totalMethodVal = unifiedPaymentMethods.reduce((s, m) => s + m.value, 0);
      const methodCountMap = new Map<string, number>();
      filteredTransactions.forEach((t) => {
        if (isTransferTransaction(t) || isSavingsTransaction(t)) {
          return;
        }
        // Hitungnya harus sama dengan nominal tabel (hanya PENGELUARAN —
        // lihat buildPaymentMethodData): pemasukan ikut terhitung akan
        // menggelembungkan jumlah, mis. 27 pemasukan rutin tunai dan
        // bunga SeaBank ikut masuk hitungan.
        if (t.tipe !== 'Pengeluaran' || t.keluar <= 0) return;
        // Kunci peta harus sama dengan nama di unifiedPaymentMethods
        // (hasil normalizePaymentMethod: 'Cash', 'ShopeePay', 'QRIS').
        // Dulu memakai displayAccountName di sini sehingga 'Cash' jadi
        // 'Tunai' dan tidak pernah cocok — jumlah transaksi Cash selalu 0.
        const mName = normalizePaymentMethod(t.metode || 'Cash');
        methodCountMap.set(mName, (methodCountMap.get(mName) || 0) + 1);
      });

      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'striped',
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 3,
        },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        head: [['Metode Pembayaran', 'Nominal', 'Persentase', 'Jumlah Transaksi']],
        body: unifiedPaymentMethods.map((m) => {
          const share = totalMethodVal > 0 ? ((m.value / totalMethodVal) * 100).toFixed(1) : '0.0';
          const count = methodCountMap.get(m.name) || 0;
          return [
            sanitizePdfText(m.name),
            formatMoney(m.value),
            `${share}%`,
            `${count} transaksi`,
          ];
        }),
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 56 },
          1: { cellWidth: 46 },
          2: { cellWidth: 36 },
          3: { cellWidth: 44 },
        },
        didParseCell: buildAlignedParseCellHook(['left', 'right', 'right', 'right']),
      });
      y = getLastY(y);

      // Grafik native: Proporsi Metode Pembayaran (donat)
      drawPaymentDonut();
    }

    // Target Tabungan Overall + Goals
    ensureSpace(14);
    const shortfallOverall = Math.max(0, activeSavingsTarget - activeSavingsCollected);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      sanitizePdfText(
        `Ringkasan Target Tabungan Periode Ini: ${formatMoney(activeSavingsCollected)} / ${formatMoney(activeSavingsTarget)} (${activeSavingsPercentage}% tercapai | Sisa Kekurangan: ${formatMoney(shortfallOverall)})`
      ),
      marginX,
      y
    );
    y += 4.5;

    if (goalsProgress.length === 0) {
      drawEmptyNote('Belum ada target tabungan aktif.');
    } else {
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 3,
        },
        bodyStyles: { fontSize: 7.8, textColor: [30, 41, 59], cellPadding: 3 },
        head: [['Nama Target Tabungan', 'Terkumpul / Target', '%', 'Batas Waktu', 'Estimasi Selesai']],
        body: goalsProgress.map((g) => {
          const shortfall = g.shortfall;
          const avgMonthlySaved = g.collectedAmount > 0 ? g.collectedAmount : monthlySavingsRate;
          const monthsActual = avgMonthlySaved > 0 ? Math.ceil(shortfall / avgMonthlySaved) : 999;
          const eta =
            shortfall <= 0
              ? 'Target Tercapai'
              : monthsActual !== 999
                ? `+/- ${monthsActual} bln (${getFutureDateLabel(monthsActual)})`
                : 'Belum dapat dihitung';
          return [
            sanitizePdfText(g.name),
            `${formatMoney(g.collectedAmount)} / ${formatMoney(g.targetAmount)}`,
            `${g.percentage}%`,
            g.targetDate ? formatDateShort(g.targetDate) : '-',
            sanitizePdfText(eta),
          ];
        }),
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 42 },
          1: { cellWidth: 52 },
          2: { fontStyle: 'bold', cellWidth: 16 },
          3: { cellWidth: 28 },
          4: { cellWidth: 44 },
        },
        didParseCell: buildAlignedParseCellHook(['left', 'right', 'right', 'left', 'left']),
      });
      y = getLastY(y);
    }
  }

  // =========================================================
  // 3. ANALISIS KEUANGAN & PERBANDINGAN BULAN LALU
  // =========================================================
  drawSectionHeading('3. Analisis Keuangan & Perbandingan Bulan Lalu', 58);

  if (filteredTransactions.length === 0) {
    drawEmptyNote();
  } else {
    // Grafik native: Tren Keuangan (line chart) & Aktivitas Uang (bar)
    drawTrendChart();
    drawMoneyActivityChart();

    // Kebutuhan vs Keinginan visual box
    ensureSpace(12);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(marginX, y, contentWidth, 16, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Proporsi Kebutuhan vs. Keinginan', marginX + 3.5, y + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(
      sanitizePdfText(
        `Kebutuhan: ${kpi.needsPercentage}% (${formatMoney(kpi.needsExpense)})   |   Keinginan: ${kpi.wantsPercentage}% (${formatMoney(kpi.wantsExpense)})`
      ),
      pageWidth - marginX - 3.5,
      y + 5,
      { align: 'right' }
    );

    const splitBarX = marginX + 3.5;
    const splitBarY = y + 8.5;
    const splitBarW = contentWidth - 7;
    const needsRatio = Math.max(0, Math.min(1, kpi.needsPercentage / 100));
    const wantsRatio = Math.max(0, Math.min(1 - needsRatio, kpi.wantsPercentage / 100));

    doc.setFillColor(226, 232, 240);
    doc.roundedRect(splitBarX, splitBarY, splitBarW, 3.5, 1.5, 1.5, 'F');
    if (needsRatio > 0) {
      doc.setFillColor(13, 148, 136);
      doc.rect(splitBarX, splitBarY, splitBarW * needsRatio, 3.5, 'F');
    }
    if (wantsRatio > 0) {
      doc.setFillColor(217, 119, 6);
      doc.rect(splitBarX + splitBarW * needsRatio, splitBarY, splitBarW * wantsRatio, 3.5, 'F');
    }
    y += 19;

    // Pengeluaran per Kategori (Terbesar ke Terkecil) with crisp horizontal proportion bars
    if (unifiedCategoryExpenses.length > 0) {
      ensureSpace(12);
      const totalCatExpense = unifiedCategoryExpenses.reduce((s, c) => s + c.total, 0);
      const maxCatExpense = unifiedCategoryExpenses[0]?.total || 1;
      const barColumnIndex = 3;

      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'striped',
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 3,
        },
        bodyStyles: { fontSize: 7.8, textColor: [30, 41, 59], cellPadding: 3 },
        head: [['Pengeluaran per Kategori', 'Nominal', 'Porsi', 'Visual Proporsi']],
        body: unifiedCategoryExpenses.map((c) => {
          const share = totalCatExpense > 0 ? ((c.total / totalCatExpense) * 100).toFixed(1) : '0.0';
          return [sanitizePdfText(c.kategori), formatMoney(c.total), `${share}%`, ''];
        }),
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 56 },
          1: { cellWidth: 38 },
          2: { cellWidth: 20 },
          3: { cellWidth: 68 },
        },
        didParseCell: buildAlignedParseCellHook(['left', 'right', 'right', 'left']),
        didDrawCell: (data) => {
          if (data.section === 'body' && data.column.index === barColumnIndex) {
            const catItem = unifiedCategoryExpenses[data.row.index];
            if (!catItem) return;
            const padX = 3;
            const bX = data.cell.x + padX;
            const bW = Math.max(8, data.cell.width - padX * 2);
            const bH = 3.4;
            const bY = data.cell.y + (data.cell.height - bH) / 2;
            const ratio = maxCatExpense > 0 ? Math.min(1, catItem.total / maxCatExpense) : 0;

            doc.setFillColor(226, 232, 240);
            doc.roundedRect(bX, bY, bW, bH, 1.2, 1.2, 'F');
            if (ratio > 0) {
              doc.setFillColor(225, 29, 72);
              doc.roundedRect(bX, bY, Math.max(1.8, bW * ratio), bH, 1.2, 1.2, 'F');
            }
          }
        },
      });
      y = getLastY(y);
    }

    // Grafik native: Pengeluaran per Kategori (bar horizontal ramping)
    if (unifiedCategoryExpenses.length > 0) {
      drawCategoryBarChart();
    }

    // Grafik native: Kebutuhan vs Keinginan (donat)
    if (kpi.needsExpense > 0 || kpi.wantsExpense > 0) {
      drawNeedsWantsDonut();
    }

    // Perbandingan Bulan Lalu + 3 Rekomendasi Praktis
    ensureSpace(14);
    const compText =
      periodComparison.hasPrevious &&
      (periodComparison.expenseChangePct !== null || periodComparison.incomeChangePct !== null)
        ? `Perbandingan ${periodComparison.previousLabel} ke ${periodComparison.currentLabel}: Belanja ${
            periodComparison.expenseChangePct !== null
              ? `${periodComparison.expenseChangePct > 0 ? '+' : ''}${periodComparison.expenseChangePct}%`
              : 'Tidak cukup data'
          } | Pemasukan ${
            periodComparison.incomeChangePct !== null
              ? `${periodComparison.incomeChangePct > 0 ? '+' : ''}${periodComparison.incomeChangePct}%`
              : 'Tidak cukup data'
          }`
        : 'Tidak cukup data untuk perbandingan';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Perbandingan Bulan Lalu:', marginX, y);
    y += 4.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(sanitizePdfText(compText), marginX, y);
    y += 6;

    if (insights.length > 0) {
      ensureSpace(10);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text('3 Rekomendasi Tindakan Praktis:', marginX, y);
      y += 4.2;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      insights.slice(0, 3).forEach((ins, idx) => {
        const line = sanitizePdfText(`${idx + 1}. ${ins.title}: ${ins.message}`);
        const wrapped = doc.splitTextToSize(line, contentWidth);
        ensureSpace(wrapped.length * 4 + 2);
        doc.text(wrapped, marginX, y);
        y += wrapped.length * 3.8 + 1.5;
      });
      y += 2;
    }
  }

  // =========================================================
  // 4. PREDIKSI KEUANGAN BULAN DEPAN
  // (Satu sumber dengan halaman Prediksi/Optimasi/Adaptif: model Hybrid
  // dari computeSharedForecast. Dulu bagian ini memakai regresi total
  // sehingga pemasukan bulan depan tidak cocok dengan halaman.)
  // =========================================================
  // Dihitung di awal Bagian 4 supaya Bagian 4, 5, dan 7 memakai objek
  // yang sama (bukan dihitung ulang per bagian).
  const sharedForecast = computeSharedForecast(transactions);
  drawSectionHeading('4. Prediksi Keuangan Bulan Depan');
  drawMethodNote('Prediksi AI (Hybrid)');

  const nextAi = sharedForecast.realVsAi.nextAi;
  if (!sharedForecast.available) {
    drawEmptyNote(
      transactions.length === 0
        ? 'Belum ada data pada bagian ini'
        : `Belum ada data pada bagian ini (${sharedForecast.confidenceReason})`
    );
  } else {
    drawBodyText(
      'Model Hybrid yang sama dengan halaman Prediksi: pemasukan rutin terjadwal + regresi non-rutin; pengeluaran = jumlah regresi tiap kategori.'
    );
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8.2,
        cellPadding: 3,
      },
      bodyStyles: { fontSize: 8.2, textColor: [30, 41, 59], cellPadding: 3 },
      head: [['Prediksi Pemasukan', 'Prediksi Pengeluaran', 'Proyeksi Saldo Bersih', 'Tingkat Keyakinan']],
      body: [
        [
          formatMoney(nextAi.income),
          formatMoney(nextAi.expense),
          formatMoney(nextAi.balance),
          sharedForecast.confidenceLevel,
        ],
      ],
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 48 },
        1: { fontStyle: 'bold', cellWidth: 48 },
        2: { fontStyle: 'bold', cellWidth: 48 },
        3: { fontStyle: 'bold', cellWidth: 38 },
      },
      didParseCell: buildAlignedParseCellHook(['right', 'right', 'right', 'center']),
    });
    y = getLastY(y);

    if (sharedForecast.categoryForecasts.length > 0) {
      ensureSpace(12);
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'striped',
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 3,
        },
        bodyStyles: { fontSize: 7.8, textColor: [30, 41, 59], cellPadding: 3 },
        head: [['Kategori Belanja', 'Pengeluaran Utama', 'Proyeksi Bulan Depan', 'Arah Tren']],
        body: sharedForecast.categoryForecasts.map((ct) => [
          sanitizePdfText(formatCategoryLabel(ct.category)),
          formatMoney(ct.baseline),
          formatMoney(ct.predicted),
          ct.trend,
        ]),
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 54 },
          1: { cellWidth: 42 },
          2: { fontStyle: 'bold', cellWidth: 52 },
          3: { cellWidth: 34 },
        },
        didParseCell: buildAlignedParseCellHook(['left', 'right', 'right', 'center']),
      });
      y = getLastY(y);
    }
  }

  // Prediksi Moving Average memakai seluruh transaksi (seperti context),
  // dengan saldo akun mentah (sebelum balancing) untuk penyangga.
  // Diletakkan di Bagian Prediksi agar rantai Prediksi -> Optimasi ->
  // Adaptif berurutan: optimasi dan adaptif memakai angka prediksi ini.
  const maPrediction = computeMovingAveragePrediction(transactions, {
    cash: rawCashBalance,
    shopeePay: rawDigitalBalance,
    seaBank: rawSeaBankBalance,
    digital: rawDigitalBalance,
    total: rawCashBalance + rawDigitalBalance + rawSeaBankBalance,
  });

  // Prediksi (Moving Average)
  // (Tanpa catatan metode: judulnya sendiri sudah menyebut metodenya.)
  drawSubHeading(
    `Prediksi (Moving Average ${Math.max(1, Math.min(3, maPrediction.monthsCount))} Bulan)`
  );
  if (maPrediction.available) {
    drawKeyValueLine('Prediksi Pemasukan', formatMoney(maPrediction.predictedIncome));
    drawKeyValueLine('Prediksi Pengeluaran', formatMoney(maPrediction.predictedExpense));
    drawKeyValueLine('Proyeksi Saldo', formatMoney(maPrediction.predictedBalance));
    drawBodyText(maPrediction.note);
  } else {
    drawBodyText(
      maPrediction.note || 'Prediksi belum tersedia. Catat transaksi minimal 1 bulan dulu.'
    );
  }
  y += 2;

  // =========================================================
  // 5. OPTIMASI KEUANGAN
  // (Alokasi anggaran optimal per kategori dengan Optimasi Linear.
  // Isinya hanya optimasi: tanpa konten adaptif/MPC — itu ada di
  // Bagian 6. Angka prediksi yang dipakai LP sebagai dasarnya ada
  // di tabel ringkasan di bawah.)
  // =========================================================
  drawSectionHeading('5. Optimasi Keuangan');
  drawMethodNote('Optimasi (Linear)');

  const nonAllPeriods = availablePeriods.filter((p) => p.value !== 'all');
  const latestMonthKey =
    nonAllPeriods.length > 0
      ? [...nonAllPeriods].sort((a, b) => a.value.localeCompare(b.value))[nonAllPeriods.length - 1].value
      : '2026-11';
  const effectiveAdaptivePeriod = selectedPeriod === 'all' ? latestMonthKey : selectedPeriod;
  const adaptiveMonthTransactions = transactions.filter((t) => {
    const mk = getMonthKey(t.tanggal);
    return effectiveAdaptivePeriod === 'all' || mk === effectiveAdaptivePeriod;
  });

  // Sumber data: potongan bulan terbaru dulu (sama seperti halaman
  // Kontrol Harian Adaptif). Kalau potongan itu tidak menghasilkan alokasi
  // sama sekali - misalnya bulan terbaru hanya berisi pemasukan tanpa
  // pengeluaran - pakai seluruh transaksi periode terpilih, supaya bagian
  // ini (dan Bagian 6 Adaptif yang memakai alokasi yang sama) tetap
  // terisi seperti kartu Optimasi di dashboard.
  // Dasar prediksi yang sama dengan halaman Prediksi/Optimasi/Adaptif:
  // baseline & forecast LP memakai perkiraan bersama (shared forecast),
  // supaya alokasi di laporan ini sama dengan di halaman. Objeknya sudah
  // dihitung di awal Bagian 4 dan dipakai ulang di sini.
  let adaptiveSourceTransactions =
    adaptiveMonthTransactions.length > 0 ? adaptiveMonthTransactions : transactions;
  let optimization = computeLinearProgrammingOptimization({
    transactions: adaptiveSourceTransactions,
    allTransactions: transactions,
    selectedPeriod: effectiveAdaptivePeriod,
    savingsTarget: activeSavingsTarget || 0,
    categoryForecasts: sharedForecast.categoryForecasts,
  });
  let adaptiveUsedFallback = false;
  if (
    optimization.allocations.length === 0 &&
    filteredTransactions.length > 0 &&
    adaptiveSourceTransactions !== filteredTransactions
  ) {
    adaptiveSourceTransactions = filteredTransactions;
    adaptiveUsedFallback = true;
    optimization = computeLinearProgrammingOptimization({
      transactions: filteredTransactions,
      allTransactions: transactions,
      selectedPeriod: effectiveAdaptivePeriod,
      savingsTarget: activeSavingsTarget || 0,
      categoryForecasts: sharedForecast.categoryForecasts,
    });
  }

  if (optimization.allocations.length === 0) {
    drawEmptyNote();
  } else {
    if (adaptiveUsedFallback) {
      drawBodyText(
        `Catatan: pada ${getMonthLabel(latestMonthKey)} belum ada pengeluaran, jadi perhitungan di bagian ini memakai seluruh data periode terpilih (${periodLabel}).`
      );
    }

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 3,
      },
      bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
      head: [
        [
          'Perkiraan Pengeluaran (Dasar)',
          'Target Tabungan',
          'Total Alokasi Belanja',
          'Potensi Penghematan',
        ],
      ],
      body: [
        [
          formatMoney(optimization.totalForecastedExpense),
          formatMoney(optimization.savingsTarget),
          formatMoney(optimization.totalOptimalAllocation),
          formatMoney(optimization.totalPotentialSavings),
        ],
      ],
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 44 },
        1: { fontStyle: 'bold', cellWidth: 44 },
        2: { fontStyle: 'bold', cellWidth: 44 },
        3: { fontStyle: 'bold', cellWidth: 50 },
      },
      didParseCell: buildAlignedParseCellHook(['right', 'right', 'right', 'right']),
    });
    y = getLastY(y);

    // Angka dasar: perkiraan pengeluaran pada tabel di atas
    // (perkiraan bersama, sama seperti halaman) dipakai untuk membagi
    // alokasi tiap kategori.
    drawBodyText(
      'Perkiraan pengeluaran di atas dipakai sebagai dasar pembagian alokasi tiap kategori.'
    );

    // Peringatan yang sama dengan halaman Optimasi: target di atas belum
    // tentu aman. Kalau melebihi batas aman maksimal, tulis kekurangannya
    // supaya pembaca tidak mengira target itu sudah tercapai.
    if (optimization.savingsTarget > optimization.maxSafeSavings) {
      drawBodyText(
        `Target ${formatMoney(optimization.savingsTarget)} melebihi batas aman · kekurangan ${formatMoney(optimization.savingsTarget - optimization.maxSafeSavings)} · maks aman ${formatMoney(optimization.maxSafeSavings)}.`,
        true
      );
    }

    ensureSpace(12);
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'striped',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 3,
      },
      bodyStyles: { fontSize: 7.6, textColor: [30, 41, 59], cellPadding: 3 },
      head: [['Kategori', 'Sifat Pos', 'Pengeluaran Utama', 'Alokasi Optimal', 'Potensi Hemat']],
      body: optimization.allocations.map((item) => [
        sanitizePdfText(formatCategoryLabel(item.category)),
        item.isEssential ? 'Wajib' : 'Fleksibel',
        formatMoney(item.baselineExpense),
        formatMoney(item.optimalAllocation),
        formatMoney(item.potentialSaving),
      ]),
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 54 },
        1: { cellWidth: 24 },
        2: { cellWidth: 40 },
        3: { fontStyle: 'bold', cellWidth: 34 },
        4: { cellWidth: 30 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'center', 'right', 'right', 'right']),
    });
    y = getLastY(y);

  }

  // Batas Belanja (kartu Optimasi Keuangan dari dashboard, kini
  // dilipat ke Bagian Optimasi agar rantai tetap berurutan).
  // Optimasi Keuangan memakai transaksi periode terpilih (seperti context).
  const dashOptimization = computeOptimization({
    transactions: filteredTransactions,
    selectedPeriod,
    savingsTarget: activeSavingsTarget || 0,
  });

  drawSubHeading('Batas Belanja');
  drawMethodNote('Pemasukan dikurangi target tabungan.');
  if (dashOptimization.isOverLimit) {
    drawBodyText(
      `Peringatan: pengeluaran telah melewati batas rekomendasi sebesar ${formatMoney(dashOptimization.overLimitAmount)}.`,
      true
    );
  } else {
    drawKeyValueLine('Batas Pengeluaran Tersisa', formatMoney(dashOptimization.remainingSpendingLimit));
    drawBodyText(
      `Batas harian disarankan: ${formatMoney(dashOptimization.dailySpendingLimit)} (${dashOptimization.remainingDays} hari tersisa).`
    );
  }
  // (Rincian rekomendasi optimasi tidak ditulis di sini — seluruhnya
  // sudah ada di "Rekomendasi Tindakan" Bagian 7.)
  y += 2;

  // =========================================================
  // 6. KONTROL HARIAN ADAPTIF
  // (Penyesuaian kuota kategori mengikuti kecepatan belanja nyata
  // dengan Kontrol Prediktif / MPC. Isinya hanya adaptif: prediksi
  // dan optimasi yang menjadi dasarnya dirujuk singkat di bawah,
  // tanpa mengulang tabel alokasi Bagian 5. Rantai: Prediksi
  // (Bagian 4) -> Optimasi (Bagian 5) -> Adaptif (bagian ini).)
  // =========================================================
  drawSectionHeading('6. Kontrol Harian Adaptif');
  drawMethodNote('Adaptif (Kontrol Prediktif / MPC)');

  if (optimization.allocations.length === 0) {
    drawEmptyNote();
  } else {
    // Kalender nyata (sama seperti halaman Kontrol Harian Adaptif),
    // bukan lagi titik pantau 18/30 hari.
    const now = new Date();
    const currentPeriodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const [effYear, effMonth] = effectiveAdaptivePeriod.split('-').map(Number);
    const totalDays = Number.isFinite(effYear) && Number.isFinite(effMonth)
      ? daysInMonthOf(effYear, effMonth)
      : 30;
    const elapsedDays =
      effectiveAdaptivePeriod === currentPeriodKey
        ? Math.max(1, Math.min(totalDays, now.getDate()))
        : totalDays;
    const remainingDays = Math.max(1, totalDays - elapsedDays);

    const adaptiveActualExpense = adaptiveSourceTransactions
      .filter((t) => {
        const katLower = t.kategori.toLowerCase();
        return (
          t.tipe === 'Pengeluaran' &&
          t.keluar > 0 &&
          !katLower.includes('tabungan') &&
          !katLower.includes('transfer')
        );
      })
      .reduce((s, t) => s + t.keluar, 0);
    const remainingBudget = Math.max(0, optimization.totalOptimalAllocation - adaptiveActualExpense);

    // Belanja per kategori (dipakai untuk menghitung SISA kuota harian:
    // kuota bulanan dikurangi yang sudah dibelanjakan, baru dibagi hari
    // tersisa — sama seperti tabel di halaman Kontrol Harian Adaptif).
    const adaptiveSpentByCategory = new Map<string, number>();
    adaptiveSourceTransactions.forEach((t) => {
      const katLower = t.kategori.toLowerCase();
      if (
        t.tipe === 'Pengeluaran' &&
        t.keluar > 0 &&
        !katLower.includes('tabungan') &&
        !katLower.includes('transfer')
      ) {
        adaptiveSpentByCategory.set(
          t.kategori,
          (adaptiveSpentByCategory.get(t.kategori) || 0) + t.keluar
        );
      }
    });

    // SATU sumber dengan halaman Adaptif: pool, kunci wajib, dan
    // distribusi kuota harian dihitung computeAdaptiveDailyQuotas.
    const adaptiveQuotas = computeAdaptiveDailyQuotas(
      optimization.allocations,
      adaptiveSpentByCategory,
      remainingBudget,
      remainingDays
    );
    const {
      unrealizedEssential,
      dailyPool,
      adaptiveDailyLimit,
      wajibRemainingByCategory,
      dailyQuotaByCategory,
    } = adaptiveQuotas;
    const burnRate = Math.round(adaptiveActualExpense / Math.max(1, elapsedDays));
    const isHealthyPacing = burnRate <= adaptiveDailyLimit;

    drawBodyText(
      `Dasar: perkiraan pengeluaran ${formatMoney(optimization.totalForecastedExpense)} dan total alokasi optimal ${formatMoney(optimization.totalOptimalAllocation)} dari Bagian 5 (Optimasi). Pos wajib yang belum dibayar (${formatMoney(unrealizedEssential)}) dicadangkan dulu; sisanya ${formatMoney(dailyPool)} dibagi ${remainingDays} hari tersisa menjadi batas aman ${formatMoney(adaptiveDailyLimit)} per hari. Tabel di bawah memisahkan pos Wajib (sisa tagihan bulan ini) dan pos Fleksibel (kuota harian, jumlahnya sama persis dengan batas aman).`
    );

    const essentialAllocations = optimization.allocations.filter((a) => a.isEssential);
    const flexAllocations = optimization.allocations.filter((a) => !a.isEssential);

    // --- Tabel 1: Pos Wajib (Terkunci) — Sisa Tagihan Bulan Ini ---
    ensureSpace(12);
    drawSubHeading('Pos Wajib (Terkunci) - Sisa Tagihan Bulan Ini');
    const wajibBody: string[][] = [
      ...essentialAllocations.map((item) => [
        sanitizePdfText(formatCategoryLabel(item.category)),
        formatMoney(adaptiveSpentByCategory.get(item.category) || 0),
        formatMoney(wajibRemainingByCategory.get(item.category) || 0),
      ]),
      ['Total pos wajib belum dibayar', '', formatMoney(unrealizedEssential)],
    ];
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'striped',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 3,
      },
      bodyStyles: { fontSize: 7.6, textColor: [30, 41, 59], cellPadding: 3 },
      head: [['Kategori', 'Sudah Dibayar', 'Sisa Tagihan']],
      body: wajibBody,
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 54 },
        1: { cellWidth: 60 },
        2: { fontStyle: 'bold', cellWidth: 60 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'right', 'right'], (data) => {
        if (data.row.index === wajibBody.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
        }
      }),
    });
    y = getLastY(y);
    drawBodyText(
      'Sudah dicadangkan dari sisa anggaran - tidak masuk hitungan Batas Aman Harian.'
    );

    // --- Tabel 2: Pos Fleksibel (Kuota Harian) ---
    ensureSpace(12);
    drawSubHeading('Pos Fleksibel (Kuota Harian)');
    const flexBody: string[][] = [
      ...flexAllocations.map((item) => {
        const spent = adaptiveSpentByCategory.get(item.category) || 0;
        const dailyBaseline = Math.max(
          0,
          Math.round((item.predictedForecast - spent) / remainingDays)
        );
        const dailyTarget = Math.max(
          0,
          Math.round((item.optimalAllocation - spent) / remainingDays)
        );
        const dailyQuota = dailyQuotaByCategory.get(item.category) || 0;
        return [
          sanitizePdfText(formatCategoryLabel(item.category)),
          formatMoney(dailyBaseline),
          formatMoney(dailyTarget),
          formatMoney(dailyQuota),
        ];
      }),
      ['Total Kuota Harian', '', '', `${formatMoney(adaptiveDailyLimit)} / hari`],
    ];
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'striped',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 3,
      },
      bodyStyles: { fontSize: 7.6, textColor: [30, 41, 59], cellPadding: 3 },
      head: [['Kategori', 'Baseline / hari', 'Target / hari', 'Kuota / hari']],
      body: flexBody,
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 54 },
        1: { cellWidth: 40 },
        2: { cellWidth: 40 },
        3: { fontStyle: 'bold', cellWidth: 48 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'right', 'right', 'right'], (data) => {
        if (data.row.index === flexBody.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
        }
      }),
    });
    y = getLastY(y);
    drawBodyText(
      'Jumlah Kuota/hari di atas sama persis dengan Batas Aman Harian.'
    );

    // Status pacing: kecepatan belanja nyata vs batas aman harian.
    drawBodyText(
      isHealthyPacing
        ? `Kecepatan belanja aman: rata-rata belanja ${formatMoney(burnRate)} per hari, masih di bawah batas aman ${formatMoney(adaptiveDailyLimit)} per hari untuk ${remainingDays} hari tersisa. Pos wajib sudah dicadangkan (${formatMoney(unrealizedEssential)}), jadi kuota harian di atas murni uang belanja fleksibel.`
        : `Kecepatan belanja sedang tinggi: rata-rata belanja ${formatMoney(burnRate)} per hari sudah lewat batas aman ${formatMoney(adaptiveDailyLimit)} per hari untuk ${remainingDays} hari tersisa. Kuota harian fleksibel menyesuaikan otomatis (sisa anggaran berkurang) supaya target tabungan tetap tercapai; pos wajib tetap dicadangkan penuh.`
    );
    // Jarak ekstra sebelum judul Bagian 7 (sebelumnya judul menempel ke
    // paragraf pacing di atasnya).
    y += 4;
  }

  // =========================================================
  // 7. RINGKASAN & REKOMENDASI PINTAR
  // (Isi yang sama dengan kartu di dashboard, disusun otomatis
  // dari angka-angka laporan ini lewat fungsi lokal yang sama —
  // tanpa panggilan AI baru dan tanpa mengirim data ke mana pun.)
  // =========================================================
  drawSectionHeading('7. Ringkasan & Rekomendasi Pintar');
  drawMethodNote('Disusun otomatis dari angka-angka laporan ini.');

  const smartSummary = buildFallbackAiAnalysis({
    summary: {
      periode: periodLabel,
      totalPemasukan: kpi.totalIncome,
      totalPengeluaran: kpi.totalExpense,
      saldo: totalAssets,
      saldoAkun: {
        cash: cashBalance,
        shopeePay: digitalExSavings,
        seaBank: seaBankBalance,
        digital: digitalBalance,
      },
      kategoriPengeluaran: unifiedCategoryExpenses.slice(0, 8),
      kebutuhanNominal: kpi.needsExpense,
      keinginanNominal: kpi.wantsExpense,
      perluDitinjauNominal: kpi.reviewExpense,
      kebutuhanPersen: kpi.needsPercentage,
      keinginanPersen: kpi.wantsPercentage,
      perluDitinjauPersen: kpi.reviewPercentage,
      targetTabungan: activeSavingsTarget,
      pencapaianTabungan: activeSavingsCollected,
      tingkatKeyakinanPrediksi: maPrediction.confidenceLevel,
      asumsiPrediksi: maPrediction.assumptions,
      rentangPrediksi: {
        pemasukanMin: maPrediction.incomeRange.min,
        pemasukanMax: maPrediction.incomeRange.max,
        pengeluaranMin: maPrediction.expenseRange.min,
        pengeluaranMax: maPrediction.expenseRange.max,
        saldoMin: maPrediction.balanceRange.min,
        saldoMax: maPrediction.balanceRange.max,
      },
      trenBulanan: maPrediction.history.map((h) => ({
        periode: h.periodLabel,
        pemasukan: h.income,
        pengeluaran: h.expense,
        saldo: h.balance,
        parsial: h.isPartial,
        tanggalTerakhir: h.latestDate,
      })),
    },
    insights,
    optimization: dashOptimization,
    prediction: maPrediction,
  });

  drawSubHeading('Kondisi Keuangan');
  drawBodyText(smartSummary.kondisiKeuangan);

  // Prediksi: angka titiknya sama dengan Bagian 4 (model Hybrid yang sama
  // dengan halaman Prediksi) supaya tidak ada dua versi angka di laporan
  // ini. Dulu memakai rentang Moving Average (min–maks bulan penuh
  // terakhir) yang menyesatkan: pengeluaran bulan depan Rp841.850 berada
  // di luar rentang itu, dan keyakinannya ("Rendah") bertentangan dengan
  // halaman ("Tinggi").
  drawSubHeading('Prediksi');
  drawBodyText(
    sharedForecast.available
      ? `Tingkat keyakinan ${sharedForecast.confidenceLevel}. ${sharedForecast.confidenceReason} Prediksi bulan depan (Hybrid): pemasukan ${formatMoney(sharedForecast.realVsAi.nextAi.income)}, pengeluaran ${formatMoney(sharedForecast.realVsAi.nextAi.expense)}, saldo ${formatMoney(sharedForecast.realVsAi.nextAi.balance)}${sharedForecast.realVsAi.nextAi.balance < 0 ? ' (defisit — pengeluaran diprediksi melebihi pemasukan)' : ''}.`
      : `Prediksi belum tersedia karena belum ada data historis yang cukup.`
  );

  // Risiko: buang butir yang sudah muncul di bagian lain — peringatan
  // lewat batas sudah ada di Bagian 5 (Optimasi), dan catatan peringatan yang
  // sama dengan "3 Rekomendasi Tindakan Praktis" sudah ada di Bagian 3.
  // Tiap risiko hanya boleh muncul sekali di laporan ini.
  drawSubHeading('Risiko & Peringatan');
  const section3InsightTitles = new Set(insights.slice(0, 3).map((i) => i.title));
  const uniqueRisiko = smartSummary.risiko.filter((r) => {
    if (r.includes('melewati batas rekomendasi')) return false;
    if ([...section3InsightTitles].some((t) => r.includes(t))) return false;
    return true;
  });
  // Defisit bulan depan (model Hybrid) adalah risiko nyata yang tidak
  // ditangkap Moving Average — penyangga saldo menutupinya sehingga
  // risiko MA kosong, padahal halaman Optimasi menampilkan "Defisit".
  if (sharedForecast.available && sharedForecast.realVsAi.nextAi.balance < 0) {
    uniqueRisiko.unshift(
      `Proyeksi bulan depan defisit ${formatMoney(Math.abs(sharedForecast.realVsAi.nextAi.balance))}: pengeluaran ${formatMoney(sharedForecast.realVsAi.nextAi.expense)} diprediksi melebihi pemasukan ${formatMoney(sharedForecast.realVsAi.nextAi.income)}.`
    );
  }
  drawBulletList(
    uniqueRisiko.length > 0
      ? uniqueRisiko
      : ['Tidak terdeteksi risiko defisit utama pada data periode saat ini.']
  );

  drawSubHeading('Rekomendasi Tindakan');
  // Saring rekomendasi yang sudah tidak berlaku: "alokasikan surplus
  // untuk menutup kekurangan target" bertentangan dengan tabel target
  // Bagian 2 kalau target sebenarnya sudah 100% tercapai (terkumpul
  // dihitung dari saldo akun termasuk bunga, sedangkan rekomendasi itu
  // memakai setoran transaksi saja sehingga masih melihat kekurangan).
  const rekomendasiTindakan = smartSummary.rekomendasi.filter(
    (r) => !(activeSavingsCollected >= activeSavingsTarget && r.startsWith('Segera alokasikan surplus'))
  );
  drawBulletList(rekomendasiTindakan);

  // Target Tabungan: tanpa anak kalimat "jaga pengeluaran harian di
  // bawah ..." — angka batas harian itu sudah ada di Bagian 5 (Optimasi).
  drawSubHeading('Target Tabungan');
  drawBodyText(
    activeSavingsTarget <= 0
      ? 'Belum ada target tabungan aktif untuk periode ini.'
      : (() => {
          const gap = Math.max(0, activeSavingsTarget - activeSavingsCollected);
          return gap === 0
            ? `Target tabungan sebesar ${formatMoney(activeSavingsTarget)} telah tercapai 100% dari transaksi tabungan aktual (${formatMoney(activeSavingsCollected)}).`
            : `Terkumpul ${formatMoney(activeSavingsCollected)} dari target ${formatMoney(activeSavingsTarget)}. Masih dibutuhkan ${formatMoney(gap)} dari alokasi tabungan aktual.`;
        })()
  );

  // =========================================================
  // FOOTER ON EVERY PAGE (Halaman X dari Y)
  // =========================================================
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Finance Insight | Laporan Keuangan Pribadi', marginX, pageHeight - 7);
    doc.setFont('helvetica', 'bold');
    doc.text(`Halaman ${i} dari ${totalPages}`, pageWidth - marginX, pageHeight - 7, {
      align: 'right',
    });
  }

  const safePeriodSlug = periodLabel
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  doc.save(`Laporan-Keuangan-${safePeriodSlug || selectedPeriod}.pdf`);
}
