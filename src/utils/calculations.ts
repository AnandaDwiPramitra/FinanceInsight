import {
  Account,
  AccountWithBalance,
  HealthScoreFactor,
  HealthScoreResult,
  PeriodOption,
  SavingsGoal,
  SavingsGoalProgress,
  Transaction,
  TransactionWithBalance,
} from '../types/finance';
import {
  formatMoney,
  getMonthKey,
  getMonthLabel,
  parseBulanToPeriodKey,
} from './formatMoney';

export function isTransferTransaction(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan'>
): boolean {
  const kat = (t.kategori || '').toLowerCase().trim();
  const jenis = String(t.jenisPengeluaran || '').toLowerCase().trim();
  const ket = (t.keterangan || '').toLowerCase().trim();
  return kat === 'transfer' || jenis === 'transfer' || ket.includes('top up shopeepay');
}

export function isSavingsTransaction(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan'>
): boolean {
  const kat = (t.kategori || '').toLowerCase().trim();
  const jenis = String(t.jenisPengeluaran || '').toLowerCase().trim();
  const ket = (t.keterangan || '').toLowerCase().trim();
  return (
    kat === 'tabungan' ||
    jenis === 'tabungan' ||
    // Generik: jangan kunci ke satu bank. Akun tujuan tabungan ditentukan
    // dari kolom Akun di file, bukan dari nama bank di keterangan.
    ket.includes('setor tabungan')
  );
}

export function isSeaBankSavingsTransaction(
  t: Pick<Transaction, 'kategori' | 'jenisPengeluaran' | 'keterangan' | 'akun'>
): boolean {
  const akun = (t.akun || '').toLowerCase().replace(/\s+/g, '');
  const ket = (t.keterangan || '').toLowerCase();
  return isSavingsTransaction(t) && (akun === 'seabank' || ket.includes('seabank') || ket.includes('sea bank'));
}

export function isOpeningBalanceTransaction(
  t: Pick<Transaction, 'keterangan' | 'kategori'>
): boolean {
  const ket = (t.keterangan || '').toLowerCase().trim();
  const kat = (t.kategori || '').toLowerCase().trim();
  return (
    ket.includes('saldo awal') ||
    kat === 'saldo awal' ||
    ket.startsWith('saldo_awal')
  );
}

function getChronologicalSortRank(t: Transaction): number {
  if (isOpeningBalanceTransaction(t)) return 0;
  if (!isTransferTransaction(t) && !isSavingsTransaction(t) && (Number(t.masuk) || 0) > 0 && (Number(t.keluar) || 0) === 0) {
    return 1;
  }
  if (!isSavingsTransaction(t)) return 2;
  return 3;
}

export function sortTransactionsChronological(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => {
    if (a.tanggal !== b.tanggal) return a.tanggal.localeCompare(b.tanggal);
    const rankDiff = getChronologicalSortRank(a) - getChronologicalSortRank(b);
    if (rankDiff !== 0) return rankDiff;
    if (isOpeningBalanceTransaction(a) && isOpeningBalanceTransaction(b)) {
      const aCash = (a.akun || '').toLowerCase().trim() === 'cash' ? 0 : 1;
      const bCash = (b.akun || '').toLowerCase().trim() === 'cash' ? 0 : 1;
      if (aCash !== bCash) return aCash - bCash;
    }
    return a.id - b.id;
  });
}

interface TxAccountDelta {
  cashDelta: number;
  shopeePayDelta: number;
  seaBankDelta: number;
  otherAccountKey?: string;
  otherDelta: number;
  kasDelta: number;
}

