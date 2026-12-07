import React, { useEffect, useRef, useState } from 'react';

/**
 * Ikon "?" yang bisa diklik (ramah mobile, bukan hover).
 * Menampilkan popover berisi penjelasan bahasa awam + rumus/logika singkat
 * di balik angka/metode tersebut. Dipakai di semua judul section, kartu
 * metrik utama, dan nama metode di halaman Analisis, Prediksi, Optimasi,
 * dan Adaptif.
 */
export const InfoHelp: React.FC<{
  label: string;
  title: string;
  plain: string;
  formula?: string;
  className?: string;
}> = ({ label, title, plain, formula, className }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open ]);

  return (
    <span ref={wrapRef} className={`relative inline-flex shrink-0 ${className || ''}`}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={label}
        aria-expanded={open}
        title={label}
        className="w-5 h-5 rounded-full border border-zinc-300 dark:border-zinc-700 text-[11px] font-bold flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
      >
        ?
      </button>
      {open && (
        <span className="absolute right-0 top-full mt-2 w-72 sm:w-80 z-30 block rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-xl text-left">
          <span className="block p-3.5 space-y-2">
            <span className="block font-semibold text-xs text-zinc-900 dark:text-[#FAFAFA] leading-snug">
              {title}
            </span>
            <span className="block text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
              {plain}
            </span>
            {formula && (
              <span className="block rounded-lg bg-zinc-50 dark:bg-white/[0.06] border border-zinc-200/70 dark:border-white/[0.08] px-2.5 py-2 font-mono-num tabular-nums text-[11px] text-zinc-800 dark:text-zinc-200 leading-relaxed break-words">
                {formula}
              </span>
            )}
          </span>
        </span>
      )}
    </span>
  );
};
