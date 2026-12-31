import crypto from "node:crypto";
import type { Request, Response } from "express";
import { FieldValue } from "firebase-admin/firestore";
import { resolveServerPublicOrigin } from "@lapallyra/domain-rules";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import type {
  CreateTrackableLinkDTO,
  TrackableDeviceType,
  TrackableLink,
  TrackableLinkChannelHint,
  TrackableLinkEvent,
  TrackableLinkGeo,
  UpdateTrackableLinkDTO,
} from "@lapallyra/contracts";

const COLLECTION_LINKS = "trackable_links";
const SUBCOLLECTION_EVENTS = "events";
const SUBCOLLECTION_DAILY_UNIQUES = "daily_uniques";

// Unambiguous Crockford-like alphabet (excludes 0, O, 1, I)
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{2,23}$/;
const ALLOWED_CHANNELS: TrackableLinkChannelHint[] = [
  "general",
  "nfc",
  "qrcode",
  "instagram",
  "whatsapp",
  "print",
];

const DEFAULT_ALLOWED_EXTERNAL_HOSTS = new Set([
  "byjuliaaleixo.online",
  "www.byjuliaaleixo.online",
  "admin.byjuliaaleixo.online",
  "wa.me",
  "api.whatsapp.com",
  "instagram.com",
  "www.instagram.com",
]);

// Short in-memory anti-flood window (prevents rapid double taps / F5 from inflating clicks)
const FLOOD_WINDOW_MS = 5000;
const recentClickGuard = new Map<string, number>();

// Lightweight IP rate limit for /r/:codigo
const REDIRECT_RATE_WINDOW_MS = 60 * 1000;
const REDIRECT_RATE_MAX_REQ = 120;
const redirectRateCounter = new Map<string, { count: number; resetAt: number }>();

export function normalizeLinkCode(raw: string): string {
  return String(raw || "").trim().toUpperCase();
}

export function isValidLinkCode(code: string): boolean {
  return CODE_REGEX.test(code);
}

export function generateShortCode(length: number = 6): string {
  const bytes = crypto.randomBytes(length);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

function getAllowedExternalHosts(extraHosts: string[] = []): Set<string> {
  const hosts = new Set<string>(DEFAULT_ALLOWED_EXTERNAL_HOSTS);
  const envHosts = (process.env.ALLOWED_REDIRECT_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  for (const h of envHosts) hosts.add(h);
  for (const h of extraHosts) {
    if (h) hosts.add(h.trim().toLowerCase());
  }
  return hosts;
}

/**
 * Validates and normalizes destinationUrl against Open Redirect and XSS schemes.
 * Allows:
 *  - Internal paths starting with a single '/' (e.g., /loja, /kits, /promocao/mae)
 *  - External HTTPS URLs whose hostname matches the explicit brand/partner allowlist
 */
export function validateDestinationUrl(
  rawUrl: string,
  extraAllowedHosts: string[] = []
): { valid: boolean; normalizedUrl?: string; reason?: string } {
  if (typeof rawUrl !== "string") {
    return { valid: false, reason: "URL de destino deve ser uma string." };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { valid: false, reason: "URL de destino vazia ou excede o limite de 2048 caracteres." };
  }

  // Block control characters, backslashes, or protocol-relative bypasses
  if (/[\r\n\t\0\\]/.test(trimmed)) {
    return { valid: false, reason: "URL de destino contém caracteres inválidos." };
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file:")
  ) {
    return { valid: false, reason: "Esquema de URL não permitido." };
  }

  if (trimmed.startsWith("//")) {
    return { valid: false, reason: "URLs protocol-relative ('//') não são permitidas." };
  }

  // Internal relative path
  if (trimmed.startsWith("/")) {
    try {
      const parsed = new URL(trimmed, "https://internal.local");
      if (parsed.origin !== "https://internal.local") {
        return { valid: false, reason: "Caminho interno inválido." };
      }
      return {
        valid: true,
        normalizedUrl: `${parsed.pathname}${parsed.search}${parsed.hash}`,
      };
    } catch {
      return { valid: false, reason: "Caminho interno malformado." };
    }
  }

  // External HTTPS URL strictly checked against allowlist
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return { valid: false, reason: "URLs externas devem usar HTTPS." };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, reason: "Credenciais embutidas na URL não são permitidas." };
    }

    const hostname = parsed.hostname.toLowerCase();
    const allowedHosts = getAllowedExternalHosts(extraAllowedHosts);
    if (!allowedHosts.has(hostname)) {
      return {
        valid: false,
        reason: `Domínio externo não autorizado para redirecionamento: ${hostname}`,
      };
    }

    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, reason: "URL de destino inválida." };
  }
}

