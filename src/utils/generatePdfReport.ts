import { jsPDF } from 'jspdf';
import autoTable, { CellHookData } from 'jspdf-autotable';
import {
  formatCategoryLabel,
  normalizePaymentMethod,
  rebalanceLiquidBalances,
} from '../services/importService';
import {
  AccountWithBalance,
  HealthScoreResult,
  InsightItem,
  SavingsGoalProgress,
  Transaction,
} from '../types/finance';
import { isSavingsTransaction, isTransferTransaction, KpiSummary } from './calculations';
import { formatDateShort, formatMoney, getMonthKey, getMonthLabel } from './formatMoney';
import { PeriodComparison } from './insights';
import { computeLinearProgrammingOptimization } from './linearProgrammingOptimization';
import { computeLinearRegressionPrediction } from './prediction';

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
  /**
   * Gambar-gambar grafik dashboard yang ditangkap dari layar (data URL PNG).
   * Opsional: kalau tidak diisi atau satu grafik bernilai null, PDF tetap
   * dibuat lengkap dengan tabel — grafik itu saja yang dilewati.
   */
  chartImages?: ChartImages;
}

/** Gambar grafik (data URL PNG) per kartu dashboard; `null` = grafik dilewati. */
export interface ChartImages {
  trenKeuangan?: string | null;
  aktivitasUang?: string | null;
  pengeluaranKategori?: string | null;
  proporsiMetodePembayaran?: string | null;
  kebutuhanKeinginan?: string | null;
  uangTunaiDigitalTabungan?: string | null;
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
    chartImages,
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

