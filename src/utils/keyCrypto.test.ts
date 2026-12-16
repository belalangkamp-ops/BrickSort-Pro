import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { decryptPayloadWithPassword } from './keyCrypto';

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

test('decryptPayloadWithPassword rejects empty and wrong passwords', async () => {
  await assert.rejects(
    () => decryptPayloadWithPassword(''),
    /Bitte ein Passwort eingeben/
  );

  await assert.rejects(
    () => decryptPayloadWithPassword('FalschesPasswort123'),
    /Falsches Passwort/
  );
});

test('decryptPayloadWithPassword decrypts valid AES-GCM payload when given matching password', async () => {
  const enc = new TextEncoder();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const testSecret = 'abcd1234abcd1234abcd1234abcd1234';
  const testPass = 'FreundeTestPass';

  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(testPass),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    enc.encode(testSecret)
  );

  const decrypted = await decryptPayloadWithPassword(testPass, {
    salt: Buffer.from(salt).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(cipherBuf).toString('base64'),
    iterations: 10000,
  });

  assert.equal(decrypted, testSecret);
});