export interface ParsedUserAgent {
  deviceType: TrackableDeviceType;
  os: string;
  browser: string;
  isBot: boolean;
}

const BOT_UA_PATTERN =
  /facebookexternalhit|facebot|meta-externalagent|whatsapp|telegrambot|twitterbot|slackbot|discordbot|linkedinbot|pinterestbot|googlebot|bingbot|applebot|yandexbot|baiduspider|duckduckbot|curl\/|wget\/|python-requests|axios\/|node-fetch|postmanruntime|headlesschrome|lighthouse|bot\b|crawler|spider|preview/i;

export function parseUserAgent(uaRaw?: string): ParsedUserAgent {
  const ua = (uaRaw || "").trim();
  if (!ua) {
    return { deviceType: "unknown", os: "Desconhecido", browser: "Desconhecido", isBot: false };
  }

  // Note: Instagram in-app mobile browser sends "Mozilla/5.0 ... Instagram ..."
  // Only classify as bot if it matches known preview/crawler patterns
  const isBot = BOT_UA_PATTERN.test(ua);
  if (isBot) {
    return { deviceType: "bot", os: "Bot", browser: "Crawler/Preview", isBot: true };
  }

  let os = "Outro";
  if (/iphone|ipad|ipod/i.test(ua)) os = "iOS";
  else if (/android/i.test(ua)) os = "Android";
  else if (/windows/i.test(ua)) os = "Windows";
  else if (/mac os x|macintosh/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  let deviceType: TrackableDeviceType = "desktop";
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = "tablet";
  } else if (/mobile|iphone|ipod|android.*mobile|iemobile|blackberry/i.test(ua)) {
    deviceType = "mobile";
  }

  let browser = "Outro";
  if (/instagram/i.test(ua)) browser = "Instagram In-App";
  else if (/fban|fbav/i.test(ua)) browser = "Facebook In-App";
  else if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\/|opera/i.test(ua)) browser = "Opera";
  else if (/crios|chrome/i.test(ua) && !/edg\//i.test(ua)) browser = "Chrome";
  else if (/fxios|firefox/i.test(ua)) browser = "Firefox";
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = "Safari";

  return { deviceType, os, browser, isBot: false };
}

export function shouldSkipTracking(req: Request, parsedUa: ParsedUserAgent): boolean {
  if (req.method !== "GET") return true;
  if (parsedUa.isBot) return true;

  const purpose = String(req.get("purpose") || "").toLowerCase();
  const secPurpose = String(req.get("sec-purpose") || "").toLowerCase();
  const xPurpose = String(req.get("x-purpose") || "").toLowerCase();
  const xMoz = String(req.get("x-moz") || "").toLowerCase();

  if (
    purpose.includes("prefetch") ||
    purpose.includes("preview") ||
    secPurpose.includes("prefetch") ||
    secPurpose.includes("preview") ||
    xPurpose.includes("preview") ||
    xMoz.includes("prefetch")
  ) {
    return true;
  }

  return false;
}

export function extractReferrerDomain(req: Request): string | null {
  const rawRef = req.get("referer") || req.get("referrer");
  if (!rawRef || typeof rawRef !== "string") return null;

  try {
    const parsed = new URL(rawRef);
    const hostname = parsed.hostname.trim().toLowerCase();
    return hostname ? hostname.slice(0, 255) : null;
  } catch {
    return null;
  }
}

function decodeGeoHeader(value: string | string[] | undefined): string | undefined {
  if (!value || Array.isArray(value)) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    return decodeURIComponent(trimmed).slice(0, 80);
  } catch {
    return trimmed.slice(0, 80);
  }
}

export function extractApproxGeo(req: Request): TrackableLinkGeo | null {
  const country =
    decodeGeoHeader(req.headers["x-vercel-ip-country"]) ||
    decodeGeoHeader(req.headers["cf-ipcountry"]);
  const region = decodeGeoHeader(req.headers["x-vercel-ip-country-region"]);
  const city = decodeGeoHeader(req.headers["x-vercel-ip-city"]);

  if (!country && !region && !city) return null;

  const geo: TrackableLinkGeo = {};
  if (country && country !== "XX") geo.country = country;
  if (region) geo.region = region;
  if (city) geo.city = city;

  return Object.keys(geo).length > 0 ? geo : null;
}

