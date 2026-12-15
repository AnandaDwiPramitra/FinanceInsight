// Halaman Peringatan Dini & Rekomendasi Otomatis — fitur BI untuk UAS:
// sistem memberi peringatan dini dan rekomendasi pengelolaan keuangan
// secara otomatis, dihitung dari data pengguna sendiri (bukan template).
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useAuth } from '../context/AuthContext';
import { KpiCard } from '../components/KpiCard';
import { InfoHelp } from '../components/InfoHelp';
import { evaluateWarnings, type FinancialWarning, type WarningSeverity } from '../services/earlyWarning';
import {
  estimateEssentialMonthly,
  estimateMandatoryMonthly,
  planEmergencyFund,
  type EmergencyFundState,
} from '../services/financialPlanning';
import { loadBudgetPlan } from '../services/planningStorage';
import { fetchEmergencyFundFromSupabase } from '../services/supabaseService';

const SEVERITY_META: Record<
  WarningSeverity,
  { label: string; badge: string; icon: React.ComponentType<{ className?: string }> }
> = {
  kritis: {
    label: 'Kritis',
    badge: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
    icon: ShieldAlert,
  },
  waspada: {
    label: 'Waspada',
    badge: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
    icon: AlertTriangle,
  },
  info: {
    label: 'Info',
    badge: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400',
    icon: Info,
  },
};

export const WarningsPage: React.FC = () => {
  const finance = useFinance();
  const { user } = useAuth();
  const userId = user?.id || 'demo';
  const { transactions, budgets, goalsProgress, cashBalance, digitalBalance, seaBankBalance } = finance;

  // Dana darurat: sama seperti strip Dashboard — dari Supabase per pengguna,
  // cadangan lokal kalau tabel belum ada / tidak ada internet. Kewajiban
  // pakai nilai EFEKTIF (riwayat kalau yang tersimpan masih 0).
  const [emergencyFund, setEmergencyFund] = useState<EmergencyFundState | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchEmergencyFundFromSupabase(userId).then((ef) => {
      if (!cancelled) setEmergencyFund(ef);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  const emergencyPlan = useMemo(() => {
    if (!emergencyFund) return null;
    const stored = Math.max(0, emergencyFund.mandatoryMonthly);
    const essential = stored > 0 ? stored : estimateEssentialMonthly(transactions, 3, new Date());
    const effective = essential > 0 ? essential : estimateMandatoryMonthly(transactions, 3, new Date());
    return planEmergencyFund({ ...emergencyFund, mandatoryMonthly: effective });
  }, [emergencyFund, transactions]);

  const savedPlan = useMemo(() => loadBudgetPlan(userId), [userId]);

  const warnings = useMemo(() => {
    if (!emergencyPlan) return [] as FinancialWarning[];
    const spendableDigital = Math.max(0, digitalBalance - seaBankBalance);
    const liquid = Math.max(0, cashBalance) + spendableDigital;
    return evaluateWarnings({
      transactions,
      budgets,
      savingsGoals: goalsProgress,
      emergencyTarget: emergencyPlan.targetAmount,
      emergencyCurrent: emergencyPlan.currentAmount,
      essentialMonthly: emergencyPlan.mandatoryMonthly,
      liquidBalance: liquid,
      planTotal: savedPlan?.totalAllocated,
      planIncome: savedPlan?.incomeUsed,
    });
  }, [emergencyPlan, transactions, budgets, goalsProgress, cashBalance, digitalBalance, seaBankBalance, savedPlan]);

  const kritisCount = warnings.filter((w) => w.severity === 'kritis').length;
  const waspadaCount = warnings.filter((w) => w.severity === 'waspada').length;
  const infoCount = warnings.filter((w) => w.severity === 'info').length;

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]">
        <h2 className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-[#FAFAFA]">
          <Bell className="h-5 w-5" />
          Peringatan Dini
          <InfoHelp
            label="Tentang Peringatan Dini"
            title="Peringatan Dini"
            text="Dihitung otomatis dari transaksimu, anggaran, target tabungan, dan dana darurat. Peringatan hilang sendiri begitu masalahnya selesai — tidak perlu dihapus manual."
          />
        </h2>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Sistem memeriksa keuanganmu setiap kali halaman ini dibuka, lalu memberi tahu yang perlu diperhatikan
          beserta yang sebaiknya kamu lakukan.
        </p>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <KpiCard title="Kritis" value={String(kritisCount)} subtitle="Perlu segera ditangani" icon={ShieldAlert} tone="expense" />
          <KpiCard title="Waspada" value={String(waspadaCount)} subtitle="Perlu diperhatikan" icon={AlertTriangle} tone="warning" />
          <KpiCard title="Info" value={String(infoCount)} subtitle="Saran perbaikan" icon={Info} tone="accent" />
        </div>
      </section>

      {warnings.length === 0 ? (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-500/20 dark:bg-emerald-500/10">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="font-semibold text-emerald-800 dark:text-emerald-300">Tidak ada peringatan</h3>
              <p className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-400/90">
                Keuanganmu aman bulan ini. Peringatan muncul otomatis kalau ada anggaran yang habis, kas menipis,
                tabungan tertinggal, atau rencana yang melebihi pemasukan.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-3">
          {warnings.map((w) => {
            const meta = SEVERITY_META[w.severity];
            const Icon = meta.icon;
            return (
              <section
                key={w.id}
                className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-white/[0.08] dark:bg-[#18181B]"
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${meta.badge}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${meta.badge}`}>
                        {meta.label}
                      </span>
                      <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{w.category}</span>
                    </div>
                    <h3 className="mt-1 font-semibold text-zinc-900 dark:text-[#FAFAFA]">{w.title}</h3>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{w.message}</p>
                    <p className="mt-2 text-xs text-zinc-700 dark:text-zinc-300">
                      <span className="font-semibold">Saran: </span>
                      {w.action}
                    </p>
                  </div>
                  <Link
                    to={w.actionLink}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-zinc-900 px-3 py-2 text-xs font-semibold text-white dark:bg-[#FAFAFA] dark:text-zinc-900"
                  >
                    {w.actionLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <p className="text-center text-[11px] text-zinc-400 dark:text-zinc-500">
        Aturan yang dipakai: anggaran habis (100%) atau hampir habis (75%), belanja lebih cepat 10 poin dari waktu
        berjalan, kas cukup kurang dari 14 hari (kritis di bawah 7 hari), tabungan tertinggal 20 poin, dana darurat
        belum cukup 1 bulan, lonjakan belanja 1,5x rata-rata, rencana melebihi pemasukan, dan pemasukan turun 20%.
      </p>
    </div>
  );
};
