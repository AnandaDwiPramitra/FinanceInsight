import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { TransactionForm } from '../components/TransactionForm';

export const NewTransactionPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex items-center gap-3">
        <Link
          to="/transactions"
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-brand-100 bg-white text-slate-600 hover:bg-brand-100/60 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <h2 className="font-display text-xl font-bold text-ink">
            Tambah Transaksi Baru
          </h2>
          <p className="text-xs text-slate-500">
            Catat pemasukan atau pengeluaran baru ke buku kas pribadi
          </p>
        </div>
      </div>

      <div className="card-glass p-5 sm:p-6">
        <TransactionForm
          onSuccess={() => navigate('/transactions')}
          onCancel={() => navigate('/transactions')}
        />
      </div>
    </div>
  );
};
