import {
  PBKDF2_ITERATIONS,
  bytesToBase64,
  decryptJsonPayload,
  deriveAesKeyFromSecret,
  encryptJsonPayload,
  validateOfflinePassphrase,
  type EncryptedEnvelope,
} from "./adminOfflineCrypto";
import type { OfflineDraftOrder, OfflineQueueItem } from "./adminOfflineTypes";

export const VAULT_TRANSFER_FORMAT = "lapallyra-admin-vault-transfer-v1" as const;

export interface VaultTransferPayload {
  drafts: OfflineDraftOrder[];
  queueItems: OfflineQueueItem[];
  sourceOrigin: string;
  exportedAt: string;
}

export interface EncryptedVaultTransferPackage {
  format: typeof VAULT_TRANSFER_FORMAT;
  version: 1;
  userScope: string;
  sourceOrigin: string;
  exportedAt: string;
  draftsCount: number;
  pendingQueueCount: number;
  kdf: {
    algorithm: "PBKDF2-SHA256";
    iterations: number;
    salt: string;
    verifier: string;
  };
  envelope: EncryptedEnvelope;
  integrityHash: string;
}

async function computeTransferIntegrityHash(parts: {
  format: string;
  version: number;
  userScope: string;
  sourceOrigin: string;
  exportedAt: string;
  salt: string;
  verifier: string;
  iterations: number;
  iv: string;
  ct: string;
}): Promise<string> {
  const canonical = JSON.stringify([
    parts.format,
    parts.version,
    parts.userScope,
    parts.sourceOrigin,
    parts.exportedAt,
    parts.salt,
    parts.verifier,
    parts.iterations,
    parts.iv,
    parts.ct,
  ]);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeStringEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Encrypts pending drafts and sync queue items into a portable, integrity-verified
 * transfer bundle for cross-origin migration (e.g. byjuliaaleixo.online/admin -> admin.byjuliaaleixo.online).
 * Never exports plaintext records, raw keys, or auth tokens.
 */
export async function createVaultTransferBundle(params: {
  userScope: string;
  passphrase: string;
  drafts: OfflineDraftOrder[];
  queueItems: OfflineQueueItem[];
  sourceOrigin?: string;
  iterations?: number;
}): Promise<EncryptedVaultTransferPackage> {
  const cleanPassphrase = String(params.passphrase || "").trim();
  const check = validateOfflinePassphrase(cleanPassphrase);
  if (!check.valid) {
    throw new Error(check.reason || "Defina uma frase de transferência forte para proteger o pacote.");
  }

  const pendingQueue = params.queueItems.filter((item) => item.status !== "synced");
  const exportedAt = new Date().toISOString();
  const sourceOrigin =
    params.sourceOrigin ||
    (typeof window !== "undefined" && window.location?.origin ? window.location.origin : "unknown");
  const iterations = params.iterations ?? PBKDF2_ITERATIONS;

  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const salt = bytesToBase64(saltBytes);

  const scopedSecret = `${VAULT_TRANSFER_FORMAT}::${params.userScope}::${cleanPassphrase}`;
  const { key, rawHashVerifier } = await deriveAesKeyFromSecret(scopedSecret, salt, iterations);

  const payload: VaultTransferPayload = {
    drafts: params.drafts,
    queueItems: pendingQueue,
    sourceOrigin,
    exportedAt,
  };

  const envelope = await encryptJsonPayload(key, payload);
  const integrityHash = await computeTransferIntegrityHash({
    format: VAULT_TRANSFER_FORMAT,
    version: 1,
    userScope: params.userScope,
    sourceOrigin,
    exportedAt,
    salt,
    verifier: rawHashVerifier,
    iterations,
    iv: envelope.iv,
    ct: envelope.ct,
  });

  return {
    format: VAULT_TRANSFER_FORMAT,
    version: 1,
    userScope: params.userScope,
    sourceOrigin,
    exportedAt,
    draftsCount: params.drafts.length,
    pendingQueueCount: pendingQueue.length,
    kdf: {
      algorithm: "PBKDF2-SHA256",
      iterations,
      salt,
      verifier: rawHashVerifier,
    },
    envelope,
    integrityHash,
  };
}

/**
 * Verifies ownership (userScope), SHA-256 integrity, and transfer passphrase,
 * returning decrypted drafts and pending queue items ready for idempotent re-encryption on the target origin.
 */
export async function decryptVaultTransferBundle(params: {
  expectedUserScope: string;
  passphrase: string;
  rawPackage: string | EncryptedVaultTransferPackage;
}): Promise<VaultTransferPayload> {
  let pkg: EncryptedVaultTransferPackage;
  if (typeof params.rawPackage === "string") {
    try {
      pkg = JSON.parse(params.rawPackage) as EncryptedVaultTransferPackage;
    } catch {
      throw new Error("Arquivo de transferência inválido (JSON malformado).");
    }
  } else {
    pkg = params.rawPackage;
  }

  if (
    !pkg ||
    pkg.format !== VAULT_TRANSFER_FORMAT ||
    pkg.version !== 1 ||
    !pkg.kdf?.salt ||
    !pkg.kdf?.verifier ||
    !pkg.envelope?.iv ||
    !pkg.envelope?.ct ||
    !pkg.integrityHash
  ) {
    throw new Error("Formato de pacote do cofre offline não reconhecido.");
  }

  if (!timingSafeStringEquals(String(pkg.userScope || ""), String(params.expectedUserScope || ""))) {
    throw new Error(
      "Este pacote pertence a outro usuário administrativo e não pode ser importado nesta conta."
    );
  }

  const expectedHash = await computeTransferIntegrityHash({
    format: pkg.format,
    version: pkg.version,
    userScope: pkg.userScope,
    sourceOrigin: pkg.sourceOrigin,
    exportedAt: pkg.exportedAt,
    salt: pkg.kdf.salt,
    verifier: pkg.kdf.verifier,
    iterations: pkg.kdf.iterations,
    iv: pkg.envelope.iv,
    ct: pkg.envelope.ct,
  });

  if (!timingSafeStringEquals(expectedHash, String(pkg.integrityHash))) {
    throw new Error("Integridade do arquivo comprometida. Exporte um novo pacote na origem anterior.");
  }

  const cleanPassphrase = String(params.passphrase || "").trim();
  if (!cleanPassphrase) {
    throw new Error("Informe a senha/frase definida na exportação do cofre.");
  }

  const scopedSecret = `${VAULT_TRANSFER_FORMAT}::${params.expectedUserScope}::${cleanPassphrase}`;
  const { key, rawHashVerifier } = await deriveAesKeyFromSecret(
    scopedSecret,
    pkg.kdf.salt,
    pkg.kdf.iterations || PBKDF2_ITERATIONS
  );

  if (!timingSafeStringEquals(rawHashVerifier, pkg.kdf.verifier)) {
    throw new Error("Senha/frase de transferência incorreta.");
  }

  try {
    const payload = await decryptJsonPayload<VaultTransferPayload>(key, pkg.envelope);
    return {
      drafts: Array.isArray(payload?.drafts) ? payload.drafts : [],
      queueItems: Array.isArray(payload?.queueItems) ? payload.queueItems : [],
      sourceOrigin: String(payload?.sourceOrigin || pkg.sourceOrigin || ""),
      exportedAt: String(payload?.exportedAt || pkg.exportedAt || ""),
    };
  } catch {
    throw new Error("Não foi possível descriptografar o pacote de transferência.");
  }
}
