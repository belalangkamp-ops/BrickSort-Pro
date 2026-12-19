import type { Session } from '@supabase/supabase-js';
import {
  APP_NAME,
  type AccountProfile,
  type AppDataRecord,
  type BrickSortAppData,
  type UsernameCheckResult,
} from '../types/account';
import {
  mapAuthErrorToGerman,
  normalizeUsername,
  toUsernameLower,
  USERNAME_TAKEN_REGISTER_ERROR,
  validateCloudAppData,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../utils/accountLogic';
import { getSupabaseClient } from './supabaseClient';

export async function checkUsernameAvailable(
  rawUsername: string
): Promise<UsernameCheckResult> {
  const validation = validateUsername(rawUsername);
  if (!validation.valid) {
    return { status: 'invalid', message: validation.error };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      status: 'unconfigured',
      message: 'Supabase ist noch nicht verbunden.',
    };
  }

  try {
    const { data, error } = await supabase.rpc('is_username_available', {
      name: validation.normalized,
    });

    if (error) {
      console.error('[BrickSort Pro] is_username_available RPC error:', error);
      const code = error.code ? `${error.code}: ` : '';
      return {
        status: 'error',
        message: `Benutzernamen-Prüfung fehlgeschlagen (${code}${error.message}).`,
      };
    }

    if (data === true) {
      return { status: 'available' };
    }
    return { status: 'taken' };
  } catch (err) {
    console.error('[BrickSort Pro] is_username_available network/exception error:', err);
    return {
      status: 'error',
      message:
        err instanceof Error
          ? `Keine Verbindung zur Online-Namensprüfung (${err.message}).`
          : 'Keine Verbindung zur Online-Namensprüfung.',
    };
  }
}

export async function testSupabaseConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      message: 'Bitte Supabase-URL und öffentlichen Anon-Key eintragen.',
    };
  }

  try {
    const { error } = await supabase.rpc('is_username_available', {
      name: '__connection_check__',
    });
    if (error) {
      return {
        ok: false,
        message: `Supabase-Fehler (${error.code || 'RPC'}): ${error.message}`,
      };
    }
    return {
      ok: true,
      message: 'Verbindung zu Supabase erfolgreich geprüft (profiles / RPC erreichbar).',
    };
  } catch {
    return {
      ok: false,
      message: 'Verbindung fehlgeschlagen. Bitte prüfe URL und Internetverbindung.',
    };
  }
}

export async function getCurrentSession(): Promise<Session | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session ?? null;
  } catch {
    return null;
  }
}

export async function fetchAccountProfile(
  userId: string
): Promise<AccountProfile | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, username_lower, created_at')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.error('[BrickSort Pro] fetchAccountProfile error:', error);
    return null;
  }

  if (!data) {
    return null;
  }

  return data as AccountProfile;
}

export async function upsertAccountProfile(
  userId: string,
  rawUsername: string
): Promise<{ profile?: AccountProfile; error?: string }> {
  const validation = validateUsername(rawUsername);
  if (!validation.valid) {
    return { error: validation.error };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return { error: 'Supabase ist noch nicht konfiguriert.' };
  }

  const availability = await checkUsernameAvailable(validation.normalized);
  if (availability.status === 'taken') {
    return { error: USERNAME_TAKEN_REGISTER_ERROR };
  }
  if (availability.status === 'error') {
    return { error: availability.message };
  }

  const { data, error } = await supabase
    .from('profiles')
    .upsert(
      {
        id: userId,
        username: validation.normalized,
      },
      { onConflict: 'id' }
    )
    .select('id, username, username_lower, created_at')
    .single();

  if (error) {
    console.error('[BrickSort Pro] upsertAccountProfile error:', error);
    const code = error.code ? ` (${error.code})` : '';
    return { error: `${mapAuthErrorToGerman(error.message)}${code}` };
  }

  return { profile: data as AccountProfile };
}

