import { base64ToBytes, bytesToBase64 } from './binary';
import { type BackupEncryptionMeta, BackupError } from './types';

const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_LENGTH_BITS = 256;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 5_000_000;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

/** 校验 manifest 里的加密元信息；不合规视为损坏 / 被篡改的包。 */
export function assertEncryptionMeta(meta: unknown): asserts meta is BackupEncryptionMeta {
  if (!isRecord(meta)) {
    throw new BackupError('invalidArchive', 'Missing backup encryption metadata');
  }
  if (meta.algo !== 'AES-GCM' || meta.kdf !== 'PBKDF2' || meta.hash !== 'SHA-256') {
    throw new BackupError('invalidArchive', 'Unsupported backup encryption parameters');
  }
  if (
    typeof meta.iterations !== 'number' ||
    !Number.isSafeInteger(meta.iterations) ||
    meta.iterations < MIN_ITERATIONS ||
    meta.iterations > MAX_ITERATIONS
  ) {
    throw new BackupError('invalidArchive', 'Invalid backup encryption iterations');
  }
  if (typeof meta.salt !== 'string' || typeof meta.iv !== 'string') {
    throw new BackupError('invalidArchive', 'Missing backup encryption salt or iv');
  }
  let salt: Uint8Array;
  let iv: Uint8Array;
  try {
    salt = base64ToBytes(meta.salt);
    iv = base64ToBytes(meta.iv);
  } catch {
    throw new BackupError('invalidArchive', 'Malformed backup encryption salt or iv');
  }
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES) {
    throw new BackupError('invalidArchive', 'Invalid backup encryption salt or iv length');
  }
}

async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(password)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: KEY_LENGTH_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptPayload(
  plaintext: Uint8Array,
  password: string,
): Promise<{ ciphertext: Uint8Array; meta: BackupEncryptionMeta }> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const buffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintext),
  );
  return {
    ciphertext: new Uint8Array(buffer),
    meta: {
      algo: 'AES-GCM',
      kdf: 'PBKDF2',
      hash: 'SHA-256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
    },
  };
}

export async function decryptPayload(
  ciphertext: Uint8Array,
  password: string,
  meta: BackupEncryptionMeta,
): Promise<Uint8Array> {
  assertEncryptionMeta(meta);
  const salt = base64ToBytes(meta.salt);
  const iv = base64ToBytes(meta.iv);
  const key = await deriveKey(password, salt, meta.iterations);
  try {
    const buffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext),
    );
    return new Uint8Array(buffer);
  } catch {
    throw new BackupError('wrongPassword', 'Wrong backup password or corrupted payload');
  }
}
