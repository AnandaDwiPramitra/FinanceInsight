// Konteks keuangan berlapis untuk AI (mode hemat jaringan yang NYATA).
// Modul ini sengaja TIDAK mengimpor FinanceContext / Supabase supaya
// fungsi-fungsinya murni dan bisa diuji tanpa rantai impor berat.
//
// Masalah yang diatasi: sebelumnya, SETIAP pertanyaan ke AI (termasuk
// "Apa itu inflasi?") mengirim konteks keuangan LENGKAP (15 transaksi +
// KPI + akun + target tabungan + anggaran + kategori, sampai ~7 KB).
// Itu membebani pengguna dengan koneksi lambat dan memperlambat respons.
// Sekarang konteks dipilih berdasarkan jenis pertanyaan dan kualitas
// koneksi, sehingga ukuran request benar-benar mengecil — bukan sekadar
// label "Mode Hemat" di tampilan.
//
// PENTING: pemilihan konteks ini BUKAN pembatasan topik dan BUKAN
// pengganti model AI. Model tetap menjawab semua pertanyaan; yang
// diatur hanya seberapa banyak data keuangan yang dikirim. Kalau ragu,
// konteks yang lebih lengkap yang dipakai.

import type { FinanceAssistantHandle } from './aiChatService';

/** Konteks minimal: hanya saldo tiap akun (~0,3 KB). Selalu dikirim. */
export function buildMinimalFinancialContext(finance: FinanceAssistantHandle): {
  accounts: Array<{ name: string; type: string; currentBalance: number }>;
} {
  return {
    accounts: finance.accountsWithBalance.map((a) => ({
      name: a.name,
      type: a.type,
      currentBalance: a.currentBalance,
    })),
  };
}

/** Konteks sedang: saldo + KPI + akun + target tabungan (tanpa transaksi). */
export function buildReducedFinancialContext(
  finance: FinanceAssistantHandle
): Record<string, unknown> {
  return {
    kpi: {
      totalIncome: finance.kpi.totalIncome,
      totalExpense: finance.kpi.totalExpense,
      netCashflow: finance.kpi.balance,
    },
    accounts: finance.accountsWithBalance.map((a) => ({
      name: a.name,
      type: a.type,
      currentBalance: a.currentBalance,
    })),
    savingsGoals: finance.goalsProgress.map((g) => ({
      name: g.name,
      targetAmount: g.targetAmount,
      collectedAmount: g.collectedAmount,
      percentage: g.percentage,
    })),
  };
}

/** Konteks lengkap (yang dipakai sebelumnya untuk semua pertanyaan). */
export function buildFinancialContextSnapshot(finance: FinanceAssistantHandle) {
  const recentTransactions = [...finance.transactions]
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.id - a.id)
    .slice(0, 15)
    .map((t) => ({
      id: t.id,
      tanggal: t.tanggal,
      tipe: t.tipe,
      jenis: t.jenisPengeluaran,
      kategori: t.kategori,
      akun: t.akun,
      metode: t.metode,
      nominal: t.masuk > 0 ? t.masuk : t.keluar,
      keterangan: t.keterangan,
      transferId: t.transferId || null,
    }));

  return {
    selectedPeriod: finance.selectedPeriod,
    autoBalanceEnabled: finance.autoBalanceEnabled,
    kpi: {
      totalIncome: finance.kpi.totalIncome,
      totalExpense: finance.kpi.totalExpense,
      consumptionExpense: finance.kpi.consumptionExpense,
      netCashflow: finance.kpi.balance,
      totalSavingsCollected: finance.kpi.savingsFromTransactions,
    },
    accounts: finance.accountsWithBalance.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currentBalance: a.currentBalance,
      initialBalance: a.initialBalance,
    })),
    savingsGoals: finance.goalsProgress.map((g) => ({
      id: g.id,
      name: g.name,
      periodKey: g.periodKey,
      targetAmount: g.targetAmount,
      collectedAmount: g.collectedAmount,
      transactionSaved: g.transactionSaved,
      manualSaved: g.manualSaved,
      targetDate: g.targetDate || 'Tanpa batas waktu',
      account: finance.savingsGoalAccounts[g.id] || 'Cash',
      percentage: g.percentage,
      status: g.status,
    })),
    budgets: finance.budgets.map((b) => ({
      id: b.id,
      category: b.category,
      monthlyLimit: b.monthlyLimit,
      periodKey: b.periodKey || 'all',
    })),
    topExpenseCategories: finance.categoryExpenseData.slice(0, 8),
    knownExpenseCategories: finance.expenseCategories,
    knownIncomeCategories: finance.incomeCategories,
    recentTransactions,
  };
}

/**
 * Apakah pertanyaan ini kemungkinan besar butuh data keuangan PRIBADI
 * pengguna (saldo, transaksi, target tabungan, dsb.)?
 * Dipakai HANYA untuk memilih seberapa banyak konteks keuangan yang
 * dikirim — bukan untuk membatasi topik atau mengganti jawaban model.
 *
 * Daftar kata difokuskan ke penanda data pribadi (saya/aku, saldo,
 * transaksi, beli, total, bulan ini, dsb.). Pertanyaan konsep umum
 * ("Apa itu inflasi?", "Jelaskan apa itu investasi", "Apa perbedaan
 * aset dan liabilitas?") TIDAK masuk — jawabannya tidak butuh data
 * pribadi, jadi cukup konteks minimal. Kalau ragu, konteks yang lebih
 * lengkap yang dipakai.
 */
export function isFinanceQuestion(text: string): boolean {
  const t = ` ${text.toLowerCase()} `;
  const keywords = [
    'saya', 'aku', 'gw', 'gue', 'punya', 'punyaku', 'saldo', 'uang',
    'transaksi', 'tabungan', 'beli', 'bayar', 'harga', 'pengeluaran',
    'pemasukan', 'anggaran', 'budget', 'hemat', 'boros', 'cicil', 'utang',
    'gaji', 'tagihan', 'nabung', 'menabung', 'setor', 'tarik', 'transfer',
    'top up', 'topup', 'rekening', 'dompet', 'tunai', 'cash', 'digital',
    'seabank', 'shopeepay', 'dana', 'ovo', 'gopay', 'bank', 'kartu',
    'bulan ini', 'minggu ini', 'total', 'sisa', 'cukup', 'aman',
    'bisa beli', 'mahal', 'murah', 'diskon', 'promo', 'target',
    'belanja', 'jajan', 'makan', 'bensin', 'transport', 'listrik', 'air',
    'kuota', 'pulsa', 'skincare', 'langganan', 'cicilan',
  ];
  return keywords.some((k) => t.includes(k));
}
