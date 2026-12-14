import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  connectionStatusText,
  getConnectionQuality,
  measureLatencyMs,
  type ConnectionQuality,
} from '../services/connectionService';
import {
  buildFinancialContextSnapshot,
  ChatUiMessage,
  FinanceAssistantHandle,
  GeminiContent,
  saveScannedReceiptTransaction,
  sanitizeAssistantPlainText,
  ScannedReceiptData,
  scanReceiptImage,
  sendFinanceAssistantMessage,
} from '../services/aiChatService';
import { displayAccountName, formatMoney } from '../utils/formatMoney';

// localAiService diimpor DINAMIS (di handler unduh & di aiChatService),
// supaya library Transformers.js/ONNX yang besar tidak ikut ke bundle
// utama dan tidak memperlambat muat awal aplikasi. Status awal dihitung
// ringan di sini (cek WASM + penanda model pernah diunduh di
// localStorage). WebGPU bukan syarat — tanpa WebGPU, Local AI tetap
// jalan lewat CPU (lebih lambat).
export type AiMode = 'auto' | 'online' | 'offline';

const AI_MODE_KEY = 'fi_ai_mode';
const LOCAL_AI_MODEL_FLAG_KEY = 'fi_local_ai_model';
export const LOCAL_AI_MODEL_LABEL = 'Qwen2.5-0.5B';

function readAiMode(): AiMode {
  try {
    const raw = localStorage.getItem(AI_MODE_KEY);
    if (raw === 'online' || raw === 'offline' || raw === 'auto') return raw;
  } catch {
    // Abaikan.
  }
  return 'auto';
}

