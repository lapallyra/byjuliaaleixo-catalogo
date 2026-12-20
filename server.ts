import "dotenv/config";
import express from "express";
import path from "node:path";
import { dbAdmin } from "./src/server/config/firebaseAdmin.js";
import { apiRouter } from "./src/server/routes/api.js";
import { trackableLinkController } from "./src/server/controllers/trackableLinkController.js";
import { requireAdminAuth } from "./src/server/middleware/adminSession.js";

function isAllowedOrigin(origin: string, reqHost?: string): boolean {
  try {
    const url = new URL(origin);
    const hostname = url.hostname.toLowerCase();
    const requestHost = reqHost ? reqHost.split(":")[0].toLowerCase() : "";

    if (requestHost && hostname === requestHost) return true;
    if (hostname === "localhost" || hostname === "127.0.0.1") return true;
    if (hostname === "byjuliaaleixo.online" || hostname.endsWith(".byjuliaaleixo.online")) return true;
    if (hostname.endsWith(".vercel.app")) return true;
    if (hostname.endsWith(".run.app")) return true;
    if (hostname.endsWith(".aistudio.google.com") || hostname.endsWith(".googleusercontent.com")) return true;
    if (hostname.endsWith(".web.app") || hostname.endsWith(".firebaseapp.com")) return true;
    return false;
  } catch {
    return false;
  }
}

export async function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  // Handle CORS and OPTIONS preflight BEFORE mounting API routers
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const forwardedHost = typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"]
      : req.headers.host;

    if (typeof origin === "string" && isAllowedOrigin(origin, forwardedHost)) {
      res.header("Access-Control-Allow-Origin", origin);
      res.header("Vary", "Origin");
      res.header("Access-Control-Allow-Credentials", "true");
    }

    res.header("Access-Control-Allow-Methods", "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS");
    res.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, Content-Length, X-Requested-With, Accept"
    );

    if (req.method === "OPTIONS") {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // Add JSON body parsing middleware
  app.use(express.json({ limit: "2mb" }));

  // Public Short Link Redirect Engine (registered before SPA / static fallbacks)
  app.get("/r/:codigo", trackableLinkController.redirectByCode);

  // Lightweight health/warmup endpoint for client connectivity checks
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // Mount Checkout and Payment modular routers
  app.use("/api", apiRouter);


  app.post("/api/telegram/send", requireAdminAuth, async (req, res) => {
    try {
      const { type, message } = req.body || {};
      if (typeof message !== "string" || !message.trim() || message.length > 4000) {
        return res.status(400).json({ error: "Mensagem inválida ou excede o limite permitido." });
      }
      const token = process.env.TELEGRAM_BOT_TOKEN;
      const chatId = process.env.TELEGRAM_CHAT_ID;

      if (!token || !chatId) {
        return res.status(503).json({
          success: false,
          code: "TELEGRAM_NOT_CONFIGURED",
          error: "Notificações do Telegram não configuradas no servidor.",
        });
      }

      // Read config from Firestore using Admin SDK (bypassing security rules)
      const configDoc = await dbAdmin.collection('system_notifications').doc('settings').get();
      const tgConfig = configDoc.exists ? configDoc.data() : null;

      if (tgConfig) {
        if (!tgConfig.telegram_enabled) {
          return res.json({ success: true, status: 'disabled_by_config' });
        }
        
        // Check specific preferences
        const preferences: Record<string, string> = {
          'new_order': 'notify_new_order',
          'payment_confirmed': 'notify_payment_confirmed',
          'order_canceled': 'notify_order_canceled',
          'order_completed': 'notify_order_completed',
          'low_stock': 'notify_low_stock',
          'new_client': 'notify_new_client'
        };

        const prefKey = preferences[type];
        if (prefKey && tgConfig[prefKey] === false) {
          return res.json({ success: true, status: 'muted_by_preference' });
        }
      }

      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: message,
          parse_mode: "HTML"
        }),
      });

      if (response.ok) {
        res.json({ success: true });
      } else {
        const err = await response.text();
        res.status(response.status).json({ error: err });
      }
    } catch (error: any) {
      console.error("Error sending Telegram message:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ success: false, error: "Rota da API não encontrada." });
  });

  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.originalUrl.startsWith("/api")) {
      const status = typeof err?.status === "number" ? err.status : 500;
      console.error("[API Error]", err);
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

if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT) || 3000;
  console.log("Starting server process...");
  createApp().then(async (app) => {
    // Vite middleware for development
    if (process.env.NODE_ENV !== "production") {
      const { createServer } = await import("vite");
      const vite = await createServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: "spa",
      });
      console.log("Vite dev server created.");

      // Prevent @vite/client from opening a failing HMR WebSocket when HMR is disabled
      app.get("/@vite/client", async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest("/@vite/client");
          if (!transformed?.code) return next();
          const safeCode = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/g,
            "/* HMR WebSocket disabled in middleware mode */"
          );
          res.status(200).set({
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
          }).end(safeCode);
        } catch (err) {
          next(err);
        }
      });

      app.use(vite.middlewares);

      // Fallback for SPA routing in development
      app.get('*all', async (req, res, next) => {
        // Don't intercept API calls, short redirects, or static assets/file requests with extensions
        if (req.originalUrl.startsWith("/api") || req.originalUrl.startsWith("/r/") || req.originalUrl.includes(".")) {
          return next();
        }
        try {
          const fs = await import("node:fs");
          let template = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf-8");
          // Apply Vite HTML transforms (e.g. injecting react-refresh, etc.)
          template = await vite.transformIndexHtml(req.originalUrl, template);
          res.status(200).set({ "Content-Type": "text/html" }).end(template);
        } catch (e) {
          next(e);
        }
      });
    } else {
      // Production static serving with robust path resolution
      let distPath = path.join(process.cwd(), 'dist');
      
      // Support running from inside 'dist' directly or via custom bundlers
      if (process.cwd().endsWith('dist') || process.cwd().endsWith('dist/')) {
        distPath = process.cwd();
      } else if (typeof __dirname !== 'undefined') {
        distPath = __dirname.endsWith('dist') ? __dirname : path.join(__dirname, 'dist');
      }

      console.log(`Production mode: serving static files from resolved path: "${distPath}"`);

      app.use(express.static(distPath));
      // Use standard catch-all to guarantee direct navigation to SPA paths (e.g. /admin) never 404
      app.get('*all', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'), (err) => {
          if (err) {
            console.error(`Error sending index.html from "${distPath}":`, err);
            res.status(404).send("Error: index.html not found. Please ensure the app is fully built.");
          }
        });
      });
    }

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
    });
  });
}

