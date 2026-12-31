import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";

process.env.LAPALLYRA_EMBEDDED_API = "1";

import { createApp as createApiApp } from "./apps/api/src/server.js";

export async function createApp() {
  return createApiApp();
}

function isAdminSurfaceRequest(req: express.Request): boolean {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase();
  const urlPath = req.path || req.originalUrl || "/";
  if (host.startsWith("admin.")) return true;
  return urlPath === "/admin" || urlPath.startsWith("/admin/");
}

const isMainProcess =
  (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) ||
  (typeof process !== "undefined" &&
    Array.isArray(process.argv) &&
    Boolean(process.argv[1]) &&
    /(?:^|[\\/])(?:server\.ts|dist[\\/]server\.cjs)$/.test(process.argv[1]));

if (isMainProcess && !process.env.VERCEL) {
  const PORT = Number(process.env.PORT) || 3000;
  const ROOT = process.cwd();
  console.log("Starting monorepo preview/dev server...");

  createApp().then(async (app) => {
    if (process.env.NODE_ENV !== "production") {
      const { createServer } = await import("vite");
      const siteRoot = path.resolve(ROOT, "apps/site");
      const adminRoot = path.resolve(ROOT, "apps/admin");

      const siteVite = await createServer({
        configFile: path.join(siteRoot, "vite.config.ts"),
        root: siteRoot,
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: "spa",
      });

      const adminVite = await createServer({
        configFile: path.join(adminRoot, "vite.config.ts"),
        root: adminRoot,
        base: "/admin/",
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: "spa",
      });

      console.log("Isolated Vite dev middlewares mounted for apps/site and apps/admin.");

      // Strip HMR WebSocket connections when running in middleware mode
      app.get("/admin/@vite/client", async (_req, res, next) => {
        try {
          const transformed = await adminVite.transformRequest("/@vite/client");
          if (!transformed?.code) return next();
          const safeCode = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/g,
            "/* HMR WebSocket disabled in middleware mode */"
          );
          res
            .status(200)
            .set({ "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" })
            .end(safeCode);
        } catch (err) {
          next(err);
        }
      });

      app.get("/@vite/client", async (_req, res, next) => {
        try {
          const transformed = await siteVite.transformRequest("/@vite/client");
          if (!transformed?.code) return next();
          const safeCode = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/g,
            "/* HMR WebSocket disabled in middleware mode */"
          );
          res
            .status(200)
            .set({ "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" })
            .end(safeCode);
        } catch (err) {
          next(err);
        }
      });

      app.use((req, res, next) => {
        if (req.originalUrl.startsWith("/api") || req.originalUrl.startsWith("/r/")) {
          return next();
        }
        if (isAdminSurfaceRequest(req)) {
          if (req.path === "/admin") {
            req.url = "/admin/";
          }
          return adminVite.middlewares(req, res, next);
        }
        return siteVite.middlewares(req, res, next);
      });

      app.get("*all", async (req, res, next) => {
        if (req.originalUrl.startsWith("/api") || req.originalUrl.startsWith("/r/") || req.originalUrl.includes(".")) {
          return next();
        }
        try {
          if (isAdminSurfaceRequest(req)) {
            let template = fs.readFileSync(path.join(adminRoot, "index.html"), "utf-8");
            template = await adminVite.transformIndexHtml("/admin/", template);
            res.status(200).set({ "Content-Type": "text/html; charset=utf-8" }).end(template);
            return;
          }
          let template = fs.readFileSync(path.join(siteRoot, "index.html"), "utf-8");
          template = await siteVite.transformIndexHtml(req.originalUrl, template);
          res.status(200).set({ "Content-Type": "text/html; charset=utf-8" }).end(template);
        } catch (e) {
          next(e);
        }
      });
    } else {
      const siteDist = path.resolve(ROOT, "apps/site/dist");
      const adminDist = path.resolve(ROOT, "apps/admin/dist");

      const adminStatic = express.static(adminDist, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
          } else if (filePath.endsWith("sw.js")) {
            res.setHeader("Service-Worker-Allowed", "/admin");
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      });

      app.use("/admin", adminStatic);

      app.get(["/admin", "/admin/*all"], (_req, res) => {
        const indexPath = path.join(adminDist, "index.html");
        if (!fs.existsSync(indexPath)) {
          res.status(404).send("Admin build not found. Run npm run build:admin.");
          return;
        }
        res.sendFile(indexPath);
      });

      app.use(
        express.static(siteDist, {
          setHeaders: (res, filePath) => {
            if (filePath.endsWith(".webmanifest")) {
              res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
            }
          },
        })
      );

      app.get("*all", (req, res, next) => {
        if (req.originalUrl.startsWith("/api") || req.originalUrl.startsWith("/r/")) {
          return next();
        }
        const indexPath = path.join(siteDist, "index.html");
        if (!fs.existsSync(indexPath)) {
          res.status(404).send("Site build not found. Run npm run build:site.");
          return;
        }
        res.sendFile(indexPath);
      });
    }

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
    });
  });
}
