import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

const WORKSPACE_ALIASES = {
  "@lapallyra/contracts": path.join(repoRoot, "packages/contracts/src/index.ts"),
  "@lapallyra/brand-tokens": path.join(repoRoot, "packages/brand-tokens/src/index.ts"),
  "@lapallyra/domain-rules": path.join(repoRoot, "packages/domain-rules/src/index.ts"),
  "@lapallyra/api-client": path.join(repoRoot, "packages/api-client/src/index.ts"),
};

const workspaceAndExternalPlugin = {
  name: "workspace-bundle-thirdparty-external",
  setup(pluginBuild) {
    // Inline @lapallyra/* TypeScript workspace packages into the standalone CJS bundle
    pluginBuild.onResolve({ filter: /^@lapallyra\// }, (args) => {
      for (const [pkg, entry] of Object.entries(WORKSPACE_ALIASES)) {
        if (args.path === pkg) {
          return { path: entry };
        }
        if (args.path.startsWith(`${pkg}/`)) {
          const subpath = args.path.slice(pkg.length + 1);
          const pkgDir = path.dirname(entry);
          return { path: path.join(pkgDir, subpath.endsWith(".ts") ? subpath : `${subpath}.ts`) };
        }
      }
      return undefined;
    });

    // Keep third-party npm packages external so Node resolves them from node_modules
    pluginBuild.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith("@lapallyra/") || args.path.startsWith("node:")) {
        return undefined;
      }
      return { path: args.path, external: true };
    });
  },
};

await build({
  entryPoints: [path.join(__dirname, "src/server.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  sourcemap: true,
  outfile: path.join(__dirname, "dist/server.cjs"),
  plugins: [workspaceAndExternalPlugin],
});

await build({
  entryPoints: [path.join(__dirname, "api/index.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  sourcemap: true,
  outfile: path.join(__dirname, "dist/vercel-handler.cjs"),
  plugins: [workspaceAndExternalPlugin],
});

console.log("[apps/api] Build independente concluído em apps/api/dist/");
