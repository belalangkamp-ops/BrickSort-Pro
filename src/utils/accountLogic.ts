import {
  APP_NAME,
  type BrickSortAppData,
  type SyncableSettings,
} from '../types/account';
import type { AppSettings, Profile, SetPartProgress, UserSet } from '../types/bricks';

export const RESERVED_USERNAME_ERROR =
  'Dieser Benutzername ist bereits für ein Online-Konto reserviert. Bitte wähle einen anderen oder melde dich an.';

export const USERNAME_TAKEN_REGISTER_ERROR =
  'Dieser Benutzername ist bereits vergeben. Bitte wähle einen anderen.';

export function normalizeUsername(raw: string): string {
  return raw.trim();
}

export function toUsernameLower(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeUsername(raw);
  if (normalized.length < 3) {
    return {
      valid: false,
      normalized,
      error: 'Der Benutzername muss mindestens 3 Zeichen lang sein.',
    };
  }
  if (normalized.length > 24) {
    return {
      valid: false,
      normalized,
      error: 'Der Benutzername darf höchstens 24 Zeichen lang sein.',
    };
  }
  if (!/^[a-zA-Z0-9äöüßÄÖÜ_.-]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error:
        'Erlaubt sind Buchstaben, Zahlen, Unterstrich (_), Punkt (.) und Bindestrich (-).',
    };
  }
  return { valid: true, normalized };
}

export function validateEmail(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = raw.trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Bitte eine gültige E-Mail-Adresse eingeben.',
    };
  }
  return { valid: true, normalized };
}

export function validatePassword(raw: string): {
  valid: boolean;
  error?: string;
} {
  if (!raw || raw.length < 6) {
    return {
      valid: false,
      error: 'Das Passwort muss mindestens 6 Zeichen lang sein.',
    };
  }
  return { valid: true };
}

export function cleanSupabaseKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

export function normalizeSupabaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) {
      return '';
    }

    // Remove trailing slashes and accidental Supabase service subpaths
    // (e.g. /rest/v1, /auth/v1, /storage/v1, /realtime/v1, /functions/v1)
    let pathname = parsed.pathname.replace(/\/+$/, '');
    const serviceSuffixRegex = /\/(rest|auth|storage|realtime|functions)\/v\d+$/i;
    while (serviceSuffixRegex.test(pathname)) {
      pathname = pathname.replace(serviceSuffixRegex, '').replace(/\/+$/, '');
    }

    // Drop accidental query strings / hashes so createClient builds clean endpoints
    return `${parsed.origin}${pathname}`;
  } catch {
    return '';
  }
}

export function isValidSupabaseUrl(raw: string): boolean {
  return Boolean(normalizeSupabaseUrl(raw));
}

export function isSafeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function stripPrivateSettings(settings: AppSettings): SyncableSettings {
  return {
    useCorsProxyFallback: settings.useCorsProxyFallback,
    soundEnabled: settings.soundEnabled,
    speechEnabled: settings.speechEnabled,
    includeSpares: settings.includeSpares,
    motionThreshold: settings.motionThreshold,
    objectThreshold: settings.objectThreshold,
    theme: settings.theme,
  };
}

