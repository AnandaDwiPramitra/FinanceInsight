import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Camera, Loader2, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_PAYMENT_METHODS,
  inferExpenseNature,
} from '../data/initialData';
import {
  detectAccountTypeFromName,
  formatAccountBrandName,
  formatThousands,
  parseRawNumber,
  STANDARD_EXPENSE_CATEGORIES,
  STANDARD_INCOME_CATEGORIES,
  useFinance,
} from '../context/FinanceContext';
import { formatCategoryLabel, normalizePaymentMethod } from '../services/importService';
import {
  buildFinancialContextSnapshot,
  FinanceAssistantHandle,
} from '../services/aiChatService';
import { displayAccountName, formatMoney } from '../utils/formatMoney';
import {
  METHOD_ONLY_ACCOUNT_NAMES,
  normalizeScannedAccountName,
  scanReceiptImage,
  sumReceiptItemPrices,
} from '../services/receiptOcrService';
import { useToast } from '../context/ToastContext';
import {
  Account,
  AccountType,
  ExpenseNature,
  Transaction,
  TransactionType,
} from '../types/finance';

interface TransactionFormProps {
  initialData?: Transaction | null;
  onSuccess?: (saved: Transaction) => void;
  onCancel?: () => void;
  submitLabel?: string;
}

type AllowedExpenseNature = 'Kebutuhan' | 'Keinginan' | 'Tabungan' | 'Transfer';

function isCashAccount(accountName: string, accountList: Account[]): boolean {
  const norm = accountName.trim().toLowerCase();
  if (!norm) return false;
  const matched = accountList.find((a) => a.name.trim().toLowerCase() === norm);
  if (matched) {
    return matched.type === 'Cash' || matched.name.trim().toLowerCase() === 'cash';
  }
  return norm === 'cash' || norm === 'tunai' || norm === 'uang tunai';
}

function clampExpenseNature(nature: ExpenseNature): AllowedExpenseNature {
  if (nature === 'Keinginan') return 'Keinginan';
  if (nature === 'Tabungan') return 'Tabungan';
  if (nature === 'Transfer') return 'Transfer';
  return 'Kebutuhan';
}

