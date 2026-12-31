import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "../src/server.js";
import { logSafeError } from "../src/utils/safeLogger.js";

let appPromise: ReturnType<typeof createApp> | null = null;

function getApp() {
  if (!appPromise) {
    appPromise = createApp().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await getApp();
    return app(req as any, res as any);
  } catch (error: any) {
    logSafeError("Vercel API Handler", "Erro ao inicializar aplicação serverless.", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        success: false,
        error: "Erro interno ao inicializar servidor da API.",
      })
    );
  }
}
