import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "../server.js";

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
    console.error("[Vercel API Handler] Erro ao inicializar aplicação:", error);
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
