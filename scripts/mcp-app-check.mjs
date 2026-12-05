#!/usr/bin/env node
/**
 * Protocol-level check of the MCP App wiring, against the real server process:
 * the UI tools advertise `_meta.ui.resourceUri`, the `ui://` resource is served
 * as `text/html;profile=mcp-app` with the whole view inline, and LECLERC_A2UI=0
 * turns all of it off.
 *
 *   npm run build && node scripts/mcp-app-check.mjs [path/to/index.js]
 */
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = resolve(process.argv[2] ?? resolve(root, "dist/index.js"));
const UI_TOOLS = ["search_product", "add_to_cart", "remove_from_cart", "update_quantity", "get_cart", "find_stores"];
const PLAIN_TOOLS = ["lookup_product", "set_store", "get_store"];

async function session(env, fn) {
  const client = new Client({ name: "mcp-app-check", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...process.env, ...env }, stderr: "ignore" });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

await session({}, async (client) => {
  const { tools } = await client.listTools();
  const byName = new Map(tools.map((t) => [t.name, t]));
  const uris = new Set();
  for (const name of UI_TOOLS) {
    const uri = byName.get(name)?._meta?.ui?.resourceUri;
    assert.match(uri ?? "", /^ui:\/\//, `${name} advertises a ui:// resource`);
    uris.add(uri);
  }
  for (const name of PLAIN_TOOLS) assert.ok(byName.has(name) && !byName.get(name)._meta?.ui, `${name} is a plain tool`);
  assert.equal(uris.size, 1, "all UI tools share one view");
  const [uri] = uris;

  const { resources } = await client.listResources();
  assert.ok(resources.some((r) => r.uri === uri && r.mimeType === "text/html;profile=mcp-app"), "resource is listed with the MCP App mime type");
  const res = await client.readResource({ uri });
  const [c] = res.contents;
  assert.equal(c.mimeType, "text/html;profile=mcp-app");
  assert.ok(c.text.startsWith("<!doctype html>") && c.text.length > 100_000, "the view is served whole");
  assert.ok(!/<script[^>]+src=|<link[^>]+href=|@import/.test(c.text), "no external script, stylesheet or import: the default CSP blocks the network");
  console.log(`ok  ${UI_TOOLS.length} UI tools -> ${uri} (${(c.text.length / 1024).toFixed(0)} kB)`);
});

await session({ LECLERC_A2UI: "0" }, async (client) => {
  const { tools } = await client.listTools();
  assert.ok(tools.every((t) => !t._meta?.ui), "LECLERC_A2UI=0 removes the UI metadata");
  const { resources } = await client.listResources().catch(() => ({ resources: [] }));
  assert.equal(resources.length, 0, "and the resource");
  console.log("ok  LECLERC_A2UI=0 serves plain tools only");
});
console.log("mcp app checks passed");
