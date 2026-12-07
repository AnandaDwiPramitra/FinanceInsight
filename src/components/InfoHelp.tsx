import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/**
 * Ikon "?" yang bisa diklik (ramah mobile, bukan hover).
 * Popover berisi penjelasan ultra-ringkas yang bisa dipindai dalam
 * ~3 detik: Apa ini / Cara kerja / Rumus. Dipakai di semua judul
 * section, kartu metrik utama, dan nama metode di halaman Analisis,
 * Prediksi, Optimasi, dan Adaptif.
 *
 * Perilaku: lebar maks 280px; posisi otomatis menyesuaikan ruang
 * kosong (di bawah tombol, atau di atas kalau ruang bawah tidak
 * cukup); tertutup saat klik di luar, tekan Esc, scroll, resize,
 * atau saat ikon (?) lain dibuka (hanya 1 popover aktif).
 */
const OPEN_EVENT = 'infohelp:open';

export const InfoHelp: React.FC<{
  label: string;
  title: string;
  /** Apa ini: 1 kalimat singkat, maks ~10 kata. */
  plain: string;
  /** Cara kerja: 1 kalimat singkat, maks ~12 kata. */
  how?: string;
  /** Rumus: 1 baris ringkas. */
  formula?: string;
  className?: string;
}> = ({ label, title, plain, how, formula, className }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  const id = useId();

  const close = () => setOpen(false);

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const width = Math.min(280, window.innerWidth - 24);
    // Awal: di bawah tombol, rata kanan tombol, dijepit ke viewport.
    const left = Math.min(Math.max(12, r.right - width), window.innerWidth - width - 12);
    setPos({ top: r.bottom + 8, left });
    setOpen(true);
    // Beri tahu InfoHelp lain supaya menutup (hanya 1 aktif).
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }));
  };

  // Setelah popover ter-render, ukur tinggi aslinya: kalau menembus
  // bawah layar dan masih ada ruang di atas tombol, pindah ke atas.
  useLayoutEffect(() => {
    if (!open) return;
    const pop = popRef.current;
    const btn = btnRef.current;
    if (!pop || !btn) return;
    const popRect = pop.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const margin = 12;
    let { top, left } = pos ?? { top: btnRect.bottom + 8, left: 12 };
    if (popRect.bottom > window.innerHeight - margin) {
      const aboveTop = btnRect.top - 8 - popRect.height;
      if (aboveTop >= margin) top = aboveTop;
    }
    if (popRect.right > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popRect.width - margin);
    }
    if (popRect.left < margin) left = margin;
    if (top !== pos?.top || left !== pos?.left) setPos({ top, left });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current && !btnRef.current.contains(target) &&
        popRef.current && !popRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleOtherOpen = (e: Event) => {
      if ((e as CustomEvent).detail !== id) setOpen(false);
    };
    const handleScrollOrResize = () => setOpen(false);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    window.addEventListener(OPEN_EVENT, handleOtherOpen);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
      window.removeEventListener(OPEN_EVENT, handleOtherOpen);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open, id]);

  return (
    <>
      <span className={`relative inline-flex shrink-0 ${className || ''}`}>
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          aria-label={label}
          aria-expanded={open}
          title={label}
          className="w-5 h-5 rounded-full border border-zinc-300 dark:border-zinc-700 text-[11px] font-bold flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
        >
          ?
        </button>
      </span>
      {open && pos && (
        <span
          ref={popRef}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-50 block w-[280px] max-w-[calc(100vw-1.5rem)] rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-lg text-left"
        >
          <span className="block p-3.5 space-y-2">
            <span className="block font-semibold text-xs text-zinc-900 dark:text-[#FAFAFA] leading-snug">
              {title}
            </span>
            <span className="block text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
              <span className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">Apa ini: </span>
              {plain}
            </span>
            {how && (
              <span className="block text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                <span className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">Cara kerja: </span>
                {how}
              </span>
            )}
            {formula && (
              <span className="block rounded-lg bg-zinc-50 dark:bg-white/[0.06] border border-zinc-200/70 dark:border-white/[0.08] px-2.5 py-2 text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-normal break-words">
                <span className="font-semibold text-zinc-900 dark:text-[#FAFAFA]">Rumus: </span>
                {formula}
              </span>
            )}
          </span>
        </span>
      )}
    </>
  );
};