function buildPerTransactionAccountDeltas(transactions: Transaction[]): Map<number, TxAccountDelta> {
  const result = new Map<number, TxAccountDelta>();
  const transferIdGroups = new Map<string, Transaction[]>();
  transactions.forEach((t) => {
    if (t.transferId) {
      const arr = transferIdGroups.get(t.transferId) || [];
      arr.push(t);
      transferIdGroups.set(t.transferId, arr);
    }
  });

  // Fallback pairing pools untuk transaksi lama tanpa transferId
  const transferInPool = new Map<string, number>();
  const transferOutPool = new Map<string, number>();
  // Pasangan TARIK TUNAI (ShopeePay -> Cash): kebalikan arah top-up.
  // Tanpa pool ini, kedua kaki pasangan masing-masing menerapkan
  // (tunai +X, ShopeePay -X) sehingga transfer terhitung DUA KALI —
  // itu yang membuat garis ShopeePay di Tren Keuangan jatuh ke -181.000.
  const withdrawalOutPool = new Map<string, number>();
  const withdrawalInPool = new Map<string, number>();
  const savingsCashOutPool = new Map<string, number>();
  const savingsSeaBankPool = new Map<string, number>();

  transactions.forEach((t) => {
    if (t.transferId) return;
    const akunKey = (t.akun || '').toLowerCase().replace(/\s+/g, '');
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;

    if (isTransferTransaction(t)) {
      if (akunKey === 'shopeepay' && masuk > 0 && keluar === 0) {
        const k = `${t.tanggal}|${masuk}`;
        transferInPool.set(k, (transferInPool.get(k) || 0) + 1);
      } else if (akunKey === 'cash' && keluar > 0 && masuk === 0) {
        const k = `${t.tanggal}|${keluar}`;
        transferOutPool.set(k, (transferOutPool.get(k) || 0) + 1);
      } else if (akunKey === 'shopeepay' && keluar > 0 && masuk === 0) {
        const k = `${t.tanggal}|${keluar}`;
        withdrawalOutPool.set(k, (withdrawalOutPool.get(k) || 0) + 1);
      } else if (akunKey === 'cash' && masuk > 0 && keluar === 0) {
        const k = `${t.tanggal}|${masuk}`;
        withdrawalInPool.set(k, (withdrawalInPool.get(k) || 0) + 1);
      }
    } else if (isSavingsTransaction(t)) {
      const amt = keluar > 0 ? keluar : masuk;
      if (amt > 0) {
        if (akunKey === 'cash' && keluar > 0) {
          const k = `${t.tanggal}|${amt}`;
          savingsCashOutPool.set(k, (savingsCashOutPool.get(k) || 0) + 1);
        } else if (akunKey === 'seabank') {
          const k = `${t.tanggal}|${amt}`;
          savingsSeaBankPool.set(k, (savingsSeaBankPool.get(k) || 0) + 1);
        }
      }
    }
  });

  const remainingTransferInForCash = new Map(transferInPool);
  const remainingTransferOutForShopee = new Map(transferOutPool);
  const remainingWithdrawalOutForShopee = new Map(withdrawalOutPool);
  const remainingWithdrawalInForCash = new Map(withdrawalInPool);
  const remainingSavingsCashOut = new Map(savingsCashOutPool);
  const remainingSavingsSeaBank = new Map(savingsSeaBankPool);

  transactions.forEach((t) => {
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    const akunRaw = (t.akun || '').trim();
    const akunKey = akunRaw.toLowerCase().trim();
    const akunCompact = akunKey.replace(/\s+/g, '');
    const ketLower = (t.keterangan || '').toLowerCase();

    const applySingle = (
      cashDelta: number,
      shopeePayDelta: number,
      seaBankDelta: number,
      otherAccountKey?: string,
      otherDelta = 0
    ) => {
      result.set(t.id, {
        cashDelta,
        shopeePayDelta,
        seaBankDelta,
        otherAccountKey,
        otherDelta,
        kasDelta: cashDelta + shopeePayDelta + otherDelta,
      });
    };

    // 1. Jika memiliki pasangan transferId yang lengkap (>= 2 baris), terapkan langsung ke akun masing-masing
    if (t.transferId) {
      const group = transferIdGroups.get(t.transferId) || [];
      if (group.length >= 2) {
        const net = masuk - keluar;
        if (akunCompact === 'cash' || akunCompact === 'tunai' || !akunCompact) {
          applySingle(net, 0, 0);
        } else if (akunCompact === 'shopeepay') {
          applySingle(0, net, 0);
        } else if (akunCompact === 'seabank') {
          applySingle(0, 0, net);
        } else {
          applySingle(0, 0, 0, akunKey, net);
        }
        return;
      }
    }

    // 2. Transaksi Transfer (mis. Top Up ShopeePay via Indomaret)
    if (isTransferTransaction(t)) {
      if (akunCompact === 'cash' && keluar > 0 && masuk === 0) {
        const key = `${t.tanggal}|${keluar}`;
        const pairedIn = remainingTransferInForCash.get(key) || 0;
        if (pairedIn > 0) {
          remainingTransferInForCash.set(key, pairedIn - 1);
          applySingle(-keluar, 0, 0);
        } else {
          // Single-row transfer: kurangi Cash, tambah ShopeePay
          applySingle(-keluar, keluar, 0);
        }
        return;
      }

      if (akunCompact === 'cash' && masuk > 0 && keluar === 0) {
        const key = `${t.tanggal}|${masuk}`;
        const pairedOut = remainingWithdrawalOutForShopee.get(key) || 0;
        if (pairedOut > 0) {
          // Kaki masuk dari pasangan tarik tunai: hanya sisi tunai,
          // sisi ShopeePay sudah dihitung baris pasangannya.
          remainingWithdrawalOutForShopee.set(key, pairedOut - 1);
          applySingle(masuk, 0, 0);
        } else {
          // Single-row tarik tunai: tunai masuk dari ShopeePay.
          applySingle(masuk, -masuk, 0);
        }
        return;
      }

      if (akunCompact === 'shopeepay' && masuk > 0 && keluar === 0) {
        const key = `${t.tanggal}|${masuk}`;
        const pairedOut = remainingTransferOutForShopee.get(key) || 0;
        if (pairedOut > 0) {
          remainingTransferOutForShopee.set(key, pairedOut - 1);
          applySingle(0, masuk, 0);
        } else {
          // Single-row transfer: tambah ShopeePay, kurangi Cash
          applySingle(-masuk, masuk, 0);
        }
        return;
      }

      if (akunCompact === 'shopeepay' && keluar > 0 && masuk === 0) {
        // Jika keterangan jelas menyebut Top Up ShopeePay (single-row yang kolom akunnya ditulis ShopeePay),
        // perlakukan tetap sebagai perpindahan Cash -> ShopeePay
        if (ketLower.includes('top up') && ketLower.includes('shopee')) {
          applySingle(-keluar, keluar, 0);
        } else {
          const key = `${t.tanggal}|${keluar}`;
          const pairedIn = remainingWithdrawalInForCash.get(key) || 0;
          if (pairedIn > 0) {
            // Kaki keluar dari pasangan tarik tunai: hanya sisi ShopeePay,
            // sisi tunai sudah dihitung baris pasangannya.
            remainingWithdrawalInForCash.set(key, pairedIn - 1);
            applySingle(0, -keluar, 0);
          } else {
            // Single-row tarik tunai: tunai masuk, ShopeePay keluar.
            applySingle(keluar, -keluar, 0);
          }
        }
        return;
      }

      // Transfer lain tanpa pasangan tetap netral terhadap kas jika bukan Cash/ShopeePay
      applySingle(0, 0, 0);
      return;
    }

    // 3. Transaksi Tabungan (Setor ke SeaBank)
    if (isSavingsTransaction(t)) {
      const amt = keluar > 0 ? keluar : masuk;
      if (amt > 0) {
        if (akunCompact === 'seabank') {
          const key = `${t.tanggal}|${amt}`;
          const pairedCashOut = remainingSavingsCashOut.get(key) || 0;
          if (pairedCashOut > 0) {
            remainingSavingsCashOut.set(key, pairedCashOut - 1);
            applySingle(0, 0, amt);
          } else if (keluar > 0 && masuk === 0) {
            // Single-row Setor Tabungan SeaBank: kurangi Cash, tambah SeaBank
            applySingle(-amt, 0, amt);
          } else {
            applySingle(0, 0, amt);
          }
          return;
        }

        if (akunCompact === 'cash' && keluar > 0) {
          const key = `${t.tanggal}|${keluar}`;
          const pairedSeaBank = remainingSavingsSeaBank.get(key) || 0;
          if (pairedSeaBank > 0) {
            remainingSavingsSeaBank.set(key, pairedSeaBank - 1);
            applySingle(-keluar, 0, 0);
          } else {
            applySingle(-keluar, 0, keluar);
          }
          return;
        }

        if (akunCompact === 'shopeepay') {
          const net = masuk - keluar;
          applySingle(0, net, keluar > 0 ? keluar : 0);
          return;
        }
      }
    }

    // 4. Transaksi reguler / Saldo Awal
    const net = masuk - keluar;
    if (akunCompact === 'cash' || akunCompact === 'tunai' || !akunCompact) {
      applySingle(net, 0, 0);
    } else if (akunCompact === 'shopeepay') {
      applySingle(0, net, 0);
    } else if (akunCompact === 'seabank') {
      applySingle(0, 0, net);
    } else {
      applySingle(0, 0, 0, akunKey, net);
    }
  });

  return result;
}

export function computeTransactionKasDelta(
  t: Transaction,
  pairedSavingsCashDates?: Set<string>
): number {
  const masuk = Number(t.masuk) || 0;
  const keluar = Number(t.keluar) || 0;

  if (isTransferTransaction(t)) {
    return 0;
  }

  if (isSavingsTransaction(t)) {
    const akunCompact = (t.akun || '').toLowerCase().replace(/\s+/g, '');
    if (akunCompact !== 'seabank') {
      return masuk - keluar;
    }
    if (keluar > 0 && masuk === 0 && !t.transferId) {
      const hasCashPair = pairedSavingsCashDates?.has(`${t.tanggal}|${keluar}`);
      if (!hasCashPair) return -keluar;
    }
    return 0;
  }

  return masuk - keluar;
}

export function computeTransactionsWithBalance(
  transactions: Transaction[],
  initialBalance: number = 0
): TransactionWithBalance[] {
  const sorted = sortTransactionsChronological(transactions);
  const deltaMap = buildPerTransactionAccountDeltas(sorted);
  let balance = Number(initialBalance) || 0;
  return sorted.map((t) => {
    const delta = deltaMap.get(t.id);
    balance += delta ? delta.kasDelta : computeTransactionKasDelta(t);
    return {
      ...t,
      runningBalance: balance,
    };
  });
}

export function resolveTransactionPeriodKey(t: Transaction): string {
  return getMonthKey(t.tanggal) || (t.bulan ? parseBulanToPeriodKey(t.bulan) : '');
}

export function getAvailablePeriods(transactions: Transaction[]): PeriodOption[] {
  const seen = new Set<string>();
  transactions.forEach((t) => {
    const mk = resolveTransactionPeriodKey(t);
    if (mk) seen.add(mk);
  });

  const sortedKeys = Array.from(seen).sort();
  const options: PeriodOption[] = [{ value: 'all', label: 'Semua Periode' }];

  sortedKeys.forEach((key) => {
    options.push({
      value: key,
      label: getMonthLabel(key),
    });
  });

  return options;
}

