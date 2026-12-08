import React from 'react';

interface GoogleOAuthButtonProps {
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
}

export const GoogleOAuthButton: React.FC<GoogleOAuthButtonProps> = ({
  onClick,
  loading = false,
  disabled = false,
}) => {
  return (
    <div className="space-y-4">
      <div className="relative flex items-center">
        <div className="flex-grow border-t border-zinc-200 dark:border-white/[0.1]" />
        <span className="mx-3 shrink-0 text-xs font-medium text-zinc-400 dark:text-zinc-500">
          atau
        </span>
        <div className="flex-grow border-t border-zinc-200 dark:border-white/[0.1]" />
      </div>

      <button
        type="button"
        onClick={onClick}
        disabled={loading || disabled}
        className="w-full min-h-[44px] bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-100 font-medium rounded-xl py-2.5 px-4 flex items-center justify-center gap-2.5 text-sm transition-colors disabled:opacity-60 cursor-pointer"
      >
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
          />
        </svg>
        <span>{loading ? 'Menghubungkan ke Google...' : 'Lanjutkan dengan Google'}</span>
      </button>
    </div>
  );
};
