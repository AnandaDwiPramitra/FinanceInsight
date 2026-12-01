import React, { useState, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { EmailChangeSuccessScreen } from './components/EmailChangeSuccessScreen';
import { AuthProvider, useAuth } from './context/AuthContext';
import { FinanceProvider } from './context/FinanceContext';
import { ToastProvider } from './context/ToastContext';
import { AccountsPage } from './pages/AccountsPage';
import { AnalysisPage } from './pages/AnalysisPage';
import { AdaptivePage } from './pages/AdaptivePage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { NewTransactionPage } from './pages/NewTransactionPage';
import { OptimizationPage } from './pages/OptimizationPage';
import { PredictionPage } from './pages/PredictionPage';
import { ProfilePage } from './pages/ProfilePage';
import { RegisterPage } from './pages/RegisterPage';
import { SavingsPage } from './pages/SavingsPage';
import { TransactionDetailPage } from './pages/TransactionDetailPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { AiAnalysisResult } from './types/finance';

const LoadingScreen: React.FC = () => (
  <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-[#09090B] text-zinc-600 dark:text-zinc-300 text-sm">
    Menyiapkan sesi...
  </div>
);

const ProtectedShell: React.FC<{
  children: (props: {
    openAiModal: () => void;
    latestAiAnalysis: AiAnalysisResult | null;
  }) => React.ReactNode;
}> = ({ children }) => {
  const { user, loading, isPasswordRecovery } = useAuth();
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [latestAiAnalysis, setLatestAiAnalysis] = useState<AiAnalysisResult | null>(null);

  const [forceReady, setForceReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setForceReady(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  if (loading && !forceReady) {
    return <LoadingScreen />;
  }

  if (isPasswordRecovery || !user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <Layout>
      {children({
        openAiModal: () => setAiModalOpen(true),
        latestAiAnalysis,
      })}
    </Layout>
  );
};

const PublicOnlyRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading, isPasswordRecovery } = useAuth();
  if (loading) return <LoadingScreen />;
  if (user && !isPasswordRecovery) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
};

// Tab konfirmasi ganti email: tampilkan layar sukses menutupi seluruh
// layar, apa pun rute yang sedang aktif. Tanpa ini, tab baru langsung
// jatuh ke dashboard tanpa penjelasan.
const EmailChangeGate: React.FC = () => {
  const { isEmailChangeSuccess } = useAuth();
  if (!isEmailChangeSuccess) return null;
  return <EmailChangeSuccessScreen />;
};

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <FinanceProvider>
          <HashRouter>
            <EmailChangeGate />
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicOnlyRoute>
                    <LoginPage />
                  </PublicOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <PublicOnlyRoute>
                    <RegisterPage />
                  </PublicOnlyRoute>
                }
              />

              <Route
                path="/dashboard"
                element={
                  <ProtectedShell>
                    {() => <DashboardPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/transactions"
                element={
                  <ProtectedShell>
                    {() => <TransactionsPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/transactions/new"
                element={
                  <ProtectedShell>
                    {() => <NewTransactionPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/transactions/:id"
                element={
                  <ProtectedShell>
                    {() => <TransactionDetailPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/accounts"
                element={
                  <ProtectedShell>
                    {() => <AccountsPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/savings"
                element={
                  <ProtectedShell>
                    {() => <SavingsPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/analysis"
                element={
                  <ProtectedShell>
                    {() => <AnalysisPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/optimization"
                element={
                  <ProtectedShell>
                    {() => <OptimizationPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/prediction"
                element={
                  <ProtectedShell>
                    {() => <PredictionPage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/adaptive"
                element={
                  <ProtectedShell>
                    {() => <AdaptivePage />}
                  </ProtectedShell>
                }
              />
              <Route
                path="/profile"
                element={
                  <ProtectedShell>
                    {() => <ProfilePage />}
                  </ProtectedShell>
                }
              />

              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </HashRouter>
        </FinanceProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
