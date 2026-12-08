import React, { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpDown,
  ChevronDown,
  Edit2,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { ExportDataButton } from '../components/ExportDataButton';
import { ImportModal } from '../components/ImportModal';
import { TransactionFormModal } from '../components/TransactionForm';
import { useFinance } from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { Transaction } from '../types/finance';
import { resolveTransactionPeriodKey } from '../utils/calculations';
import { displayAccountName, formatDateShort, formatMoney } from '../utils/formatMoney';
import { getJenisBadgeClass } from '../utils/semanticColors';

const PAGE_SIZE = 10;

export const TransactionsPage: React.FC = () => {
  const {
    transactions,
    transactionsWithBalance,
    availablePeriods,
    categories,
    accounts,
    deleteTransaction,
  } = useFinance();
  const { showToast, confirmAction } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [jenisFilter, setJenisFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [sortMode, setSortMode] = useState<'date_desc' | 'date_asc' | 'created_desc'>('date_desc');
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const state = location.state as { highlightId?: number } | null;
  const [highlightId, setHighlightId] = useState<number | null>(state?.highlightId || null);

  React.useEffect(() => {
    if (state?.highlightId) {
      setHighlightId(state.highlightId);
      const timer = window.setTimeout(() => setHighlightId(null), 3500);
      return () => window.clearTimeout(timer);
    }
  }, [state]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // Progressive cascading derivation:
  // 1. Period options: unique YYYY-MM periods present in transactions.
  const periodOptions = useMemo(() => {
    const set = new Set<string>();
    transactionsWithBalance.forEach((t) => {
      const pk = resolveTransactionPeriodKey(t);
      if (pk && pk !== 'all') set.add(pk);
    });
    // sort descending or ascending
    return Array.from(set).sort().reverse();
  }, [transactionsWithBalance]);

  // Transactions matching period
  const txsForCategory = useMemo(() => {
    if (monthFilter === 'all') return [];
    return transactionsWithBalance.filter((t) => resolveTransactionPeriodKey(t) === monthFilter);
  }, [transactionsWithBalance, monthFilter]);

  // 2. Category options: unique categories present in transactions matching selectedPeriod.
  const categoryOptions = useMemo(() => {
    if (monthFilter === 'all') return [];
    const set = new Set<string>();
    txsForCategory.forEach((t) => {
      if (t.kategori && t.kategori.trim()) set.add(t.kategori.trim());
    });
    return Array.from(set).sort();
  }, [txsForCategory, monthFilter]);

  // Transactions matching period + category
  const txsForJenis = useMemo(() => {
    if (monthFilter === 'all' || categoryFilter === 'all') return [];
    return txsForCategory.filter(
      (t) => t.kategori.toLowerCase().trim() === categoryFilter.toLowerCase().trim()
    );
  }, [txsForCategory, monthFilter, categoryFilter]);

  // 3. Jenis options: unique transaction types (Jenis / jenisPengeluaran) present in transactions matching period + category.
  const jenisOptions = useMemo(() => {
    if (monthFilter === 'all' || categoryFilter === 'all') return [];
    const set = new Set<string>();
    txsForJenis.forEach((t) => {
      const j = t.jenisPengeluaran;
      if (j && String(j).trim()) set.add(String(j).trim());
    });
    return Array.from(set).sort();
  }, [txsForJenis, monthFilter, categoryFilter]);

  // Transactions matching period + category + jenis
  const txsForMethod = useMemo(() => {
    if (monthFilter === 'all' || categoryFilter === 'all' || jenisFilter === 'all') return [];
    return txsForJenis.filter(
      (t) => String(t.jenisPengeluaran || '').toLowerCase().trim() === jenisFilter.toLowerCase().trim()
    );
  }, [txsForJenis, monthFilter, categoryFilter, jenisFilter]);

  // 4. Metode options: unique payment methods present in matching transactions.
  const methodOptions = useMemo(() => {
    if (monthFilter === 'all' || categoryFilter === 'all' || jenisFilter === 'all') return [];
    const set = new Set<string>();
    txsForMethod.forEach((t) => {
      if (t.metode && t.metode.trim()) set.add(t.metode.trim());
    });
    return Array.from(set).sort();
  }, [txsForMethod, monthFilter, categoryFilter, jenisFilter]);

  // Transactions matching period + category + jenis + metode
  const txsForAccount = useMemo(() => {
    if (
      monthFilter === 'all' ||
      categoryFilter === 'all' ||
      jenisFilter === 'all' ||
      methodFilter === 'all'
    )
      return [];
    return txsForMethod.filter(
      (t) => t.metode.toLowerCase().trim() === methodFilter.toLowerCase().trim()
    );
  }, [txsForMethod, monthFilter, categoryFilter, jenisFilter, methodFilter]);

  // 5. Sumber Dana options: unique funding accounts present in matching transactions.
  const accountOptions = useMemo(() => {
    if (
      monthFilter === 'all' ||
      categoryFilter === 'all' ||
      jenisFilter === 'all' ||
      methodFilter === 'all'
    )
      return [];
    const set = new Set<string>();
    txsForAccount.forEach((t) => {
      if (t.akun && t.akun.trim()) set.add(t.akun.trim());
    });
    return Array.from(set).sort();
  }, [txsForAccount, monthFilter, categoryFilter, jenisFilter, methodFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = transactionsWithBalance.filter((t) => {
      if (monthFilter !== 'all' && resolveTransactionPeriodKey(t) !== monthFilter) return false;
      if (
        categoryFilter !== 'all' &&
        t.kategori.toLowerCase().trim() !== categoryFilter.toLowerCase().trim()
      ) {
        return false;
      }
      if (
        jenisFilter !== 'all' &&
        String(t.jenisPengeluaran || '').toLowerCase().trim() !== jenisFilter.toLowerCase().trim()
      ) {
        return false;
      }
      if (
        methodFilter !== 'all' &&
        t.metode.toLowerCase().trim() !== methodFilter.toLowerCase().trim()
      ) {
        return false;
      }
      if (
        accountFilter !== 'all' &&
        t.akun.toLowerCase().trim() !== accountFilter.toLowerCase().trim()
      ) {
        return false;
      }
      if (q) {
        const hay = `${t.keterangan} ${t.kategori} ${t.metode} ${displayAccountName(t.metode)} ${t.akun} ${displayAccountName(t.akun)} ${t.tanggal}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list].sort((a, b) => {
      if (sortMode === 'date_desc') {
        return b.tanggal.localeCompare(a.tanggal) || (b.id - a.id);
      }
      if (sortMode === 'date_asc') {
        return a.tanggal.localeCompare(b.tanggal) || (a.id - b.id);
      }
      return b.id - a.id;
    });
    return sorted;
  }, [
    transactionsWithBalance,
    search,
    monthFilter,
    categoryFilter,
    jenisFilter,
    methodFilter,
    accountFilter,
    sortMode,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleDelete = async (tx: Transaction) => {
    const ok = await confirmAction({
      title: 'Hapus transaksi?',
      message: `Transaksi "${tx.keterangan}" pada ${formatDateShort(tx.tanggal)} akan dihapus permanen dan saldo akan dihitung ulang.`,
      confirmLabel: 'Hapus',
      destructive: true,
    });
    if (ok) {
      deleteTransaction(tx.id);
      showToast({ type: 'success', title: 'Transaksi berhasil dihapus' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
            Semua Transaksi
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Kelola, cari, filter, import, dan export seluruh catatan pemasukan & pengeluaran
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingTx(null);
              setModalOpen(true);
            }}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah Transaksi</span>
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2 text-sm font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap"
          >
            <Upload className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
            <span>Import Data</span>
          </button>
          <ExportDataButton
            transactions={filtered}
            filePrefix="finance-insight-transaksi"
          />
        </div>
      </div>

      {/* Filter & Search Bar - Only rendered when transactions exist */}
      {transactions.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-4 space-y-3 overflow-visible">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full overflow-visible">
            <div className="relative flex-1 w-full">
              <Search className="h-4 w-4 text-zinc-500 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari keterangan, kategori, metode, akun..."
                className="w-full min-h-[42px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#09090B] pl-10 pr-3.5 py-2 text-sm text-zinc-900 dark:text-[#FAFAFA] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-500 dark:focus:border-white/40 focus:outline-none"
              />
            </div>

            <div className="relative shrink-0 overflow-visible">
              <button
                type="button"
                onClick={() => setSortDropdownOpen((prev) => !prev)}
                className="min-h-[42px] w-full sm:w-auto inline-flex items-center justify-between gap-2 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#18181B] px-3.5 py-2 text-sm font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <ArrowUpDown className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                  <span>
                    Urut: {
                      sortMode === 'date_desc'
                        ? 'Tanggal: Terbaru'
                        : sortMode === 'date_asc'
                          ? 'Tanggal: Terlama'
                          : 'Baru Ditambahkan'
                    }
                  </span>
                </div>
                <ChevronDown className={`h-4 w-4 text-zinc-400 transition-transform ${sortDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              {sortDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setSortDropdownOpen(false)}
                  />
                  <div className="absolute right-0 top-full mt-2 z-30 min-w-[200px] rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#18181B] shadow-lg py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSortMode('date_desc');
                        setSortDropdownOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between hover:bg-zinc-100 dark:hover:bg-white/[0.06] cursor-pointer ${
                        sortMode === 'date_desc' ? 'font-semibold text-zinc-900 dark:text-[#FAFAFA] bg-zinc-50 dark:bg-white/[0.04]' : 'text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <span>Tanggal: Terbaru</span>
                      {sortMode === 'date_desc' && <span className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-[#FAFAFA]" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSortMode('date_asc');
                        setSortDropdownOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between hover:bg-zinc-100 dark:hover:bg-white/[0.06] cursor-pointer ${
                        sortMode === 'date_asc' ? 'font-semibold text-zinc-900 dark:text-[#FAFAFA] bg-zinc-50 dark:bg-white/[0.04]' : 'text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <span>Tanggal: Terlama</span>
                      {sortMode === 'date_asc' && <span className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-[#FAFAFA]" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSortMode('created_desc');
                        setSortDropdownOpen(false);
                        setCurrentPage(1);
                      }}
                      className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between hover:bg-zinc-100 dark:hover:bg-white/[0.06] cursor-pointer ${
                        sortMode === 'created_desc' ? 'font-semibold text-zinc-900 dark:text-[#FAFAFA] bg-zinc-50 dark:bg-white/[0.04]' : 'text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <span>Baru Ditambahkan</span>
                      {sortMode === 'created_desc' && <span className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-[#FAFAFA]" />}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <select
              aria-label="Filter bulan"
              value={monthFilter}
              onChange={(e) => {
                setMonthFilter(e.target.value);
                setCategoryFilter('all');
                setJenisFilter('all');
                setMethodFilter('all');
                setAccountFilter('all');
                setCurrentPage(1);
              }}
              className="min-h-[40px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA]"
            >
              <option value="all" className="bg-white dark:bg-[#121215]">Semua Periode</option>
              {periodOptions.map((pk) => {
                const [y, m] = pk.split('-');
                const mNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
                const mIdx = parseInt(m, 10) - 1;
                const label = mNames[mIdx] ? `${mNames[mIdx]} ${y}` : pk;
                return (
                  <option key={pk} value={pk} className="bg-white dark:bg-[#121215]">
                    {label}
                  </option>
                );
              })}
            </select>

            {monthFilter !== 'all' && (
              <select
                aria-label="Filter kategori"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setJenisFilter('all');
                  setMethodFilter('all');
                  setAccountFilter('all');
                  setCurrentPage(1);
                }}
                className="min-h-[40px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA]"
              >
                <option value="all" className="bg-white dark:bg-[#121215]">Semua Kategori</option>
                {categoryOptions.map((c) => (
                  <option key={c} value={c} className="bg-white dark:bg-[#121215]">
                    {c}
                  </option>
                ))}
              </select>
            )}

            {monthFilter !== 'all' && categoryFilter !== 'all' && (
              <select
                aria-label="Filter jenis pengeluaran"
                value={jenisFilter}
                onChange={(e) => {
                  setJenisFilter(e.target.value);
                  setMethodFilter('all');
                  setAccountFilter('all');
                  setCurrentPage(1);
                }}
                className="min-h-[40px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA]"
              >
                <option value="all" className="bg-white dark:bg-[#121215]">Semua Jenis</option>
                {jenisOptions.map((j) => (
                  <option key={j} value={j} className="bg-white dark:bg-[#121215]">
                    {j}
                  </option>
                ))}
              </select>
            )}

            {monthFilter !== 'all' && categoryFilter !== 'all' && jenisFilter !== 'all' && (
              <select
                aria-label="Filter metode"
                value={methodFilter}
                onChange={(e) => {
                  setMethodFilter(e.target.value);
                  setAccountFilter('all');
                  setCurrentPage(1);
                }}
                className="min-h-[40px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA]"
              >
                <option value="all" className="bg-white dark:bg-[#121215]">Semua Metode</option>
                {methodOptions.map((m) => (
                  <option key={m} value={m} className="bg-white dark:bg-[#121215]">
                    {m}
                  </option>
                ))}
              </select>
            )}

            {monthFilter !== 'all' && categoryFilter !== 'all' && jenisFilter !== 'all' && methodFilter !== 'all' && (
              <select
                aria-label="Filter akun"
                value={accountFilter}
                onChange={(e) => {
                  setAccountFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="min-h-[40px] rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#09090B] px-3 text-xs sm:text-sm text-zinc-900 dark:text-[#FAFAFA] col-span-2 sm:col-span-1"
              >
                <option value="all" className="bg-white dark:bg-[#121215]">Semua Sumber Dana</option>
                {accountOptions.map((accName) => (
                  <option key={accName} value={accName} className="bg-white dark:bg-[#121215]">
                    {displayAccountName(accName)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      {/* Table Container with horizontal scroll on mobile */}
      <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] overflow-hidden">
        {paginated.length === 0 ? (
          <div className="p-10 text-center">
            {transactions.length === 0 ? (
              <>
                <p className="text-sm font-semibold text-zinc-800 dark:text-[#FAFAFA]">
                  Belum ada catatan transaksi
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Klik &apos;+ Tambah Transaksi&apos; atau &apos;Import Data&apos; untuk mulai mencatat keuanganmu.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-zinc-800 dark:text-[#FAFAFA]">
                  Tidak ada transaksi yang sesuai filter.
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Ubah kata kunci pencarian atau filter yang dipilih.
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm border-collapse min-w-[820px]">
              <thead className="bg-zinc-50 dark:bg-[#09090B] text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Tanggal</th>
                  <th className="py-3 px-4 font-semibold">Keterangan</th>
                  <th className="py-3 px-4 font-semibold">Kategori</th>
                  <th className="py-3 px-4 font-semibold">Jenis</th>
                  <th className="py-3 px-4 font-semibold">Metode</th>
                  <th className="py-3 px-4 font-semibold">Sumber Dana</th>
                  <th className="py-3 px-4 font-semibold text-right">Pemasukan</th>
                  <th className="py-3 px-4 font-semibold text-right">Pengeluaran</th>
                  <th className="py-3 px-4 font-semibold text-right">Saldo</th>
                  <th className="py-3 px-4 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                {paginated.map((tx) => (
                  <tr
                    key={tx.id}
                    className={`transition-colors duration-500 ${
                      highlightId === tx.id
                        ? 'bg-emerald-500/15 dark:bg-emerald-500/20'
                        : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-3 px-4 font-mono-num tabular-nums whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                      {formatDateShort(tx.tanggal)}
                    </td>
                    <td className="py-3 px-4 font-medium text-zinc-900 dark:text-[#FAFAFA]">
                      <button
                        type="button"
                        onClick={() => navigate(`/transactions/${tx.id}`)}
                        className="text-left hover:underline"
                      >
                        {tx.keterangan}
                      </button>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                      {tx.kategori}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${getJenisBadgeClass(
                          tx.jenisPengeluaran
                        )}`}
                      >
                        {tx.jenisPengeluaran}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                      {displayAccountName(tx.metode)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-zinc-700 dark:text-zinc-300">
                      {displayAccountName(tx.akun)}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono-num tabular-nums text-right whitespace-nowrap font-semibold ${
                        tx.masuk > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-zinc-400 dark:text-zinc-500 font-normal'
                      }`}
                    >
                      {tx.masuk > 0 ? formatMoney(tx.masuk) : '-'}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono-num tabular-nums text-right whitespace-nowrap font-semibold ${
                        tx.keluar > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-zinc-400 dark:text-zinc-500 font-normal'
                      }`}
                    >
                      {tx.keluar > 0 ? formatMoney(tx.keluar) : '-'}
                    </td>
                    <td className="py-3 px-4 font-mono-num tabular-nums text-right whitespace-nowrap font-semibold text-sky-600 dark:text-sky-400">
                      {formatMoney(tx.runningBalance)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => navigate(`/transactions/${tx.id}`)}
                          aria-label="Lihat detail"
                          title="Detail"
                          className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA]"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTx(tx);
                            setModalOpen(true);
                          }}
                          aria-label="Edit transaksi"
                          title="Edit"
                          className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-white/[0.06] dark:hover:text-[#FAFAFA]"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(tx)}
                          aria-label="Hapus transaksi"
                          title="Hapus"
                          className="p-2 rounded-lg text-zinc-500 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {filtered.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-zinc-200 dark:border-white/[0.08] text-xs sm:text-sm">
            <span className="text-zinc-500 dark:text-zinc-400">
              Halaman <span className="font-mono-num tabular-nums">{safePage}</span> dari{' '}
              <span className="font-mono-num tabular-nums">{totalPages}</span> · Total{' '}
              <span className="font-mono-num tabular-nums">{filtered.length}</span> transaksi
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="min-h-[36px] rounded-lg border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3 py-1 font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[36px] rounded-lg border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3 py-1 font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-white/[0.08] disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>

      <TransactionFormModal
        isOpen={modalOpen}
        initialData={editingTx}
        onClose={() => {
          setModalOpen(false);
          setEditingTx(null);
        }}
      />
      <ImportModal isOpen={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
};
