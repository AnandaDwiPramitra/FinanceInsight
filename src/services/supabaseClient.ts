import { createClient } from '@supabase/supabase-js';

const rawSupabaseUrl = String(import.meta.env.VITE_SUPABASE_URL || '');
const rawSupabaseAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '');

const supabaseUrl = rawSupabaseUrl
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/+$/, '');

const supabaseAnonKey = rawSupabaseAnonKey
  .trim()
  .replace(/^["']|["']$/g, '');

export function isValidSupabaseUrl(url: string): boolean {
  if (!url) return false;
  if (!url.startsWith('https://') || !url.endsWith('.supabase.co')) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.endsWith('.supabase.co') &&
      (parsed.pathname === '/' || parsed.pathname === '') &&
      !parsed.search &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}

export const supabaseUrlError =
  supabaseUrl && !isValidSupabaseUrl(supabaseUrl)
    ? 'Konfigurasi VITE_SUPABASE_URL tidak valid. Harus diawali https:// dan diakhiri .supabase.co tanpa path tambahan (seperti /auth/v1).'
    : '';

export const isSupabaseConfigured = isValidSupabaseUrl(supabaseUrl) && Boolean(supabaseAnonKey);

if (supabaseUrlError) {
  console.error(supabaseUrlError);
} else if (!supabaseUrl || !supabaseAnonKey) {
  console.info('Supabase running in local fallback mode (missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY).');
}

export const supabase = createClient(
  isSupabaseConfigured ? supabaseUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? supabaseAnonKey : 'placeholder-key'
);