export function filterTransactionsByPeriod(transactions: Transaction[], period: string): Transaction[] {
  if (!period || period === 'all') return transactions;
  return transactions.filter((t) => resolveTransactionPeriodKey(t) === period);
}

export function computeActualSavingsTotal(transactions: Transaction[]): number {
  const savingsRows = transactions.filter((t) => isSavingsTransaction(t));
  if (savingsRows.length === 0) return 0;

  const byTransferId = new Map<string, Transaction[]>();
  const noTransferIdRows: Transaction[] = [];

  savingsRows.forEach((t) => {
    if (t.transferId) {
      const list = byTransferId.get(t.transferId) || [];
      list.push(t);
      byTransferId.set(t.transferId, list);
    } else {
      noTransferIdRows.push(t);
    }
  });

  let total = 0;

  // Hitung 1 kali per grup transferId tabungan (agar 2 baris sumber+tujuan tidak terhitung 2x)
  byTransferId.forEach((group) => {
    // Generik: kaki masuk tabungan adalah akun non-tunai mana pun
    // (SeaBank, BCA, DANA, dsb.), bukan hanya SeaBank.
    const savingsIn = group
      .filter((g) => g.akun.toLowerCase().replace(/\s+/g, '') !== 'cash' && (Number(g.masuk) || 0) > 0)
      .reduce((s, g) => s + (Number(g.masuk) || 0), 0);
    if (savingsIn > 0) {
      total += savingsIn;
    } else {
      const maxSingle = group.reduce(
        (m, g) => Math.max(m, Number(g.keluar) || 0, Number(g.masuk) || 0),
        0
      );
      total += maxSingle;
    }
  });

  // Fallback untuk data lama tanpa transferId: pasangkan Cash keluar &
  // masuk tabungan di akun non-tunai mana pun pada tanggal+nominal sama.
  const cashOutPairs = new Map<string, number>();
  const savingsInPairs = new Map<string, number>();

  noTransferIdRows.forEach((t) => {
    const akunCompact = (t.akun || '').toLowerCase().replace(/\s+/g, '');
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    if (akunCompact === 'cash' && keluar > 0) {
      const k = `${t.tanggal}|${keluar}`;
      cashOutPairs.set(k, (cashOutPairs.get(k) || 0) + 1);
    } else if (akunCompact !== 'cash' && masuk > 0) {
      const k = `${t.tanggal}|${masuk}`;
      savingsInPairs.set(k, (savingsInPairs.get(k) || 0) + 1);
    }
  });

  const skipCashCount = new Map<string, number>();
  cashOutPairs.forEach((cashCount, key) => {
    const sbCount = savingsInPairs.get(key) || 0;
    const paired = Math.min(cashCount, sbCount);
    if (paired > 0) skipCashCount.set(key, paired);
  });

  noTransferIdRows.forEach((t) => {
    const akunCompact = (t.akun || '').toLowerCase().replace(/\s+/g, '');
    const masuk = Number(t.masuk) || 0;
    const keluar = Number(t.keluar) || 0;
    const amt = keluar > 0 ? keluar : masuk;
    if (akunCompact === 'cash' && keluar > 0) {
      const k = `${t.tanggal}|${keluar}`;
      const skip = skipCashCount.get(k) || 0;
      if (skip > 0) {
        skipCashCount.set(k, skip - 1);
        return;
      }
    }
    total += amt;
  });

  return total;
}

export interface KpiSummary {
  totalIncome: number;
  totalExpense: number;
  consumptionExpense: number;
  balance: number;
  transactionCount: number;
  savingsFromTransactions: number;
  needsExpense: number;
  wantsExpense: number;
  reviewExpense: number;
  needsPercentage: number;
  wantsPercentage: number;
  reviewPercentage: number;
}

export function computeKpis(transactions: Transaction[]): KpiSummary {
  // Uang Masuk: hanya pendapatan nyata (tidak termasuk transfer antar akun, top up ShopeePay, atau setor tabungan)
  const totalIncome = transactions
    .filter((t) => !isTransferTransaction(t) && !isSavingsTransaction(t))
    .reduce((sum, t) => sum + (Number(t.masuk) || 0), 0);

  // Uang Keluar: hanya pengeluaran konsumsi nyata (tidak termasuk transfer antar akun, top up ShopeePay, atau setor tabungan)
  const totalExpense = transactions
    .filter((t) => !isTransferTransaction(t) && !isSavingsTransaction(t))
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const consumptionExpense = totalExpense;
  const balance = totalIncome - totalExpense;

  const savingsFromTransactions = computeActualSavingsTotal(transactions);

  const consumptionExpenses = transactions.filter(
    (t) =>
      t.tipe === 'Pengeluaran' &&
      !isTransferTransaction(t) &&
      !isSavingsTransaction(t) &&
      (Number(t.keluar) || 0) > 0
  );

  const needsExpense = consumptionExpenses
    .filter((t) => String(t.jenisPengeluaran || '').toLowerCase().trim() === 'kebutuhan')
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const wantsExpense = consumptionExpenses
    .filter((t) => String(t.jenisPengeluaran || '').toLowerCase().trim() === 'keinginan')
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const reviewExpense = consumptionExpenses
    .filter((t) => {
      const j = String(t.jenisPengeluaran || '').toLowerCase().trim();
      return j !== 'kebutuhan' && j !== 'keinginan';
    })
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const ratioDenominator =
    consumptionExpense > 0 ? consumptionExpense : needsExpense + wantsExpense + reviewExpense;
  const needsPercentage =
    ratioDenominator > 0 ? Math.round((needsExpense / ratioDenominator) * 1000) / 10 : 0;
  const wantsPercentage =
    ratioDenominator > 0 ? Math.round((wantsExpense / ratioDenominator) * 1000) / 10 : 0;
  const reviewPercentage =
    ratioDenominator > 0 ? Math.round((reviewExpense / ratioDenominator) * 1000) / 10 : 0;

  return {
    totalIncome,
    totalExpense,
    consumptionExpense,
    balance,
    transactionCount: transactions.length,
    savingsFromTransactions,
    needsExpense,
    wantsExpense,
    reviewExpense,
    needsPercentage,
    wantsPercentage,
    reviewPercentage,
  };
}