  const drawSectionHeading = (title: string) => {
    // Penjaga pindah halaman agar judul bagian tidak pernah terpisah di bagian bawah halaman
    ensureSpace(34);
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

  /**
   * Menyematkan satu gambar grafik (hasil tangkapan layar kartu dashboard)
   * selebar konten (182mm) dengan tinggi proporsional, plus keterangan di
   * bawahnya. Gambar tidak pernah terpotong halaman: kalau sisa ruang tidak
   * cukup, gambar pindah ke halaman baru. Kalau gambar tidak ada (null) atau
   * rusak, grafik dilewati diam-diam — PDF tetap dibuat.
   */
  const addChartImage = (image: string | null | undefined, caption: string) => {
    if (!image) return;
    try {
      const props = doc.getImageProperties(image);
      if (!props || props.width <= 0 || props.height <= 0) return;
      const imgW = contentWidth;
      const imgH = (props.height * imgW) / props.width;
      ensureSpace(imgH + 10);
      doc.addImage(image, 'PNG', marginX, y, imgW, imgH);
      y += imgH + 2;
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(sanitizePdfText(caption), pageWidth / 2, y, { align: 'center' });
      y += 6;
    } catch {
      // Gambar grafik gagal disematkan: lewati saja, jangan gagalkan PDF.
    }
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
  doc.text('LAPORAN EKSEKUTIF KEUANGAN & ANALISIS KINERJA', marginX + 4, y + 9);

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
    const totalAssets = liquidBalance + seaBankBalance;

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
        ['Sisa Saldo', formatMoney(liquidBalance), 'Total kas tunai & digital'],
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

    ensureSpace(healthBoxHeight + 34);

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

  const totalAssets = liquidBalance + seaBankBalance;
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
      ['Saldo Digital (Rekening & e-wallet aktif)', formatMoney(digitalBalance), pctOfAssets(digitalBalance)],
      ['Sisa Saldo (Total kas tunai & digital)', formatMoney(liquidBalance), pctOfAssets(liquidBalance)],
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

    // Grafik Uang Tunai vs Digital & Tabungan (tangkapan kartu dashboard)
    addChartImage(
      chartImages?.uangTunaiDigitalTabungan,
      'Grafik Uang Tunai vs Digital & Tabungan'
    );

    // Proporsi Metode Pembayaran
    if (unifiedPaymentMethods.length > 0) {
      ensureSpace(26);
      const totalMethodVal = unifiedPaymentMethods.reduce((s, m) => s + m.value, 0);
      const methodCountMap = new Map<string, number>();
      filteredTransactions.forEach((t) => {
        if (isTransferTransaction(t) || isSavingsTransaction(t)) {
          return;
        }
        const amt = t.keluar > 0 ? t.keluar : t.masuk;
        if (amt <= 0) return;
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

      // Grafik Proporsi Metode Pembayaran (tangkapan kartu dashboard)
      addChartImage(
        chartImages?.proporsiMetodePembayaran,
        'Grafik Proporsi Metode Pembayaran'
      );
    }

    // Target Tabungan Overall + Goals
    ensureSpace(28);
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
          const avgMonthlySaved = g.collectedAmount > 0 ? g.collectedAmount : 150000;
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
  drawSectionHeading('3. Analisis Keuangan & Perbandingan Bulan Lalu');

  if (filteredTransactions.length === 0) {
    drawEmptyNote();
  } else {
    // Grafik Tren Keuangan & Aktivitas Uang (tangkapan kartu dashboard)
    addChartImage(chartImages?.trenKeuangan, 'Grafik Tren Keuangan');
    addChartImage(chartImages?.aktivitasUang, 'Grafik Aktivitas Uang');

    // Kebutuhan vs Keinginan visual box
    ensureSpace(24);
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
      ensureSpace(26);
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

    // Grafik Pengeluaran per Kategori (tangkapan kartu dashboard)
    if (unifiedCategoryExpenses.length > 0) {
      addChartImage(chartImages?.pengeluaranKategori, 'Grafik Pengeluaran per Kategori');
    }

    // Grafik Kebutuhan vs Keinginan (tangkapan kartu dashboard)
    if (kpi.needsExpense > 0 || kpi.wantsExpense > 0) {
      addChartImage(chartImages?.kebutuhanKeinginan, 'Grafik Kebutuhan vs Keinginan');
    }

    // Perbandingan Bulan Lalu + 3 Rekomendasi Praktis
    ensureSpace(28);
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
      ensureSpace(18);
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
  // =========================================================
  drawSectionHeading('4. Prediksi Keuangan Bulan Depan');

  const regPrediction = computeLinearRegressionPrediction(transactions);
  if (!regPrediction.available) {
    drawEmptyNote(
      transactions.length === 0
        ? 'Belum ada data pada bagian ini'
        : `Belum ada data pada bagian ini (${regPrediction.confidenceReason})`
    );
  } else {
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
          `${formatMoney(regPrediction.predictedIncome)} (Akurasi ${(regPrediction.r2Income * 100).toFixed(0)}%)`,
          `${formatMoney(regPrediction.predictedExpense)} (Akurasi ${(regPrediction.r2Expense * 100).toFixed(0)}%)`,
          formatMoney(regPrediction.predictedBalance),
          regPrediction.confidenceLevel,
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

    if (regPrediction.categoryTrends.length > 0) {
      ensureSpace(26);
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
        body: regPrediction.categoryTrends.map((ct) => [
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

  // =========================================================
  // 5. REKOMENDASI OPTIMASI & KONTROL HARIAN ADAPTIF
  // =========================================================
  drawSectionHeading('5. Rekomendasi Optimasi & Kontrol Harian Adaptif');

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

  const optimization = computeLinearProgrammingOptimization({
    transactions: adaptiveMonthTransactions.length > 0 ? adaptiveMonthTransactions : transactions,
    allTransactions: transactions,
    selectedPeriod: effectiveAdaptivePeriod,
    savingsTarget: activeSavingsTarget || 300000,
  });

  if (optimization.allocations.length === 0) {
    drawEmptyNote();
  } else {
    const adaptiveActualExpense = adaptiveMonthTransactions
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

    const totalDays = 30;
    const elapsedDays = 18;
    const remainingDays = Math.max(1, totalDays - elapsedDays);
    const remainingBudget = Math.max(0, optimization.totalOptimalAllocation - adaptiveActualExpense);
    const adaptiveDailyLimit = Math.round(remainingBudget / remainingDays);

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
          'Target Tabungan Optimal',
          'Total Alokasi Belanja',
          'Potensi Penghematan',
          `Batas Aman Harian (${remainingDays} hari)`,
        ],
      ],
      body: [
        [
          formatMoney(optimization.savingsTarget),
          formatMoney(optimization.totalOptimalAllocation),
          formatMoney(optimization.totalPotentialSavings),
          `${formatMoney(adaptiveDailyLimit)} / hari`,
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

    ensureSpace(26);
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
        0: { fontStyle: 'bold', cellWidth: 50 },
        1: { cellWidth: 24 },
        2: { cellWidth: 38 },
        3: { fontStyle: 'bold', cellWidth: 36 },
        4: { cellWidth: 34 },
      },
      didParseCell: buildAlignedParseCellHook(['left', 'center', 'right', 'right', 'right']),
    });
    y = getLastY(y);
  }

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
