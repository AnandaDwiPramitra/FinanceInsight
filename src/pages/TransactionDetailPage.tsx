import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Edit2, Image as ImageIcon, Loader2, Maximize2, ShoppingBag, Trash2, X } from 'lucide-react';
import { TransactionFormModal } from '../components/TransactionForm';
import { useFinance } from '../context/FinanceContext';
import { useToast } from '../context/ToastContext';
import { displayAccountName, formatDateShort, formatMoney } from '../utils/formatMoney';
import { getJenisBadgeClass } from '../utils/semanticColors';

export const TransactionDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { transactionsWithBalance, deleteTransaction, isDataLoading } = useFinance();
  const { showToast, confirmAction } = useToast();
  const [editOpen, setEditOpen] = useState(false);
  const [receiptZoomOpen, setReceiptZoomOpen] = useState(false);

  const txId = Number(id);
  const tx = transactionsWithBalance.find((item) => item.id === txId);

  // Data masih dimuat (mis. setelah pindah aplikasi dan sesi disegarkan):
  // jangan langsung vonis "tidak ditemukan" — tampilkan layar muat dulu.
  if (!tx && isDataLoading) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-8 text-center space-y-4">
        <Loader2 className="h-6 w-6 animate-spin text-zinc-400 mx-auto" />
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Memuat transaksi...
        </p>
      </div>
    );
  }

  if (!tx) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-8 text-center space-y-4">
        <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-[#FAFAFA]">
          Transaksi tidak ditemukan
        </h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Data transaksi mungkin sudah dihapus atau bukan milik akun ini.
        </p>
        <Link
          to="/transactions"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-4 py-2 text-sm font-semibold transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Kembali ke Daftar Transaksi</span>
        </Link>
      </div>
    );
  }

  const handleDelete = async () => {
    const ok = await confirmAction({
      title: 'Hapus transaksi?',
      message: `Hapus transaksi "${tx.keterangan}"? Saldo kronologis akan dihitung ulang.`,
      confirmLabel: 'Hapus',
      destructive: true,
    });
    if (ok) {
      deleteTransaction(tx.id);
      showToast({ type: 'success', title: 'Transaksi berhasil dihapus' });
      navigate('/transactions');
    }
  };

  const isIncome = tx.masuk > 0;

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/transactions"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-[#18181B] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="font-display text-xl font-bold text-zinc-900 dark:text-[#FAFAFA]">
              Detail Transaksi
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              ID #{tx.id} · {formatDateShort(tx.tanggal)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 dark:border-white/[0.12] bg-white dark:bg-[#18181B] px-3.5 py-2 text-sm font-medium text-zinc-800 dark:text-[#FAFAFA] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <Edit2 className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2 text-sm font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-500/20 transition-colors"
          >
            <Trash2 className="h-4 w-4" />
            <span>Hapus</span>
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-6">
        <div className="pb-5 border-b border-zinc-200 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                isIncome
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-400'
                  : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-400'
              }`}
            >
              {tx.tipe}
            </span>
            <h3 className="font-display text-xl font-bold text-zinc-900 dark:text-[#FAFAFA] mt-1.5">
              {tx.keterangan}
            </h3>
          </div>
          <div className="sm:text-right">
            <p
              className={`font-mono-num tabular-nums text-2xl font-bold ${
                isIncome
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {isIncome ? `+${formatMoney(tx.masuk)}` : `-${formatMoney(tx.keluar)}`}
            </p>
            <p className="font-mono-num tabular-nums text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Saldo setelah transaksi:{' '}
              <span className="font-semibold text-sky-600 dark:text-sky-400">
                {formatMoney(tx.runningBalance)}
              </span>
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">Tanggal</dt>
            <dd className="font-medium text-zinc-900 dark:text-[#FAFAFA] mt-0.5">
              {formatDateShort(tx.tanggal)} ({tx.tanggal})
            </dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">Kategori</dt>
            <dd className="font-medium text-zinc-900 dark:text-[#FAFAFA] mt-0.5">{tx.kategori}</dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">Jenis Pengeluaran</dt>
            <dd className="mt-1">
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${getJenisBadgeClass(
                  tx.jenisPengeluaran
                )}`}
              >
                {tx.jenisPengeluaran}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">Metode Pembayaran</dt>
            <dd className="font-medium text-zinc-900 dark:text-[#FAFAFA] mt-0.5">{displayAccountName(tx.metode)}</dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">Sumber Dana</dt>
            <dd className="font-medium text-zinc-900 dark:text-[#FAFAFA] mt-0.5">{displayAccountName(tx.akun)}</dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-500 dark:text-zinc-400">Rincian Nominal</dt>
            <dd className="font-mono-num tabular-nums font-medium text-zinc-900 dark:text-[#FAFAFA] mt-0.5">
              {tx.masuk > 0 && tx.keluar > 0 ? (
                <>Masuk {formatMoney(tx.masuk)} · Keluar {formatMoney(tx.keluar)}</>
              ) : tx.masuk > 0 ? (
                <>Masuk {formatMoney(tx.masuk)}</>
              ) : (
                <>Keluar {formatMoney(tx.keluar)}</>
              )}
            </dd>
          </div>
          {tx.transferId && (
            <div>
              <dt className="text-xs text-zinc-500 dark:text-zinc-400">ID Transfer</dt>
              <dd className="font-mono-num tabular-nums font-medium text-zinc-900 dark:text-[#FAFAFA] mt-0.5">
                {tx.transferId}
              </dd>
            </div>
          )}
        </dl>
      </div>

      {tx.receiptItems && tx.receiptItems.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                Rincian Belanjaan
              </h3>
            </div>
            <span className="font-mono-num tabular-nums rounded-md bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
              {tx.receiptItems.length} item
            </span>
          </div>

          <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06] rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/60 dark:bg-[#09090B]">
            {tx.receiptItems.map((item, idx) => (
              <li
                key={`${item}-${idx}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm text-zinc-800 dark:text-zinc-200 font-mono-num tabular-nums"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-zinc-200/80 dark:bg-white/[0.08] text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                    {idx + 1}
                  </span>
                  <span className="break-words">{item}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tx.receiptImage && (
        <div className="rounded-2xl border border-zinc-200 dark:border-white/[0.08] bg-white dark:bg-[#121215] p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-[#FAFAFA]">
                Foto Bon / Struk
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setReceiptZoomOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] px-2.5 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Perbesar</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setReceiptZoomOpen(true)}
            aria-label="Perbesar foto bon atau struk"
            className="group relative block w-full overflow-hidden rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#09090B] cursor-zoom-in focus:outline-none"
          >
            <img
              src={tx.receiptImage}
              alt={`Foto struk untuk ${tx.keterangan}`}
              className="mx-auto max-h-80 w-auto object-contain transition-transform duration-200 group-hover:scale-[1.01]"
            />
          </button>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Klik foto untuk memperbesar tampilan struk.
          </p>
        </div>
      )}

      {receiptZoomOpen && tx.receiptImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto bon atau struk"
          onClick={() => setReceiptZoomOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-xs p-4"
        >
          <button
            type="button"
            onClick={() => setReceiptZoomOpen(false)}
            aria-label="Tutup pratinjau foto struk"
            className="fixed top-4 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={tx.receiptImage}
            alt={`Foto struk untuk ${tx.keterangan}`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-[95vw] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}

      <TransactionFormModal
        isOpen={editOpen}
        initialData={tx}
        onClose={() => setEditOpen(false)}
      />
    </div>
  );
};
