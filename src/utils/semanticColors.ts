export function getJenisBadgeClass(jenis?: string): string {
  const key = String(jenis || '').trim().toLowerCase();
  if (key === 'pemasukan') {
    return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700';
  }
  if (key === 'kebutuhan') {
    return 'border-teal-500/25 bg-teal-500/10 text-teal-700';
  }
  if (key === 'keinginan') {
    return 'border-amber-500/25 bg-amber-500/10 text-amber-700';
  }
  if (key === 'tabungan') {
    return 'border-violet-500/25 bg-violet-500/10 text-violet-700';
  }
  if (key === 'transfer') {
    return 'border-brand-500/25 bg-brand-500/10 text-brand-700';
  }
  if (key === 'perlu ditinjau') {
    return 'border-rose-500/25 bg-rose-500/10 text-rose-700';
  }
  return 'border-brand-100 bg-brand-50 text-slate-700';
}

export function getHealthScoreTextClass(score: number): string {
  if (score >= 75) return 'text-emerald-600';
  if (score >= 55) return 'text-brand-600';
  if (score >= 40) return 'text-amber-600';
  return 'text-rose-600';
}

export function getHealthScoreBarClass(score: number): string {
  if (score >= 75) return 'bg-emerald-500';
  if (score >= 55) return 'bg-brand-500';
  if (score >= 40) return 'bg-amber-500';
  return 'bg-rose-500';
}
