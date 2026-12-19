import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseRuntimeConfig } from '../types/account';
import { cleanSupabaseKey, normalizeSupabaseUrl } from '../utils/accountLogic';

const LS_SUPABASE_URL = 'bricksort_supabase_url';
const LS_SUPABASE_ANON_KEY = 'bricksort_supabase_anon_key';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

export function getSupabaseRuntimeConfig(): SupabaseRuntimeConfig {
  // 1) Optional runtime override saved in Settings (localStorage)
  try {
    const storedUrl = normalizeSupabaseUrl(localStorage.getItem(LS_SUPABASE_URL));
    const storedAnonKey = cleanSupabaseKey(localStorage.getItem(LS_SUPABASE_ANON_KEY));
    if (storedUrl && storedAnonKey) {
      return { url: storedUrl, anonKey: storedAnonKey, source: 'storage' };
    }
  } catch {
    // ignore storage errors
  }

  // 2) Static Vite env access (ensures reliable build-time replacement)
  const envUrl = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
  const envAnonKey = cleanSupabaseKey(import.meta.env.VITE_SUPABASE_ANON_KEY);
  if (envUrl && envAnonKey) {
    return { url: envUrl, anonKey: envAnonKey, source: 'env' };
  }

  return { url: '', anonKey: '', source: 'none' };
}

export function saveSupabaseRuntimeConfig(
  url: string,
  anonKey: string
): { url: string; anonKey: string } {
  const rawUrl = url.trim();
  const cleanKey = cleanSupabaseKey(anonKey);

  if (!rawUrl && !cleanKey) {
    localStorage.removeItem(LS_SUPABASE_URL);
    localStorage.removeItem(LS_SUPABASE_ANON_KEY);
    cachedClient = null;
    cachedSignature = '';
    return { url: '', anonKey: '' };
  }

  const normalizedUrl = normalizeSupabaseUrl(rawUrl);
  if (!normalizedUrl) {
    throw new Error(
      'Ungültige Supabase-URL. Bitte eine gültige https://-Projekt-URL eintragen (z. B. https://dein-projekt.supabase.co).'
    );
  }
  if (cleanKey.length < 20) {
    throw new Error(
      'Bitte einen gültigen öffentlichen Supabase Anon/Publishable Key eingeben.'
    );
  }

  localStorage.setItem(LS_SUPABASE_URL, normalizedUrl);
  localStorage.setItem(LS_SUPABASE_ANON_KEY, cleanKey);
  cachedClient = null;
  cachedSignature = '';
  return { url: normalizedUrl, anonKey: cleanKey };
}

export function clearSupabaseRuntimeConfig(): void {
  try {
    localStorage.removeItem(LS_SUPABASE_URL);
    localStorage.removeItem(LS_SUPABASE_ANON_KEY);
  } catch {
    // ignore
  }
  cachedClient = null;
  cachedSignature = '';
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseRuntimeConfig();
  return Boolean(cfg.url && cfg.anonKey);
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseRuntimeConfig();
  if (!cfg.url || !cfg.anonKey) {
    return null;
  }

  const signature = `${cfg.url}::${cfg.anonKey}`;
  if (cachedClient && cachedSignature === signature) {
    return cachedClient;
  }

  cachedClient = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'bricksort_supabase_auth',
    },
    global: {
      headers: {
        apikey: cfg.anonKey,
      },
    },
  });
  cachedSignature = signature;
  return cachedClient;
}
