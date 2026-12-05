// Bundles the React view (ui/) into one self-contained HTML file, dist/ui/app.html
// (the MCP App resource), and the Node-safe catalog module, dist/ui/catalog.mjs
// (used by gen-catalog and check:a2ui). Uses esbuild-wasm, so it needs no native binary.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild-wasm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "dist/ui");
await mkdir(out, { recursive: true });

// 1. The view: one IIFE + its CSS, inlined into the HTML shell.
const view = await build({
  entryPoints: [resolve(root, "ui/src/main.tsx")],
  bundle: true,
  write: false,
  outdir: out,
  format: "iife",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  minify: true,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".css": "css" },
  logLevel: "warning",
});
const js = view.outputFiles.find((f) => f.path.endsWith(".js"))?.text ?? "";
const css = view.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
// Keep a literal "</script" inside the bundle from ending the inline script early.
const safeJs = js.replace(/<\/script/gi, "<\\/script");
const shell = await readFile(resolve(root, "ui/index.html"), "utf8");
const html = shell.replace("<!--STYLE-->", () => `<style>${css}</style>`).replace("<!--SCRIPT-->", () => `<script>${safeJs}</script>`);
await writeFile(resolve(out, "app.html"), html);

// 2. The schema-only catalog, for Node.
await build({
  entryPoints: [resolve(root, "ui/src/catalog/catalog.ts")],
  bundle: true,
  outfile: resolve(out, "catalog.mjs"),
  format: "esm",
  platform: "node",
  target: "node22",
  packages: "external",
  logLevel: "warning",
});

console.log(`ui: app.html ${(html.length / 1024).toFixed(0)} kB`);
