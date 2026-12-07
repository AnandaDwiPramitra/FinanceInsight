import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard,
  Edit2,
  Filter,
  Plus,
  Smartphone,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  detectAccountTypeFromName,
  formatAccountBrandName,
  formatThousands,
  parseRawNumber,
  useFinance,
} from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { Account, AccountType } from '../types/finance';
import {
  isSavingsTransaction,
  resolveTransactionPeriodKey,
} from '../utils/calculations';
import { displayAccountName, formatDateShort, formatMoney, getMonthLabel } from '../utils/formatMoney';

export const AccountsPage: React.FC = () => {
  const {
    accountsWithBalance,
    cashBalance,
    bankBalance,
    digitalBalance,
    liquidBalance,
    totalAccountBalance,
    transactionsWithBalance,
    selectedPeriod,
    setSelectedPeriod,
    availablePeriods,
    addAccount,
    updateAccount,
    deleteAccount,
  } = useFinance();
  const { showToast, confirmAction } = useToast();
  const navigate = useNavigate();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('Bank');
  const [typeManuallyOverridden, setTypeManuallyOverridden] = useState(false);
  const [initialBalanceStr, setInitialBalanceStr] = useState('0');
  const [note, setNote] = useState('');

  const hasCashAccount = accountsWithBalance.some(
    (a) => a.type === 'Cash' || a.name.trim().toLowerCase() === 'cash'
  );
  const isEditingCash = Boolean(
    editing && (editing.type === 'Cash' || editing.name.trim().toLowerCase() === 'cash')
  );

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setType('Bank');
    setTypeManuallyOverridden(false);
    setInitialBalanceStr(formatThousands(0));
    setNote('');
    setModalOpen(true);
  };

  const openEditModal = (acc: Account) => {
    const accIsCash = acc.type === 'Cash' || acc.name.trim().toLowerCase() === 'cash';
    setEditing(acc);
    setName(accIsCash ? 'Cash' : acc.name);
    setType(accIsCash ? 'Cash' : acc.type);
    setTypeManuallyOverridden(true);
    setInitialBalanceStr(formatThousands(acc.initialBalance));
    setNote(acc.note || '');
    setModalOpen(true);
  };

  const handleNameChange = (nextVal: string) => {
    const limited = nextVal.slice(0, 25);
    setName(limited);
    if (!typeManuallyOverridden) {
      const detected = detectAccountTypeFromName(limited);
      if (detected && (detected !== 'Cash' || !hasCashAccount)) {
        setType(detected);
      }
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = type === 'Cash' ? 'Cash' : formatAccountBrandName(name);
    const initialBalance = parseRawNumber(initialBalanceStr);

    if (!cleanedName) {
      showToast({ type: 'error', title: 'Nama sumber dana wajib diisi' });
      return;
    }

    if (type !== 'Cash' && cleanedName.toLowerCase() === 'cash') {
      showToast({
        type: 'error',
        title: 'Nama "Cash" hanya untuk sumber dana Tunai (Cash)',
      });
      return;
    }

    if (editing) {
      if (
        accountsWithBalance.some(
          (a) => a.id !== editing.id && a.name.toLowerCase() === cleanedName.toLowerCase()
        )
      ) {
        showToast({ type: 'error', title: 'Nama sumber dana sudah ada' });
        return;
      }
      updateAccount({
        ...editing,
        name: isEditingCash ? 'Cash' : cleanedName,
        type: isEditingCash ? 'Cash' : type,
        initialBalance,
        note: note.trim(),
      });
      showToast({ type: 'success', title: 'Sumber dana berhasil diperbarui' });
    } else {
      if (accountsWithBalance.some((a) => a.name.toLowerCase() === cleanedName.toLowerCase())) {
        showToast({ type: 'error', title: 'Nama sumber dana sudah ada' });
        return;
      }
      addAccount({
        name: cleanedName,
        type,
        initialBalance,
        note: note.trim(),
      });
      showToast({ type: 'success', title: 'Sumber dana baru ditambahkan' });
    }
    setModalOpen(false);
  };

  const handleDelete = async (acc: Account) => {
    if (acc.type === 'Cash' || acc.name.trim().toLowerCase() === 'cash') {
      return;
    }
    const ok = await confirmAction({
      title: 'Hapus sumber dana?',
      message: `Sumber dana "${displayAccountName(acc.name)}" akan dihapus dari daftar. Catatan transaksi historis tetap tersimpan.`,
      confirmLabel: 'Hapus',
      destructive: true,
    });
    if (ok) {
      deleteAccount(acc.id);
      showToast({ type: 'success', title: 'Sumber dana berhasil dihapus' });
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Manajemen Sumber Dana Keuangan
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Saldo kumulatif carry-over ({getMonthLabel(selectedPeriod)}): Saldo Awal + Pemasukan Sumber Dana - Pengeluaran Sumber Dana
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-2 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3 min-h-[42px]">
            <Filter className="h-4 w-4 text-zinc-500 shrink-0" />
            <select
              aria-label="Filter Periode Sumber Dana"
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="bg-transparent text-sm font-medium text-zinc-900 dark:text-[#FAFAFA] focus:outline-none py-1.5"
            >
              {availablePeriods.map((p) => (
                <option key={p.value} value={p.value} className="bg-white dark:bg-[#121215]">
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah Sumber Dana</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Uang Tunai</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-sky-600 dark:text-sky-400 mt-1">
            {formatMoney(cashBalance)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Saldo Digital</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-sky-600 dark:text-sky-400 mt-1">
            {formatMoney(digitalBalance)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Sisa Saldo (Kas Likuid)</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-sky-600 dark:text-sky-400 mt-1">
            {formatMoney(liquidBalance)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Total Tabungan</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-amber-600 dark:text-amber-400 mt-1">
            {formatMoney(bankBalance)}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 col-span-2 sm:col-span-1">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">Total Semua Sumber Dana</span>
          <p className="font-mono-num tabular-nums text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatMoney(totalAccountBalance)}
          </p>
        </div>
      </div>

      {/* Account Cards */}
      {(() => {
        const visibleAccounts = accountsWithBalance.filter((acc) => {
          const normName = acc.name.toLowerCase().trim();
          const isSystemPlaceholder =
            (acc.id === 'acc-rekening-ewallet' ||
              acc.id === 'acc-tabungan' ||
              normName === 'rekening & e-wallet' ||
              normName === 'tabungan') &&
            !/^acc-\d{10,}/.test(acc.id);
          if (
            isSystemPlaceholder &&
            acc.transactionCount === 0 &&
            acc.initialBalance === 0 &&
            acc.currentBalance === 0
          ) {
            return false;
          }
          return true;
        });

        if (visibleAccounts.length === 0) {
          return (
            <div className="rounded-2xl border border-dashed border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#121215] p-8 text-center">
              <p className="text-sm font-semibold text-zinc-800 dark:text-[#FAFAFA]">
                Belum ada sumber dana terdaftar.
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Import Data Excel/CSV atau tambahkan sumber dana baru untuk memantau saldo tunai, dompet digital, dan rekening bank Anda.
              </p>
            </div>
          );
        }

        return (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleAccounts.map((acc) => {
              const Icon =
                acc.type === 'Cash' ? Wallet : acc.type === 'Bank' ? CreditCard : Smartphone;
              const isCash =
                acc.type === 'Cash' || acc.name.trim().toLowerCase() === 'cash';

            return (
              <div
                key={acc.id}
                className="min-w-0 rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-1 min-w-0">
                    <Icon className="h-4 w-4 text-zinc-500 shrink-0" />
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA] truncate">
                        {displayAccountName(acc.name)}
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {acc.type} · <span className="font-mono-num tabular-nums">{acc.transactionCount}</span> transaksi
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(acc)}
                      aria-label={`Edit sumber dana ${acc.name}`}
                      className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA] cursor-pointer"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    {!isCash && (
                      <button
                        type="button"
                        onClick={() => handleDelete(acc)}
                        aria-label={`Hapus sumber dana ${acc.name}`}
                        className="p-2 rounded-lg text-zinc-500 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Saldo Saat Ini</p>
                  <p
                    className={`font-mono-num tabular-nums text-xl font-bold mt-0.5 ${
                      acc.type === 'Bank' || acc.name.toLowerCase().includes('tabungan')
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-sky-600 dark:text-sky-400'
                    }`}
                  >
                    {formatMoney(acc.currentBalance)}
                  </p>
                  <p className="mt-1 font-mono-num tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                    Awal {formatMoney(acc.initialBalance)} ·{' '}
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Masuk {formatMoney(acc.totalIn)}
                    </span>{' '}
                    ·{' '}
                    <span className="text-rose-600 dark:text-rose-400">
                      Keluar {formatMoney(acc.totalOut)}
                    </span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    navigate('/transactions', { state: { selectedAccount: acc.name } })
                  }
                  className="w-full min-h-[38px] rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Lihat Transaksi Sumber Dana
                </button>
              </div>
            );
            })}
          </div>
        );
      })()}

      {/* Modal Create / Edit */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-zinc-900 dark:text-[#FAFAFA]">
                {editing ? 'Edit Sumber Dana' : 'Tambah Sumber Dana Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4 text-xs sm:text-sm">
              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Jenis Sumber Dana
                </label>
                <select
                  value={type}
                  disabled={isEditingCash}
                  onChange={(e) => {
                    const nextType = e.target.value as AccountType;
                    setType(nextType);
                    setTypeManuallyOverridden(true);
                    if (nextType === 'Cash') {
                      setName('Cash');
                    } else if (name.trim().toLowerCase() === 'cash') {
                      setName('');
                    }
                  }}
                  className="w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2.5 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30 disabled:opacity-60"
                >
                  <option value="Bank">Bank / Tabungan (Bank)</option>
                  <option value="E-Wallet">E-Wallet / Digital</option>
                  {(!hasCashAccount || isEditingCash) && (
                    <option value="Cash">Tunai (Cash)</option>
                  )}
                </select>
                {isEditingCash && (
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Akun Cash permanen — hanya saldo awal dan catatan yang dapat diubah.
                  </p>
                )}
              </div>

              {type !== 'Cash' && (
                <div>
                  <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    Nama Sumber Dana
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={25}
                    value={name}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder={
                      type === 'Bank'
                        ? 'Mis. BCA, Mandiri, SeaBank, Bank Jago'
                        : 'Mis. DANA, GoPay, OVO, ShopeePay'
                    }
                    className="w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2.5 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                  />
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Maksimal 25 karakter ({name.length}/25)
                  </p>
                </div>
              )}

              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Saldo Awal (Rp)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  required
                  value={initialBalanceStr}
                  onChange={(e) => setInitialBalanceStr(formatThousands(e.target.value))}
                  className="font-mono-num tabular-nums w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2.5 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>

              <div>
                <label className="block font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                  Catatan / Keterangan (Opsional)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Catatan tambahan..."
                  className="w-full rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2.5 text-zinc-900 dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-sky-500/30"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-zinc-200 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[38px] rounded-xl border border-zinc-300 dark:border-white/[0.12] px-4 py-2 text-xs font-semibold text-zinc-700 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Simpan Sumber Dana
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