function readLocalAiStatus(): 'unsupported' | 'idle' | 'ready' {
  if (typeof window === 'undefined') return 'idle';
  // WebGPU BUKAN syarat — Local AI jalan lewat CPU (WASM) kalau WebGPU
  // tidak ada. Hanya browser yang sangat lama tanpa WASM yang tidak
  // didukung.
  if (typeof WebAssembly === 'undefined') {
    return 'unsupported';
  }
  try {
    if (localStorage.getItem(LOCAL_AI_MODEL_FLAG_KEY)) return 'ready';
  } catch {
    // Abaikan.
  }
  return 'idle';
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

const QUICK_SUGGESTIONS = [
  {
    label: 'Ubah batas target tabungan jadi tanpa batas',
    prompt: 'Ubah batas waktu semua target tabungan menjadi tanpa batas waktu.',
    prefillOnly: false,
  },
  {
    label: 'Catat transaksi baru',
    prompt: 'Catat pengeluaran ',
    prefillOnly: true,
  },
  {
    label: 'Analisis pengeluaran & tabunganku',
    prompt: 'Tolong analisis kondisi pengeluaran, saldo akun, dan progres tabunganku saat ini.',
    prefillOnly: false,
  },
] as const;

const WELCOME_MESSAGE: ChatUiMessage = {
  id: 'welcome',
  role: 'assistant',
  text: 'Halo! Aku siap bantu cek pengeluaran, pantau target tabungan, scan foto struk, dengar perintah suara, sampai kelola transaksi & akunmu.',
  createdAt: new Date().toISOString(),
};

interface ReceiptDraftCardProps {
  draft: ScannedReceiptData;
  saved?: boolean;
  accountOptions: string[];
  onSave: (edited: ScannedReceiptData) => void;
}

const ReceiptDraftCard: React.FC<ReceiptDraftCardProps> = ({
  draft,
  saved,
  accountOptions,
  onSave,
}) => {
  const [edited, setEdited] = useState<ScannedReceiptData>(draft);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    setEdited(draft);
  }, [draft]);

  const handleConfirmSave = () => {
    if (!edited.description.trim()) {
      setLocalError('Keterangan wajib diisi.');
      return;
    }
    if (!Number.isFinite(edited.amount) || edited.amount <= 0) {
      setLocalError('Nominal harus lebih dari 0.');
      return;
    }
    setLocalError('');
    onSave(edited);
  };

  const mergedAccounts = Array.from(
    new Set([
      ...(edited.account ? [edited.account] : []),
      ...accountOptions,
      'Cash',
    ])
  );

  return (
    <div className="mt-2.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] p-3 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">
          Hasil Scan Struk / Bukti
        </span>
        <span className="rounded-md bg-zinc-100 dark:bg-white/[0.08] px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
          {edited.source === 'gemini'
            ? 'AI Vision'
            : edited.source === 'ocr'
              ? 'OCR Browser'
              : 'Pratinjau'}
        </span>
      </div>

      {saved ? (
        <div className="space-y-1 text-zinc-700 dark:text-zinc-300 font-mono-num tabular-nums">
          <p className="font-medium text-zinc-900 dark:text-[#FAFAFA]">{edited.description}</p>
          <p>
            {edited.type} · {formatMoney(edited.amount)} · {displayAccountName(edited.account)} · {edited.date}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="sm:col-span-2">
              <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                Keterangan
              </label>
              <input
                type="text"
                value={edited.description}
                onChange={(e) =>
                  setEdited((prev) => ({ ...prev, description: e.target.value }))
                }
                className="w-full h-8 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#09090B] px-2.5 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                Nominal (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={edited.amount || ''}
                placeholder="0"
                onChange={(e) =>
                  setEdited((prev) => ({
                    ...prev,
                    amount: Math.max(0, Math.round(Number(e.target.value) || 0)),
                  }))
                }
                className="font-mono-num tabular-nums w-full h-8 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#09090B] px-2.5 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                Jenis
              </label>
              <select
                value={edited.type}
                onChange={(e) => {
                  const nextType = e.target.value as ScannedReceiptData['type'];
                  setEdited((prev) => ({
                    ...prev,
                    type: nextType,
                    category:
                      nextType === 'Tabungan'
                        ? 'Tabungan'
                        : nextType === 'Transfer'
                          ? 'Transfer'
                          : nextType === 'Pemasukan'
                            ? prev.category === 'Tabungan' || prev.category === 'Transfer'
                              ? 'Gaji / Uang Saku'
                              : prev.category
                            : prev.category === 'Tabungan' || prev.category === 'Transfer'
                              ? 'Lainnya'
                              : prev.category,
                  }));
                }}
                className="w-full h-8 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#09090B] px-2 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
              >
                <option value="Kebutuhan">Kebutuhan</option>
                <option value="Keinginan">Keinginan</option>
                <option value="Pemasukan">Pemasukan</option>
                <option value="Tabungan">Tabungan</option>
                <option value="Transfer">Transfer</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                Akun
              </label>
              <select
                value={edited.account}
                onChange={(e) =>
                  setEdited((prev) => ({
                    ...prev,
                    account: e.target.value,
                    method: e.target.value.toLowerCase() === 'cash' ? 'Tunai' : prev.method,
                  }))
                }
                className="w-full h-8 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#09090B] px-2 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
              >
                {mergedAccounts.map((accName) => (
                  <option key={accName} value={accName}>
                    {displayAccountName(accName)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] text-zinc-500 dark:text-zinc-400 mb-0.5">
                Tanggal
              </label>
              <input
                type="date"
                value={edited.date}
                onChange={(e) =>
                  setEdited((prev) => ({ ...prev, date: e.target.value }))
                }
                className="w-full h-8 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-[#09090B] px-2 text-xs text-zinc-900 dark:text-[#FAFAFA] focus:outline-none"
              />
            </div>
          </div>

          {edited.items && edited.items.length > 0 && (
            <div className="rounded-lg border border-zinc-200/70 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#09090B] px-2.5 py-2 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Rincian Item ({edited.items.length})
              </p>
              <ul className="space-y-0.5 text-[11px] text-zinc-700 dark:text-zinc-300 font-mono-num tabular-nums">
                {edited.items.slice(0, 6).map((item, idx) => (
                  <li key={`${item}-${idx}`} className="truncate">
                    • {item}
                  </li>
                ))}
                {edited.items.length > 6 && (
                  <li className="text-[10px] text-zinc-500 dark:text-zinc-400">
                    +{edited.items.length - 6} item lainnya
                  </li>
                )}
              </ul>
            </div>
          )}

          {localError && (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
              {localError}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
              Kategori: {edited.category}
            </span>
            <button
              type="button"
              onClick={handleConfirmSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-[#09090B] dark:hover:bg-zinc-200 px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Simpan Transaksi</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export const AiFinanceAssistant: React.FC = () => {
  const finance = useFinance();
  const [isOpen, setIsOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [isScanningImage, setIsScanningImage] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [messages, setMessages] = useState<ChatUiMessage[]>([WELCOME_MESSAGE]);
  const [geminiHistory, setGeminiHistory] = useState<GeminiContent[]>([]);
  // Hybrid AI: mode 'auto' (default) = online -> Cloud AI, offline ->
  // Local AI; 'online' = paksa Cloud AI; 'offline' = paksa Local AI.
  const [aiMode, setAiMode] = useState<AiMode>(() => readAiMode());
  const [localAiStatus, setLocalAiStatus] = useState<
    'unsupported' | 'idle' | 'downloading' | 'ready' | 'error'
  >(() => readLocalAiStatus());
  const [localAiProgress, setLocalAiProgress] = useState(0);
  const [localAiProgressText, setLocalAiProgressText] = useState('');
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>(
    () => getConnectionQuality()
  );
  const [showAiSettings, setShowAiSettings] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceTranscriptRef = useRef<string>('');
  const autoSubmittedVoiceRef = useRef<boolean>(false);
  const lastWarmupAtRef = useRef<number>(0);

  const financeHandle: FinanceAssistantHandle = useMemo(
    () => ({
      transactions: finance.transactions,
      accounts: finance.accounts,
      accountsWithBalance: finance.accountsWithBalance,
      goalsProgress: finance.goalsProgress,
      savingsGoals: finance.savingsGoals,
      savingsGoalAccounts: finance.savingsGoalAccounts,
      budgets: finance.budgets,
      autoBalanceEnabled: finance.autoBalanceEnabled,
      expenseCategories: finance.expenseCategories,
      incomeCategories: finance.incomeCategories,
      categoryExpenseData: finance.categoryExpenseData,
      kpi: finance.kpi,
      selectedPeriod: finance.selectedPeriod,
      availablePeriods: finance.availablePeriods,
      addTransaction: finance.addTransaction,
      updateTransaction: finance.updateTransaction,
      deleteTransaction: finance.deleteTransaction,
      addAccount: finance.addAccount,
      updateAccount: finance.updateAccount,
      deleteAccount: finance.deleteAccount,
      addSavingsGoal: finance.addSavingsGoal,
      updateSavingsGoal: finance.updateSavingsGoal,
      deleteSavingsGoal: finance.deleteSavingsGoal,
      setBudgetLimit: finance.setBudgetLimit,
      deleteBudgetLimit: finance.deleteBudgetLimit,
      linkGoalDeposit: finance.linkGoalDeposit,
      linkTransactionToGoal: finance.linkTransactionToGoal,
      addTransferPair: finance.addTransferPair,
    }),
    [finance]
  );

  useEffect(() => {
    if (isOpen) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, isSending, isScanningImage]);

  // Lacak status koneksi (untuk routing Hybrid AI) dan status Local AI.
  // Kualitas koneksi diukur dari navigator.onLine + Network Information
  // API + latensi ping ringan — bukan navigator.onLine saja.
  useEffect(() => {
    const refreshQuality = () => {
      setIsOnline(navigator.onLine);
      setLocalAiStatus(readLocalAiStatus());
      setConnectionQuality(getConnectionQuality());
    };
    const updateOnline = () => {
      refreshQuality();
      // Saat kembali online, ukur latensi supaya status "lambat/cepat"
      // berdasarkan kondisi nyata, bukan asumsi.
      if (navigator.onLine) {
        void measureLatencyMs().then(() => {
          setConnectionQuality(getConnectionQuality());
        });
      }
    };
    refreshQuality();
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  const handleAiModeChange = (mode: AiMode) => {
    setAiMode(mode);
    try {
      localStorage.setItem(AI_MODE_KEY, mode);
    } catch {
      // Abaikan.
    }
  };

  // Unduh + muat model Local AI (sekali saja; tersimpan di cache browser).
  // Library Transformers.js dimuat dinamis di sini supaya tidak membebani bundle utama.
  const handleDownloadLocalAi = async () => {
    if (localAiStatus === 'downloading' || localAiStatus === 'ready') return;
    if (readLocalAiStatus() === 'unsupported') {
      setLocalAiStatus('unsupported');
      return;
    }
    setLocalAiStatus('downloading');
    setLocalAiProgress(0);
    setLocalAiProgressText('Memulai unduhan model...');
    try {
      const { initLocalAi } = await import('../services/localAiService');
      await initLocalAi((p) => {
        setLocalAiProgress(p.progress);
        setLocalAiProgressText(p.text);
      });
      setLocalAiStatus('ready');
      setLocalAiProgress(1);
      setLocalAiProgressText('Local AI siap dipakai.');
    } catch {
      setLocalAiStatus('error');
      setLocalAiProgressText('Gagal memuat Local AI. Coba lagi saat online.');
    }
  };

  // Batalkan unduhan model Local AI (best-effort: hasil dibuang).
  const handleCancelLocalAiDownload = () => {
    void import('../services/localAiService').then(({ cancelLocalAiDownload }) => {
      cancelLocalAiDownload();
      setLocalAiStatus('idle');
      setLocalAiProgress(0);
      setLocalAiProgressText('Unduhan dibatalkan.');
    });
  };

  // Hapus model Local AI dari cache browser (membebaskan ~500 MB).
  const handleDeleteLocalAiModel = async () => {
    setLocalAiStatus('downloading');
    setLocalAiProgressText('Menghapus model...');
    try {
      const { deleteLocalAiModel } = await import('../services/localAiService');
      await deleteLocalAiModel();
      setLocalAiStatus('idle');
      setLocalAiProgress(0);
      setLocalAiProgressText('');
    } catch {
      setLocalAiStatus('error');
      setLocalAiProgressText('Gagal menghapus model. Coba lagi.');
    }
  };

  useEffect(() => {
    // Warm-up: jangan lakukan saat offline atau koneksi lambat (hemat
    // bandwidth — ping ini hanya berguna kalau koneksi cukup bagus).
    if (getConnectionQuality() === 'offline' || getConnectionQuality() === 'slow') {
      return;
    }
    const now = Date.now();
    if (now - lastWarmupAtRef.current > 30_000) {
      lastWarmupAtRef.current = now;
      void fetch('/api/chat', { method: 'OPTIONS' }).catch(() => {
        // ignore warm-up ping failure
      });
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      const now = Date.now();
      if (now - lastWarmupAtRef.current > 30_000) {
        lastWarmupAtRef.current = now;
        // Warm-up hanya kalau koneksi cukup bagus (hemat bandwidth).
        if (getConnectionQuality() !== 'offline' && getConnectionQuality() !== 'slow') {
          void fetch('/api/chat', { method: 'OPTIONS' }).catch(() => {
            // ignore warm-up ping failure
          });
        }
      }
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, isMaximized]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore cleanup error
      }
    };
  }, []);

  const stopVoiceIfActive = () => {
    if (recognitionRef.current && isRecording) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
  };

  const handleMinimize = () => {
    stopVoiceIfActive();
    setIsOpen(false);
  };

  const handleResetConversation = () => {
    if (isSending || isScanningImage) return;
    stopVoiceIfActive();
    setMessages([
      {
        ...WELCOME_MESSAGE,
        id: `welcome-${Date.now()}`,
        createdAt: new Date().toISOString(),
      },
    ]);
    setGeminiHistory([]);
    setInput('');
  };

  const submitMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isSending || isScanningImage) return;

    const userMsg: ChatUiMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setStreamingReply('');
    setIsSending(true);

    try {
      const result = await sendFinanceAssistantMessage({
        userMessage: trimmed,
        history: geminiHistory,
        finance: financeHandle,
        aiMode,
        onStreamText: (partialText) => {
          setStreamingReply(partialText);
        },
      });

      setGeminiHistory(result.updatedHistory);
      const assistantMsg: ChatUiMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: result.reply,
        createdAt: new Date().toISOString(),
        actions: result.actions,
        mode: result.mode,
      };
      setStreamingReply('');
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setStreamingReply('');
      const rawDetail =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Koneksi ke server AI gagal atau tidak merespons.';
      // Jangan tampilkan JSON/HTTP mentah ke pengguna.
      const detail = /\[HTTP\s+\d+\]|\{"error"|\{\s*"error"/.test(rawDetail)
        ? 'Layanan AI sedang bermasalah, coba lagi sebentar lagi.'
        : rawDetail;
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          mode: 'error',
          text: `Gagal memproses permintaan AI: ${detail}`,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setStreamingReply('');
      setIsSending(false);
    }
  };

  const handleReceiptSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isSending || isScanningImage) return;

    const caption = input.trim();
    setInput('');
    setIsScanningImage(true);

    const previewBlobUrl = URL.createObjectURL(file);
    const userMsgId = `u-img-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: userMsgId,
        role: 'user',
        text: caption || 'Scan struk / bukti transaksi',
        imageUrl: previewBlobUrl,
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      const { receipt, dataUrl } = await scanReceiptImage({
        file,
        caption: caption || undefined,
        financialContext: buildFinancialContextSnapshot(financeHandle),
      });

      URL.revokeObjectURL(previewBlobUrl);
      setMessages((prev) =>
        prev.map((m) => (m.id === userMsgId ? { ...m, imageUrl: dataUrl } : m))
      );

      const shouldAutoSave = /\bcatat\b/i.test(caption) && receipt.amount > 0;
      if (shouldAutoSave) {
        const saved = saveScannedReceiptTransaction(receipt, financeHandle, dataUrl);
        if (saved.ok) {
          setMessages((prev) => [
            ...prev,
            {
              id: `a-img-${Date.now()}`,
              role: 'assistant',
              text: `Struk terbaca & langsung dicatat: "${receipt.description}" sebesar ${formatMoney(receipt.amount)} (${receipt.type}) via ${receipt.account}.`,
              actions: saved.badge ? [saved.badge] : [],
              receiptImageUrl: dataUrl,
              receiptDraft: receipt,
              receiptSaved: true,
              mode: receipt.source,
              createdAt: new Date().toISOString(),
            },
          ]);
          return;
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-img-${Date.now()}`,
          role: 'assistant',
          text:
            receipt.source === 'gemini' || (receipt.source === 'ocr' && receipt.amount > 0)
              ? `Aku nemuin transaksi "${receipt.description}" sebesar ${formatMoney(receipt.amount)}. Cek detail di bawah lalu klik Simpan Transaksi ya.`
              : receipt.notes ||
                'Pratinjau struk sudah siap. Cek atau lengkapi nominal di bawah lalu klik Simpan Transaksi ya.',
          receiptImageUrl: dataUrl,
          receiptDraft: receipt,
          receiptSaved: false,
          mode: receipt.source,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch {
      URL.revokeObjectURL(previewBlobUrl);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-img-err-${Date.now()}`,
          role: 'assistant',
          text: 'Maaf, gambar struk gagal dibaca. Pastikan format JPG/PNG/WEBP dan coba lagi.',
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setIsScanningImage(false);
    }
  };

  const handleSaveReceiptFromCard = (messageId: string, edited: ScannedReceiptData) => {
    const targetMsg = messages.find((m) => m.id === messageId);
    const saved = saveScannedReceiptTransaction(
      edited,
      financeHandle,
      targetMsg?.receiptImageUrl
    );
    if (!saved.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-save-err-${Date.now()}`,
          role: 'assistant',
          text: saved.error || 'Gagal menyimpan transaksi dari struk.',
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              receiptDraft: edited,
              receiptSaved: true,
              actions: saved.badge ? [...(m.actions || []), saved.badge] : m.actions,
            }
          : m
      )
    );
  };

  const handleToggleVoiceInput = () => {
    if (isSending || isScanningImage) return;

    if (isRecording && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        setIsRecording(false);
      }
      return;
    }

    const SpeechRecognitionClass =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-voice-unavail-${Date.now()}`,
          role: 'assistant',
          text: 'Browser kamu belum mendukung input suara (Web Speech API). Ketik pesan langsung atau pakai Chrome/Edge terbaru ya.',
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }

    const recognition = new SpeechRecognitionClass();
    recognition.lang = 'id-ID';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    voiceTranscriptRef.current = '';
    autoSubmittedVoiceRef.current = false;

    recognition.onstart = () => {
      setIsRecording(true);
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let combined = '';
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        combined += res[0]?.transcript || '';
        if (res.isFinal) hasFinal = true;
      }
      const clean = combined.trim();
      voiceTranscriptRef.current = clean;
      setInput(clean);

      if (hasFinal && clean && !autoSubmittedVoiceRef.current) {
        autoSubmittedVoiceRef.current = true;
        try {
          recognition.stop();
        } catch {
          // ignore
        }
        setIsRecording(false);
        void submitMessage(clean);
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      setIsRecording(false);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-voice-perm-${Date.now()}`,
            role: 'assistant',
            text: 'Izin mikrofon belum diaktifkan. Izinkan akses mikrofon di browser untuk menggunakan Voice Note.',
            createdAt: new Date().toISOString(),
          },
        ]);
      } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-voice-err-${Date.now()}`,
            role: 'assistant',
            text: 'Rekaman suara terhenti. Coba rekam ulang atau ketik pesanmu aja ya.',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    };

    recognition.onend = () => {
      setIsRecording(false);
      recognitionRef.current = null;
      const pending = voiceTranscriptRef.current.trim();
      if (pending && !autoSubmittedVoiceRef.current) {
        autoSubmittedVoiceRef.current = true;
        void submitMessage(pending);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setIsRecording(false);
      recognitionRef.current = null;
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitMessage(input);
  };

  const handleSuggestionClick = (item: (typeof QUICK_SUGGESTIONS)[number]) => {
    if (isSending || isScanningImage) return;
    if (item.prefillOnly) {
      setInput(item.prompt);
      inputRef.current?.focus();
      return;
    }
    void submitMessage(item.prompt);
  };

  const accountNames = useMemo(
    () => finance.accounts.map((a) => a.name),
    [finance.accounts]
  );

  const panelSizeClasses = isMaximized
    ? 'inset-2 sm:inset-auto sm:right-6 sm:bottom-6 sm:w-[min(800px,calc(100vw-3rem))] h-[calc(100dvh-1rem)] sm:h-[85vh]'
    : 'bottom-20 right-3 left-3 sm:left-auto sm:right-6 lg:bottom-6 sm:w-[390px] h-[min(520px,calc(100dvh-7rem))]';

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Buka AI Assistant"
          className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-40 inline-flex items-center gap-2 rounded-full bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white shadow-lg ring-1 ring-black/10 transition-transform hover:scale-[1.02] hover:bg-zinc-800 dark:bg-[#FAFAFA] dark:text-zinc-900 dark:ring-white/15 dark:hover:bg-zinc-200 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span>AI Assistant</span>
        </button>
      )}

      {isOpen && (
        <section
          aria-label="AI Finance Assistant"
          className={`fixed z-50 flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl transition-all duration-200 dark:border-white/[0.1] dark:bg-[#121215] ${panelSizeClasses}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50/80 px-4 py-3 dark:border-white/[0.08] dark:bg-[#18181B]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-zinc-900">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold tracking-tight text-zinc-900 dark:text-[#FAFAFA] truncate">
                  AI Assistant
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  Asisten Keuangan AI
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleResetConversation}
                disabled={isSending || isScanningImage}
                aria-label="Mulai percakapan baru"
                title="Percakapan baru"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsMaximized((prev) => !prev)}
                aria-label={
                  isMaximized
                    ? 'Kembalikan ukuran normal'
                    : 'Perbesar tampilan AI Assistant'
                }
                title={isMaximized ? 'Ukuran normal' : 'Perbesar'}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                {isMaximized ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={handleMinimize}
                aria-label="Perkecil ke tombol mengambang"
                title="Perkecil"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleMinimize}
                aria-label="Tutup AI Assistant"
                title="Tutup"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Status koneksi + data (bahasa sederhana, bukan istilah teknis) */}
          <div className="border-b border-zinc-200 bg-zinc-50/60 px-4 py-2 dark:border-white/[0.08] dark:bg-[#18181B]/60">
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[11px] font-medium ${
                  connectionQuality === 'offline'
                    ? 'text-amber-600 dark:text-amber-400'
                    : connectionQuality === 'slow'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {connectionStatusText(connectionQuality)}
              </span>
              <button
                type="button"
                onClick={() => setShowAiSettings((prev) => !prev)}
                aria-expanded={showAiSettings}
                className="shrink-0 text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-[#FAFAFA] cursor-pointer"
              >
                {showAiSettings ? 'Tutup pengaturan' : 'Pengaturan AI'}
              </button>
            </div>
            {finance.lastSyncedAt && (
              <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                Data terakhir diperbarui{' '}
                {new Date(finance.lastSyncedAt).toLocaleString('id-ID', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                .
              </p>
            )}
            {showAiSettings && (
              <div className="mt-2 border-t border-zinc-200/70 pt-2 dark:border-white/[0.08]">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 shrink-0">
                    Mode AI:
                  </span>
                  {(
                    [
                      { id: 'auto', label: 'Otomatis' },
                      { id: 'online', label: 'Online' },
                      { id: 'offline', label: 'Offline' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleAiModeChange(m.id)}
                      disabled={isSending}
                      aria-pressed={aiMode === m.id}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        aiMode === m.id
                          ? 'bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-zinc-900'
                          : 'bg-zinc-200/70 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.08] dark:text-zinc-300 dark:hover:bg-white/[0.12]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {/* Local AI — fitur TAMBAHAN yang opsional, bukan syarat utama.
                    Tidak wajib diunduh; Cloud AI tetap cara utama memakai AI.
                    Ukuran unduhan dijelaskan dulu sebelum pengguna menyetujui. */}
                <div className="mt-2">
                  <p className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                    Local AI (opsional)
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    AI yang jalan di perangkat ini supaya tetap bisa menjawab saat
                    offline. Tidak wajib — Cloud AI tetap cara utama. Unduhan
                    sekitar 500 MB, jalan di WebGPU kalau ada, atau CPU kalau tidak.
                  </p>
                  {localAiStatus === 'unsupported' ? (
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      Perangkat ini tidak mendukung Local AI (butuh WebAssembly).
                    </p>
                  ) : localAiStatus === 'downloading' ? (
                    <div className="mt-1.5">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-white/10">
                        <div
                          className="h-full rounded-full bg-zinc-900 transition-all dark:bg-[#FAFAFA]"
                          style={{ width: `${Math.round(localAiProgress * 100)}%` }}
                        />
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <p className="flex-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                          Mengunduh model Local AI {Math.round(localAiProgress * 100)}%
                          — {localAiProgressText}
                        </p>
                        <button
                          type="button"
                          onClick={handleCancelLocalAiDownload}
                          className="shrink-0 rounded-full bg-zinc-200/70 px-2.5 py-1 text-[11px] font-semibold text-zinc-600 cursor-pointer dark:bg-white/[0.08] dark:text-zinc-300"
                        >
                          Batalkan
                        </button>
                      </div>
                    </div>
                  ) : localAiStatus === 'error' ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <p className="flex-1 text-[11px] text-rose-600 dark:text-rose-400">
                        Gagal memuat Local AI. Coba lagi saat online.
                      </p>
                      <button
                        type="button"
                        onClick={handleDownloadLocalAi}
                        className="shrink-0 rounded-full bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer dark:bg-[#FAFAFA] dark:text-zinc-900"
                      >
                        Coba lagi
                      </button>
                    </div>
                  ) : localAiStatus === 'ready' ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <p className="flex-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                        Local AI siap — model {LOCAL_AI_MODEL_LABEL} tersimpan di
                        perangkat ini dan bisa dipakai offline.
                      </p>
                      <button
                        type="button"
                        onClick={handleDeleteLocalAiModel}
                        className="shrink-0 rounded-full bg-zinc-200/70 px-2.5 py-1 text-[11px] font-semibold text-zinc-600 cursor-pointer dark:bg-white/[0.08] dark:text-zinc-300"
                      >
                        Hapus model
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleDownloadLocalAi}
                      disabled={!isOnline}
                      title={
                        isOnline
                          ? 'Unduh model Local AI (sekitar 500 MB)'
                          : 'Butuh internet untuk mengunduh model'
                      }
                      className="mt-1.5 rounded-full bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50 dark:bg-[#FAFAFA] dark:text-zinc-900"
                    >
                      Unduh Local AI (~500 MB)
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-white dark:bg-[#121215]">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                      isUser
                        ? 'bg-zinc-900 text-white dark:bg-[#FAFAFA] dark:text-zinc-900 rounded-br-md'
                        : msg.mode === 'error'
                          ? 'bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-200 border border-rose-200 dark:border-rose-500/30 rounded-bl-md'
                          : 'bg-zinc-100 text-zinc-800 dark:bg-[#1C1C21] dark:text-zinc-100 border border-zinc-200/70 dark:border-white/[0.06] rounded-bl-md'
                    }`}
                  >
                    {msg.imageUrl && (
                      <div className="mb-2 overflow-hidden rounded-xl border border-white/15 bg-black/10">
                        <img
                          src={msg.imageUrl}
                          alt="Foto struk atau bukti"
                          className="max-h-48 w-full object-cover"
                        />
                      </div>
                    )}

                    {msg.actions && msg.actions.length > 0 && (
                      <div className="mb-2 space-y-1.5">
                        {msg.actions.map((act, idx) => (
                          <div
                            key={`${msg.id}-act-${idx}`}
                            className="flex items-start gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 font-mono-num tabular-nums"
                          >
                            <Check className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                            <span>{act}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <span>{isUser ? msg.text : sanitizeAssistantPlainText(msg.text)}</span>
                    {!isUser && msg.mode && msg.mode !== 'error' && (
                      <span className="mt-1.5 block text-[10px] font-medium text-zinc-400 dark:text-zinc-500">
                        {msg.mode === 'local'
                          ? 'Dijawab Local AI (offline, di perangkatmu)'
                          : msg.mode === 'gemini'
                            ? 'Dijawab Cloud AI (Gemini)'
                            : msg.mode === 'ocr'
                              ? 'Hasil scan struk'
                              : 'Dijawab instan (data lokal)'}
                      </span>
                    )}

                    {msg.receiptDraft && (
                      <ReceiptDraftCard
                        draft={msg.receiptDraft}
                        saved={msg.receiptSaved}
                        accountOptions={accountNames}
                        onSave={(edited) => handleSaveReceiptFromCard(msg.id, edited)}
                      />
                    )}
                  </div>
                </div>
              );
            })}

            {(isSending || isScanningImage) && (
              <div className="flex items-start">
                {isSending && streamingReply ? (
                  <div className="max-w-[90%] rounded-2xl rounded-bl-md border border-zinc-200/70 bg-zinc-100 px-3.5 py-2.5 text-[13px] leading-relaxed text-zinc-800 whitespace-pre-wrap break-words dark:border-white/[0.06] dark:bg-[#1C1C21] dark:text-zinc-100">
                    <span>{streamingReply}</span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-zinc-200/70 bg-zinc-100 px-3.5 py-2.5 text-xs text-zinc-600 dark:border-white/[0.06] dark:bg-[#1C1C21] dark:text-zinc-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>
                      {isScanningImage
                        ? 'Membaca foto struk / bukti...'
                        : 'Memproses permintaan...'}
                    </span>
                  </div>
                )}
              </div>
            )}
            <div ref={listEndRef} />
          </div>

          {/* Quick Suggestions + Input */}
          <div className="border-t border-zinc-200 bg-zinc-50/70 px-3.5 pt-2.5 pb-3 dark:border-white/[0.08] dark:bg-[#16161A]">
            {isRecording && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-600" />
                  </span>
                  <span className="truncate font-medium">
                    Mendengarkan suara (Bahasa Indonesia)...
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleToggleVoiceInput}
                  className="rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Selesai
                </button>
              </div>
            )}

            <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-1">
              {QUICK_SUGGESTIONS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={isSending || isScanningImage}
                  onClick={() => handleSuggestionClick(item)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-100 disabled:opacity-50 dark:border-white/[0.1] dark:bg-[#1F1F24] dark:text-zinc-200 dark:hover:bg-white/[0.08] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
              <input
                ref={receiptInputRef}
                type="file"
                accept="image/*"
                onChange={handleReceiptSelected}
                className="hidden"
                aria-label="Upload foto struk atau bukti"
              />
              <button
                type="button"
                disabled={isSending || isScanningImage || isRecording}
                onClick={() => receiptInputRef.current?.click()}
                aria-label="Scan Struk atau Bon"
                title="Scan Struk / Bon"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-300 bg-white text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-40 dark:border-white/[0.12] dark:bg-[#121215] dark:text-zinc-200 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Camera className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={isSending || isScanningImage}
                onClick={handleToggleVoiceInput}
                aria-label={isRecording ? 'Hentikan rekaman suara' : 'Perintah suara'}
                title={isRecording ? 'Hentikan rekaman' : 'Bicara (Voice Note)'}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-40 cursor-pointer ${
                  isRecording
                    ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-700 animate-pulse'
                    : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.12] dark:bg-[#121215] dark:text-zinc-200 dark:hover:bg-white/[0.08]'
                }`}
              >
                {isRecording ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={isSending || isScanningImage}
                placeholder={
                  isRecording
                    ? 'Sedang mendengarkan...'
                    : 'Ketik pesan, foto struk, atau suara...'
                }
                aria-label="Pesan untuk AI Assistant"
                className="flex-1 min-w-0 h-10 rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none disabled:opacity-60 dark:border-white/[0.12] dark:bg-[#121215] dark:text-[#FAFAFA] dark:placeholder:text-zinc-500 dark:focus:border-white/40"
              />
              <button
                type="submit"
                disabled={isSending || isScanningImage || !input.trim()}
                aria-label="Kirim pesan"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#FAFAFA] dark:text-zinc-900 dark:hover:bg-zinc-200 cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>
      )}
    </>
  );
};