export async function registerWithEmail(params: {
  email: string;
  password: string;
  username: string;
}): Promise<{
  session: Session | null;
  profile: AccountProfile | null;
  emailConfirmationRequired: boolean;
  error?: string;
}> {
  const usernameCheck = validateUsername(params.username);
  if (!usernameCheck.valid) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: usernameCheck.error,
    };
  }

  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: emailCheck.error,
    };
  }

  const pwCheck = validatePassword(params.password);
  if (!pwCheck.valid) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: pwCheck.error,
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error:
        'Supabase ist noch nicht konfiguriert. Hinterlege deine Projekt-URL und deinen Anon-Key in den Einstellungen oder via .env.',
    };
  }

  // Always verify username_lower availability before calling signUp
  const availability = await checkUsernameAvailable(usernameCheck.normalized);
  if (availability.status === 'taken') {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: USERNAME_TAKEN_REGISTER_ERROR,
    };
  }
  if (availability.status === 'error') {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: availability.message,
    };
  }

  const { data, error } = await supabase.auth.signUp({
    email: emailCheck.normalized,
    password: params.password,
    options: {
      data: {
        username: usernameCheck.normalized,
        username_lower: toUsernameLower(usernameCheck.normalized),
      },
    },
  });

  if (error) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: mapAuthErrorToGerman(error.message),
    };
  }

  const user = data.user;
  const session = data.session;

  if (!user) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: false,
      error: 'Registrierung fehlgeschlagen. Bitte versuche es erneut.',
    };
  }

  if (!session) {
    return {
      session: null,
      profile: null,
      emailConfirmationRequired: true,
    };
  }

  // Ensure profile row exists (in case trigger wasn't executed or returned early)
  let profile = await fetchAccountProfile(user.id);
  if (!profile) {
    const inserted = await supabase
      .from('profiles')
      .insert({ id: user.id, username: normalizeUsername(usernameCheck.normalized) })
      .select('id, username, username_lower, created_at')
      .single();
    if (!inserted.error && inserted.data) {
      profile = inserted.data as AccountProfile;
    }
  }

  return {
    session,
    profile,
    emailConfirmationRequired: false,
  };
}

export async function loginWithEmail(params: {
  email: string;
  password: string;
}): Promise<{
  session: Session | null;
  profile: AccountProfile | null;
  error?: string;
}> {
  const emailCheck = validateEmail(params.email);
  if (!emailCheck.valid) {
    return { session: null, profile: null, error: emailCheck.error };
  }
  if (!params.password) {
    return { session: null, profile: null, error: 'Bitte Passwort eingeben.' };
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      session: null,
      profile: null,
      error:
        'Supabase ist noch nicht konfiguriert. Hinterlege deine Projekt-URL und deinen Anon-Key in den Einstellungen oder via .env.',
    };
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: emailCheck.normalized,
    password: params.password,
  });

  if (error || !data.session || !data.user) {
    return {
      session: null,
      profile: null,
      error: mapAuthErrorToGerman(error?.message || 'Login fehlgeschlagen.'),
    };
  }

  const profile = await fetchAccountProfile(data.user.id);
  return {
    session: data.session,
    profile,
  };
}

export async function loginWithGoogle(): Promise<{ error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      error:
        'Supabase ist noch nicht konfiguriert. Hinterlege deine Projekt-URL und deinen Anon-Key in den Einstellungen oder via .env.',
    };
  }

  const normalizedPath = window.location.pathname.endsWith('/')
    ? window.location.pathname
    : `${window.location.pathname}/`;
  const redirectTo = `${window.location.origin}${normalizedPath}`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
    },
  });

  if (error) {
    return { error: mapAuthErrorToGerman(error.message) };
  }
  return {};
}

export async function logoutAccount(): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore signOut errors gracefully
  }
}

export async function loadCloudAppData(userId: string): Promise<{
  record: AppDataRecord | null;
  validatedData: BrickSortAppData | null;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { record: null, validatedData: null, error: 'Supabase nicht konfiguriert.' };
  }

  const { data, error } = await supabase
    .from('app_data')
    .select('id, user_id, app_name, data, updated_at')
    .eq('user_id', userId)
    .eq('app_name', APP_NAME)
    .maybeSingle();

  if (error) {
    console.error('[BrickSort Pro] loadCloudAppData error:', error);
    const code = error.code ? `${error.code}: ` : '';
    return {
      record: null,
      validatedData: null,
      error: `Cloud-Daten konnten nicht geladen werden (${code}${error.message}).`,
    };
  }

  if (!data) {
    return { record: null, validatedData: null };
  }

  const validatedData = validateCloudAppData(data.data);
  return {
    record: data as AppDataRecord,
    validatedData,
  };
}

export async function saveCloudAppData(
  userId: string,
  payload: BrickSortAppData
): Promise<{ updatedAt?: string; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { error: 'Supabase nicht konfiguriert.' };
  }

  const { data, error } = await supabase
    .from('app_data')
    .upsert(
      {
        user_id: userId,
        app_name: APP_NAME,
        data: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,app_name' }
    )
    .select('updated_at')
    .single();

  if (error) {
    console.error('[BrickSort Pro] saveCloudAppData error:', error);
    const code = error.code ? `${error.code}: ` : '';
    return {
      error: `Synchronisierung fehlgeschlagen (${code}${error.message}).`,
    };
  }

  return { updatedAt: data?.updated_at };
}
