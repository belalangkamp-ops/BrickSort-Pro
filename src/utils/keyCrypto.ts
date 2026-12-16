const LS_API_KEY_STORAGE = 'bricksort_rebrickable_api_key';

interface EncryptedPayload {
  salt: string;
  iv: string;
  ciphertext: string;
  iterations: number;
}

// AES-GCM-256 + PBKDF2-SHA256 encrypted Rebrickable API key (no plaintext key or password in source)
const ENCRYPTED_REBRICKABLE_PAYLOAD: EncryptedPayload = {
  salt: 'BzX0+NY6GYLx92OCyNWm9w==',
  iv: 'byLMMgT4OQYpsNW/',
  ciphertext:
    '5m7apYTAKojhvmUaQDWxnrlWCPD8wks+44rCm/xZffsdH0Y9I8Xx8qdMyOnxs0pP',
  iterations: 100000,
};

function base64ToBytes(b64: string): Uint8Array {
  const binary =
    typeof atob === 'function'
      ? atob(b64)
      : Buffer.from(b64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto.subtle;
  }
  throw new Error(
    'Web Crypto API (SubtleCrypto) ist in diesem Browser-Kontext nicht verfügbar.'
  );
}

export async function decryptPayloadWithPassword(
  password: string,
  payload: EncryptedPayload = ENCRYPTED_REBRICKABLE_PAYLOAD
): Promise<string> {
  const trimmed = password.trim();
  if (!trimmed) {
    throw new Error('Bitte ein Passwort eingeben.');
  }

  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const saltBytes = base64ToBytes(payload.salt);
  const ivBytes = base64ToBytes(payload.iv);
  const cipherBytes = base64ToBytes(payload.ciphertext);

  const baseKey = await subtle.importKey(
    'raw',
    enc.encode(trimmed),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: payload.iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  try {
    const plainBuffer = await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes.buffer as ArrayBuffer },
      aesKey,
      cipherBytes.buffer as ArrayBuffer
    );
    const decrypted = dec.decode(plainBuffer).trim();
    if (!decrypted) {
      throw new Error('Entschlüsselter API-Key ist leer.');
    }
    return decrypted;
  } catch {
    throw new Error(
      'Falsches Passwort. Bitte prüfe die Eingabe und versuche es erneut.'
    );
  }
}

export function getStoredRebrickableApiKey(): string {
  try {
    return (localStorage.getItem(LS_API_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveStoredRebrickableApiKey(apiKey: string): void {
  try {
    const cleaned = apiKey.trim();
    if (cleaned) {
      localStorage.setItem(LS_API_KEY_STORAGE, cleaned);
    } else {
      localStorage.removeItem(LS_API_KEY_STORAGE);
    }
  } catch {
    // ignore storage restriction errors
  }
}

export function clearStoredRebrickableApiKey(): void {
  try {
    localStorage.removeItem(LS_API_KEY_STORAGE);
  } catch {
    // ignore
  }
}
