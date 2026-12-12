#!/usr/bin/env node
/**
 * Offline check of the A2UI payloads and the grocery catalog (no network, no Chrome).
 *
 * Builds each surface from fixtures with the real server code, then:
 *   1. runs it through web_core's MessageProcessor with the grocery catalog, which
 *      validates every component against the catalog's schemas (the same code the
 *      view uses);
 *   2. asserts the invariants a renderer and the view rely on (ids, children,
 *      bindings, tool-named actions, absolute https photos, v1.0 rules);
 *   3. checks that catalogs/leclerc-grocery/v1/catalog.json is up to date.
 *
 *   npm run build && npm run build:ui && npm run check:a2ui
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { MessageProcessor } from "@a2ui/web_core";

import { A2UI_VERSION, GROCERY_CATALOG_ID, cartKey, cartSurface, productsSurface, storeKey, storesSurface, uiPayload } from "../dist/a2ui.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { createGroceryCatalog, GROCERY_CATALOG_ID: CATALOG_ID } = await import(resolve(root, "dist/ui/catalog.mjs")).catch(() => {
  throw new Error("dist/ui/catalog.mjs is missing: run `npm run build:ui` first");
});

assert.equal(A2UI_VERSION, "1.0", 'v1.0 envelopes carry the bare string "1.0"');
assert.equal(GROCERY_CATALOG_ID, CATALOG_ID, "server and view agree on the catalog id");

// The tools a button may call (mirrors UI_TOOLS in ui/src/payload.ts) and their arguments.
const TOOL_ARGS = {
  add_to_cart: ["product_id", "quantity"],
  update_quantity: ["product_id", "quantity"],
  remove_from_cart: ["product_id"],
  search_product: ["query"],
  find_stores: ["query"],
  set_store: ["store_id"],
};

const HOST = "fd9-courses.leclercdrive.fr";
const p = (id, over = {}) => ({
  id: String(id), label: `Produit ${id}`, price: 1.29 + id, available: true,
  pricePerUnit: "1,29 €/L", brand: "Marque Repère", nutriScore: "B",
  imageUrl: `/img/${id}.jpg`, ...over,
});
const products = Array.from({ length: 15 }, (_, i) => p(i + 1));
products[1].available = false;
products[2].imageUrl = undefined;
const cart = {
  items: [{ product: p(1), quantity: 2, lineTotal: 5 }, { product: p(2, { imageUrl: undefined }), quantity: 1, lineTotal: 3.29 }],
  itemCount: 2, total: 8.29, storeId: "053701",
};
const stores = [
  { storeId: "053701", noPR: "053701", name: "E.Leclerc Nantes", serviceType: "drive", distanceKm: 2.34, host: HOST },
  { storeId: "053702", noPR: "053702", name: "E.Leclerc Rezé", serviceType: "drive", distanceKm: 5, host: HOST },
  { storeId: "999999", noPR: "111111", name: "Relais", serviceType: "relais", host: HOST },
];

const seenSurfaceIds = new Set();
// MessageProcessor validates props but not component names (an unknown one only fails at render time).
const CATALOG_COMPONENTS = new Set(Object.keys(createGroceryCatalog().toJson().components));

function check(name, messages, { tools = [], expect = {} } = {}) {
  assert.equal(messages.length, 2, `${name}: createSurface + updateComponents`);
  const [create, update] = messages;
  for (const m of messages) assert.equal(m.version, "1.0", `${name}: version is "1.0"`);

  const surfaceId = create.createSurface.surfaceId;
  assert.ok(!seenSurfaceIds.has(surfaceId), `${name}: surfaceId ${surfaceId} must be unique for the renderer's lifetime`);
  seenSurfaceIds.add(surfaceId);
  assert.equal(create.createSurface.catalogId, CATALOG_ID, `${name}: uses the grocery catalog`);
  assert.equal(update.updateComponents.surfaceId, surfaceId);

  // 1. The real processor, with the grocery catalog's schemas.
  const processor = new MessageProcessor([createGroceryCatalog()]);
  processor.processMessages(structuredClone(messages));
  assert.ok(processor.model.getSurface(surfaceId), `${name}: processor created the surface`);

  // 2. Structure.
  const comps = update.updateComponents.components;
  const byId = new Map(comps.map((c) => [c.id, c]));
  assert.equal(byId.size, comps.length, `${name}: component ids are unique`);
  assert.ok(byId.has("root"), `${name}: has a root`);
  const seen = new Set();
  const walk = (id) => {
    assert.ok(byId.has(id), `${name}: child ${id} exists`);
    if (seen.has(id)) return;
    seen.add(id);
    const c = byId.get(id);
    for (const child of Array.isArray(c.children) ? c.children : []) walk(child);
  };
  walk("root");
  assert.equal(seen.size, comps.length, `${name}: no orphan components (${comps.filter((c) => !seen.has(c.id)).map((c) => c.id)})`);

  const data = create.createSurface.dataModel ?? {};
  const resolvePath = (path) => path.split("/").slice(1).map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")).reduce((o, k) => o?.[k], data);
  const buttons = [];
  for (const c of comps) {
    assert.ok(CATALOG_COMPONENTS.has(c.component), `${name}/${c.id}: "${c.component}" is not in the grocery catalog`);
    for (const [k, v] of Object.entries(c)) {
      if (k.startsWith("on") && v?.event) {
        const { name: tool, context } = v.event;
        assert.ok(tool in TOOL_ARGS, `${name}/${c.id}: event "${tool}" is not a known tool`);
        assert.deepEqual(Object.keys(context).sort(), [...TOOL_ARGS[tool]].sort(), `${name}/${c.id}: ${tool} context matches the tool's arguments`);
        buttons.push(`${c.component}.${k}→${tool}`);
        for (const val of Object.values(context)) if (val?.["@path"]) assert.notEqual(resolvePath(val["@path"]), undefined, `${name}/${c.id}: ${val["@path"]} is in the data model`);
      }
    }
    if (c.imageUrl !== undefined) assert.match(c.imageUrl, /^https:\/\//, `${name}/${c.id}: photo URL is absolute https (not inlined: the bytes travel in the payload's images map)`);
    for (const v of Object.values(c)) {
      if (v && typeof v === "object" && "@path" in v) assert.ok(String(v["@path"]).startsWith("/"), `${name}/${c.id}: JSON Pointer`);
    }
    assert.ok(!("theme" in c) && !("variant" in c && c.component !== "Text"), `${name}/${c.id}: no pre-1.0 leftovers`);
  }
  for (const t of tools) assert.ok(buttons.includes(t), `${name}: has ${t} (got ${[...new Set(buttons)].join(", ")})`);
  for (const [component, n] of Object.entries(expect)) {
    assert.equal(comps.filter((c) => c.component === component).length, n, `${name}: ${n} ${component}`);
  }
  console.log(`ok  ${name}: ${comps.length} components, ${buttons.length} actions`);
  return { comps, data };
}

// ---- surfaces ---------------------------------------------------------------
{
  const { data } = check("products", productsSurface(products, { query: "lait *bio*", host: HOST }), {
    tools: ["ProductCard.onAdd→add_to_cart", "SearchBar.onSearch→search_product"],
    expect: { ProductCard: 12, ProductGrid: 1, SectionHeader: 1, SearchBar: 1 },
  });
  assert.equal(data.query, "lait *bio*");
  assert.deepEqual(data.cart, {}, "products start with an empty cart map");
  const { comps } = check("products (unavailable)", productsSurface(products, { query: "x", host: HOST }));
  const off = comps.find((c) => c.label === "Produit 2");
  assert.equal(off.available, false);
  assert.ok(!off.onAdd, "an unavailable product has no add action");
  check("products (empty)", productsSurface([], { query: "zzz", host: HOST }), { expect: { EmptyState: 1, ProductCard: 0 } });
}
{
  const { comps } = check("cart", cartSurface(cart, { host: HOST, storeName: "Nantes", checkoutUrl: `https://${HOST}/magasin-053701-053701/` }), {
    tools: ["CartLine.onIncrement→update_quantity", "CartLine.onDecrement→update_quantity", "CartLine.onRemove→remove_from_cart"],
    expect: { CartLine: 2, CartSummary: 1 },
  });
  const summary = comps.find((c) => c.component === "CartSummary");
  assert.equal(summary.total, 8.29);
  assert.equal(summary.itemCount, 3, "itemCount is the sum of quantities");
  assert.equal(summary.checkoutUrl, `https://${HOST}/magasin-053701-053701/`);
  const dec = comps.find((c) => c.id === "c0").onDecrement.event.context;
  assert.deepEqual(dec, { product_id: "1", quantity: 1 }, "− sends quantity - 1");
  check("cart (no checkout url)", cartSurface(cart, { host: HOST }), { expect: { CartSummary: 1 } });
  check("cart (empty)", cartSurface({ items: [], itemCount: 0, total: 0, storeId: "1" }, { host: HOST }), { expect: { EmptyState: 1, CartLine: 0 } });
}
{
  const { comps, data } = check("stores", storesSurface(stores, { query: "44000", activeStoreId: "053701" }), {
    tools: ["StoreCard.onSelect→set_store", "SearchBar.onSearch→find_stores"],
    expect: { StoreCard: 3 },
  });
  assert.equal(data.stores[storeKey("053701")].active, true);
  assert.equal(data.stores[storeKey("053702")].active, false);
  const relais = comps.find((c) => c.name === "Relais");
  assert.ok(!relais.onSelect && relais.selectable === false, "relais stores cannot be chosen");
  assert.match(storeKey("053701"), /^s/, "keys are letter-prefixed so numeric ids never read as array indexes");
  assert.match(cartKey("123"), /^p/);
}

// ---- payload wrapper ---------------------------------------------------------
{
  const payload = uiPayload("cart", cartSurface(cart, { host: HOST }), new Map([[`https://${HOST}/img/1.jpg`, "data:image/jpeg;base64,AAAA"]]), cart);
  assert.equal(payload.kind, "cart");
  assert.deepEqual(payload.cart.quantities, { [cartKey("1")]: 2, [cartKey("2")]: 1 });
  assert.equal(payload.cart.itemCount, 3);
  assert.deepEqual(Object.keys(payload.images), [`https://${HOST}/img/1.jpg`]);
  JSON.stringify(payload); // must be serialisable
  console.log("ok  structuredContent payload");
}

// ---- generated catalog is up to date -------------------------------------------
{
  const file = resolve(root, "catalogs/leclerc-grocery/v1/catalog.json");
  const onDisk = JSON.parse(await readFile(file, "utf8").catch(() => assert.fail("catalog.json missing: run `npm run gen:catalog`")));
  const fresh = JSON.parse(JSON.stringify(createGroceryCatalog().toJson()));
  assert.deepEqual(onDisk, fresh, "catalogs/leclerc-grocery/v1/catalog.json is stale: run `npm run gen:catalog`");
  assert.equal(onDisk.catalogId, CATALOG_ID);
  const names = Object.keys(onDisk.components);
  for (const n of ["SectionHeader", "SearchBar", "ProductGrid", "ProductCard", "CartLine", "CartSummary", "StoreCard", "EmptyState", "Text", "Column"]) {
    assert.ok(names.includes(n), `catalog has ${n}`);
  }
  console.log(`ok  catalog.json up to date (${names.length} components)`);
}

console.log("a2ui checks passed");
