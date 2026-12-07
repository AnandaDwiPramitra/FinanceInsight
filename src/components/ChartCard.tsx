import React from 'react';

interface ChartCardProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  isEmpty?: boolean;
  emptyMessage?: string;
  children: React.ReactNode;
}

export const ChartCard: React.FC<ChartCardProps> = ({
  title,
  subtitle,
  action,
  isEmpty = false,
  emptyMessage = 'Belum ada data transaksi untuk ditampilkan pada grafik ini.',
  children,
}) => {
  return (
    <section
      className="h-full card-glass p-5 flex flex-col gap-4 min-w-0"
    >      <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold text-slate-900 truncate">
            {title}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>

      {isEmpty ? (
        <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-brand-200 bg-mist/70 p-6 text-center">
          <p className="text-sm text-slate-500 max-w-xs">{emptyMessage}</p>
        </div>
      ) : (
        <div className="w-full min-w-0">{children}</div>
      )}
    </section>
  );
};
