import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  ChevronRight,
  CreditCard,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Menu,
  Banknote,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AiFinanceAssistant } from './AiFinanceAssistant';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  subtitle?: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Utama',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, subtitle: 'Ringkasan kondisi keuangan Anda' },
      { to: '/transactions', label: 'Transaksi', icon: ListOrdered, subtitle: 'Catat dan kelola pemasukan serta pengeluaran' },
      { to: '/accounts', label: 'Sumber Dana', icon: Wallet, subtitle: 'Kelola dompet, rekening, dan kas likuid Anda' },
      { to: '/savings', label: 'Tabungan', icon: Banknote, subtitle: 'Pantau target dan progres tabungan Anda' },
    ],
  },
  {
    label: 'Kecerdasan Finansial',
    items: [
      { to: '/analysis', label: 'Analisis', icon: BarChart3, subtitle: 'Ringkasan dan pola keuangan berdasarkan data Anda' },
      { to: '/prediction', label: 'Prediksi', icon: TrendingUp, subtitle: 'Perkiraan arus kas bulan ini dan bulan depan' },
      { to: '/optimization', label: 'Optimasi', icon: SlidersHorizontal, subtitle: 'Atur batas belanja agar target tabungan tercapai' },
      { to: '/adaptive', label: 'Adaptif', icon: Sparkles, subtitle: 'Kontrol pengeluaran harian Anda' },
    ],
  },
  {
    label: 'Pengaturan',
    items: [
      { to: '/profile', label: 'Profil', icon: User, subtitle: 'Kelola informasi dan keamanan akun Anda' },
    ],
  },
];

const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

const MOBILE_TABS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/transactions', label: 'Transaksi', icon: ListOrdered },
  { to: '/accounts', label: 'Akun', icon: Wallet },
  { to: '/analysis', label: 'Analisis', icon: BarChart3 },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const currentNav = NAV_ITEMS.find((item) => location.pathname.startsWith(item.to));
  const pageTitle = currentNav?.label || 'Finance Insight';
  const pageSubtitle = currentNav?.subtitle || 'Kelola keuangan Anda dengan lebih mudah';

  const handleConfirmLogout = () => {
    setShowLogoutConfirm(false);
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-mist text-slate-800 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:top-3 lg:bottom-3 lg:left-3 rounded-3xl border border-brand-100 bg-white/95 backdrop-blur-md shadow-[0_8px_32px_rgba(67,97,238,0.10)] z-30">
        <div className="flex h-16 items-center gap-3 px-6 border-b border-brand-100">
          <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-br from-ink to-brand-500 text-white shadow-[0_4px_12px_rgba(67,97,238,0.35)] shrink-0">
            <CreditCard className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <span className="block font-display text-base font-bold tracking-tight text-ink whitespace-nowrap truncate">
              Finance Insight
            </span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-4" aria-label="Navigasi Utama">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="px-3.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.label}
              </p>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3.5 py-2.5 text-sm transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-gradient-to-r from-brand-600 to-brand-500 text-white font-semibold rounded-xl shadow-[0_4px_16px_rgba(67,97,238,0.35)]'
                            : 'text-slate-600 font-medium hover:bg-brand-100/60 hover:text-brand-600 rounded-xl'
                        }`
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-brand-100 p-4 space-y-3">


          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink truncate">
                {user?.name || 'User'}
              </p>
              <p className="text-xs text-slate-500 truncate">
                {user?.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowLogoutConfirm(true)}
              aria-label="Logout"
              title="Keluar"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[17.5rem] flex flex-col min-w-0">
        {/* Top Bar (Desktop & Mobile) */}
        <header className="sticky top-0 z-20 border-b border-brand-100 bg-white/90 backdrop-blur-md px-4 lg:px-8 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu"
              className="lg:hidden flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-brand-100/60"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="page-title truncate">{pageTitle}</h1>
              <p className="hidden sm:block text-xs text-slate-500 truncate">
                {pageSubtitle}
              </p>
            </div>
          </div>

        </header>

        {/* Page Viewport */}
        <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7 pb-24 lg:pb-10 max-w-7xl w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navigasi Bawah Mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-16 border-t border-brand-100 bg-white/95 backdrop-blur-md grid grid-cols-5 items-center px-1"
      >
        {MOBILE_TABS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center h-full min-h-[44px] gap-1 text-[11px] font-medium transition-colors ${
                  isActive
                    ? 'text-brand-600 font-semibold'
                    : 'text-slate-500'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span className="truncate max-w-full px-1">{item.label}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center h-full min-h-[44px] gap-1 text-[11px] font-medium text-slate-500"
        >
          <Menu className="h-5 w-5" />
          <span>Menu</span>
        </button>
      </nav>

      {/* Mobile Slide-Out Menu Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white border-r border-brand-100 h-full">
            <div className="flex h-14 items-center justify-between px-5 border-b border-brand-100">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-ink to-brand-500 text-white shadow-[0_4px_12px_rgba(67,97,238,0.35)]">
                  <CreditCard className="h-4 w-4" />
                </div>
                <span className="font-display font-bold text-ink">
                  Finance Insight
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-brand-100/60"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {NAV_GROUPS.map((group) => (
                <div key={group.label}>
                  <p className="px-3.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {group.label}
                  </p>
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          onClick={() => setMobileMenuOpen(false)}
                          className={({ isActive }) =>
                            `flex items-center justify-between px-3.5 py-3 text-sm min-h-[44px] transition-colors ${
                              isActive
                                ? 'bg-gradient-to-r from-brand-600 to-brand-500 text-white font-semibold rounded-xl shadow-[0_4px_16px_rgba(67,97,238,0.35)]'
                                : 'text-slate-700 font-medium hover:bg-brand-100/60 hover:text-brand-600 rounded-xl'
                            }`
                          }
                        >
                          <span className="flex items-center gap-3">
                            <Icon className="h-4 w-4" />
                            <span>{item.label}</span>
                          </span>
                          <ChevronRight className="h-4 w-4 opacity-50" />
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-brand-100 p-4 space-y-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">
                  {user?.name}
                </p>
                <p className="text-xs text-slate-500 truncate">{user?.email}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShowLogoutConfirm(true);
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-600 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Logout */}
      {showLogoutConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        >
          <div
            className="fixed inset-0"
            onClick={() => setShowLogoutConfirm(false)}
          />
          <div className="relative z-10 w-full max-w-sm rounded-3xl border border-brand-100 bg-white p-6 shadow-2xl text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600">
              <LogOut className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-ink">
                Apakah Anda yakin ingin logout?
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Sesi akun Anda akan diakhiri dan dialihkan kembali ke halaman login.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 min-h-[42px] rounded-xl border border-brand-200 bg-white text-sm font-semibold text-slate-700 hover:bg-brand-100/50 transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmLogout}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors shadow-sm cursor-pointer"
              >
                Ya, Logout
              </button>
            </div>
          </div>
        </div>
      )}

      <AiFinanceAssistant />
    </div>
  );
};
