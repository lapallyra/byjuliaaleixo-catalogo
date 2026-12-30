// Web Crypto helpers for the Admin-only protected IndexedDB vault.
// Uses PBKDF2-SHA256 (600,000 iterations, OWASP recommended) and AES-256-GCM with random IV per record.
// Keys remain strictly in memory and are never persisted in plaintext.

export const PBKDF2_ITERATIONS_LEGACY = 100_000;
export const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface EncryptedEnvelope {
  v: 1;
  iv: string; // base64
  ct: string; // base64
}

export interface PinVerifierRecord {
  salt: string; // base64
  verifier: string; // base64 SHA-256(derivedKeyBytes || "madrinha_verify")
  iterations: number;
}

export interface PassphraseValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateOfflinePassphrase(raw: string): PassphraseValidationResult {
  const value = String(raw || "").trim();
  if (!value) {
    return {
      valid: false,
      reason: "Informe uma senha ou frase de acesso forte para o cofre offline.",
    };
  }
  if (/^\d+$/.test(value)) {
    return {
      valid: false,
      reason:
        "Não use apenas números ou o PIN administrativo de 4 dígitos. Utilize uma senha forte com letras ou uma frase de acesso.",
    };
  }
  if (value.length < 10) {
    return {
      valid: false,
      reason:
        "A senha ou frase de acesso offline deve ter pelo menos 10 caracteres (independente do PIN de 4 dígitos).",
    };
  }
  if (/^(.)\1+$/.test(value)) {
    return {
      valid: false,
      reason: "Evite repetir o mesmo caractere. Use uma senha ou frase mais segura.",
    };
  }

  const lower = value.toLowerCase();
  const weakSubstrings = ["123456", "qwerty", "senha", "password", "admin123", "madrinha123"];
  if (weakSubstrings.some((w) => lower === w || (value.length < 14 && lower.includes(w)))) {
    return {
      valid: false,
      reason: "Essa senha é muito comum. Escolha uma senha ou frase mais forte e exclusiva.",
    };
  }

  const hasLower = /[a-zà-öø-ÿ]/.test(value);
  const hasUpper = /[A-ZÀ-ÖØ-Þ]/.test(value);
  const hasDigit = /\d/.test(value);
  const hasSymbol = /[^a-zA-ZÀ-ÿ0-9\s]/.test(value);
  const classCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  const wordCount = value.split(/\s+/).filter(Boolean).length;

  const isValidPassphrase = value.length >= 14 && wordCount >= 2;
  const isValidStrongPassword = (value.length >= 10 && classCount >= 3) || (value.length >= 12 && classCount >= 2);

  if (!isValidPassphrase && !isValidStrongPassword) {
    return {
      valid: false,
      reason:
        "Combine ao menos 3 tipos entre letras maiúsculas, minúsculas, números e símbolos (10+ caracteres), ou use uma frase com 2+ palavras (14+ caracteres).",
    };
  }

  return { valid: true };
}

function getSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis === "undefined" || !globalThis.crypto?.subtle) {
    throw new Error("Criptografia do navegador indisponível neste ambiente.");
  }
  return globalThis.crypto.subtle;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function generateRandomId(prefix = "off"): string {
  if (typeof globalThis !== "undefined" && typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  const arr = new Uint8Array(16);
  globalThis.crypto.getRandomValues(arr);
  const hex = Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${prefix}_${hex}`;
}

export async function generateDeviceKeyMaterial(): Promise<string> {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

export async function deriveAesKeyFromSecret(
  secret: string,
  saltBase64: string,
  iterations = PBKDF2_ITERATIONS
): Promise<{ key: CryptoKey; rawHashVerifier: string }> {
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const saltBytes = base64ToBytes(saltBase64);
  const derivedBits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    256
  );

  const key = await subtle.importKey(
    "raw",
    derivedBits,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );

  const tagBytes = enc.encode(":madrinha_offline_verify_v1");
  const rawBytes = new Uint8Array(derivedBits);
  const combined = new Uint8Array(rawBytes.length + tagBytes.length);
  combined.set(rawBytes, 0);
  combined.set(tagBytes, rawBytes.length);
  const digest = await subtle.digest("SHA-256", toArrayBuffer(combined));
  return {
    key,
    rawHashVerifier: bytesToBase64(new Uint8Array(digest)),
  };
}

export async function createPinKeyMaterial(
  passphrase: string,
  userId: string,
  deviceId: string,
  options?: { iterations?: number; skipStrengthValidation?: boolean }
): Promise<{ key: CryptoKey; pinRecord: PinVerifierRecord }> {
  const cleanSecret = String(passphrase || "").trim();
  if (!options?.skipStrengthValidation) {
    const check = validateOfflinePassphrase(cleanSecret);
    if (!check.valid) {
      throw new Error(check.reason || "Senha ou frase de acesso offline inválida.");
    }
  } else if (cleanSecret.length < 4) {
    throw new Error("A chave de acesso offline deve ter pelo menos 4 caracteres.");
  }

  const iterations = options?.iterations ?? PBKDF2_ITERATIONS;
  const saltBytes = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(saltBytes);
  const salt = bytesToBase64(saltBytes);
  const scopedSecret = `${userId}::${deviceId}::${cleanSecret}`;
  const { key, rawHashVerifier } = await deriveAesKeyFromSecret(
    scopedSecret,
    salt,
    iterations
  );
  return {
    key,
    pinRecord: {
      salt,
      verifier: rawHashVerifier,
      iterations,
    },
  };
}

export const createPassphraseKeyMaterial = createPinKeyMaterial;

export async function verifyAndDerivePinKey(
  passphrase: string,
  userId: string,
  deviceId: string,
  pinRecord: PinVerifierRecord
): Promise<CryptoKey | null> {
  const cleanSecret = String(passphrase || "").trim();
  if (!cleanSecret || !pinRecord?.salt || !pinRecord?.verifier) return null;
  const scopedSecret = `${userId}::${deviceId}::${cleanSecret}`;
  const { key, rawHashVerifier } = await deriveAesKeyFromSecret(
    scopedSecret,
    pinRecord.salt,
    pinRecord.iterations || PBKDF2_ITERATIONS_LEGACY
  );
  if (rawHashVerifier.length !== pinRecord.verifier.length) return null;
  // Constant-time comparison
  let diff = 0;
  for (let i = 0; i < rawHashVerifier.length; i++) {
    diff |= rawHashVerifier.charCodeAt(i) ^ pinRecord.verifier.charCodeAt(i);
  }
  return diff === 0 ? key : null;
}

export async function encryptJsonPayload<T>(
  key: CryptoKey,
  payload: T
): Promise<EncryptedEnvelope> {
  const subtle = getSubtleCrypto();
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded)
  );
  return {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptJsonPayload<T>(
  key: CryptoKey,
  envelope: EncryptedEnvelope
): Promise<T> {
  const subtle = getSubtleCrypto();
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plainBuffer = await subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ct)
  );
  const decoded = new TextDecoder().decode(plainBuffer);
  return JSON.parse(decoded) as T;
}

export async function computeUserScopeHash(userId: string): Promise<string> {
  const subtle = getSubtleCrypto();
  const normalized = String(userId || "").trim().toLowerCase();
  const digest = await subtle.digest(
    "SHA-256",
    toArrayBuffer(new TextEncoder().encode(`madrinha_scope:${normalized}`))
  );
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