export const TransactionForm: React.FC<TransactionFormProps> = ({
  initialData,
  onSuccess,
  onCancel,
  submitLabel,
}) => {
  const navigate = useNavigate();
  const finance = useFinance();
  const {
    accounts,
    savingsGoals,
    expenseCategories,
    incomeCategories,
    addCategory,
    addAccount,
    addTransaction,
    updateTransaction,
    linkTransactionToGoal,
  } = finance;
  const { showToast } = useToast();

  const today = new Date().toISOString().slice(0, 10);

  const nonCashAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => a.type !== 'Cash' && a.name.trim().toLowerCase() !== 'cash'
      ),
    [accounts]
  );

  const existingCashAccount = useMemo(
    () =>
      accounts.find(
        (a) => a.type === 'Cash' || a.name.trim().toLowerCase() === 'cash'
      ),
    [accounts]
  );
  const cashAccountName = existingCashAccount ? existingCashAccount.name : 'Cash';

  const initialTipe: TransactionType = initialData?.tipe || 'Pengeluaran';
  // Pengaman data lama: akun bernama QRIS (sisa scan lama) dikembalikan ke Cash.
  const initialAkun = normalizeScannedAccountName(
    initialData?.akun || accounts[0]?.name || cashAccountName
  );
  const initialIsCash = isCashAccount(initialAkun, accounts);
  const initialMatchedAcc = accounts.find(
    (a) => a.name.trim().toLowerCase() === initialAkun.trim().toLowerCase()
  );
  const initialMetode = initialIsCash
    ? 'Tunai'
    : initialData?.metode ||
      (initialMatchedAcc?.type === 'Bank' ? 'Transfer' : 'QRIS');

  const [tanggal, setTanggal] = useState(initialData?.tanggal || today);
  const [tipe, setTipe] = useState<TransactionType>(initialTipe);
  const [keterangan, setKeterangan] = useState(initialData?.keterangan || '');
  const [kategori, setKategori] = useState(() => {
    if (initialData?.kategori) return formatCategoryLabel(initialData.kategori);
    return initialTipe === 'Pemasukan'
      ? incomeCategories[0] || STANDARD_INCOME_CATEGORIES[0]
      : expenseCategories[0] || STANDARD_EXPENSE_CATEGORIES[0];
  });
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [showNewCategory, setShowNewCategory] = useState(false);

  const [metode, setMetode] = useState(initialMetode);
  const [akun, setAkun] = useState(
    !initialIsCash || initialMetode === 'Tunai'
      ? initialAkun
      : nonCashAccounts[0]?.name || ''
  );
  const [jenisPengeluaran, setJenisPengeluaran] = useState<AllowedExpenseNature>(
    clampExpenseNature(initialData?.jenisPengeluaran || 'Kebutuhan')
  );
  const [masukStr, setMasukStr] = useState(
    initialData?.masuk ? formatThousands(initialData.masuk) : ''
  );
  const [keluarStr, setKeluarStr] = useState(
    initialData?.keluar ? formatThousands(initialData.keluar) : ''
  );
  const [error, setError] = useState('');

  // Receipt scanner state (populated only when scanning a receipt or editing a scanned transaction)
  const scanFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isScanningReceipt, setIsScanningReceipt] = useState(false);
  const [scannedPreviewUrl, setScannedPreviewUrl] = useState<string | null>(
    initialData?.receiptImage || null
  );
  const [scannedReceiptItems, setScannedReceiptItems] = useState<string[]>(
    initialData?.receiptItems || []
  );
  const [scanNote, setScanNote] = useState<string | null>(
    initialData?.receiptImage ? 'Foto bon/struk terlampir pada transaksi ini.' : null
  );

  // Inline digital/bank account creation when user picks non-cash method with zero digital accounts
  const [showInlineDigitalForm, setShowInlineDigitalForm] = useState(false);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] = useState<AccountType>('E-Wallet');
  const [newAccountTypeOverridden, setNewAccountTypeOverridden] = useState(false);

  const financeHandle: FinanceAssistantHandle = useMemo(
    () => ({
      transactions: finance.transactions,
      accounts: finance.accounts,
      accountsWithBalance: finance.accountsWithBalance,
      goalsProgress: finance.goalsProgress,
      savingsGoals: finance.savingsGoals,
      savingsGoalAccounts: finance.savingsGoalAccounts,
      budgets: finance.budgets,
      autoBalanceEnabled: finance.autoBalanceEnabled,
      expenseCategories: finance.expenseCategories,
      incomeCategories: finance.incomeCategories,
      categoryExpenseData: finance.categoryExpenseData,
      kpi: finance.kpi,
      selectedPeriod: finance.selectedPeriod,
      availablePeriods: finance.availablePeriods,
      addTransaction: finance.addTransaction,
      updateTransaction: finance.updateTransaction,
      deleteTransaction: finance.deleteTransaction,
      addAccount: finance.addAccount,
      updateAccount: finance.updateAccount,
      deleteAccount: finance.deleteAccount,
      addSavingsGoal: finance.addSavingsGoal,
      updateSavingsGoal: finance.updateSavingsGoal,
      deleteSavingsGoal: finance.deleteSavingsGoal,
      setBudgetLimit: finance.setBudgetLimit,
      deleteBudgetLimit: finance.deleteBudgetLimit,
      linkGoalDeposit: finance.linkGoalDeposit,
      linkTransactionToGoal: finance.linkTransactionToGoal,
      addTransferPair: finance.addTransferPair,
    }),
    [finance]
  );

  const activeCategoryOptions = useMemo(() => {
    const baseList = tipe === 'Pemasukan' ? incomeCategories : expenseCategories;
    const extra: string[] = [];
    if (
      kategori &&
      !baseList.some((c) => c.toLowerCase() === kategori.toLowerCase()) &&
      (initialData?.tipe === tipe || kategori.toLowerCase() === 'tabungan')
    ) {
      extra.push(formatCategoryLabel(kategori));
    }
    if (
      tipe === 'Pengeluaran' &&
      jenisPengeluaran === 'Tabungan' &&
      !baseList.some((c) => c.toLowerCase() === 'tabungan') &&
      !extra.some((c) => c.toLowerCase() === 'tabungan')
    ) {
      extra.push('Tabungan');
    }
    return extra.length > 0 ? [...baseList, ...extra] : baseList;
  }, [tipe, incomeCategories, expenseCategories, initialData, kategori, jenisPengeluaran]);

  const isNonCashMethod = metode.trim().toLowerCase() !== 'tunai';
  const needsDigitalAccount = isNonCashMethod && nonCashAccounts.length === 0 && !akun;
  const isCashSelected = !needsDigitalAccount && isCashAccount(akun, accounts);

  const handleScanReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsScanningReceipt(true);
    setError('');
    setScanNote(null);

    try {
      const { receipt, dataUrl } = await scanReceiptImage({
        file,
        financialContext: buildFinancialContextSnapshot(financeHandle),
      });

      setScannedPreviewUrl(dataUrl);
      setScannedReceiptItems(Array.isArray(receipt.items) ? receipt.items : []);
      setTanggal(receipt.date || today);
      setKeterangan(receipt.description || '');

      const isIncome = receipt.type === 'Pemasukan';
      const isSavings = receipt.type === 'Tabungan';
      const isTransfer = receipt.type === 'Transfer';
      const nextTipe: TransactionType = isIncome ? 'Pemasukan' : 'Pengeluaran';
      setTipe(nextTipe);

      // Kalau total struk 0 (mis. voucher menanggung seluruhnya) tapi harga
      // item terbaca, isi nominal dari jumlah harga item supaya kolom
      // nominal tidak kosong — pengguna tetap bisa mengubahnya.
      const itemPriceTotal = sumReceiptItemPrices(
        Array.isArray(receipt.items) ? receipt.items : []
      );
      const usedItemPriceFallback = receipt.amount <= 0 && itemPriceTotal > 0;
      const effectiveAmount = receipt.amount > 0 ? receipt.amount : itemPriceTotal;
      const formattedAmount = effectiveAmount > 0 ? formatThousands(effectiveAmount) : '';
      if (isIncome) {
        setMasukStr(formattedAmount);
        setKeluarStr('');
        const targetCat = formatCategoryLabel(receipt.category || 'Gaji / Uang Saku');
        if (!incomeCategories.some((c) => c.toLowerCase() === targetCat.toLowerCase())) {
          addCategory(targetCat, 'Pemasukan');
        }
        setKategori(targetCat);
      } else if (isSavings) {
        setMasukStr('');
        setKeluarStr(formattedAmount);
        setKategori('Tabungan');
        setJenisPengeluaran('Tabungan');
      } else if (isTransfer) {
        setMasukStr('');
        setKeluarStr(formattedAmount);
        setKategori('Transfer');
        setJenisPengeluaran('Transfer');
      } else {
        setMasukStr('');
        setKeluarStr(formattedAmount);
        const targetCat = formatCategoryLabel(receipt.category || 'Lainnya');
        if (
          targetCat.toLowerCase() !== 'tabungan' &&
          !expenseCategories.some((c) => c.toLowerCase() === targetCat.toLowerCase())
        ) {
          addCategory(targetCat, 'Pengeluaran');
        }
        setKategori(targetCat);
        setJenisPengeluaran(receipt.type === 'Keinginan' ? 'Keinginan' : 'Kebutuhan');
      }

      // Resolve / register account. Pengaman: nama metode bayar (mis.
      // QRIS) tidak boleh jadi akun — normalizeScannedAccountName
      // mengembalikannya ke Cash.
      const rawAcc = normalizeScannedAccountName(receipt.account || 'Cash');
      const lowerAcc = rawAcc.toLowerCase();
      const matchedAcc = accounts.find(
        (a) =>
          a.name.trim().toLowerCase() === lowerAcc ||
          ((lowerAcc === 'tunai' || lowerAcc === 'cash') &&
            (a.type === 'Cash' || a.name.trim().toLowerCase() === 'cash'))
      );

      let resolvedAccount = matchedAcc;
      if (!resolvedAccount) {
        if (lowerAcc === 'tunai' || lowerAcc === 'cash') {
          resolvedAccount = addAccount({
            name: 'Cash',
            type: 'Cash',
            initialBalance: 0,
            note: '',
          });
        } else {
          const formattedAccName = formatAccountBrandName(rawAcc) || rawAcc;
          const accType: AccountType = detectAccountTypeFromName(formattedAccName) || 'Bank';
          resolvedAccount = addAccount({
            name: formattedAccName,
            type: accType,
            initialBalance: 0,
            note: '',
          });
        }
      }

      // Metode dari struk dipertahankan kalau bukan Tunai — mis. bayar
      // QRIS dari sumber dana apa pun tetap tercatat metodenya QRIS.
      // Kalau sumber dana hasil scan masih Tunai (tidak terbaca dari
      // struk), pakai akun non-tunai yang sama seperti saat pengguna
      // memilih metode non-tunai sendiri.
      const receiptMethod = (receipt.method || '').trim();
      const isReceiptNonCashMethod =
        receiptMethod !== '' && receiptMethod.toLowerCase() !== 'tunai';
      const resolvedIsCash =
        resolvedAccount.type === 'Cash' ||
        resolvedAccount.name.toLowerCase() === 'cash';
      if (isReceiptNonCashMethod) {
        setMetode(normalizePaymentMethod(receiptMethod));
        if (resolvedIsCash) {
          if (nonCashAccounts.length > 0) {
            const preferred =
              receiptMethod === 'Transfer'
                ? nonCashAccounts.find((a) => a.type === 'Bank') || nonCashAccounts[0]
                : nonCashAccounts.find((a) => a.type === 'E-Wallet') || nonCashAccounts[0];
            setAkun(preferred.name);
          } else {
            setAkun('');
          }
        } else {
          setAkun(resolvedAccount.name);
        }
      } else {
        setAkun(resolvedAccount.name);
        if (resolvedIsCash) {
          setMetode('Tunai');
        } else {
          setMetode(resolvedAccount.type === 'E-Wallet' ? 'QRIS' : 'Transfer');
        }
      }
      setShowInlineDigitalForm(false);

      if (
        receipt.source === 'gemini' ||
        (receipt.source === 'ocr' && effectiveAmount > 0)
      ) {
        setScanNote(
          usedItemPriceFallback
            ? `Total di struk 0 (voucher) — nominal diisi dari harga item (${formatMoney(itemPriceTotal)}). Silakan sesuaikan lalu klik Simpan Transaksi.`
            : receipt.notes ||
                'Detail struk berhasil dibaca. Silakan periksa lalu klik Simpan Transaksi.'
        );
        showToast({
          type: 'success',
          title:
            receipt.source === 'gemini'
              ? 'Struk berhasil dipindai ke formulir'
              : 'Struk berhasil dibaca lewat OCR browser',
        });
      } else {
        setScanNote(
          receipt.notes ||
            'Pratinjau offline siap. Silakan periksa & lengkapi nominal sebelum menyimpan.'
        );
        showToast({
          type: 'info',
          title: 'Pratinjau struk dimuat — cek nominal sebelum menyimpan',
        });
      }
    } catch {
      showToast({ type: 'error', title: 'Gagal memproses gambar struk' });
    } finally {
      setIsScanningReceipt(false);
    }
  };

  const handleTypeChange = (nextTipe: TransactionType) => {
    setTipe(nextTipe);
    setError('');
    setShowNewCategory(false);
    setNewCategoryInput('');
    if (nextTipe === 'Pemasukan') {
      setKeluarStr('');
      const hasInIncome = incomeCategories.some(
        (c) => c.toLowerCase() === kategori.toLowerCase()
      );
      if (!hasInIncome || !kategori) {
        setKategori(incomeCategories[0] || STANDARD_INCOME_CATEGORIES[0]);
      }
    } else {
      setMasukStr('');
      const hasInExpense = expenseCategories.some(
        (c) => c.toLowerCase() === kategori.toLowerCase()
      );
      const nextKat =
        (hasInExpense || kategori.toLowerCase() === 'tabungan') && kategori
          ? kategori
          : expenseCategories[0] || STANDARD_EXPENSE_CATEGORIES[0];
      if (nextKat !== kategori) {
        setKategori(nextKat);
      }
      setJenisPengeluaran(
        nextKat.toLowerCase() === 'tabungan'
          ? 'Tabungan'
          : clampExpenseNature(inferExpenseNature(nextKat, 'Pengeluaran'))
      );
    }
  };

  const handleMethodChange = (nextMetode: string) => {
    setMetode(nextMetode);
    setError('');
    const nextIsNonCash = nextMetode.trim().toLowerCase() !== 'tunai';

    if (!nextIsNonCash) {
      setAkun(cashAccountName);
      setShowInlineDigitalForm(false);
      return;
    }

    if (isCashAccount(akun, accounts) || !akun) {
      if (nonCashAccounts.length > 0) {
        const preferred =
          nextMetode === 'Transfer'
            ? nonCashAccounts.find((a) => a.type === 'Bank') || nonCashAccounts[0]
            : nonCashAccounts.find((a) => a.type === 'E-Wallet') || nonCashAccounts[0];
        setAkun(preferred.name);
        setShowInlineDigitalForm(false);
      } else {
        setAkun('');
      }
    }
  };

  const handleAccountChange = (nextAkun: string) => {
    setAkun(nextAkun);
    setError('');
    setShowInlineDigitalForm(false);

    if (!nextAkun) return;

    if (isCashAccount(nextAkun, accounts)) {
      setMetode('Tunai');
    } else {
      const matched = accounts.find(
        (a) => a.name.trim().toLowerCase() === nextAkun.trim().toLowerCase()
      );
      if (metode.trim().toLowerCase() === 'tunai') {
        setMetode(matched?.type === 'Bank' ? 'Transfer' : 'QRIS');
      }
    }
  };

  const handleCreateInlineAccount = () => {
    const formatted = formatAccountBrandName(newAccountName);
    if (!formatted) {
      showToast({ type: 'error', title: 'Nama akun digital/bank wajib diisi' });
      return;
    }
    const safeType: AccountType = newAccountType === 'Bank' ? 'Bank' : 'E-Wallet';
    const created = addAccount({
      name: formatted,
      type: safeType,
      initialBalance: 0,
      note: '',
    });
    setAkun(created.name);
    if (metode.trim().toLowerCase() === 'tunai') {
      setMetode(safeType === 'Bank' ? 'Transfer' : 'QRIS');
    }
    setNewAccountName('');
    setShowInlineDigitalForm(false);
    setError('');
    showToast({ type: 'success', title: `Akun "${created.name}" berhasil dibuat` });
  };

  const handleAddNewCategory = () => {
    const trimmed = newCategoryInput.trim();
    if (!trimmed) return;
    const normalized = formatCategoryLabel(trimmed);
    if (normalized.toLowerCase() === 'tabungan') {
      showToast({
        type: 'error',
        title: 'Untuk setoran tabungan, gunakan halaman Target Tabungan.',
      });
      return;
    }
    addCategory(normalized, tipe);
    setKategori(normalized);
    if (tipe === 'Pengeluaran') {
      setJenisPengeluaran(
        clampExpenseNature(inferExpenseNature(normalized, 'Pengeluaran'))
      );
    }
    setNewCategoryInput('');
    setShowNewCategory(false);
    showToast({ type: 'success', title: `Kategori "${normalized}" ditambahkan` });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const masuk = tipe === 'Pemasukan' ? parseRawNumber(masukStr) : 0;
    const keluar = tipe === 'Pengeluaran' ? parseRawNumber(keluarStr) : 0;

    if (!tanggal) {
      setError('Tanggal wajib diisi.');
      return;
    }
    if (!keterangan.trim()) {
      setError('Keterangan wajib diisi.');
      return;
    }
    if (!kategori.trim()) {
      setError('Kategori wajib dipilih.');
      return;
    }
    if (tipe === 'Pemasukan' && masuk <= 0) {
      setError('Nominal Pemasukan harus lebih dari 0.');
      return;
    }
    if (tipe === 'Pengeluaran' && keluar <= 0) {
      setError('Nominal Pengeluaran harus lebih dari 0.');
      return;
    }
    if (isNonCashMethod && (!akun.trim() || isCashAccount(akun, accounts))) {
      setError('Belum ada akun rekening/e-wallet untuk transaksi non-tunai.');
      return;
    }
    if (!akun.trim()) {
      setError('Sumber Dana wajib dipilih.');
      return;
    }

    let resolvedAkun = akun.trim();
    if (isCashAccount(resolvedAkun, accounts) && !existingCashAccount) {
      const createdCash = addAccount({
        name: 'Cash',
        type: 'Cash',
        initialBalance: 0,
        note: '',
      });
      resolvedAkun = createdCash.name;
    }

    const finalMetode = isCashAccount(resolvedAkun, accounts)
      ? 'Tunai'
      : metode.trim() || 'Transfer';

    const normalizedCategory = formatCategoryLabel(kategori);
    const isTabunganTx =
      tipe === 'Pengeluaran' &&
      (jenisPengeluaran === 'Tabungan' || normalizedCategory.toLowerCase() === 'tabungan');

    const finalJenis: ExpenseNature =
      tipe === 'Pemasukan'
        ? 'Pemasukan'
        : isTabunganTx
          ? 'Tabungan'
          : clampExpenseNature(jenisPengeluaran);

    const payload: Omit<Transaction, 'id'> = {
      tanggal,
      tipe,
      kategori: isTabunganTx ? 'Tabungan' : normalizedCategory,
      metode: finalMetode,
      akun: resolvedAkun,
      masuk,
      keluar,
      keterangan: keterangan.trim(),
      jenisPengeluaran: finalJenis,
      ...(scannedPreviewUrl ? { receiptImage: scannedPreviewUrl } : {}),
      ...(scannedReceiptItems.length > 0 ? { receiptItems: scannedReceiptItems } : {}),
    };

    if (initialData) {
      const updated: Transaction = { ...payload, id: initialData.id };
      updateTransaction(updated);
      showToast({ type: 'success', title: 'Transaksi berhasil diubah' });
      onSuccess?.(updated);
    } else {
      const created = addTransaction(payload);
      if (!created || !created.id) {
        setError('Transaksi gagal disimpan ke penyimpanan lokal. Silakan coba lagi.');
        return;
      }
      if (isTabunganTx && savingsGoals.length > 0) {
        const periodKey = tanggal.slice(0, 7);
        const matchedGoal =
          savingsGoals.find((g) => g.periodKey === periodKey) ||
          savingsGoals.find((g) =>
            created.keterangan.toLowerCase().includes(g.name.toLowerCase())
          );
        if (matchedGoal) {
          linkTransactionToGoal(matchedGoal.id, created.id);
        }
      }
      showToast({
        type: 'success',
        title: 'Transaksi berhasil ditambahkan',
        description: `${created.keterangan} · ${formatMoney(created.masuk || created.keluar)}`,
        actionLabel: 'Lihat',
        onAction: () =>
          navigate(`/transactions/${created.id}`, { state: { highlightId: created.id } }),
      });
      onSuccess?.(created);
    }
  };

  const availableAccountNames = useMemo(() => {
    const nonCashNames = nonCashAccounts.map((a) => a.name);
    const list = isNonCashMethod ? nonCashNames : [cashAccountName, ...nonCashNames];
    if (akun && !isNonCashMethod && !list.includes(akun)) {
      list.push(akun);
    }
    if (akun && isNonCashMethod && !isCashAccount(akun, accounts) && !list.includes(akun)) {
      list.push(akun);
    }
    // Nama metode bayar (mis. QRIS — sisa dari scan lama) tidak boleh
    // muncul sebagai pilihan sumber dana.
    return Array.from(new Set(list)).filter(
      (n) => !METHOD_ONLY_ACCOUNT_NAMES.includes(n.trim().toLowerCase())
    );
  }, [nonCashAccounts, isNonCashMethod, cashAccountName, akun, accounts]);

  const showTabunganNatureOption =
    jenisPengeluaran === 'Tabungan' ||
    kategori.trim().toLowerCase() === 'tabungan' ||
    initialData?.jenisPengeluaran === 'Tabungan';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Receipt / Struk Scanner Bar */}
      <div className="rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/80 dark:bg-white/[0.03] p-3">
        <input
          ref={scanFileInputRef}
          type="file"
          accept="image/*"
          onChange={handleScanReceiptFile}
          className="hidden"
          aria-label="Upload foto struk atau bukti transfer"
        />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-zinc-900">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                Isi Otomatis dari Foto Struk
              </p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-tight">
                Otomatis baca belanja, pemasukan & tabungan
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isScanningReceipt}
            onClick={() => scanFileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 disabled:opacity-60 px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isScanningReceipt ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Membaca struk...</span>
              </>
            ) : (
              <>
                <Camera className="h-3.5 w-3.5" />
                <span>Scan Struk / Bon</span>
              </>
            )}
          </button>
        </div>

        {(scannedPreviewUrl || scanNote) && (
          <div className="mt-2.5 flex items-start gap-2.5 rounded-lg border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-2">
            {scannedPreviewUrl && (
              <div className="shrink-0">
                <img
                  src={scannedPreviewUrl}
                  alt="Pratinjau struk"
                  className="h-11 w-11 rounded-md object-cover border border-zinc-200 dark:border-white/[0.1]"
                />
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-1">
              <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-snug">
                {scanNote}
              </p>
              {scannedReceiptItems.length > 0 && (
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-snug">
                  {scannedReceiptItems.length} item terdeteksi:{' '}
                  {scannedReceiptItems.slice(0, 3).join(', ')}
                  {scannedReceiptItems.length > 3
                    ? `, +${scannedReceiptItems.length - 3} lainnya`
                    : ''}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setScannedPreviewUrl(null);
                setScannedReceiptItems([]);
                setScanNote(null);
              }}
              aria-label="Reset hasil scan"
              title="Hapus foto dan keterangan hasil scan — isian formulir tetap terisi"
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200 dark:border-white/[0.1] px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300/90"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
            Tanggal
          </label>
          <input
            type="date"
            value={tanggal}
            onChange={(e) => setTanggal(e.target.value)}
            required
            className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
            Tipe Transaksi
          </label>
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-zinc-100 dark:bg-[#09090B] border border-zinc-200 dark:border-white/[0.08] p-1">
            {(['Pengeluaran', 'Pemasukan'] as TransactionType[]).map((opt) => {
              const isSelected = tipe === opt;
              const selectedClasses =
                opt === 'Pemasukan'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/30';

              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => handleTypeChange(opt)}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    isSelected
                      ? selectedClasses
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-[#FAFAFA] border border-transparent'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
          Keterangan
        </label>
        <input
          type="text"
          value={keterangan}
          onChange={(e) => setKeterangan(e.target.value)}
          placeholder={
            tipe === 'Pemasukan'
              ? 'Contoh: Gaji bulanan, Bonus proyek, Penjualan produk'
              : 'Contoh: Makan siang, Token listrik, Transportasi'
          }
          required
          className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
        />
      </div>

      <div
        className={
          tipe === 'Pengeluaran'
            ? 'grid grid-cols-1 sm:grid-cols-2 gap-4'
            : 'grid grid-cols-1 gap-4'
        }
      >
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Kategori
            </label>
            <button
              type="button"
              onClick={() => setShowNewCategory((prev) => !prev)}
              className="text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>Kategori Baru</span>
            </button>
          </div>
          {showNewCategory ? (
            <div className="flex gap-2">
              <input
                type="text"
                value={newCategoryInput}
                onChange={(e) => setNewCategoryInput(e.target.value)}
                placeholder="Nama kategori baru"
                className="flex-1 min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddNewCategory}
                className="min-h-[42px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-3.5 text-xs font-semibold cursor-pointer"
              >
                Simpan
              </button>
            </div>
          ) : (
            <select
              value={kategori}
              onChange={(e) => {
                const val = e.target.value;
                setKategori(val);
                if (tipe === 'Pengeluaran') {
                  setJenisPengeluaran(
                    val.toLowerCase() === 'tabungan'
                      ? 'Tabungan'
                      : clampExpenseNature(inferExpenseNature(val, 'Pengeluaran'))
                  );
                }
              }}
              className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
            >
              {activeCategoryOptions.map((c) => (
                <option key={c} value={c} className="bg-white dark:bg-[#121215]">
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        {tipe === 'Pengeluaran' && (
          <div>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
              Jenis Pengeluaran
            </label>
            <select
              value={jenisPengeluaran}
              onChange={(e) =>
                setJenisPengeluaran(
                  clampExpenseNature(e.target.value as ExpenseNature)
                )
              }
              className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
            >
              <option value="Kebutuhan" className="bg-white dark:bg-[#121215]">
                Kebutuhan
              </option>
              <option value="Keinginan" className="bg-white dark:bg-[#121215]">
                Keinginan
              </option>
              {showTabunganNatureOption && (
                <option value="Tabungan" className="bg-white dark:bg-[#121215]">
                  Tabungan
                </option>
              )}
              {(jenisPengeluaran === 'Transfer' ||
                initialData?.jenisPengeluaran === 'Transfer') && (
                <option value="Transfer" className="bg-white dark:bg-[#121215]">
                  Transfer
                </option>
              )}
            </select>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
            Metode Pembayaran
          </label>
          <select
            value={isCashSelected ? 'Tunai' : metode}
            onChange={(e) => handleMethodChange(e.target.value)}
            className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
          >
            {Array.from(new Set([...DEFAULT_PAYMENT_METHODS, metode])).map((m) => (
              <option key={m} value={m} className="bg-white dark:bg-[#121215]">
                {m}
              </option>
            ))}
          </select>
          {isCashSelected && (
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Sumber dana Tunai terkunci pada metode Tunai.
            </p>
          )}
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
            Sumber Dana
          </label>
          {availableAccountNames.length > 0 ? (
            <select
              value={akun}
              onChange={(e) => handleAccountChange(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
            >
              {availableAccountNames.map((name) => (
                <option key={name} value={name} className="bg-white dark:bg-[#121215]">
                  {displayAccountName(name)}
                </option>
              ))}
            </select>
          ) : (
            <div className="min-h-[42px] flex items-center rounded-xl border border-dashed border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              Belum ada akun rekening/e-wallet
            </div>
          )}
        </div>
      </div>

      {needsDigitalAccount && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>Belum ada akun rekening/e-wallet untuk transaksi non-tunai</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowInlineDigitalForm((prev) => !prev);
                setNewAccountName('');
                setNewAccountType(metode === 'Transfer' ? 'Bank' : 'E-Wallet');
                setNewAccountTypeOverridden(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Buat Akun Digital</span>
            </button>
          </div>

          {showInlineDigitalForm && (
            <div className="rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#121215] p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                    Nama Akun
                  </label>
                  <input
                    type="text"
                    maxLength={25}
                    value={newAccountName}
                    onChange={(e) => {
                      const limited = e.target.value.slice(0, 25);
                      setNewAccountName(limited);
                      if (!newAccountTypeOverridden) {
                        const detected = detectAccountTypeFromName(limited);
                        if (detected && detected !== 'Cash') setNewAccountType(detected);
                      }
                    }}
                    placeholder="Mis. GoPay, DANA, BCA"
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 py-1.5 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                    Jenis Akun
                  </label>
                  <select
                    value={newAccountType}
                    onChange={(e) => {
                      setNewAccountType(e.target.value as AccountType);
                      setNewAccountTypeOverridden(true);
                    }}
                    className="w-full min-h-[38px] rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 py-1.5 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
                  >
                    <option value="E-Wallet">E-Wallet</option>
                    <option value="Bank">Bank</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowInlineDigitalForm(false)}
                  className="rounded-lg border border-zinc-300 dark:border-white/[0.12] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleCreateInlineAccount}
                  className="rounded-lg bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-[#09090B] px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  Simpan Akun
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
          {tipe === 'Pemasukan' ? 'Nominal Pemasukan (Rp)' : 'Nominal Pengeluaran (Rp)'}
        </label>
        <input
          type="text"
          inputMode="numeric"
          required
          placeholder="0"
          value={tipe === 'Pemasukan' ? masukStr : keluarStr}
          onChange={(e) => {
            const formatted = formatThousands(e.target.value);
            if (tipe === 'Pemasukan') {
              setMasukStr(formatted);
            } else {
              setKeluarStr(formatted);
            }
          }}
          className="font-mono-num tabular-nums w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-end gap-3 pt-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[42px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-4 py-2 text-sm font-medium text-zinc-700 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            Batal
          </button>
        )}
        <button
          type="submit"
          className="min-h-[42px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
        >
          {submitLabel || (initialData ? 'Simpan Perubahan' : 'Simpan Transaksi')}
        </button>
      </div>
    </form>
  );
};

interface TransactionFormModalProps {
  isOpen: boolean;
  initialData?: Transaction | null;
  onClose: () => void;
}

export const TransactionFormModal: React.FC<TransactionFormModalProps> = ({
  isOpen,
  initialData,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 sm:p-6 shadow-xl">
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-zinc-200 dark:border-white/[0.08]">
          <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
            {initialData ? 'Edit Transaksi' : 'Tambah Transaksi Baru'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <TransactionForm initialData={initialData} onSuccess={onClose} onCancel={onClose} />
      </div>
    </div>
  );
};