export function computeAccountBalances(
  accounts: Account[],
  transactions: Transaction[],
  options?: {
    autoBalanceEnabled?: boolean;
    baseAccountOffsets?: Record<string, number>;
  }
): {
  accountsWithBalance: AccountWithBalance[];
  cashBalance: number;
  shopeePayBalance: number;
  seaBankBalance: number;
  bankBalance: number;
  ewalletBalance: number;
  digitalBalance: number;
  liquidBalance: number;
  totalAccountBalance: number;
  accountOffsets: Record<string, number>;
} {
  const autoBalanceEnabled = options?.autoBalanceEnabled ?? true;
  const baseAccountOffsets = options?.baseAccountOffsets;

  const isCashAccountClassification = (name: string, type?: Account['type'], method?: string): boolean => {
    if (type === 'Cash') return true;
    const clean = (name || '').trim();
    const isDigitalBrand = (val: string) =>
      /\b(gopay|go\s*pay|ovo|dana|shopeepay|spay|linkaja|astrapay|i\.?saku|e-?wallet|digital|qris|seabank|bca|bri|bni|mandiri|cimb|jago|blu)\b/i.test(
        val
      );
    if (clean) {
      if (isDigitalBrand(clean)) return false;
      if (/cash|tunai|dompet/i.test(clean)) return true;
      return false;
    }
    if (method && !isDigitalBrand(method) && /cash|tunai|dompet/i.test(method)) {
      return true;
    }
    return false;
  };

  const formatAccountName = (raw: string): string => {
    const cleaned = (raw || '').trim().replace(/\s+/g, ' ');
    if (!cleaned || /^(cash|tunai|uang\s*tunai|dompet)$/i.test(cleaned)) return 'Cash';
    const lower = cleaned.toLowerCase();
    if (lower === 'shopeepay' || lower === 'shopee pay') return 'ShopeePay';
    if (lower === 'gopay' || lower === 'go pay') return 'GoPay';
    if (lower === 'seabank' || lower === 'sea bank') return 'SeaBank';
    if (lower === 'dana') return 'DANA';
    if (lower === 'ovo') return 'OVO';
    if (lower === 'linkaja' || lower === 'link aja') return 'LinkAja';
    if (lower === 'bca') return 'BCA';
    if (lower === 'bri') return 'BRI';
    if (lower === 'bni') return 'BNI';
    if (lower === 'mandiri') return 'Mandiri';
    return cleaned
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  const detectType = (name: string): Account['type'] => {
    if (isCashAccountClassification(name)) return 'Cash';
    const lower = name.toLowerCase();
    if (/\b(bca|bri|bni|bsi|btn|mandiri|seabank|sea\s*bank|jago|blu|cimb|danamon|permata|ocbc|bank)\b/i.test(lower)) {
      return 'Bank';
    }
    return 'E-Wallet';
  };

  const getNormAcc = (t: Transaction): { name: string; isCash: boolean } => {
    const rawAkun = (t.akun || '').trim().replace(/\s+/g, ' ');
    const rawMetode = (t.metode || '').trim().replace(/\s+/g, ' ');
    const isCash = isCashAccountClassification(rawAkun, undefined, rawMetode);
    if (isCash) return { name: 'Cash', isCash: true };
    const name = formatAccountName(rawAkun || rawMetode || 'Cash');
    return { name, isCash: false };
  };

  // Group all transactions by normalized account key
  const txByAccount = new Map<string, Transaction[]>();
  transactions.forEach((t) => {
    const { name } = getNormAcc(t);
    const key = name.toLowerCase().trim();
    const list = txByAccount.get(key) || [];
    list.push(t);
    txByAccount.set(key, list);
  });

  // Ensure Cash account and all existing accounts are in account map
  const accountMap = new Map<string, Account>();
  const hasCash = accounts.some((a) => a.name.toLowerCase().trim() === 'cash' || a.type === 'Cash');
  if (!hasCash) {
    accountMap.set('cash', {
      id: 'acc-cash',
      name: 'Cash',
      type: 'Cash',
      initialBalance: 0,
      note: 'Dompet tunai harian',
    });
  }

  accounts.forEach((acc) => {
    const key = acc.name.toLowerCase().trim();
    accountMap.set(key, acc);
  });

  // Include accounts found in transactions that are not in accounts
  txByAccount.forEach((_, key) => {
    if (!accountMap.has(key)) {
      const originalName = key === 'cash' ? 'Cash' : formatAccountName(key);
      const isCash = key === 'cash' || isCashAccountClassification(originalName);
      accountMap.set(key, {
        id: key === 'cash' ? 'acc-cash' : `acc-${key.replace(/[^a-z0-9]+/g, '-')}`,
        name: originalName,
        type: isCash ? 'Cash' : detectType(originalName),
        initialBalance: 0,
        note: isCash ? 'Dompet tunai harian' : `Akun ${originalName}`,
      });
    }
  });

  // CATATAN: total arus kas bersih (masuk - keluar) adalah ARUS, bukan
  // SALDO. Jangan pernah memaksa jumlah saldo semua akun sama dengan arus
  // bersih — itu yang dulu membuat saldo satu akun "menular" ke akun lain
  // (lihat blok penyeimbang di bawah yang sudah dihapus).

  interface AccountRawStats {
    acc: Account;
    key: string;
    sorted: Transaction[];
    totalIn: number;
    totalOut: number;
    rawFinal: number;
    baseInitial: number;
  }
  const rawStatsList: AccountRawStats[] = [];

  accountMap.forEach((acc, key) => {
    const accTxs = txByAccount.get(key) || [];
    const sorted = sortTransactionsChronological(accTxs);
    let totalIn = 0;
    let totalOut = 0;

    for (const t of sorted) {
      totalIn += Number(t.masuk) || 0;
      totalOut += Number(t.keluar) || 0;
    }

    const rawFinal = totalIn - totalOut;
    const baseInitial = Number(acc.initialBalance) || 0;

    rawStatsList.push({
      acc,
      key,
      sorted,
      totalIn,
      totalOut,
      rawFinal,
      baseInitial,
    });
  });

  const effectiveBalances = new Map<string, number>();

  // Saldo per akun ditentukan HANYA oleh akun itu sendiri:
  //   saldo = max(0, saldoAwal + masuk - keluar)
  // TIDAK ADA LAGI redistribusi proporsional antar akun — itu akar bugnya:
  // dulu total arus bersih dibagi-bagi ke akun surplus secara proporsional,
  // sehingga membuat akun Bank Jago Rp50rb malah jadi Rp39.042 dan saldo
  // Cash ikut berubah (Rp28.084 -> Rp40.124). Saldo akun lain tidak boleh
  // berubah hanya karena satu akun dibuat atau diubah.
  // Kalau satu akun tekor (saldoAwal + arus < 0), akun itu sendiri yang
  // dijepit ke 0 (kekurangannya jadi offset "Awal" akun itu), bukan
  // dibebankan ke akun lain. Flag autoBalanceEnabled dipertahankan untuk
  // kompatibilitas pemanggil, tapi tidak lagi mengubah angka antar akun.
  void autoBalanceEnabled;
  rawStatsList.forEach((stat) => {
    effectiveBalances.set(stat.key, Math.max(0, stat.baseInitial + stat.rawFinal));
  });

  const accountOffsets: Record<string, number> = {};
  const accountsWithBalance: AccountWithBalance[] = [];
  let cashBalance = 0;
  let digitalBalance = 0;
  let bankBalance = 0;
  let ewalletBalance = 0;
  let seaBankBalance = 0;
  let shopeePayBalance = 0;

  rawStatsList.forEach((stat) => {
    const currentBalance = effectiveBalances.get(stat.key) ?? 0;
    const offset = autoBalanceEnabled
      ? Math.max(0, currentBalance - stat.rawFinal)
      : stat.baseInitial;
    accountOffsets[stat.key] = offset;

    const isCash =
      stat.acc.type === 'Cash' ||
      stat.key === 'cash' ||
      isCashAccountClassification(stat.acc.name, stat.acc.type);

    if (isCash) {
      cashBalance += currentBalance;
    } else {
      digitalBalance += currentBalance;
      if (stat.acc.type === 'Bank') bankBalance += currentBalance;
      if (stat.acc.type === 'E-Wallet') ewalletBalance += currentBalance;
      if (stat.key === 'seabank') seaBankBalance += currentBalance;
      if (stat.key === 'shopeepay') shopeePayBalance += currentBalance;
    }

    accountsWithBalance.push({
      ...stat.acc,
      initialBalance: offset,
      totalIn: stat.totalIn,
      totalOut: stat.totalOut,
      currentBalance,
      transactionCount: stat.sorted.length,
    });
  });

  accountsWithBalance.sort((a, b) => {
    const aIsCash = a.type === 'Cash' || a.name.toLowerCase() === 'cash';
    const bIsCash = b.type === 'Cash' || b.name.toLowerCase() === 'cash';
    if (aIsCash && !bIsCash) return -1;
    if (!aIsCash && bIsCash) return 1;
    return a.name.localeCompare(b.name);
  });

  const liquidBalance = cashBalance + digitalBalance;
  const totalAccountBalance = liquidBalance;

  return {
    accountsWithBalance,
    cashBalance,
    // JANGAN fallback ke digital/bank: kalau user tidak punya ShopeePay /
    // SeaBank, saldonya harus 0, bukan saldo akun lain yang disalahlabeli.
    // (Kasus eko.xlsx: hanya Cash + DANA, jadi keduanya 0.)
    shopeePayBalance,
    seaBankBalance,
    bankBalance,
    ewalletBalance,
    digitalBalance,
    liquidBalance,
    totalAccountBalance,
    accountOffsets,
  };
}

export function computeSavingsProgress(
  goals: SavingsGoal[],
  transactions: Transaction[],
  selectedPeriod: string = 'all'
): {
  goalsProgress: SavingsGoalProgress[];
  activeTargetAmount: number;
  activeCollectedAmount: number;
  activePercentage: number;
} {
  const goalsProgress: SavingsGoalProgress[] = goals.map((goal) => {
    const txInPeriod = transactions.filter((t) => {
      if (!isSavingsTransaction(t)) return false;
      if (goal.periodKey && goal.periodKey !== 'custom') {
        return resolveTransactionPeriodKey(t) === goal.periodKey;
      }
      return true;
    });

    const transactionSaved = computeActualSavingsTotal(txInPeriod);
    const collectedAmount = transactionSaved + (Number(goal.manualSaved) || 0);
    const target = Math.max(0, Number(goal.targetAmount) || 0);
    const rawPct = target > 0 ? (collectedAmount / target) * 100 : 0;
    const percentage = Math.min(100, Math.round(rawPct * 10) / 10);
    const shortfall = Math.max(0, target - collectedAmount);

    let status: 'Tercapai' | 'Berjalan' | 'Belum Dimulai' = 'Belum Dimulai';
    if (target > 0 && collectedAmount >= target) {
      status = 'Tercapai';
    } else if (collectedAmount > 0) {
      status = 'Berjalan';
    }

    return {
      ...goal,
      transactionSaved,
      collectedAmount,
      shortfall,
      percentage,
      status,
    };
  });

  const relevantGoals =
    selectedPeriod === 'all'
      ? goalsProgress
      : goalsProgress.filter((g) => g.periodKey === selectedPeriod);

  const txSavedForPeriod = computeActualSavingsTotal(
    transactions.filter(
      (t) =>
        isSavingsTransaction(t) &&
        (selectedPeriod === 'all' || resolveTransactionPeriodKey(t) === selectedPeriod)
    )
  );

  const activeTargetAmount = relevantGoals.reduce((sum, g) => sum + g.targetAmount, 0);
  const activeCollectedAmount =
    relevantGoals.length > 0
      ? relevantGoals.reduce((sum, g) => sum + g.collectedAmount, 0)
      : txSavedForPeriod;
  const activePercentage =
    activeTargetAmount > 0
      ? Math.min(100, Math.round((activeCollectedAmount / activeTargetAmount) * 1000) / 10)
      : 0;

  return {
    goalsProgress,
    activeTargetAmount,
    activeCollectedAmount,
    activePercentage,
  };
}

export interface TrendDataPoint {
  tanggal: string;
  label: string;
  pemasukan: number;
  pengeluaran: number;
  uangTunai: number;
  shopeePay: number;
  saldo: number;
}

export function buildTrendData(
  transactions: Transaction[],
  selectedPeriod: string = 'all',
  initialBalances: number | { cash?: number; shopeePay?: number } = 0
): TrendDataPoint[] {
  const sorted = sortTransactionsChronological(transactions);
  if (sorted.length === 0) return [];

  const deltaMap = buildPerTransactionAccountDeltas(sorted);
  const hasSpecificMonth = Boolean(selectedPeriod && selectedPeriod !== 'all');

  let carryOverCash =
    typeof initialBalances === 'number' ? Number(initialBalances) || 0 : Number(initialBalances.cash) || 0;
  let carryOverShopeePay =
    typeof initialBalances === 'number' ? 0 : Number(initialBalances.shopeePay) || 0;

  const periodTx: Transaction[] = [];

  sorted.forEach((t) => {
    const pk = resolveTransactionPeriodKey(t);
    const delta = deltaMap.get(t.id);
    if (hasSpecificMonth && pk && pk < selectedPeriod) {
      if (delta) {
        carryOverCash += delta.cashDelta;
        carryOverShopeePay += delta.shopeePayDelta;
      }
    } else if (!hasSpecificMonth || pk === selectedPeriod) {
      periodTx.push(t);
    }
  });

  // Balancing web: saldo tiap akun tidak pernah minus (sama seperti
  // computeAccountBalances: saldo = max(0, saldoAwal + masuk - keluar)).
  // Berlaku juga untuk carry-over bulan sebelumnya.
  carryOverCash = Math.max(0, carryOverCash);
  carryOverShopeePay = Math.max(0, carryOverShopeePay);

  if (periodTx.length === 0) return [];

  const byDate = new Map<
    string,
    {
      tanggal: string;
      pemasukan: number;
      pengeluaran: number;
      cashDelta: number;
      shopeePayDelta: number;
    }
  >();

  periodTx.forEach((t) => {
    const existing = byDate.get(t.tanggal) || {
      tanggal: t.tanggal,
      pemasukan: 0,
      pengeluaran: 0,
      cashDelta: 0,
      shopeePayDelta: 0,
    };
    if (!isTransferTransaction(t) && !isSavingsTransaction(t)) {
      existing.pemasukan += Number(t.masuk) || 0;
      existing.pengeluaran += Number(t.keluar) || 0;
    }
    const delta = deltaMap.get(t.id);
    if (delta) {
      existing.cashDelta += delta.cashDelta;
      existing.shopeePayDelta += delta.shopeePayDelta;
    }
    byDate.set(t.tanggal, existing);
  });

  let runningCash = carryOverCash;
  let runningShopeePay = carryOverShopeePay;

  return Array.from(byDate.values())
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal))
    .map((row) => {
      // Saldo berjalan tiap akun dijepit ke 0 — tren tidak boleh minus,
      // mengikuti balancing web (computeAccountBalances).
      runningCash = Math.max(0, runningCash + row.cashDelta);
      runningShopeePay = Math.max(0, runningShopeePay + row.shopeePayDelta);
      return {
        tanggal: row.tanggal,
        label: row.tanggal.slice(5),
        pemasukan: row.pemasukan,
        pengeluaran: row.pengeluaran,
        uangTunai: runningCash,
        shopeePay: runningShopeePay,
        saldo: runningCash + runningShopeePay,
      };
    });
}

