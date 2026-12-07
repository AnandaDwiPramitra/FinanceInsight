import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { exportTransactionsToCsv, exportTransactionsToExcel } from '../services/importService';
import { Transaction } from '../types/finance';

interface ExportDataButtonProps {
  transactions: Transaction[];
  filePrefix?: string;
  fullWidth?: boolean;
}

export const ExportDataButton: React.FC<ExportDataButtonProps> = ({
  transactions,
  filePrefix = 'finance-insight',
  fullWidth = false,
}) => {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleExportXlsx = () => {
    setOpen(false);
    exportTransactionsToExcel(transactions, `${filePrefix}.xlsx`);
    showToast({
      type: 'success',
      title: 'Export XLSX berhasil',
      description: `${transactions.length} transaksi diekspor ke format Excel (.xlsx).`,
    });
  };

  const handleExportCsv = () => {
    setOpen(false);
    exportTransactionsToCsv(transactions, `${filePrefix}.csv`);
    showToast({
      type: 'success',
      title: 'Export CSV berhasil',
      description: `${transactions.length} transaksi diekspor ke format CSV.`,
    });
  };

  return (
    <div ref={containerRef} className={`relative ${fullWidth ? 'block w-full' : 'inline-block'}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-brand-100 bg-white px-3.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-brand-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          fullWidth ? 'w-full' : ''
        }`}
      >
        <Download className="h-4 w-4 shrink-0 text-slate-500" />
        <span>Export Data</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 sm:left-auto sm:right-0 z-30 mt-2 w-48 rounded-xl border border-brand-100 bg-white p-1.5 shadow-xl"
        >
          <button
            type="button"
            role="menuitem"
            onClick={handleExportXlsx}
            className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs sm:text-sm font-medium text-slate-800 hover:bg-brand-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-slate-500" />
            <span>Export XLSX</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={handleExportCsv}
            className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs sm:text-sm font-medium text-slate-800 hover:bg-brand-50"
          >
            <FileText className="h-4 w-4 text-slate-500" />
            <span>Export CSV</span>
          </button>
        </div>
      )}
    </div>
  );
};
