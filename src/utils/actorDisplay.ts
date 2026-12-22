export interface AdminDirectoryEntry {
  id?: string;
  uid?: string;
  name?: string | null;
  email?: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OPAQUE_UID_RE = /^[A-Za-z0-9_-]{20,}$/;

const SYSTEM_ALIASES = new Set([
  "system",
  "sistema",
  "system@erp.com",
  "automacao",
  "automação",
  "webhook",
  "cron",
  "bot",
]);

const GENERIC_ADMIN_ALIASES = new Set([
  "admin",
  "administrador",
  "madrinha admin",
  "membro da equipe",
  "equipe",
  "staff",
  "usuario",
  "usuário",
  "temp-admin-test",
]);

let cachedAdminDirectory: AdminDirectoryEntry[] = [];

export function setAdminDirectoryCache(entries: AdminDirectoryEntry[]): void {
  cachedAdminDirectory = Array.isArray(entries)
    ? entries.filter((entry) => entry && typeof entry === "object")
    : [];
}

export function getAdminDirectoryCache(): AdminDirectoryEntry[] {
  return cachedAdminDirectory;
}

export function isLikelyEmail(value?: string | null): boolean {
  const s = String(value || "").trim();
  if (!s) return false;
  return EMAIL_RE.test(s) || (s.includes("@") && !s.includes(" "));
}

function normalizeLookup(value?: string | null): string {
  return String(value || "").trim().toLowerCase();
}

export function findAdminProfileName(
  identifier: string | null | undefined,
  directory?: AdminDirectoryEntry[]
): string | null {
  const key = normalizeLookup(identifier);
  if (!key) return null;
  const list = directory && directory.length > 0 ? directory : cachedAdminDirectory;
  for (const entry of list) {
    const cleanName = String(entry?.name || "").trim();
    if (!cleanName || isLikelyEmail(cleanName)) continue;
    const entryEmail = normalizeLookup(entry?.email);
    const entryId = normalizeLookup(entry?.id);
    const entryUid = normalizeLookup(entry?.uid);
    const entryName = normalizeLookup(cleanName);
    if (key === entryEmail || key === entryId || key === entryUid || key === entryName) {
      return cleanName;
    }
  }
  return null;
}

export function getCurrentAdminDisplayName(
  user?: { uid?: string | null; email?: string | null; displayName?: string | null } | null,
  directory?: AdminDirectoryEntry[]
): string {
  if (!user) return "Administrador";
  const fromUid = findAdminProfileName(user.uid, directory);
  if (fromUid) return fromUid;
  const fromEmail = findAdminProfileName(user.email, directory);
  if (fromEmail) return fromEmail;
  const display = String(user.displayName || "").trim();
  if (display && !isLikelyEmail(display) && !GENERIC_ADMIN_ALIASES.has(display.toLowerCase())) {
    return display;
  }
  return "Administrador";
}

export interface ResolveActorOptions {
  actorType?: "admin" | "customer" | "system";
  uid?: string | null;
  email?: string | null;
  adminDirectory?: AdminDirectoryEntry[];
  customerName?: string | null;
  fallback?: string;
}

/**
 * Resolves a human-readable responsible name without ever exposing auth emails or raw UIDs.
 * - Matches registered Admin profiles dynamically by UID, email, or name.
 * - Preserves customer full name / business name.
 * - Maps automation / system aliases to "Sistema".
 * - Falls back to "Administrador" when an old admin cannot be matched.
 */
export function resolveActorDisplayName(
  rawName?: string | null,
  options: ResolveActorOptions = {}
): string {
  const { actorType, uid, email, adminDirectory, customerName, fallback } = options;
  const raw = String(rawName || "").trim();
  const rawLower = raw.toLowerCase();

  const defaultFallback =
    fallback ||
    (actorType === "customer"
      ? "Cliente"
      : actorType === "system"
        ? "Sistema"
        : "Administrador");

  // 1. Explicit automation/system identifiers
  if (
    actorType === "system" ||
    SYSTEM_ALIASES.has(rawLower) ||
    SYSTEM_ALIASES.has(normalizeLookup(email)) ||
    SYSTEM_ALIASES.has(normalizeLookup(uid))
  ) {
    return "Sistema";
  }

  // 2. Customer actor
  if (actorType === "customer") {
    const cleanCustomer = String(customerName || "").trim();
    if (raw && !isLikelyEmail(raw) && !OPAQUE_UID_RE.test(raw) && !GENERIC_ADMIN_ALIASES.has(rawLower)) {
      return raw;
    }
    if (cleanCustomer && !isLikelyEmail(cleanCustomer)) {
      return cleanCustomer;
    }
    return "Cliente";
  }

  // 3. Registered Admin profile lookup (by UID, email, or raw identifier)
  const matchedProfile =
    findAdminProfileName(uid, adminDirectory) ||
    findAdminProfileName(email, adminDirectory) ||
    findAdminProfileName(raw, adminDirectory);
  if (matchedProfile) return matchedProfile;

  // 4. Reject empty, emails, opaque UIDs, and generic placeholders -> safe fallback
  if (!raw || isLikelyEmail(raw) || GENERIC_ADMIN_ALIASES.has(rawLower) || OPAQUE_UID_RE.test(raw)) {
    return defaultFallback;
  }

  // 5. If raw matches the customer's name when actorType is unspecified, keep it
  return raw;
}