export function buildCategoryExpenseData(transactions: Transaction[]) {
  const map = new Map<string, number>();
  transactions
    .filter(
      (t) =>
        t.tipe === 'Pengeluaran' &&
        t.keluar > 0 &&
        !isTransferTransaction(t) &&
        !isSavingsTransaction(t)
    )
    .forEach((t) => {
      const cat = t.kategori.trim() || 'Lainnya';
      map.set(cat, (map.get(cat) || 0) + t.keluar);
    });

  return Array.from(map.entries())
    .map(([kategori, total]) => ({ kategori, total }))
    .sort((a, b) => b.total - a.total);
}

export function buildPaymentMethodData(transactions: Transaction[]) {
  // Hanya PENGELUARAN (cara bayar) yang dihitung — bukan volume semua
  // transaksi. Sebelumnya pemasukan ikut terhitung, sehingga: Cash
  // membengkak jadi Rp4.117.500 (pemasukan tunai 2.650.000 + belanja
  // 1.467.500), dan SeaBank muncul Rp2.005 padahal tidak ada satu pun
  // pembelian pakai SeaBank (itu akumulasi bunga tabungan harian).
  // Setelah perbaikan totalnya = total pengeluaran konsumsi.
  const map = new Map<string, number>();
  transactions
    .filter(
      (t) =>
        t.tipe === 'Pengeluaran' &&
        t.keluar > 0 &&
        !isTransferTransaction(t) &&
        !isSavingsTransaction(t)
    )
    .forEach((t) => {
      const amount = t.keluar;
      if (amount <= 0) return;
      const method = (t.metode || 'lainnya').trim();
      map.set(method, (map.get(method) || 0) + amount);
    });

  return Array.from(map.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

export function buildNeedsVsWantsData(transactions: Transaction[]) {
  const consumptionExpenses = transactions.filter(
    (t) =>
      t.tipe === 'Pengeluaran' &&
      !isTransferTransaction(t) &&
      !isSavingsTransaction(t) &&
      (Number(t.keluar) || 0) > 0
  );

  const needs = consumptionExpenses
    .filter((t) => String(t.jenisPengeluaran || '').toLowerCase().trim() === 'kebutuhan')
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const wants = consumptionExpenses
    .filter((t) => String(t.jenisPengeluaran || '').toLowerCase().trim() === 'keinginan')
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const review = consumptionExpenses
    .filter((t) => {
      const j = String(t.jenisPengeluaran || '').toLowerCase().trim();
      return j !== 'kebutuhan' && j !== 'keinginan';
    })
    .reduce((sum, t) => sum + (Number(t.keluar) || 0), 0);

  const total = needs + wants + review;
  if (total === 0) return [];

  const result = [
    {
      name: 'Kebutuhan',
      value: needs,
      percentage: Math.round((needs / total) * 1000) / 10,
    },
    {
      name: 'Keinginan',
      value: wants,
      percentage: Math.round((wants / total) * 1000) / 10,
    },
  ];

  if (review > 0) {
    result.push({
      name: 'Perlu Ditinjau',
      value: review,
      percentage: Math.round((review / total) * 1000) / 10,
    });
  }

  return result;
}

export function buildMoneyActivityData(kpi: KpiSummary, totalAccountBalance?: number) {
  return [
    { name: 'Masuk', nominal: kpi.totalIncome },
    { name: 'Keluar', nominal: kpi.totalExpense },
    { name: 'Sisa', nominal: totalAccountBalance !== undefined ? totalAccountBalance : kpi.balance },
  ];
}

export function computeFinancialHealthScore(
  transactions: Transaction[],
  kpi: KpiSummary,
  savingsPercentage: number,
  options?: { totalTarget?: number; totalSaved?: number }
): HealthScoreResult {
  if (transactions.length === 0) {
    return {
      score: 0,
      label: 'Perlu Perhatian',
      factors: [
        {
          label: 'Aktivitas Transaksi',
          score: 0,
          maxScore: 100,
          detail: 'Belum ada transaksi untuk dihitung.',
        },
      ],
    };
  }

  // 1. Rasio Sisa Saldo terhadap Pemasukan (max 25)
  let balanceScore = 0;
  if (kpi.totalIncome > 0) {
    const ratio = kpi.balance / kpi.totalIncome;
    balanceScore = Math.max(0, Math.min(25, Math.round(ratio * 60)));
  } else if (kpi.balance > 0) {
    balanceScore = 15;
  }

  // 2. Pengendalian Pengeluaran Konsumsi (max 25)
  let expenseControlScore = 0;
  const controlExpense = kpi.consumptionExpense;
  if (kpi.totalIncome > 0) {
    const expRatio = controlExpense / kpi.totalIncome;
    if (expRatio <= 0.7) expenseControlScore = 25;
    else if (expRatio <= 0.85) expenseControlScore = 20;
    else if (expRatio <= 1) expenseControlScore = 12;
    else expenseControlScore = 4;
  }

  // 3. Keseimbangan Kebutuhan vs Keinginan (max 20)
  let needsWantsScore = 10;
  if (kpi.consumptionExpense > 0) {
    if (kpi.wantsPercentage <= 20) needsWantsScore = 20;
    else if (kpi.wantsPercentage <= 30) needsWantsScore = 15;
    else if (kpi.wantsPercentage <= 45) needsWantsScore = 9;
    else needsWantsScore = 4;
  }

  // 4. Pencapaian Target Tabungan (max 20)
  const hasActiveTarget = options?.totalTarget === undefined ? true : options.totalTarget > 0;
  const actualSaved = Math.max(0, options?.totalSaved ?? kpi.savingsFromTransactions);
  const actualSavingsRatePct =
    kpi.totalIncome > 0 ? Math.round((actualSaved / kpi.totalIncome) * 1000) / 10 : 0;

  let savingsScore = 0;
  if (hasActiveTarget) {
    savingsScore = Math.max(0, Math.min(20, Math.round((savingsPercentage / 100) * 20)));
  } else if (kpi.totalIncome > 0) {
    savingsScore = Math.max(0, Math.min(20, Math.round((actualSavingsRatePct / 20) * 20)));
  } else if (actualSaved > 0) {
    savingsScore = 12;
  }

  // 5. Konsistensi Pemasukan (max 10)
  const incomeCount = transactions.filter(
    (t) => !isTransferTransaction(t) && !isSavingsTransaction(t) && t.masuk > 0
  ).length;
  const consistencyScore = incomeCount > 0 ? 10 : 0;

  const totalScore = Math.max(
    0,
    Math.min(100, balanceScore + expenseControlScore + needsWantsScore + savingsScore + consistencyScore)
  );

  let label: HealthScoreResult['label'] = 'Perlu Perhatian';
  if (totalScore >= 80) label = 'Sangat Sehat';
  else if (totalScore >= 65) label = 'Sehat';
  else if (totalScore >= 45) label = 'Cukup';

  const factors: HealthScoreFactor[] = [
    {
      label: 'Sisa Saldo',
      score: balanceScore,
      maxScore: 25,
      detail: `Surplus bersih ${formatMoney(kpi.balance)} dari pemasukan nyata ${formatMoney(kpi.totalIncome)}.`,
    },
    {
      label: 'Kontrol Pengeluaran',
      score: expenseControlScore,
      maxScore: 25,
      detail:
        kpi.totalIncome > 0
          ? `Pengeluaran konsumsi sebesar ${Math.round((controlExpense / kpi.totalIncome) * 100)}% dari pemasukan.`
          : 'Belum ada pemasukan tercatat.',
    },
    {
      label: 'Kebutuhan vs Keinginan',
      score: needsWantsScore,
      maxScore: 20,
      detail:
        kpi.reviewExpense > 0
          ? `Kebutuhan ${kpi.needsPercentage}%, Keinginan ${kpi.wantsPercentage}%, Perlu Ditinjau ${kpi.reviewPercentage}%.`
          : `Kebutuhan ${kpi.needsPercentage}% dan Keinginan ${kpi.wantsPercentage}%.`,
    },
    {
      label: 'Target Tabungan',
      score: savingsScore,
      maxScore: 20,
      detail: hasActiveTarget
        ? `Tercapai ${savingsPercentage}% dari target periode aktif.`
        : `Belum ada target nominal; rasio tabungan aktual ${actualSavingsRatePct}% dari pemasukan (patokan 20%).`,
    },
    {
      label: 'Konsistensi Pemasukan',
      score: consistencyScore,
      maxScore: 10,
      detail: incomeCount > 0 ? `${incomeCount} transaksi pemasukan nyata tercatat.` : 'Belum ada pemasukan.',
    },
  ];

  return {
    score: totalScore,
    label,
    factors,
  };
}

export interface ManualHealthScoreParams {
  transactions: Transaction[];
  kpi: KpiSummary;
  savingsPercentage: number;
  maxWantsPercentage: number; // default 30 (range 10-50)
  minSavingsPercentage: number; // default 20 (range 5-50)
  totalTarget?: number;
  totalSaved?: number;
}

export function computeManualHealthScore(params: ManualHealthScoreParams): HealthScoreResult {
  const {
    transactions,
    kpi,
    savingsPercentage,
    maxWantsPercentage,
    minSavingsPercentage,
    totalTarget,
    totalSaved,
  } = params;

  if (transactions.length === 0) {
    return {
      score: 0,
      label: 'Perlu Perhatian',
      factors: [
        { label: 'Sisa Saldo', score: 0, maxScore: 25, detail: 'Belum ada transaksi.' },
        { label: 'Kontrol Pengeluaran', score: 0, maxScore: 25, detail: 'Belum ada data pengeluaran.' },
        { label: 'Kebutuhan vs Keinginan', score: 0, maxScore: 25, detail: 'Belum ada data pengeluaran.' },
        { label: 'Target Tabungan', score: 0, maxScore: 25, detail: 'Belum ada target tabungan.' },
      ],
    };
  }

  // 1. Sisa Saldo (max 25) - Dihitung terhadap rasio pemasukan dan target tabungan yang diatur sendiri
  let balanceScore = 0;
  const targetSurplusRatio = Math.max(0.05, minSavingsPercentage / 100);
  if (kpi.totalIncome > 0) {
    const ratio = kpi.balance / kpi.totalIncome;
    if (ratio >= targetSurplusRatio) {
      balanceScore = 25;
    } else if (ratio > 0) {
      balanceScore = Math.max(1, Math.min(24, Math.round((ratio / targetSurplusRatio) * 25)));
    } else {
      balanceScore = 0;
    }
  } else if (kpi.balance > 0) {
    balanceScore = 15;
  }

  // 2. Kontrol Pengeluaran (max 25) - Batas belanja aman = 100% - target minimal tabungan Anda
  let expenseControlScore = 0;
  const allowedExpRatio = Math.max(0.1, (100 - minSavingsPercentage) / 100);
  const actualExpRatio = kpi.totalIncome > 0 ? kpi.consumptionExpense / kpi.totalIncome : 0;
  if (kpi.totalIncome > 0) {
    if (actualExpRatio <= allowedExpRatio) {
      expenseControlScore = 25;
    } else {
      const overRatio = actualExpRatio - allowedExpRatio;
      expenseControlScore = Math.max(0, Math.round(25 - overRatio * 50));
    }
  } else {
    expenseControlScore = kpi.consumptionExpense === 0 ? 25 : 12;
  }

  // 3. Kebutuhan vs Keinginan (max 25) - Menilai apakah porsi Keinginan berada dalam batas yang diatur
  let needsWantsScore = 25;
  if (kpi.consumptionExpense > 0) {
    if (kpi.wantsPercentage <= maxWantsPercentage) {
      needsWantsScore = 25;
    } else {
      const excessWants = kpi.wantsPercentage - maxWantsPercentage;
      needsWantsScore = Math.max(0, Math.round(25 - excessWants * 1.0));
    }
  }

  // 4. Target Tabungan (max 25) - Berdasarkan pencapaian target atau rasio tabungan aktual jika target belum diatur
  const hasActiveTarget = totalTarget === undefined ? true : totalTarget > 0;
  const actualSaved = Math.max(0, totalSaved ?? kpi.savingsFromTransactions);
  const actualSavingsRatePct =
    kpi.totalIncome > 0 ? Math.round((actualSaved / kpi.totalIncome) * 1000) / 10 : 0;

  let savingsScore = 0;
  if (hasActiveTarget) {
    savingsScore = Math.min(25, Math.max(0, Math.round((savingsPercentage / 100) * 25)));
  } else if (kpi.totalIncome > 0) {
    const threshold = Math.max(1, minSavingsPercentage);
    savingsScore = Math.min(25, Math.max(0, Math.round((actualSavingsRatePct / threshold) * 25)));
  } else if (actualSaved > 0) {
    savingsScore = 15;
  }

  const totalScore = Math.max(
    0,
    Math.min(100, balanceScore + expenseControlScore + needsWantsScore + savingsScore)
  );

  let label: HealthScoreResult['label'] = 'Perlu Perhatian';
  if (totalScore >= 80) label = 'Sangat Sehat';
  else if (totalScore >= 65) label = 'Sehat';
  else if (totalScore >= 45) label = 'Cukup';

  const factors: HealthScoreFactor[] = [
    {
      label: 'Sisa Saldo',
      score: balanceScore,
      maxScore: 25,
      detail: `Surplus bersih ${formatMoney(kpi.balance)} (${kpi.totalIncome > 0 ? Math.round((kpi.balance / kpi.totalIncome) * 100) : 0}% dari pemasukan).`,
    },
    {
      label: 'Kontrol Pengeluaran',
      score: expenseControlScore,
      maxScore: 25,
      detail: `Konsumsi ${kpi.totalIncome > 0 ? Math.round(actualExpRatio * 100) : 0}% (standar batas aman Anda: ${Math.round(allowedExpRatio * 100)}%).`,
    },
    {
      label: 'Kebutuhan vs Keinginan',
      score: needsWantsScore,
      maxScore: 25,
      detail: `Porsi Keinginan ${kpi.wantsPercentage}% (standar batas maksimal Anda: ${maxWantsPercentage}%).`,
    },
    {
      label: 'Target Tabungan',
      score: savingsScore,
      maxScore: 25,
      detail: hasActiveTarget
        ? `Tercapai ${savingsPercentage}% dari target tabungan (${minSavingsPercentage}% standar minimal Anda).`
        : `Belum ada target; rasio tabungan aktual ${actualSavingsRatePct}% dari pemasukan (standar Anda: ${minSavingsPercentage}%).`,
    },
  ];

  return {
    score: totalScore,
    label,
    factors,
  };
}

export interface AiHealthScoreParams {
  transactions: Transaction[];
  kpi: KpiSummary;
  savingsPercentage: number;
  totalTarget?: number;
  totalSaved?: number;
  prediction?: {
    available: boolean;
    monthsCount?: number;
    fullMonthsCount?: number;
    predictedIncome?: number;
    predictedExpense?: number;
    predictedBalance?: number;
    confidenceLevel?: string;
  };
  periodComparison?: {
    hasPrevious: boolean;
    expenseChangePct: number | null;
    incomeChangePct: number | null;
  };
}

export interface AiHealthScoreResult extends HealthScoreResult {
  aiAnalysis: string;
  isLimitedData: boolean;
}

export function computeAiHealthScore(params: AiHealthScoreParams): AiHealthScoreResult {
  const {
    transactions,
    kpi,
    savingsPercentage,
    totalTarget,
    totalSaved,
    prediction,
    periodComparison,
  } = params;

  const fullMonths = prediction?.fullMonthsCount ?? prediction?.monthsCount ?? 0;
  const isLimitedData = !prediction?.available || fullMonths < 2;

  if (transactions.length === 0) {
    return {
      score: 0,
      label: 'Perlu Perhatian',
      isLimitedData: true,
      aiAnalysis: 'Belum ada transaksi historis untuk dinilai oleh sistem kecerdasan finansial.',
      factors: [
        { label: 'Sisa Saldo & Proyeksi', score: 0, maxScore: 25, detail: 'Belum ada data transaksi.' },
        { label: 'Tren Pengeluaran MoM', score: 0, maxScore: 25, detail: 'Belum ada perbandingan tren.' },
        { label: 'Keseimbangan Kebutuhan/Keinginan', score: 0, maxScore: 25, detail: 'Belum ada data konsumsi.' },
        { label: 'Pacing Target Tabungan', score: 0, maxScore: 25, detail: 'Belum ada data tabungan.' },
      ],
    };
  }

  // 1. Sisa Saldo & Proyeksi Bulan Depan (max 25)
  let projScore = 15;
  const predBalance = prediction?.predictedBalance ?? kpi.balance;
  if (kpi.totalIncome > 0) {
    const curRatio = kpi.balance / kpi.totalIncome;
    if (predBalance > 0 && curRatio >= 0.2) {
      projScore = 25;
    } else if (predBalance > 0 && curRatio > 0) {
      projScore = 20;
    } else if (predBalance >= 0) {
      projScore = 15;
    } else {
      projScore = 6;
    }
  } else if (kpi.balance > 0) {
    projScore = 16;
  } else {
    projScore = 4;
  }

  // 2. Tren Pengeluaran MoM (max 25)
  let trendScore = 18;
  if (periodComparison?.hasPrevious && periodComparison.expenseChangePct !== null) {
    const chg = periodComparison.expenseChangePct;
    if (chg <= -5) {
      trendScore = 25; // Pengeluaran berhasil ditekan
    } else if (chg <= 5) {
      trendScore = 22; // Stabil
    } else if (chg <= 15) {
      trendScore = 15; // Sedikit kenaikan
    } else if (chg <= 30) {
      trendScore = 9;  // Kenaikan cukup tinggi
    } else {
      trendScore = 4;  // Lonjakan belanja drastis
    }
  } else {
    trendScore = 18; // Default wajar saat data historis baru
  }

  // 3. Keseimbangan Kebutuhan vs Keinginan (max 25) - Benchmark AI 50/30/20
  let splitScore = 20;
  if (kpi.consumptionExpense > 0) {
    if (kpi.wantsPercentage <= 25) {
      splitScore = 25;
    } else if (kpi.wantsPercentage <= 35) {
      splitScore = 20;
    } else if (kpi.wantsPercentage <= 50) {
      splitScore = 12;
    } else {
      splitScore = 5;
    }
  }

  // 4. Pacing Target Tabungan (max 25)
  const hasActiveTarget = totalTarget === undefined ? true : totalTarget > 0;
  const actualSaved = Math.max(0, totalSaved ?? kpi.savingsFromTransactions);
  const actualSavingsRatePct =
    kpi.totalIncome > 0 ? Math.round((actualSaved / kpi.totalIncome) * 1000) / 10 : 0;

  let pacingScore = 10;
  if (hasActiveTarget) {
    if (savingsPercentage >= 100) {
      pacingScore = 25;
    } else if (savingsPercentage >= 75) {
      pacingScore = 20;
    } else if (savingsPercentage >= 50) {
      pacingScore = 15;
    } else if (savingsPercentage >= 25) {
      pacingScore = 10;
    } else {
      pacingScore = 5;
    }
  } else if (kpi.totalIncome > 0) {
    if (actualSavingsRatePct >= 20) pacingScore = 25;
    else if (actualSavingsRatePct >= 15) pacingScore = 20;
    else if (actualSavingsRatePct >= 10) pacingScore = 15;
    else if (actualSavingsRatePct >= 5) pacingScore = 10;
    else pacingScore = actualSaved > 0 ? 6 : 5;
  } else {
    pacingScore = actualSaved > 0 ? 15 : 5;
  }

  const totalScore = Math.max(0, Math.min(100, projScore + trendScore + splitScore + pacingScore));

  let label: HealthScoreResult['label'] = 'Perlu Perhatian';
  if (totalScore >= 80) label = 'Sangat Sehat';
  else if (totalScore >= 65) label = 'Sehat';
  else if (totalScore >= 45) label = 'Cukup';

  let aiAnalysis = '';
  if (isLimitedData) {
    aiAnalysis = 'Skor dihitung dengan data historis terbatas; perbanyak pencatatan bulan penuh untuk analisis AI yang lebih komprehensif.';
  } else if (totalScore >= 80) {
    aiAnalysis = 'Kondisi finansial Anda sangat prima dengan pengeluaran terkendali dan proyeksi surplus kas yang kuat untuk bulan depan.';
  } else if (totalScore >= 65) {
    aiAnalysis = 'Keuangan Anda tergolong stabil dan sehat, namun tetap kendalikan belanja fleksibel agar tabungan terus optimal.';
  } else if (totalScore >= 45) {
    aiAnalysis = 'Kondisi keuangan cukup berimbang, tetapi perlu menahan pos keinginan agar cadangan kas bulan depan tidak tertekan.';
  } else {
    aiAnalysis = 'Keuangan memerlukan perhatian khusus karena laju pengeluaran tinggi dan proyeksi kas berpotensi mengalami defisit.';
  }

  const factors: HealthScoreFactor[] = [
    {
      label: 'Sisa Saldo & Proyeksi',
      score: projScore,
      maxScore: 25,
      detail: `Surplus saat ini ${formatMoney(kpi.balance)} dengan proyeksi bulan depan ${formatMoney(predBalance)}.`,
    },
    {
      label: 'Tren Pengeluaran MoM',
      score: trendScore,
      maxScore: 25,
      detail:
        periodComparison?.hasPrevious && periodComparison.expenseChangePct !== null
          ? `Perubahan belanja ${periodComparison.expenseChangePct > 0 ? '+' : ''}${periodComparison.expenseChangePct}% dibanding periode lalu.`
          : 'Data pembanding periode sebelumnya masih terbatas.',
    },
    {
      label: 'Keseimbangan Kebutuhan/Keinginan',
      score: splitScore,
      maxScore: 25,
      detail: `Alokasi Keinginan ${kpi.wantsPercentage}% vs Kebutuhan ${kpi.needsPercentage}% (ideal AI: Keinginan ≤ 30%).`,
    },
    {
      label: 'Pacing Target Tabungan',
      score: pacingScore,
      maxScore: 25,
      detail: hasActiveTarget
        ? `Tercapai ${savingsPercentage}% dari target tabungan periode berjalan.`
        : `Belum ada target nominal; rasio tabungan aktual ${actualSavingsRatePct}% dari pemasukan (patokan AI: ≥ 20%).`,
    },
  ];

  return {
    score: totalScore,
    label,
    factors,
    aiAnalysis,
    isLimitedData,
  };
}
