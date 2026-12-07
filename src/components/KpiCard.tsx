import React from 'react';

interface KpiCardProps {
  title: string;
  value: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'neutral' | 'income' | 'expense' | 'accent' | 'warning';
}

const VALUE_TONE_CLASSES: Record<NonNullable<KpiCardProps['tone']>, string> = {
  neutral: 'text-ink',
  income: 'text-emerald-600',
  expense: 'text-rose-600',
  accent: 'text-brand-600',
  warning: 'text-violet-600',
};

const ICON_TILE_CLASSES: Record<NonNullable<KpiCardProps['tone']>, string> = {
  neutral: 'bg-slate-100 text-slate-500',
  income: 'bg-emerald-50 text-emerald-600',
  expense: 'bg-rose-50 text-rose-600',
  accent: 'bg-brand-100/70 text-brand-600',
  warning: 'bg-violet-50 text-violet-600',
};

export const KpiCard: React.FC<KpiCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'neutral',
}) => {
  return (
    <div className="card-glass card-lift p-4 sm:p-5 flex flex-col justify-between gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs sm:text-sm font-medium text-slate-500 truncate">{title}</span>
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${ICON_TILE_CLASSES[tone]}`}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="min-w-0">
        <p
          className={`font-mono-num tabular-nums text-lg sm:text-xl font-bold tracking-tight truncate ${VALUE_TONE_CLASSES[tone]}`}
        >
          {value}
        </p>
        {subtitle && <p className="mt-1 text-xs text-slate-500 truncate">{subtitle}</p>}
      </div>
    </div>
  );
};
