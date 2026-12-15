import React, { useMemo, useState } from 'react';
import { Banknote, Edit2, Plus, Trash2, X } from 'lucide-react';
import {
  computeMatchedSavingsForMonth,
  detectAccountTypeFromName,
  formatAccountBrandName,
  formatThousands,
  getGoalChronologicalSortKey,
  inferGoalTargetMonth,
  parseRawNumber,
  useFinance,
} from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { detectMonthlySavings, resolveAutoSavingsTarget } from '../services/financialPlanning';
import { loadSavingsTarget } from '../services/planningStorage';
import { AccountType, SavingsGoal, SavingsGoalProgress } from '../types/finance';
import { formatDateShort, formatMoney, getMonthLabel } from '../utils/formatMoney';

export const SavingsPage: React.FC = () => {
  const {
    transactions,
    goalsProgress,
    addSavingsGoal,
    updateSavingsGoal,
    deleteSavingsGoal,
    linkGoalDeposit,
    addAccount,
    accounts,
    savingsGoalAccounts,
  } = useFinance();
  const { showToast, confirmAction } = useToast();
  const { user } = useAuth();
  const userId = user?.id ?? 'anonymous';

  // Laju tabungan bulanan pengguna: pilihan yang tersimpan, kalau tidak ada
  // pakai pola setoran dari riwayat — bukan angka tetap 300.000.
  const monthlySavingsRate = useMemo(
    () =>
      resolveAutoSavingsTarget(
        loadSavingsTarget(userId),
        detectMonthlySavings(transactions)
      ),
    [userId, transactions]
  );

  const existingCashAccount = accounts.find(
    (a) => a.type === 'Cash' || a.name.trim().toLowerCase() === 'cash'
  );
  const cashAccountName = existingCashAccount ? existingCashAccount.name : 'Cash';
  const nonCashAccounts = accounts.filter(
    (a) => !existingCashAccount || a.id !== existingCashAccount.id
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SavingsGoal | null>(null);
  const [name, setName] = useState('');
  const [periodKey, setPeriodKey] = useState('2026-11');
  const [targetAmountStr, setTargetAmountStr] = useState('300.000');
  const [manualSavedStr, setManualSavedStr] = useState('0');
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [storageAccount, setStorageAccount] = useState(cashAccountName);
  const [storageAccountTouched, setStorageAccountTouched] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [depositModalGoal, setDepositModalGoal] = useState<SavingsGoal | null>(null);
  const [depositAmountStr, setDepositAmountStr] = useState('100.000');
  const [depositAccount, setDepositAccount] = useState(cashAccountName);
  const [creatingNewAccount, setCreatingNewAccount] = useState(false);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] = useState<AccountType>('Bank');
  const [newAccountTypeOverridden, setNewAccountTypeOverridden] = useState(false);

  const manualAutoMatch = useMemo(() => {
    if (!modalOpen || editing) return null;
    const month = inferGoalTargetMonth({
      name,
      targetDate,
      periodKey,
      transactions,
    });
    if (!month) return null;
    const matched = computeMatchedSavingsForMonth(month, transactions);
    const resolvedSuggestedAcc = matched.suggestedAccount
      ? accounts.find(
          (a) => a.name.trim().toLowerCase() === matched.suggestedAccount!.trim().toLowerCase()
        )?.name
      : undefined;
    return {
      month,
      amount: matched.amount,
      suggestedAccount: resolvedSuggestedAcc,
    };
  }, [modalOpen, editing, name, targetDate, periodKey, transactions, accounts]);

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setPeriodKey('');
    setTargetAmountStr(formatThousands(300000));
    setManualSavedStr(formatThousands(0));
    setTargetDate('');
    setStorageAccount(cashAccountName);
    setStorageAccountTouched(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (goal: SavingsGoal) => {
    setEditing(goal);
    setName(goal.name);
    setPeriodKey(goal.periodKey);
    setTargetAmountStr(formatThousands(goal.targetAmount));
    setManualSavedStr(formatThousands(goal.manualSaved));
    setTargetDate(goal.targetDate);
    const linked = savingsGoalAccounts[goal.id];
    const matchedLinked = linked
      ? accounts.find((a) => a.name.trim().toLowerCase() === linked.trim().toLowerCase())
      : undefined;
    setStorageAccount(matchedLinked ? matchedLinked.name : cashAccountName);
    setStorageAccountTouched(true);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const targetAmount = parseRawNumber(targetAmountStr);
    const manualSaved = parseRawNumber(manualSavedStr);
    const normalizedTargetDate = targetDate.trim();
    const effectiveAccount =
      !editing && !storageAccountTouched && manualAutoMatch?.suggestedAccount
        ? manualAutoMatch.suggestedAccount
        : storageAccount.trim() || cashAccountName;

    const trimmedName = name.trim();
    if (!trimmedName) {
      showToast({ type: 'error', title: 'Nama target wajib diisi' });
      return;
    }

    const nameLower = trimmedName.toLowerCase();
    const hasDuplicateName = goalsProgress.some(
      (g) => g.id !== editing?.id && g.name.trim().toLowerCase() === nameLower
    );
    if (hasDuplicateName) {
      const msg = 'Nama target tabungan sudah ada. Gunakan nama yang berbeda.';
      setFormError(msg);
      showToast({ type: 'error', title: msg });
      return;
    }

    if (editing) {
      const res = updateSavingsGoal(
        {
          ...editing,
          name: trimmedName,
          periodKey: periodKey.trim() || 'custom',
          targetAmount,
          manualSaved,
          targetDate: normalizedTargetDate,
        },
        effectiveAccount
      );
      if (!res.ok) {
        const msg = res.error || 'Terjadi kesalahan saat menyimpan target.';
        setFormError(msg);
        showToast({ type: 'error', title: msg });
        return;
      }
      showToast({ type: 'success', title: 'Target berhasil diperbarui' });
    } else {
      const resolvedPeriodKey = periodKey.trim() || manualAutoMatch?.month || 'custom';
      const res = addSavingsGoal(
        {
          name: trimmedName,
          periodKey: resolvedPeriodKey,
          targetAmount,
          manualSaved,
          targetDate: normalizedTargetDate,
        },
        effectiveAccount
      );
      if (!res.ok) {
        const msg = res.error || 'Terjadi kesalahan saat menyimpan target.';
        setFormError(msg);
        showToast({ type: 'error', title: msg });
        return;
      }
      showToast({
        type: 'success',
        title: 'Target tabungan ditambahkan',
        description:
          manualAutoMatch && manualAutoMatch.amount > 0
            ? `Otomatis terhubung dengan tabungan ${getMonthLabel(manualAutoMatch.month)} sebesar ${formatMoney(manualAutoMatch.amount)}.`
            : undefined,
      });
    }
    setModalOpen(false);
  };

  const handleDelete = async (goal: SavingsGoal) => {
    const ok = await confirmAction({
      title: 'Hapus target tabungan?',
      message: `Target "${goal.name}" akan dihapus.`,
      confirmLabel: 'Hapus',
      destructive: true,
    });
    if (ok) {
      deleteSavingsGoal(goal.id);
      showToast({ type: 'success', title: 'Target dihapus' });
    }
  };

  const handleQuickDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!depositModalGoal) return;
    const amount = parseRawNumber(depositAmountStr);
    if (amount <= 0) {
      showToast({ type: 'error', title: 'Nominal setoran harus lebih dari 0' });
      return;
    }

    const progressItem = goalsProgress.find((g) => g.id === depositModalGoal.id);
    const shortfall = progressItem
      ? progressItem.shortfall
      : Math.max(0, depositModalGoal.targetAmount - (Number(depositModalGoal.manualSaved) || 0));
    const percentage = progressItem
      ? progressItem.percentage
      : depositModalGoal.targetAmount > 0
        ? ((depositModalGoal.manualSaved || 0) / depositModalGoal.targetAmount) * 100
        : 0;

    if (shortfall <= 0 || percentage >= 100) {
      showToast({
        type: 'error',
        title:
          'Target tabungan ini sudah tercapai 100%. Buat target baru atau ubah nominal target jika ingin menabung lebih lanjut.',
      });
      setDepositModalGoal(null);
      return;
    }

    if (amount > shortfall) {
      const msg = `Nominal setoran melebihi sisa kekurangan target (${formatMoney(shortfall)}).`;
      showToast({ type: 'error', title: msg });
      return;
    }

    let resolvedAccountName = depositAccount.trim() || 'Cash';
    let resolvedAccountType: AccountType = 'Cash';

    if (creatingNewAccount) {
      const formattedName = formatAccountBrandName(newAccountName);
      if (!formattedName) {
        showToast({ type: 'error', title: 'Nama sumber dana baru wajib diisi' });
        return;
      }
      const created = addAccount({
        name: formattedName,
        type: newAccountType,
        initialBalance: 0,
        note: '',
      });
      resolvedAccountName = created.name;
      resolvedAccountType = created.type;
    } else {
      const matched = accounts.find(
        (a) => a.name.trim().toLowerCase() === resolvedAccountName.toLowerCase()
      );
      if (matched) {
        resolvedAccountName = matched.name;
        resolvedAccountType = matched.type;
      } else {
        const createdCash = addAccount({
          name: 'Cash',
          type: 'Cash',
          initialBalance: 0,
          note: '',
        });
        resolvedAccountName = createdCash.name;
        resolvedAccountType = createdCash.type;
      }
    }

    const txDate =
      depositModalGoal.periodKey && /^\d{4}-\d{2}$/.test(depositModalGoal.periodKey)
        ? `${depositModalGoal.periodKey}-28`
        : new Date().toISOString().slice(0, 10);

    const txMethod =
      resolvedAccountType === 'Cash'
        ? 'Tunai'
        : resolvedAccountType === 'E-Wallet'
          ? 'E-Wallet'
          : 'Transfer';

    linkGoalDeposit(depositModalGoal.id, {
      tanggal: txDate,
      tipe: 'Pengeluaran',
      kategori: 'Tabungan',
      metode: txMethod,
      akun: resolvedAccountName,
      masuk: 0,
      keluar: amount,
      keterangan: `Setoran ${depositModalGoal.name}`,
      jenisPengeluaran: 'Tabungan',
    });

    showToast({
      type: 'success',
      title: 'Setoran tabungan dicatat',
      description: `${formatMoney(amount)} tercatat dari ${resolvedAccountName}.`,
    });
    setCreatingNewAccount(false);
    setNewAccountName('');
    setDepositModalGoal(null);
  };

  const sortedGoals = useMemo<SavingsGoalProgress[]>(() => {
    return [...goalsProgress].sort((a, b) =>
      getGoalChronologicalSortKey(a, transactions).localeCompare(
        getGoalChronologicalSortKey(b, transactions)
      )
    );
  }, [goalsProgress, transactions]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Target Tabungan & Estimasi Selesai
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Perhitungan estimasi waktu tercapai berdasarkan laju aktual dan rekomendasi optimasi.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap self-start sm:self-auto cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Tambah Target</span>
        </button>
      </div>

      {sortedGoals.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] p-8 text-center">
          <p className="text-sm font-semibold text-zinc-800 dark:text-[#FAFAFA]">
            Belum ada target tabungan.
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Klik &apos;+ Tambah Target&apos; untuk membuat target tabungan sesuai kebutuhan Anda.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {sortedGoals.map((goal) => {
          const badgeClass =
            goal.status === 'Tercapai'
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400/90'
              : goal.status === 'Berjalan'
                ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300/90'
                : 'border-zinc-200 dark:border-white/[0.08] bg-zinc-100 dark:bg-white/[0.04] text-zinc-600 dark:text-zinc-400';

          const shortfall = goal.shortfall;
          const avgMonthlySaved = goal.collectedAmount > 0 ? goal.collectedAmount : monthlySavingsRate;
          const optimalMonthlySaved = monthlySavingsRate;
          const monthsActual = avgMonthlySaved > 0 ? Math.ceil(shortfall / avgMonthlySaved) : -1;
          const monthsOptimal = optimalMonthlySaved > 0 ? Math.ceil(shortfall / optimalMonthlySaved) : -1;

          const getFutureDateStr = (mCount: number) => {
            const d = new Date();
            d.setMonth(d.getMonth() + mCount);
            const mNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
            return `${mNames[d.getMonth()]} ${d.getFullYear()}`;
          };

          const actualEtaStr =
            shortfall <= 0
              ? 'Target tercapai!'
              : monthsActual > 0
                ? `Selesai ±${monthsActual} bln (${getFutureDateStr(monthsActual)})`
                : 'Belum ada laju setoran.';
          const optimalEtaStr =
            shortfall <= 0
              ? 'Tercapai'
              : monthsOptimal > 0
                ? `Dengan target bulanan: Selesai ±${monthsOptimal} bln (${getFutureDateStr(monthsOptimal)})`
                : 'Dengan target bulanan: atur dulu di Perencanaan.';

          const hasDeadline = Boolean(goal.targetDate && goal.targetDate.trim() !== '');
          const targetDateObj = hasDeadline ? new Date(goal.targetDate) : null;
          const projectedDateObj = new Date();
          if (monthsActual !== 999) projectedDateObj.setMonth(projectedDateObj.getMonth() + monthsActual);
          const isOnTrack = targetDateObj ? (projectedDateObj <= targetDateObj || shortfall <= 0) : true;

          return (
            <div
              key={goal.id}
              className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Banknote className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA] truncate">
                      {goal.name}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>
                        {hasDeadline ? `Target tgl ${formatDateShort(goal.targetDate)}` : 'Tanpa batas waktu (Fleksibel)'}
                      </span>
                      <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${badgeClass}`}>
                        {goal.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      Disimpan di: {savingsGoalAccounts[goal.id] || cashAccountName}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(goal)}
                    aria-label="Edit target"
                    className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA] cursor-pointer"
                  >
                    <Edit2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(goal)}
                    aria-label="Hapus target"
                    className="p-2 rounded-lg text-zinc-500 hover:bg-rose-500/10 hover:text-rose-600 dark:text-zinc-400 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`font-mono-num tabular-nums text-lg font-bold ${
                      goal.percentage >= 100
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {formatMoney(goal.collectedAmount)}
                  </span>
                  <span className="font-mono-num tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    / {formatMoney(goal.targetAmount)}
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-zinc-100 dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      goal.percentage >= 100 ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${goal.percentage}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span
                    className={`font-mono-num tabular-nums font-semibold ${
                      goal.percentage >= 100
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {goal.percentage}% tercapai
                  </span>
                  <span className="font-mono-num tabular-nums text-zinc-500 dark:text-zinc-400">
                    Kekurangan: {formatMoney(goal.shortfall)}
                  </span>
                </div>

                {/* ETA Scenarios & Deadline Badge */}
                <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#09090B] p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-700 dark:text-zinc-300">Estimasi Selesai:</span>
                    <span
                      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        !hasDeadline
                          ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                          : isOnTrack
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {!hasDeadline ? 'Fleksibel' : isOnTrack ? 'Tepat Waktu (On Track)' : 'Berisiko Terlambat'}
                    </span>
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-400">1. Laju Aktual: {actualEtaStr}</p>
                  <p className="text-emerald-600 dark:text-emerald-400 font-medium">2. Laju Target: {optimalEtaStr}</p>
                </div>
              </div>

              {goal.percentage >= 100 || goal.shortfall <= 0 ? (
                <div className="w-full min-h-[38px] flex items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Target Sudah Tercapai (100%)
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const shortfallVal = goal.shortfall || 0;
                    if (shortfallVal <= 0 || goal.percentage >= 100) {
                      showToast({
                        type: 'error',
                        title:
                          'Target tabungan ini sudah tercapai 100%. Buat target baru atau ubah nominal target jika ingin menabung lebih lanjut.',
                      });
                      return;
                    }
                    setDepositModalGoal(goal);
                    setDepositAmountStr(formatThousands(shortfallVal));
                    setCreatingNewAccount(false);
                    setNewAccountName('');
                    setNewAccountType('Bank');
                    setNewAccountTypeOverridden(false);
                    const linkedName = savingsGoalAccounts[goal.id];
                    const matchedLinked = linkedName
                      ? accounts.find(
                          (a) => a.name.trim().toLowerCase() === linkedName.trim().toLowerCase()
                        )
                      : undefined;
                    setDepositAccount(matchedLinked ? matchedLinked.name : cashAccountName);
                  }}
                  className="w-full min-h-[38px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Catat Setoran Tabungan
                </button>
              )}
            </div>
          );
        })}
        </div>
      )}

      {/* Add/Edit Goal Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-200 dark:border-white/[0.08]">
              <h3 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
                {editing ? 'Edit Target Tabungan' : 'Tambah Target Tabungan'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Nama Target
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Mis. Dana Darurat, Beli Laptop, Liburan Akhir Tahun"
                  required
                  className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Periode Acuan (YYYY-MM)
                </label>
                <input
                  type="text"
                  value={periodKey}
                  onChange={(e) => setPeriodKey(e.target.value)}
                  placeholder="Otomatis dari judul/tanggal, atau mis. 2026-09"
                  className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Target Tanggal (Opsional — kosongkan jika tanpa batas waktu / fleksibel)
                  </label>
                  {targetDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setTargetDate('');
                        if (formError) setFormError(null);
                      }}
                      className="text-xs text-rose-500 dark:text-rose-400 hover:underline cursor-pointer"
                    >
                      Jadikan Fleksibel
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => {
                    setTargetDate(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
                />
                <label className="mt-2 inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!targetDate}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setTargetDate('');
                      } else {
                        setTargetDate(new Date().toISOString().slice(0, 10));
                      }
                      if (formError) setFormError(null);
                    }}
                    className="rounded border-zinc-300 dark:border-white/[0.2] text-zinc-900 focus:ring-0 cursor-pointer"
                  />
                  <span>Tanpa batas waktu (Fleksibel — ideal untuk Dana Darurat atau tabungan bebas)</span>
                </label>
              </div>

              {!editing && manualAutoMatch && manualAutoMatch.amount > 0 && (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 leading-relaxed">
                  Terdeteksi tabungan pada <strong>{getMonthLabel(manualAutoMatch.month)}</strong> sebesar{' '}
                  <strong className="font-mono-num tabular-nums">{formatMoney(manualAutoMatch.amount)}</strong>{' '}
                  (otomatis terhitung ke progres target).
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Nominal Target (Rp)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={targetAmountStr}
                  onChange={(e) => setTargetAmountStr(formatThousands(e.target.value))}
                  required
                  className="font-mono-num tabular-nums w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Saldo Manual Awal (Opsional)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={manualSavedStr}
                  onChange={(e) => setManualSavedStr(formatThousands(e.target.value))}
                  className="font-mono-num tabular-nums w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Simpan Tabungan di (Sumber Dana)
                </label>
                <select
                  value={
                    !editing && !storageAccountTouched && manualAutoMatch?.suggestedAccount
                      ? manualAutoMatch.suggestedAccount
                      : storageAccount || cashAccountName
                  }
                  onChange={(e) => {
                    setStorageAccount(e.target.value);
                    setStorageAccountTouched(true);
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
                >
                  <option value={cashAccountName} className="bg-white dark:bg-[#121215]">
                    Cash (Tunai)
                  </option>
                  {nonCashAccounts.map((acc) => (
                    <option key={acc.id} value={acc.name} className="bg-white dark:bg-[#121215]">
                      {acc.name} ({acc.type})
                    </option>
                  ))}
                </select>
              </div>

              {formError && (
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-zinc-200 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[40px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-4 py-2 text-xs font-medium text-zinc-700 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Simpan Target
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Deposit Modal */}
      {depositModalGoal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-200 dark:border-white/[0.08]">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                Catat Setoran Tabungan
              </h3>
              <button
                type="button"
                onClick={() => setDepositModalGoal(null)}
                className="p-1 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleQuickDeposit} className="space-y-4 text-xs sm:text-sm">
              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Nominal Setoran (Rp)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={depositAmountStr}
                  onChange={(e) => setDepositAmountStr(formatThousands(e.target.value))}
                  required
                  className="font-mono-num tabular-nums w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block font-medium text-zinc-700 dark:text-zinc-300">
                    Sumber Dana (Akun)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !creatingNewAccount;
                      setCreatingNewAccount(next);
                      if (next) {
                        setNewAccountName('');
                        setNewAccountType('Bank');
                        setNewAccountTypeOverridden(false);
                      }
                    }}
                    className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    {creatingNewAccount ? 'Pilih dari Daftar' : '+ Buat Sumber Dana Baru'}
                  </button>
                </div>

                {creatingNewAccount ? (
                  <div className="rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-[#09090B] p-3 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                        Nama Sumber Dana
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={25}
                        value={newAccountName}
                        onChange={(e) => {
                          const limited = e.target.value.slice(0, 25);
                          setNewAccountName(limited);
                          if (!newAccountTypeOverridden) {
                            const detected = detectAccountTypeFromName(limited);
                            if (detected) setNewAccountType(detected);
                          }
                        }}
                        placeholder="Mis. BCA, DANA, GoPay, Cash"
                        className="w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3 py-2 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                      />
                      <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                        Maksimal 25 karakter ({newAccountName.length}/25)
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                        Jenis Sumber Dana
                      </label>
                      <select
                        value={newAccountType}
                        onChange={(e) => {
                          setNewAccountType(e.target.value as AccountType);
                          setNewAccountTypeOverridden(true);
                        }}
                        className="w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3 py-2 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                      >
                        <option value="Bank">Bank</option>
                        <option value="E-Wallet">E-Wallet</option>
                        {!existingCashAccount && <option value="Cash">Tunai</option>}
                      </select>
                    </div>
                  </div>
                ) : (
                  <select
                    value={depositAccount || cashAccountName}
                    onChange={(e) => setDepositAccount(e.target.value)}
                    className="w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3.5 py-2.5 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  >
                    <option value={cashAccountName} className="bg-white dark:bg-[#121215]">
                      Tunai
                    </option>
                    {nonCashAccounts.map((a) => (
                      <option key={a.id} value={a.name} className="bg-white dark:bg-[#121215]">
                        {a.name} ({a.type})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-zinc-200 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setDepositModalGoal(null)}
                  className="min-h-[38px] rounded-xl border border-zinc-300 dark:border-white/[0.12] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Simpan Setoran
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
