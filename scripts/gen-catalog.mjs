// Writes the grocery catalog definition (catalogs/leclerc-grocery/v1/catalog.json)
// from the same schemas the view renders with. Run `npm run build:ui` first.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { createGroceryCatalog } = await import(resolve(root, "dist/ui/catalog.mjs"));
const json = createGroceryCatalog().toJson();
const file = resolve(root, "catalogs/leclerc-grocery/v1/catalog.json");
await mkdir(dirname(file), { recursive: true });
await writeFile(file, JSON.stringify(json, null, 2) + "\n");
console.log(`catalog: ${Object.keys(json.components ?? {}).length} components -> ${file}`);
