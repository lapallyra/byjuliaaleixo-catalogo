import "dotenv/config";
import express from "express";
import {
  OFFICIAL_ALLOWED_ORIGINS,
  OFFICIAL_API_ORIGIN,
} from "@lapallyra/domain-rules";
import { apiRouter } from "./routes/api.js";
import { trackableLinkController } from "./controllers/trackableLinkController.js";
import { isProductionLikeRuntime } from "./config/securityConfig.js";
import { logSafeError } from "./utils/safeLogger.js";

const STRICT_ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "Content-Length",
  "X-Requested-With",
  "Accept",
  "Idempotency-Key",
  "X-Personalization-Session",
  "X-Request-Id",
  "X-Checkout-Token",
  "X-Review-Token",
  "X-Remaining-Slug",
  "X-Storage-Path",
  "X-Reservation-Token",
].join(", ");

const EXPOSED_RESPONSE_HEADERS = ["X-Request-Id", "Retry-After"].join(", ");

function parseConfiguredAllowedOrigins(): Set<string> {
  const allowed = new Set<string>(OFFICIAL_ALLOWED_ORIGINS);
  const raw = String(process.env.ALLOWED_ORIGINS || "").trim();
  if (!raw) return allowed;

  for (const entry of raw.split(",")) {
    const clean = entry.trim();
    if (!clean) continue;
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowed.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore invalid origin entries
    }
  }
  return allowed;
}

export function isAllowedOrigin(
  origin: string,
  reqHost?: string,
  options?: { isProduction?: boolean; extraAllowedOrigins?: string[] }
): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return false;
    }

    const normalizedOrigin = url.origin.toLowerCase();
    const hostname = url.hostname.toLowerCase();
    const requestHost = reqHost ? reqHost.split(",")[0].trim().split(":")[0].toLowerCase() : "";
    const isProduction = options?.isProduction ?? isProductionLikeRuntime();

    // 1. Official brand origins + explicitly configured ALLOWED_ORIGINS
    const configured = parseConfiguredAllowedOrigins();
    if (options?.extraAllowedOrigins) {
      for (const extra of options.extraAllowedOrigins) {
        try {
          configured.add(new URL(extra).origin.toLowerCase());
        } catch {
          // ignore
        }
      }
    }
    if (configured.has(normalizedOrigin)) {
      // Enforce HTTPS for official production domains
      if (hostname === "byjuliaaleixo.online" || hostname.endsWith(".byjuliaaleixo.online")) {
        return url.protocol === "https:";
      }
      return true;
    }

    // 2. Same-host requests (e.g. unified preview server or same-origin calls)
    if (requestHost && hostname === requestHost) {
      if (isProduction && (hostname === "byjuliaaleixo.online" || hostname.endsWith(".byjuliaaleixo.online"))) {
        return url.protocol === "https:";
      }
      return true;
    }

    // 3. Development & AI Studio preview origins (disabled in strict production unless explicitly opted-in)
    const allowPreviewOrigins =
      !isProduction || String(process.env.ALLOW_PREVIEW_ORIGINS || "").toLowerCase() === "true";

    if (allowPreviewOrigins) {
      if (hostname === "localhost" || hostname === "127.0.0.1") return true;
      if (hostname.endsWith(".run.app")) return true;
      if (hostname.endsWith(".aistudio.google.com") || hostname.endsWith(".googleusercontent.com")) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

export async function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  // Baseline security headers for API responses
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });

  // Restrictive CORS middleware compatible with www, apex, admin, api, and dev preview origins
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const forwardedHost =
      typeof req.headers["x-forwarded-host"] === "string"
        ? req.headers["x-forwarded-host"]
        : req.headers.host;

    res.header("Vary", "Origin");

    const hasOrigin = typeof origin === "string" && origin.trim().length > 0;
    const allowed = hasOrigin ? isAllowedOrigin(origin, forwardedHost) : false;

    if (allowed && typeof origin === "string") {
      res.header("Access-Control-Allow-Origin", origin);
      res.header("Access-Control-Allow-Credentials", "true");
      res.header("Access-Control-Expose-Headers", EXPOSED_RESPONSE_HEADERS);
    }

    res.header("Access-Control-Allow-Methods", "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS");
    res.header("Access-Control-Allow-Headers", STRICT_ALLOWED_HEADERS);
    res.header("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      if (hasOrigin && !allowed) {
        res.status(403).json({
          success: false,
          code: "CORS_ORIGIN_FORBIDDEN",
          error: "Origem não autorizada para esta API.",
        });
        return;
      }
      res.sendStatus(204);
      return;
    }

    next();
  });

  // Preserve raw body buffer for webhook signature audits while parsing JSON normally
  app.use(
    express.json({
      limit: "2mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    })
  );

  // Public Short Link Redirect Engine (also reachable via /r/:codigo rewrite from www/apex)
  app.get("/r/:codigo", trackableLinkController.redirectByCode);

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      ok: true,
      service: "lapallyra-api",
      apiOrigin: OFFICIAL_API_ORIGIN,
      dataSourceMode: process.env.DATA_SOURCE_MODE || "firebase",
    });
  });

  app.use("/api", apiRouter);

  app.use("/api", (_req, res) => {
    res.status(404).json({ success: false, error: "Rota da API não encontrada." });
  });

  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.originalUrl.startsWith("/api")) {
      const status = typeof err?.status === "number" ? err.status : 500;
      logSafeError("API Error", `Falha na rota ${req.method} ${req.path}`, err);
      res.status(status).json({
        success: false,
        error: status === 400 ? "Requisição inválida." : "Erro interno no servidor.",
      });
      return;
    }
    next(err);
  });

  return app;
}

const isMainEntry =
  (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) ||
  (typeof process !== "undefined" &&
    Array.isArray(process.argv) &&
    Boolean(process.argv[1]) &&
    /(?:^|[\\/])src[\\/]server\.ts$/.test(process.argv[1]));

if (isMainEntry && !process.env.VERCEL && !process.env.LAPALLYRA_EMBEDDED_API) {
  const PORT = Number(process.env.API_PORT || process.env.PORT) || 3001;
  createApp().then((app) => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`[apps/api] API server running on port ${PORT}`);
    });
  });
}
