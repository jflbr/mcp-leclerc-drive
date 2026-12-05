#!/usr/bin/env node
/**
 * Offline checks of the cart client against a fake backend that behaves like the
 * real one (docs/api-capture.md §2–3): `iQuantite` is an absolute target, a
 * mutation answers with the affected line only, and the whole cart is embedded in
 * every store page. Requires `npm run build`.
 */

import assert from "node:assert/strict";

import { loadConfig } from "../dist/config.js";
import { LeclercClient } from "../dist/leclerc/client.js";

const lines = new Map([["1", 1], ["2", 3]]);
const stock = new Map([["3", 0]]);
const posts = [];
let failReads = false;

const record = (id, q) => ({
  iIdProduit: Number(id), sType: "Produit", sLibelleLigne1: `Produit ${id}`,
  nrPVUnitaireTTC: 2, iQteDisponible: stock.get(id) ?? 100, iQuantitePanier: q, rTotalAPayer: 2 * q,
});
const reply = (body, status = 200) => ({ status, ok: status < 400, statusText: "", text: () => body });

const browser = {
  async fetch(_base, _url, { method, body }) {
    if (method === "GET") {
      if (failReads) return reply("", 500);
      const all = [...lines].map(([id, q]) => record(id, q));
      return reply(`x = {"lstProduits":${JSON.stringify(all)},"lstProduitsLight":[]}`);
    }
    const d = JSON.parse(decodeURIComponent(body.slice(2)));
    posts.push(d);
    const q = Math.min(d.iQuantite, stock.get(d.iIdProduit) ?? 100);
    if (q > 0) lines.set(d.iIdProduit, q);
    else lines.delete(d.iIdProduit);
    return reply(JSON.stringify([{ sIdUnique: `Produit${d.iIdProduit}`, objElement: record(d.iIdProduit, q) }]));
  },
};

const config = { ...loadConfig(), minIntervalMs: 0, jitterMs: 0, backoffBaseMs: 0 };
const store = { current: () => ({ storeId: "1", noPR: "1", host: "example.invalid" }) };
const client = new LeclercClient(config, browser, store);
const quantities = (cart) => Object.fromEntries(cart.items.map((i) => [i.product.id, i.quantity]));
const last = () => [posts.at(-1).eTypeAction, posts.at(-1).iQuantite];

let cart = await client.updateQuantity("1", 2);
assert.deepEqual(quantities(cart), { 1: 2, 2: 3 }, "a mutation returns the whole cart");
assert.deepEqual(last(), [1, 2]);
assert.equal(cart.warning, undefined);

cart = await client.updateQuantity("2", 1);
assert.deepEqual(quantities(cart), { 1: 2, 2: 1 });
assert.deepEqual(last(), [2, 1]);

cart = await client.addToCart("1", 1);
assert.deepEqual(quantities(cart), { 1: 3, 2: 1 }, "add is on top of the current quantity");

await Promise.all([client.addToCart("1", 1), client.addToCart("1", 1)]);
assert.equal(lines.get("1"), 5, "concurrent adds don't overwrite each other");

cart = await client.removeFromCart("2");
assert.deepEqual(quantities(cart), { 1: 5 });
assert.equal(cart.warning, undefined);

cart = await client.addToCart("3", 1);
assert.match(cart.warning, /non appliquée/, "a refused quantity is reported");
assert.deepEqual(quantities(cart), { 1: 5 });

const post = browser.fetch;
browser.fetch = async (...args) => {
  const res = await post(...args);
  if (args[2].method === "POST") failReads = true;
  return res;
};
await assert.rejects(client.removeFromCart("1"), /Modification envoyée/, "a failed re-read says the change went out");
failReads = false;
browser.fetch = post;
assert.deepEqual(quantities(await client.addToCart("2", 1)), { 2: 1 }, "the queue survives a failure");

// Search: the page also embeds the cart, as full records and as label-less summaries.
browser.fetch = async () =>
  reply(
    `init({"lstElements":[{"objElement":${JSON.stringify(record("7", 2))}}]});` +
      `x = {"lstProduitsLight":[{"iIdProduit":1,"iQtePanier":5}],"lstProduits":[${JSON.stringify(record("1", 5))}]}`,
  );
const found = await client.searchProducts("pâtes");
assert.deepEqual(found.map((p) => [p.id, p.cartQuantity]), [["7", 2]], "search ignores the embedded cart");

console.log("cart client: ok");