let devEphemeralLinkHashSecret: string | null = null;
let warnedMissingLinkHashSecret = false;

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

function getHashSecret(): string | null {
  const explicit = process.env.LINK_HASH_SECRET?.trim() || process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit) return explicit;

  if (isProductionRuntime()) {
    if (!warnedMissingLinkHashSecret) {
      warnedMissingLinkHashSecret = true;
      console.warn(
        "[TrackableLinks] LINK_HASH_SECRET (e ADMIN_SESSION_SECRET) não definido em produção; hash diário de visitantes únicos desativado até configuração."
      );
    }
    return null;
  }

  if (!devEphemeralLinkHashSecret) {
    devEphemeralLinkHashSecret = crypto.randomBytes(32).toString("hex");
    if (!warnedMissingLinkHashSecret) {
      warnedMissingLinkHashSecret = true;
      console.warn(
        "[TrackableLinks] LINK_HASH_SECRET não definido em desenvolvimento; usando segredo efêmero local em memória."
      );
    }
  }
  return devEphemeralLinkHashSecret;
}

/**
 * Generates an irreversible daily HMAC hash from IP + coarse UA without storing raw IP anywhere.
 * Returns null in production when LINK_HASH_SECRET / ADMIN_SESSION_SECRET is not configured.
 */
export function computeDailyVisitorHash(
  ip: string,
  parsedUa: ParsedUserAgent,
  dateKey: string = new Date().toISOString().slice(0, 10)
): string | null {
  const secret = getHashSecret();
  if (!secret) return null;
  const dailySecret = `${secret}:${dateKey}`;
  const input = `${ip || "unknown"}|${parsedUa.deviceType}|${parsedUa.os}|${parsedUa.browser}`;
  return crypto.createHmac("sha256", dailySecret).update(input).digest("hex").slice(0, 24);
}

function isFloodDuplicate(guardKey: string): boolean {
  const now = Date.now();
  // Prune expired entries occasionally to bound memory
  if (recentClickGuard.size > 2000) {
    for (const [k, exp] of recentClickGuard.entries()) {
      if (now > exp) recentClickGuard.delete(k);
    }
  }
  const expiresAt = recentClickGuard.get(guardKey);
  if (expiresAt && now < expiresAt) {
    return true;
  }
  recentClickGuard.set(guardKey, now + FLOOD_WINDOW_MS);
  return false;
}

function isRedirectRateLimited(req: Request): boolean {
  const ipHash = crypto
    .createHash("sha256")
    .update(req.ip || "unknown")
    .digest("hex")
    .slice(0, 16);
  const now = Date.now();
  if (redirectRateCounter.size > 5000) {
    for (const [k, rec] of redirectRateCounter.entries()) {
      if (now > rec.resetAt) redirectRateCounter.delete(k);
    }
  }

  const record = redirectRateCounter.get(ipHash);
  if (!record || now > record.resetAt) {
    redirectRateCounter.set(ipHash, { count: 1, resetAt: now + REDIRECT_RATE_WINDOW_MS });
    return false;
  }
  record.count += 1;
  return record.count > REDIRECT_RATE_MAX_REQ;
}

