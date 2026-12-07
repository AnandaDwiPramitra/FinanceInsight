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

  // Kartu akun digital-wallet: aksen per jenis + bar proporsi terhadap total saldo.
  const renderAccountCard = (acc: (typeof accountsWithBalance)[number]) => {
    const Icon =
      acc.type === 'Cash' ? Wallet : acc.type === 'Bank' ? CreditCard : Smartphone;
    const isCash =
      acc.type === 'Cash' || acc.name.trim().toLowerCase() === 'cash';
    const isSavingsAcc =
      acc.type === 'Bank' || acc.name.toLowerCase().includes('tabungan');
    const sharePct =
      totalAccountBalance > 0
        ? Math.round((acc.currentBalance / totalAccountBalance) * 100)
        : 0;

    return (
      <div
        key={acc.id}
        className="min-w-0 card card-lift p-5 flex flex-col justify-between gap-4"
      >
        <div
          className={`h-1.5 w-full rounded-full ${
            isSavingsAcc
              ? 'bg-gradient-to-r from-grape via-brand-500 to-glow'
              : 'bg-gradient-to-r from-brand-600 via-brand-500 to-glow'
          }`}
        />
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                isSavingsAcc
                  ? 'bg-grape/10 text-grape'
                  : 'bg-brand-50 text-brand-600'
              }`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="card-title truncate">
                {displayAccountName(acc.name)}
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {acc.type} · <span className="font-mono-num tabular-nums">{acc.transactionCount}</span> transaksi
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => openEditModal(acc)}
              aria-label={`Edit sumber dana ${acc.name}`}
              className="p-2 rounded-lg text-slate-500 hover:bg-brand-100/60 hover:text-ink cursor-pointer"
            >
              <Edit2 className="h-4 w-4" />
            </button>
            {!isCash && (
              <button
                type="button"
                onClick={() => handleDelete(acc)}
                aria-label={`Hapus sumber dana ${acc.name}`}
                className="p-2 rounded-lg text-slate-500 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div>
          <p className="text-xs text-slate-500">Saldo Saat Ini</p>
          <p
            className={`font-mono-num tabular-nums text-xl font-bold mt-0.5 ${
              acc.type === 'Bank' || acc.name.toLowerCase().includes('tabungan')
                ? 'text-amber-600'
                : 'text-brand-600'
            }`}
          >
            {formatMoney(acc.currentBalance)}
          </p>
          <p className="mt-1 font-mono-num tabular-nums text-xs text-slate-500">
            Awal {formatMoney(acc.initialBalance)} ·{' '}
            <span className="text-emerald-600">
              Masuk {formatMoney(acc.totalIn)}
            </span>{' '}
            ·{' '}
            <span className="text-rose-600">
              Keluar {formatMoney(acc.totalOut)}
            </span>
          </p>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Proporsi dari total saldo</span>
            <span className="font-mono-num tabular-nums font-semibold text-slate-700">{sharePct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-brand-100/70 overflow-hidden">
            <div
              className={`h-full rounded-full ${
                isSavingsAcc
                  ? 'bg-gradient-to-r from-grape via-brand-500 to-glow'
                  : 'bg-gradient-to-r from-brand-600 via-brand-500 to-glow'
              }`}
              style={{ width: `${sharePct}%` }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            navigate('/transactions', { state: { selectedAccount: acc.name } })
          }
          className="w-full min-h-[38px] rounded-xl border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-brand-100/60 transition-colors cursor-pointer"
        >
          Lihat Transaksi Sumber Dana
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto w-full">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="page-title">
            Manajemen Sumber Dana Keuangan
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-slate-500">
            Saldo kumulatif carry-over ({getMonthLabel(selectedPeriod)}): Saldo Awal + Pemasukan Sumber Dana - Pengeluaran Sumber Dana
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-white px-3 min-h-[42px]">
            <Filter className="h-4 w-4 text-slate-500 shrink-0" />
            <select
              aria-label="Filter Periode Sumber Dana"
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
              className="bg-transparent text-sm font-medium text-ink focus:outline-none py-1.5"
            >
              {availablePeriods.map((p) => (
                <option key={p.value} value={p.value} className="bg-white">
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah Sumber Dana</span>
          </button>
        </div>
      </div>

      {/* Ringkasan: Kas Likuid vs Tabungan */}
      <section aria-label="Ringkasan sumber dana" className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="card-title">Kas Likuid</h3>
            <span className="inline-flex items-center rounded-md border border-brand-100 bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
              Tunai + Digital
            </span>
          </div>
          <p className="mt-2 font-display tabular-nums text-2xl font-bold text-brand-600">
            {formatMoney(liquidBalance)}
          </p>
          <div className="mt-3 space-y-2.5">
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Uang Tunai</span>
                <span className="font-mono-num tabular-nums font-semibold text-ink">{formatMoney(cashBalance)}</span>
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-brand-100/70 overflow-hidden">
                <div
                  className="h-full rounded-full bg-brand-500"
                  style={{ width: `${liquidBalance > 0 ? Math.round((cashBalance / liquidBalance) * 100) : 0}%` }}
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Saldo Digital</span>
                <span className="font-mono-num tabular-nums font-semibold text-ink">{formatMoney(digitalBalance)}</span>
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-brand-100/70 overflow-hidden">
                <div
                  className="h-full rounded-full bg-glow"
                  style={{ width: `${liquidBalance > 0 ? Math.round((digitalBalance / liquidBalance) * 100) : 0}%` }}
                />
              </div>
            </div>
          </div>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="card-title">Total Tabungan</h3>
            <span className="inline-flex items-center rounded-md border border-grape/20 bg-grape/10 px-2 py-0.5 text-[11px] font-medium text-grape">
              Rekening Bank
            </span>
          </div>
          <p className="mt-2 font-display tabular-nums text-2xl font-bold text-amber-600">
            {formatMoney(bankBalance)}
          </p>
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">Proporsi dari total saldo</span>
              <span className="font-mono-num tabular-nums font-semibold text-ink">
                {totalAccountBalance > 0 ? Math.round((bankBalance / totalAccountBalance) * 100) : 0}%
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full rounded-full bg-brand-100/70 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-grape via-brand-500 to-glow"
                style={{ width: `${totalAccountBalance > 0 ? Math.round((bankBalance / totalAccountBalance) * 100) : 0}%` }}
              />
            </div>
          </div>
        </div>
        <div className="card-insight p-5">
          <h3 className="card-title">Total Semua Sumber Dana</h3>
          <p className="mt-2 font-display tabular-nums text-2xl font-bold text-emerald-600">
            {formatMoney(totalAccountBalance)}
          </p>
          <p className="mt-3 text-xs text-slate-500">
            Kas likuid {formatMoney(liquidBalance)} + tabungan {formatMoney(bankBalance)}
          </p>
        </div>
      </section>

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
            <div className="rounded-2xl border border-dashed border-brand-200 bg-white p-8 text-center">
              <p className="text-sm font-semibold text-slate-800">
                Belum ada sumber dana terdaftar.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Import Data Excel/CSV atau tambahkan sumber dana baru untuk memantau saldo tunai, dompet digital, dan rekening bank Anda.
              </p>
            </div>
          );
        }

        const liquidAccounts = visibleAccounts.filter(
          (acc) => !(acc.type === 'Bank' || acc.name.toLowerCase().includes('tabungan'))
        );
        const savingsAccounts = visibleAccounts.filter(
          (acc) => acc.type === 'Bank' || acc.name.toLowerCase().includes('tabungan')
        );

        return (
          <div className="space-y-8">
            {liquidAccounts.length > 0 && (
              <section aria-label="Kas likuid">
                <h3 className="section-title mb-3">Kas Likuid</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {liquidAccounts.map((acc) => renderAccountCard(acc))}
                </div>
              </section>
            )}
            {savingsAccounts.length > 0 && (
              <section aria-label="Tabungan">
                <h3 className="section-title mb-3">Tabungan</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {savingsAccounts.map((acc) => renderAccountCard(acc))}
                </div>
              </section>
            )}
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
          <div className="w-full max-w-md card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="card-title">
                {editing ? 'Edit Sumber Dana' : 'Tambah Sumber Dana Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-brand-100/60"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4 text-xs sm:text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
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
                  className="w-full rounded-xl border border-brand-200 bg-white px-3.5 py-2.5 text-ink focus:outline-none focus:ring-2 focus:ring-brand-500/30 disabled:opacity-60"
                >
                  <option value="Bank">Bank / Tabungan (Bank)</option>
                  <option value="E-Wallet">E-Wallet / Digital</option>
                  {(!hasCashAccount || isEditingCash) && (
                    <option value="Cash">Tunai (Cash)</option>
                  )}
                </select>
                {isEditingCash && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Akun Cash permanen — hanya saldo awal dan catatan yang dapat diubah.
                  </p>
                )}
              </div>

              {type !== 'Cash' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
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
                    className="w-full rounded-xl border border-brand-200 bg-white px-3.5 py-2.5 text-ink focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Maksimal 25 karakter ({name.length}/25)
                  </p>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Saldo Awal (Rp)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  required
                  value={initialBalanceStr}
                  onChange={(e) => setInitialBalanceStr(formatThousands(e.target.value))}
                  className="font-mono-num tabular-nums w-full rounded-xl border border-brand-200 bg-white px-3.5 py-2.5 text-ink focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Catatan / Keterangan (Opsional)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Catatan tambahan..."
                  className="w-full rounded-xl border border-brand-200 bg-white px-3.5 py-2.5 text-ink focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-brand-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[38px] rounded-xl border border-brand-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-brand-100/60 transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] px-5 py-2 text-xs font-semibold transition-colors cursor-pointer"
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
