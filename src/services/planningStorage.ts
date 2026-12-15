// Penyimpanan lokal perencanaan keuangan (localStorage per pengguna).
// Ini lapisan CADANGAN lokal: fungsi sync di supabaseService.ts selalu
// menulis ke sini dulu, lalu ke Supabase. Kalau tabel Supabase belum ada
// atau tidak ada internet, data tetap aman di perangkat dan tersinkron
// begitu tabelnya tersedia. Pola kunci mengikuti penyimpanan lokal yang
// sudah ada (fi_*_by_user: satu kunci berisi peta userId -> data).
import type {
  BudgetRecommendation,
  EmergencyFundState,
  IncomeSource,
  PlanningCategory,
} from './financialPlanning';

const INCOME_KEY = 'fi_income_sources_by_user';
const EMERGENCY_KEY = 'fi_emergency_fund_by_user';
const PLAN_KEY = 'fi_budget_plan_by_user';
const BREAKDOWN_DAYS_KEY = 'fi_breakdown_days_by_user';
const SAVINGS_TARGET_KEY = 'fi_savings_target_by_user';

function readMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, T>;
    }
    return {};
  } catch {
    return {};
  }
}

function writeMap<T>(key: string, map: Record<string, T>): void {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // Abaikan (mis. mode privat / penyimpanan penuh).
  }
}

export function loadIncomeSources(userId: string): IncomeSource[] {
  const list = readMap<IncomeSource[]>(INCOME_KEY)[userId];
  return Array.isArray(list) ? list : [];
}

export function saveIncomeSources(userId: string, sources: IncomeSource[]): void {
  const map = readMap<IncomeSource[]>(INCOME_KEY);
  map[userId] = sources;
  writeMap(INCOME_KEY, map);
}

export function loadEmergencyFund(userId: string): EmergencyFundState | null {
  const state = readMap<EmergencyFundState>(EMERGENCY_KEY)[userId];
  if (!state || typeof state !== 'object') return null;
  return {
    targetMonths: typeof state.targetMonths === 'number' ? state.targetMonths : 6,
    mandatoryMonthly: typeof state.mandatoryMonthly === 'number' ? state.mandatoryMonthly : 0,
    currentAmount: typeof state.currentAmount === 'number' ? state.currentAmount : 0,
    monthlyContribution:
      typeof state.monthlyContribution === 'number' ? state.monthlyContribution : 0,
    history: Array.isArray(state.history) ? state.history : [],
    updatedAt: typeof state.updatedAt === 'string' ? state.updatedAt : new Date().toISOString(),
  };
}

export function saveEmergencyFund(userId: string, state: EmergencyFundState): void {
  const map = readMap<EmergencyFundState>(EMERGENCY_KEY);
  map[userId] = state;
  writeMap(EMERGENCY_KEY, map);
}

export interface SavedBudgetPlan {
  categories: PlanningCategory[];
  totalAllocated: number;
  incomeUsed: number;
  remaining: number;
  updatedAt: string;
}

export function loadBudgetPlan(userId: string): SavedBudgetPlan | null {
  const plan = readMap<SavedBudgetPlan>(PLAN_KEY)[userId];
  if (!plan || !Array.isArray(plan.categories)) return null;
  return plan;
}

export function saveBudgetPlan(userId: string, rec: BudgetRecommendation): void {
  const map = readMap<SavedBudgetPlan>(PLAN_KEY);
  map[userId] = {
    categories: rec.categories,
    totalAllocated: rec.totalAllocated,
    incomeUsed: rec.incomeUsed,
    remaining: rec.remaining,
    updatedAt: new Date().toISOString(),
  };
  writeMap(PLAN_KEY, map);
}

export function clearBudgetPlan(userId: string): void {
  const map = readMap<SavedBudgetPlan>(PLAN_KEY);
  delete map[userId];
  writeMap(PLAN_KEY, map);
}

// Koreksi jumlah hari belanja/bulan per kategori rincian (label -> hari),
// untuk belanja yang lupa dicatat. Hanya disimpan di perangkat ini.
// Nilai yang tidak valid (bukan angka, <= 0, > 31) dibuang saat dibaca.
export function loadBreakdownDayOverrides(userId: string): Record<string, number> {
  const raw = readMap<Record<string, number>>(BREAKDOWN_DAYS_KEY)[userId];
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [label, days] of Object.entries(raw)) {
    if (typeof days === 'number' && Number.isFinite(days) && days > 0 && days <= 31) {
      out[label] = days;
    }
  }
  return out;
}

export function saveBreakdownDayOverrides(userId: string, overrides: Record<string, number>): void {
  const map = readMap<Record<string, number>>(BREAKDOWN_DAYS_KEY);
  map[userId] = overrides;
  writeMap(BREAKDOWN_DAYS_KEY, map);
}

// Target tabungan bulanan pilihan pengguna (Rp/bulan). Hanya disimpan di
// perangkat ini. Kalau belum pernah diatur, kembalikan null supaya
// deteksi dari riwayat setoran yang dipakai.
export function loadSavingsTarget(userId: string): number | null {
  const raw = readMap<number>(SAVINGS_TARGET_KEY)[userId];
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return Math.floor(raw);
}

export function saveSavingsTarget(userId: string, amount: number | null): void {
  const map = readMap<number>(SAVINGS_TARGET_KEY);
  if (amount === null) {
    delete map[userId];
  } else {
    map[userId] = Math.floor(amount);
  }
  writeMap(SAVINGS_TARGET_KEY, map);
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
