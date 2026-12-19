import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseRuntimeConfig } from '../types/account';
import { isValidSupabaseUrl } from '../utils/accountLogic';

const LS_SUPABASE_URL = 'bricksort_supabase_url';
const LS_SUPABASE_ANON_KEY = 'bricksort_supabase_anon_key';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

function readEnvValue(name: 'VITE_SUPABASE_URL' | 'VITE_SUPABASE_ANON_KEY'): string {
  try {
    const val = (import.meta as { env?: Record<string, string | undefined> }).env?.[name];
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
}

export function getSupabaseRuntimeConfig(): SupabaseRuntimeConfig {
  const envUrl = readEnvValue('VITE_SUPABASE_URL');
  const envAnonKey = readEnvValue('VITE_SUPABASE_ANON_KEY');
  if (envUrl && envAnonKey && isValidSupabaseUrl(envUrl)) {
    return { url: envUrl, anonKey: envAnonKey, source: 'env' };
  }

  try {
    const storedUrl = (localStorage.getItem(LS_SUPABASE_URL) || '').trim();
    const storedAnonKey = (localStorage.getItem(LS_SUPABASE_ANON_KEY) || '').trim();
    if (storedUrl && storedAnonKey && isValidSupabaseUrl(storedUrl)) {
      return { url: storedUrl, anonKey: storedAnonKey, source: 'storage' };
    }
  } catch {
    // ignore storage errors
  }

  return { url: '', anonKey: '', source: 'none' };
}

export function saveSupabaseRuntimeConfig(url: string, anonKey: string): void {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = anonKey.trim();
  if (!cleanUrl || !cleanKey) {
    localStorage.removeItem(LS_SUPABASE_URL);
    localStorage.removeItem(LS_SUPABASE_ANON_KEY);
  } else {
    if (!isValidSupabaseUrl(cleanUrl)) {
      throw new Error(
        'Ungültige Supabase-URL. Bitte eine gültige https://-URL eintragen (z. B. https://dein-projekt.supabase.co).'
      );
    }
    if (cleanKey.length < 20) {
      throw new Error('Bitte einen gültigen öffentlichen Supabase Anon/Publishable Key eingeben.');
    }
    localStorage.setItem(LS_SUPABASE_URL, cleanUrl);
    localStorage.setItem(LS_SUPABASE_ANON_KEY, cleanKey);
  }
  cachedClient = null;
  cachedSignature = '';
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

  const signature = `${cfg.url}::${cfg.anonKey.slice(-10)}`;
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
  });
  cachedSignature = signature;
  return cachedClient;
}
