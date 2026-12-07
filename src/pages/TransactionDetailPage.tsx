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
      <div className="max-w-xl mx-auto card-glass p-8 text-center space-y-4">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400 mx-auto" />
        <p className="text-sm text-slate-500">
          Memuat transaksi...
        </p>
      </div>
    );
  }

  if (!tx) {
    return (
      <div className="max-w-xl mx-auto card-glass p-8 text-center space-y-4">
        <h2 className="font-display text-lg font-bold text-ink">
          Transaksi tidak ditemukan
        </h2>
        <p className="text-sm text-slate-500">
          Data transaksi mungkin sudah dihapus atau bukan milik akun ini.
        </p>
        <Link
          to="/transactions"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 text-white hover:opacity-90 shadow-[0_4px_16px_rgba(67,97,238,0.35)] px-4 py-2 text-sm font-semibold transition-colors"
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
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-brand-100 bg-white text-slate-600 hover:bg-brand-100/60 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h2 className="font-display text-xl font-bold text-ink">
              Detail Transaksi
            </h2>
            <p className="text-xs text-slate-500">
              ID #{tx.id} · {formatDateShort(tx.tanggal)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-brand-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-brand-100/60 transition-colors"
          >
            <Edit2 className="h-4 w-4 text-slate-500" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-medium text-rose-700 hover:bg-rose-100 transition-colors"
          >
            <Trash2 className="h-4 w-4" />
            <span>Hapus</span>
          </button>
        </div>
      </div>

      <div className="card-glass p-6 space-y-6">
        <div className="pb-5 border-b border-brand-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                isIncome
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700   '
                  : 'border-rose-200 bg-rose-50 text-rose-700   '
              }`}
            >
              {tx.tipe}
            </span>
            <h3 className="font-display text-xl font-bold text-ink mt-1.5">
              {tx.keterangan}
            </h3>
          </div>
          <div className="sm:text-right">
            <p
              className={`font-mono-num tabular-nums text-2xl font-bold ${
                isIncome
                  ? 'text-emerald-600 '
                  : 'text-rose-600 '
              }`}
            >
              {isIncome ? `+${formatMoney(tx.masuk)}` : `-${formatMoney(tx.keluar)}`}
            </p>
            <p className="font-mono-num tabular-nums text-xs text-slate-500 mt-0.5">
              Saldo setelah transaksi:{' '}
              <span className="font-semibold text-brand-600">
                {formatMoney(tx.runningBalance)}
              </span>
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Tanggal</dt>
            <dd className="font-medium text-ink mt-0.5">
              {formatDateShort(tx.tanggal)} ({tx.tanggal})
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Kategori</dt>
            <dd className="font-medium text-ink mt-0.5">{tx.kategori}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Jenis Pengeluaran</dt>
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
            <dt className="text-xs text-slate-500">Metode Pembayaran</dt>
            <dd className="font-medium text-ink mt-0.5">{displayAccountName(tx.metode)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Sumber Dana</dt>
            <dd className="font-medium text-ink mt-0.5">{displayAccountName(tx.akun)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Rincian Nominal</dt>
            <dd className="font-mono-num tabular-nums font-medium text-ink mt-0.5">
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
              <dt className="text-xs text-slate-500">ID Transfer</dt>
              <dd className="font-mono-num tabular-nums font-medium text-ink mt-0.5">
                {tx.transferId}
              </dd>
            </div>
          )}
        </dl>
      </div>

      {tx.receiptItems && tx.receiptItems.length > 0 && (
        <div className="card-glass p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-slate-500" />
              <h3 className="font-display text-sm font-semibold text-ink">
                Rincian Belanjaan
              </h3>
            </div>
            <span className="font-mono-num tabular-nums rounded-md bg-brand-100/60 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              {tx.receiptItems.length} item
            </span>
          </div>

          <ul className="divide-y divide-brand-100 rounded-xl border border-brand-100/80 bg-brand-50/60">
            {tx.receiptItems.map((item, idx) => (
              <li
                key={`${item}-${idx}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm text-slate-800 font-mono-num tabular-nums"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand-100/80 text-[11px] font-semibold text-slate-700">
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
        <div className="card-glass p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-slate-500" />
              <h3 className="font-display text-sm font-semibold text-ink">
                Foto Bon / Struk
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setReceiptZoomOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-brand-100/60 transition-colors cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Perbesar</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setReceiptZoomOpen(true)}
            aria-label="Perbesar foto bon atau struk"
            className="group relative block w-full overflow-hidden rounded-xl border border-brand-100 bg-brand-50 cursor-zoom-in focus:outline-none"
          >
            <img
              src={tx.receiptImage}
              alt={`Foto struk untuk ${tx.keterangan}`}
              className="mx-auto max-h-80 w-auto object-contain transition-transform duration-200 group-hover:scale-[1.01]"
            />
          </button>
          <p className="text-[11px] text-slate-500">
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
