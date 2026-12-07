import React from 'react';

interface KpiCardProps {
  title: string;
  value: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'neutral' | 'income' | 'expense' | 'accent' | 'warning';
  /** 'lg' = KPI utama (besar, menonjol); 'sm' = KPI pendukung (ringkas, kompak). */
  size?: 'lg' | 'sm';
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

const SIZE_CLASSES = {
  lg: {
    card: 'card-kpi card-lift p-5 sm:p-6 gap-4',
    tile: 'h-10 w-10 rounded-xl',
    icon: 'h-5 w-5',
    title: 'text-sm font-medium',
    value: 'text-2xl sm:text-[1.75rem]',
    subtitle: 'text-xs',
  },
  sm: {
    card: 'card-kpi p-3.5 sm:p-4 gap-2.5',
    tile: 'h-8 w-8 rounded-lg',
    icon: 'h-4 w-4',
    title: 'text-xs font-medium',
    value: 'text-base sm:text-lg',
    subtitle: 'text-[11px]',
  },
} as const;

export const KpiCard: React.FC<KpiCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'neutral',
  size = 'lg',
}) => {
  const s = SIZE_CLASSES[size];
  return (
    <div className={`${s.card} flex flex-col justify-between`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`${s.title} text-slate-500 truncate`}>{title}</span>
        <span
          className={`flex ${s.tile} shrink-0 items-center justify-center ${ICON_TILE_CLASSES[tone]}`}
        >
          <Icon className={s.icon} />
        </span>
      </div>
      <div className="min-w-0">
        <p
          className={`font-mono-num tabular-nums ${s.value} font-bold tracking-tight truncate ${VALUE_TONE_CLASSES[tone]}`}
        >
          {value}
        </p>
        {subtitle && <p className={`mt-1 ${s.subtitle} text-slate-500 truncate`}>{subtitle}</p>}
      </div>
    </div>
  );
};