export function serializeBrickSortAppData(params: {
  profiles: Profile[];
  activeProfileId: string;
  allSets: UserSet[];
  settings: AppSettings;
}): BrickSortAppData {
  return {
    version: 1,
    appName: APP_NAME,
    syncedAt: new Date().toISOString(),
    activeProfileId: params.activeProfileId,
    profiles: params.profiles.map((p) => ({
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    sets: params.allSets.map((s) => ({
      id: s.id,
      profileId: s.profileId,
      set_num: s.set_num,
      name: s.name,
      year: s.year,
      num_parts: s.num_parts,
      set_img_url: isSafeHttpUrl(s.set_img_url),
      manual_cover_url: isSafeHttpUrl(s.manual_cover_url),
      building_instructions: Array.isArray(s.building_instructions)
        ? s.building_instructions
            .map((b) => {
              const safePdf = isSafeHttpUrl(b?.pdfUrl);
              if (!safePdf) return null;
              return {
                id: String(b.id || safePdf),
                description: String(b.description || ''),
                imageUrl: isSafeHttpUrl(b.imageUrl),
                pdfUrl: safePdf,
                sequenceElement: Number(b.sequenceElement) || 1,
                sequenceTotal: Number(b.sequenceTotal) || 1,
                fileSize: typeof b.fileSize === 'number' ? b.fileSize : undefined,
                isExtra: Boolean(b.isExtra),
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : [],
      priority: Number(s.priority) || 1,
      active: Boolean(s.active),
      addedAt: Number(s.addedAt) || Date.now(),
      parts: s.parts.map((pt) => ({
        key: pt.key,
        part_num: pt.part_num,
        name: pt.name,
        part_img_url: isSafeHttpUrl(pt.part_img_url),
        color_id: Number(pt.color_id) || 0,
        color_name: String(pt.color_name || ''),
        color_rgb: String(pt.color_rgb || '94A3B8'),
        needed_qty: Math.max(0, Number(pt.needed_qty) || 0),
        found_qty: Math.max(0, Number(pt.found_qty) || 0),
        element_id: pt.element_id ? String(pt.element_id) : null,
        is_spare: Boolean(pt.is_spare),
      })),
    })),
    settings: stripPrivateSettings(params.settings),
  };
}

export function validateCloudAppData(raw: unknown): BrickSortAppData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.profiles) || !Array.isArray(obj.sets)) {
    return null;
  }

  const profiles: Profile[] = obj.profiles
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((p) => {
      const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : '';
      const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
      if (!id || !name) return null;
      return {
        id,
        name,
        createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
        updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
      };
    })
    .filter((p): p is Profile => p !== null);

  if (profiles.length === 0) return null;

  const sets: UserSet[] = obj.sets
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((s): UserSet | null => {
      const id = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : '';
      const profileId =
        typeof s.profileId === 'string' && s.profileId.trim()
          ? s.profileId.trim()
          : profiles[0].id;
      const setNum =
        typeof s.set_num === 'string' && s.set_num.trim() ? s.set_num.trim() : '';
      if (!id || !setNum) return null;

      const parts: SetPartProgress[] = Array.isArray(s.parts)
        ? s.parts
            .filter(
              (item): item is Record<string, unknown> => !!item && typeof item === 'object'
            )
            .map((pt): SetPartProgress | null => {
              const partNum = typeof pt.part_num === 'string' ? pt.part_num : '';
              if (!partNum) return null;
              const colorId = Number(pt.color_id) || 0;
              const isSpare = Boolean(pt.is_spare);
              const needed = Math.max(0, Math.floor(Number(pt.needed_qty) || 0));
              const found = Math.max(
                0,
                Math.min(needed, Math.floor(Number(pt.found_qty) || 0))
              );
              return {
                key:
                  typeof pt.key === 'string' && pt.key
                    ? pt.key
                    : `${partNum}__${colorId}__${isSpare ? '1' : '0'}`,
                part_num: partNum,
                name: typeof pt.name === 'string' ? pt.name : partNum,
                part_img_url: isSafeHttpUrl(pt.part_img_url),
                color_id: colorId,
                color_name: typeof pt.color_name === 'string' ? pt.color_name : '',
                color_rgb:
                  typeof pt.color_rgb === 'string' && /^[0-9a-fA-F]{6}$/.test(pt.color_rgb)
                    ? pt.color_rgb.toUpperCase()
                    : '94A3B8',
                needed_qty: needed,
                found_qty: found,
                element_id:
                  typeof pt.element_id === 'string' && pt.element_id.trim()
                    ? pt.element_id.trim()
                    : null,
                is_spare: isSpare,
              };
            })
            .filter((x): x is SetPartProgress => x !== null)
        : [];

      const instructions = Array.isArray(s.building_instructions)
        ? s.building_instructions
            .filter(
              (item): item is Record<string, unknown> => !!item && typeof item === 'object'
            )
            .map((b) => {
              const pdfUrl = isSafeHttpUrl(b.pdfUrl);
              if (!pdfUrl) return null;
              return {
                id: typeof b.id === 'string' ? b.id : pdfUrl,
                description: typeof b.description === 'string' ? b.description : '',
                imageUrl: isSafeHttpUrl(b.imageUrl),
                pdfUrl,
                sequenceElement: Number(b.sequenceElement) || 1,
                sequenceTotal: Number(b.sequenceTotal) || 1,
                fileSize: typeof b.fileSize === 'number' ? b.fileSize : undefined,
                isExtra: Boolean(b.isExtra),
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : [];

      return {
        id,
        profileId,
        set_num: setNum,
        name: typeof s.name === 'string' ? s.name : setNum,
        year: Number(s.year) || 0,
        num_parts: Number(s.num_parts) || parts.reduce((acc, p) => acc + p.needed_qty, 0),
        set_img_url: isSafeHttpUrl(s.set_img_url),
        manual_cover_url: isSafeHttpUrl(s.manual_cover_url),
        building_instructions: instructions,
        priority: Number(s.priority) || 1,
        active: typeof s.active === 'boolean' ? s.active : true,
        addedAt: Number(s.addedAt) || Date.now(),
        parts,
      };
    })
    .filter((x): x is UserSet => x !== null);

  const rawSettings =
    obj.settings && typeof obj.settings === 'object'
      ? (obj.settings as Record<string, unknown>)
      : {};

  const activeProfileId =
    typeof obj.activeProfileId === 'string' &&
    profiles.some((p) => p.id === obj.activeProfileId)
      ? obj.activeProfileId
      : profiles[0].id;

  return {
    version: 1,
    appName: APP_NAME,
    syncedAt:
      typeof obj.syncedAt === 'string' ? obj.syncedAt : new Date().toISOString(),
    activeProfileId,
    profiles,
    sets,
    settings: {
      useCorsProxyFallback:
        typeof rawSettings.useCorsProxyFallback === 'boolean'
          ? rawSettings.useCorsProxyFallback
          : true,
      soundEnabled:
        typeof rawSettings.soundEnabled === 'boolean'
          ? rawSettings.soundEnabled
          : true,
      speechEnabled:
        typeof rawSettings.speechEnabled === 'boolean'
          ? rawSettings.speechEnabled
          : false,
      includeSpares:
        typeof rawSettings.includeSpares === 'boolean'
          ? rawSettings.includeSpares
          : false,
      motionThreshold:
        typeof rawSettings.motionThreshold === 'number'
          ? rawSettings.motionThreshold
          : 1.8,
      objectThreshold:
        typeof rawSettings.objectThreshold === 'number'
          ? rawSettings.objectThreshold
          : 4.5,
      theme: rawSettings.theme === 'light' ? 'light' : 'dark',
    },
  };
}

export function mapAuthErrorToGerman(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'E-Mail oder Passwort ist falsch.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Bitte bestätige zuerst deine E-Mail-Adresse über den Link in deinem Postfach.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Für diese E-Mail-Adresse existiert bereits ein Konto. Bitte melde dich an.';
  }
  if (lower.includes('profiles_username_lower_unique') || lower.includes('duplicate key')) {
    return USERNAME_TAKEN_REGISTER_ERROR;
  }
  if (lower.includes('password should be at least')) {
    return 'Das Passwort muss mindestens 6 Zeichen lang sein.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Zu viele Versuche in kurzer Zeit. Bitte warte einen Moment und versuche es erneut.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return 'Verbindung zum Account-Server fehlgeschlagen. Bitte prüfe deine Internetverbindung oder Supabase-URL.';
  }
  return rawMessage || 'Authentifizierung fehlgeschlagen.';
}

export function summarizeAppData(data: BrickSortAppData): {
  setCount: number;
  partsFound: number;
} {
  let partsFound = 0;
  for (const s of data.sets) {
    for (const p of s.parts) {
      partsFound += p.found_qty;
    }
  }
  return {
    setCount: data.sets.length,
    partsFound,
  };
}