async function recordLinkAccess(
  code: string,
  req: Request,
  parsedUa: ParsedUserAgent,
  visitorDailyHash: string
): Promise<void> {
  const dateKey = new Date().toISOString().slice(0, 10);
  const linkRef = dbAdmin.collection(COLLECTION_LINKS).doc(code);
  const uniqueRef = linkRef.collection(SUBCOLLECTION_DAILY_UNIQUES).doc(`${dateKey}_${visitorDailyHash}`);
  const eventRef = linkRef.collection(SUBCOLLECTION_EVENTS).doc();

  let isNewUnique = false;
  try {
    await uniqueRef.create({
      dateKey,
      createdAt: FieldValue.serverTimestamp(),
    });
    isNewUnique = true;
  } catch (err: any) {
    // Firestore ALREADY_EXISTS error code is 6
    if (err?.code !== 6 && !String(err?.message || "").includes("ALREADY_EXISTS")) {
      console.error(`[TrackableLinks] Erro ao verificar unique diário para ${code}:`, err);
    }
  }

  const eventPayload: Omit<TrackableLinkEvent, "id"> = {
    code,
    accessedAt: FieldValue.serverTimestamp(),
    deviceType: parsedUa.deviceType,
    os: parsedUa.os,
    browser: parsedUa.browser,
    referrerDomain: extractReferrerDomain(req),
    geo: extractApproxGeo(req),
    visitorDailyHash,
  };

  await Promise.allSettled([
    linkRef.update({
      totalClicks: FieldValue.increment(1),
      ...(isNewUnique ? { uniqueVisitorsEstimate: FieldValue.increment(1) } : {}),
      lastAccessedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }),
    eventRef.set(eventPayload),
  ]);
}

function setNoCacheRedirectHeaders(res: Response): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
}

function sanitizeChannelHint(value: unknown): TrackableLinkChannelHint {
  if (typeof value === "string" && (ALLOWED_CHANNELS as string[]).includes(value)) {
    return value as TrackableLinkChannelHint;
  }
  return "general";
}

function isFirestorePermissionError(error: any): boolean {
  return (
    error?.code === 7 ||
    String(error?.message || "").includes("PERMISSION_DENIED")
  );
}

