import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "../..");

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@lapallyra/contracts": resolve(repoRoot, "packages/contracts/src/index.ts"),
        "@lapallyra/brand-tokens": resolve(repoRoot, "packages/brand-tokens/src/index.ts"),
        "@lapallyra/domain-rules": resolve(repoRoot, "packages/domain-rules/src/index.ts"),
        "@lapallyra/api-client": resolve(repoRoot, "packages/api-client/src/index.ts"),
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/react-router")) {
              return "vendor-react";
            }
            if (id.includes("/firebase/") || id.includes("/@firebase/")) {
              return "vendor-firebase";
            }
            if (id.includes("/konva/") || id.includes("/react-konva/") || id.includes("/zustand/")) {
              return "vendor-studio";
            }
            if (
              id.includes("/lucide-react/") ||
              id.includes("/date-fns/") ||
              id.includes("/clsx/") ||
              id.includes("/tailwind-merge/")
            ) {
              return "vendor-utils";
            }
            return undefined;
          },
        },
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== "true",
    },
  };
});