function resolveRedirectTarget(req: Request, destination: string): string {
  const clean = String(destination || "/").trim() || "/";
  if (/^https?:\/\//i.test(clean)) return clean;
  const normalizedPath = clean.startsWith("/") ? clean : `/${clean}`;
  const publicOrigin = resolveServerPublicOrigin(req);
  return `${publicOrigin}${normalizedPath}`;
}

export const trackableLinkController = {
  /**
   * Public Route: GET /r/:codigo
   * Resolves short code, logs privacy-minimized access (no raw IP), and HTTP 302 redirects.
   */
  redirectByCode: async (req: Request, res: Response): Promise<void> => {
    setNoCacheRedirectHeaders(res);

    if (isRedirectRateLimited(req)) {
      res.status(429).send("Muitas requisições em sequência. Tente novamente em instantes.");
      return;
    }

    const code = normalizeLinkCode(req.params.codigo as string);
    if (!isValidLinkCode(code)) {
      res.redirect(302, resolveRedirectTarget(req, "/"));
      return;
    }

    try {
      const snap = await dbAdmin.collection(COLLECTION_LINKS).doc(code).get();
      if (!snap.exists) {
        res.redirect(302, resolveRedirectTarget(req, "/"));
        return;
      }

      const data = snap.data() as TrackableLink;
      if (!data || data.active !== true) {
        res.redirect(302, resolveRedirectTarget(req, "/"));
        return;
      }

      const requestHost = req.hostname ? [req.hostname] : [];
      const validation = validateDestinationUrl(data.destinationUrl, requestHost);
      if (!validation.valid || !validation.normalizedUrl) {
        console.warn(`[TrackableLinks] Destino bloqueado por segurança no link ${code}: ${validation.reason}`);
        res.redirect(302, resolveRedirectTarget(req, "/"));
        return;
      }

      const parsedUa = parseUserAgent(req.get("user-agent"));
      if (!shouldSkipTracking(req, parsedUa)) {
        const visitorDailyHash = computeDailyVisitorHash(req.ip || "unknown", parsedUa);
        if (visitorDailyHash) {
          const guardKey = `${code}:${visitorDailyHash}`;
          if (!isFloodDuplicate(guardKey)) {
            // Bound tracking latency so redirects stay fast even under transient Firestore spikes
            await Promise.race([
              recordLinkAccess(code, req, parsedUa, visitorDailyHash),
              new Promise<void>((resolve) => setTimeout(resolve, 600)),
            ]);
          }
        }
      }

      res.redirect(302, resolveRedirectTarget(req, validation.normalizedUrl));
    } catch (error) {
      console.error(`[TrackableLinks] Falha ao processar /r/${code}:`, error);
      res.redirect(302, resolveRedirectTarget(req, "/"));
    }
  },

  /**
   * Protected Admin Route: GET /api/admin/links
   */
  listLinks: async (req: Request, res: Response): Promise<void> => {
    try {
      const campaign = typeof req.query.campaign === "string" ? req.query.campaign.trim() : "";
      const activeParam = typeof req.query.active === "string" ? req.query.active : "";
      const limitRaw = Number(req.query.limit);
      const pageLimit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 100 ? Math.floor(limitRaw) : 25;
      const cursor = typeof req.query.cursor === "string" ? normalizeLinkCode(req.query.cursor) : "";

      let q: FirebaseFirestore.Query = dbAdmin.collection(COLLECTION_LINKS);

      if (campaign) {
        q = q.where("campaign", "==", campaign);
      }
      if (activeParam === "true" || activeParam === "false") {
        q = q.where("active", "==", activeParam === "true");
      }

      q = q.orderBy("createdAt", "desc").limit(pageLimit);

      if (cursor && isValidLinkCode(cursor)) {
        const cursorDoc = await dbAdmin.collection(COLLECTION_LINKS).doc(cursor).get();
        if (cursorDoc.exists) {
          q = q.startAfter(cursorDoc);
        }
      }

      const snap = await q.get();
      const links = snap.docs.map((doc) => ({ code: doc.id, ...doc.data() })) as TrackableLink[];
      const nextCursor = snap.docs.length === pageLimit ? snap.docs[snap.docs.length - 1].id : null;

      res.status(200).json({ success: true, links, nextCursor });
    } catch (error: any) {
      console.error("[trackableLinkController.listLinks] Error:", error);
      const message = isFirestorePermissionError(error)
        ? "Credenciais do Firebase Admin ausentes ou sem permissão no Firestore (configure GOOGLE_APPLICATION_CREDENTIALS ou FIREBASE_SERVICE_ACCOUNT_KEY)."
        : "Erro ao listar links rastreáveis.";
      res.status(500).json({ success: false, error: message });
    }
  },

  /**
   * Protected Admin Route: POST /api/admin/links
   */
  createLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body || {}) as CreateTrackableLinkDTO;
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 120) {
        res.status(400).json({ success: false, error: "Nome do link inválido (1 a 120 caracteres)." });
        return;
      }

      const requestHost = req.hostname ? [req.hostname] : [];
      const destCheck = validateDestinationUrl(body.destinationUrl, requestHost);
      if (!destCheck.valid || !destCheck.normalizedUrl) {
        res.status(400).json({ success: false, error: destCheck.reason || "URL de destino inválida." });
        return;
      }

      const campaign =
        typeof body.campaign === "string" && body.campaign.trim()
          ? body.campaign.trim().slice(0, 100)
          : null;
      const channelHint = sanitizeChannelHint(body.channelHint);
      const active = body.active !== undefined ? Boolean(body.active) : true;

      let chosenCode = "";
      if (body.customCode) {
        const candidate = normalizeLinkCode(body.customCode);
        if (!isValidLinkCode(candidate)) {
          res.status(400).json({
            success: false,
            error: "Código curto inválido. Use apenas letras, números, '-' ou '_' (3 a 24 caracteres).",
          });
          return;
        }
        chosenCode = candidate;
      }

      const basePayload = {
        name,
        destinationUrl: destCheck.normalizedUrl,
        campaign,
        channelHint,
        active,
        totalClicks: 0,
        uniqueVisitorsEstimate: 0,
        lastAccessedAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      const maxAttempts = chosenCode ? 1 : 5;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const code = chosenCode || generateShortCode(6);
        try {
          await dbAdmin
            .collection(COLLECTION_LINKS)
            .doc(code)
            .create({
              code,
              ...basePayload,
            });
          const createdSnap = await dbAdmin.collection(COLLECTION_LINKS).doc(code).get();
          res.status(201).json({
            success: true,
            link: { code, ...createdSnap.data() },
          });
          return;
        } catch (err: any) {
          const alreadyExists = err?.code === 6 || String(err?.message || "").includes("ALREADY_EXISTS");
          if (alreadyExists && chosenCode) {
            res.status(409).json({ success: false, error: `O código '${chosenCode}' já está em uso.` });
            return;
          }
          if (!alreadyExists || attempt === maxAttempts - 1) {
            throw err;
          }
        }
      }
    } catch (error: any) {
      console.error("[trackableLinkController.createLink] Error:", error);
      const message = isFirestorePermissionError(error)
        ? "Credenciais do Firebase Admin ausentes ou sem permissão no Firestore (configure GOOGLE_APPLICATION_CREDENTIALS ou FIREBASE_SERVICE_ACCOUNT_KEY)."
        : "Erro interno ao criar link rastreável.";
      res.status(500).json({ success: false, error: message });
    }
  },

  /**
   * Protected Admin Route: PATCH /api/admin/links/:code
   */
  updateLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const code = normalizeLinkCode(req.params.code as string);
      if (!isValidLinkCode(code)) {
        res.status(400).json({ success: false, error: "Código de link inválido." });
        return;
      }

      const docRef = dbAdmin.collection(COLLECTION_LINKS).doc(code);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Link não encontrado." });
        return;
      }

      const body = (req.body || {}) as UpdateTrackableLinkDTO;
      const updates: Record<string, any> = {
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (body.name !== undefined) {
        const name = String(body.name).trim();
        if (!name || name.length > 120) {
          res.status(400).json({ success: false, error: "Nome do link inválido." });
          return;
        }
        updates.name = name;
      }

      if (body.destinationUrl !== undefined) {
        const requestHost = req.hostname ? [req.hostname] : [];
        const destCheck = validateDestinationUrl(body.destinationUrl, requestHost);
        if (!destCheck.valid || !destCheck.normalizedUrl) {
          res.status(400).json({ success: false, error: destCheck.reason || "URL de destino inválida." });
          return;
        }
        updates.destinationUrl = destCheck.normalizedUrl;
      }

      if (body.campaign !== undefined) {
        updates.campaign =
          typeof body.campaign === "string" && body.campaign.trim()
            ? body.campaign.trim().slice(0, 100)
            : null;
      }

      if (body.channelHint !== undefined) {
        updates.channelHint = body.channelHint === null ? null : sanitizeChannelHint(body.channelHint);
      }

      if (body.active !== undefined) {
        updates.active = Boolean(body.active);
      }

      await docRef.update(updates);
      const updatedSnap = await docRef.get();

      res.status(200).json({
        success: true,
        link: { code, ...updatedSnap.data() },
      });
    } catch (error: any) {
      console.error("[trackableLinkController.updateLink] Error:", error);
      const message = isFirestorePermissionError(error)
        ? "Credenciais do Firebase Admin ausentes ou sem permissão no Firestore (configure GOOGLE_APPLICATION_CREDENTIALS ou FIREBASE_SERVICE_ACCOUNT_KEY)."
        : "Erro interno ao atualizar link.";
      res.status(500).json({ success: false, error: message });
    }
  },

  /**
   * Protected Admin Route: GET /api/admin/links/:code/events
   */
  getLinkEvents: async (req: Request, res: Response): Promise<void> => {
    try {
      const code = normalizeLinkCode(req.params.code as string);
      if (!isValidLinkCode(code)) {
        res.status(400).json({ success: false, error: "Código de link inválido." });
        return;
      }

      const linkRef = dbAdmin.collection(COLLECTION_LINKS).doc(code);
      const linkSnap = await linkRef.get();
      if (!linkSnap.exists) {
        res.status(404).json({ success: false, error: "Link não encontrado." });
        return;
      }

      const limitRaw = Number(req.query.limit);
      const eventsLimit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 100 ? Math.floor(limitRaw) : 50;

      const eventsSnap = await linkRef
        .collection(SUBCOLLECTION_EVENTS)
        .orderBy("accessedAt", "desc")
        .limit(eventsLimit)
        .get();

      const recentEvents = eventsSnap.docs.map((doc) => {
        const data = doc.data() as TrackableLinkEvent;
        const { visitorDailyHash: _omitted, ...safeEvent } = data;
        return {
          id: doc.id,
          ...safeEvent,
        };
      }) as TrackableLinkEvent[];

      res.status(200).json({
        success: true,
        link: { code, ...linkSnap.data() },
        events: recentEvents,
      });
    } catch (error: any) {
      console.error("[trackableLinkController.getLinkEvents] Error:", error);
      const message = isFirestorePermissionError(error)
        ? "Credenciais do Firebase Admin ausentes ou sem permissão no Firestore (configure GOOGLE_APPLICATION_CREDENTIALS ou FIREBASE_SERVICE_ACCOUNT_KEY)."
        : "Erro interno ao consultar histórico do link.";
      res.status(500).json({ success: false, error: message });
    }
  },
};
