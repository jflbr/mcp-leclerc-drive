// End-to-end check of the MCP App: builds a tiny host (real AppBridge), loads
// dist/ui/app.html in an iframe in headless Chrome, feeds it tool results built
// by the real server code (dist/a2ui.js) and clicks through the UI.
//   npm run build && npm run build:ui && node scripts/ui-test.mjs [--shots dir]
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild-wasm";
import { chromium } from "playwright-core";

import { cartSurface, productsSurface, storesSurface, uiPayload } from "../dist/a2ui.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shotsDir = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : undefined;
if (shotsDir) await mkdir(shotsDir, { recursive: true });

// ---- fixtures -------------------------------------------------------------
const HOST = "fd6-courses.leclercdrive.fr";
const swatch = (bg, letter) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="${bg}"/><text x="100" y="125" font-size="90" text-anchor="middle" fill="#fff" font-family="sans-serif">${letter}</text></svg>`,
  )}`;
const products = [
  { id: "101", label: "Lait demi-écrémé UHT 6x1L", brand: "Marque Repère", price: 7.14, pricePerUnit: "1,19 €/L", nutriScore: "A", available: true, imageUrl: `https://${HOST}/img/101.jpg` },
  { id: "102", label: "Lait bio entier *plein* <b>1L</b>", brand: "Lactel", price: 1.52, pricePerUnit: "1,52 €/L", nutriScore: "C", available: true, imageUrl: `https://${HOST}/img/102.jpg` },
  { id: "103", label: "Lait de soja nature 1L", price: 2.1, pricePerUnit: "2,10 €/L", nutriScore: "B", available: false, imageUrl: `https://${HOST}/img/103.jpg` },
  { id: "104", label: "Lait sans photo", price: 1.1, available: true },
];
const imageData = new Map([
  [`https://${HOST}/img/101.jpg`, swatch("#2a7de1", "1")],
  [`https://${HOST}/img/102.jpg`, swatch("#16a34a", "2")],
  [`https://${HOST}/img/103.jpg`, swatch("#d97706", "3")],
]);
const stores = [
  { storeId: "1", noPR: "1", name: "E.Leclerc Nantes", serviceType: "drive", distanceKm: 2.4, host: HOST },
  { storeId: "2", noPR: "2", name: "E.Leclerc Rezé", serviceType: "drive", distanceKm: 4.1, host: HOST },
  { storeId: "3", noPR: "3", name: "Relais Saint-Herblain", serviceType: "relais", distanceKm: 6, host: HOST },
];

const state = { cart: new Map(), store: "1", calls: [] };
const byId = new Map(products.map((p) => [p.id, p]));
const cartObj = () => {
  const items = [...state.cart].map(([id, q]) => ({ product: byId.get(id), quantity: q, lineTotal: Math.round(byId.get(id).price * q * 100) / 100 }));
  return { items, itemCount: items.length, total: Math.round(items.reduce((t, i) => t + i.lineTotal, 0) * 100) / 100, storeId: state.store };
};
const cartResult = (text) => {
  const cart = cartObj();
  return {
    content: [{ type: "text", text }],
    structuredContent: uiPayload("cart", cartSurface(cart, { host: HOST, storeName: "Nantes", checkoutUrl: `https://${HOST}/magasin-1-nantes/` }), imageData, cart),
  };
};
const productsResult = (query) => ({
  content: [{ type: "text", text: `${products.length} produits` }],
  structuredContent: uiPayload("products", productsSurface(products, { query, host: HOST }), imageData),
});
const storesResult = (query) => ({
  content: [{ type: "text", text: "stores" }],
  structuredContent: uiPayload("stores", storesSurface(stores, { query, activeStoreId: state.store }), new Map()),
});
function callTool(name, args) {
  state.calls.push({ name, args });
  switch (name) {
    case "search_product": return productsResult(String(args.query));
    case "add_to_cart": state.cart.set(args.product_id, (state.cart.get(args.product_id) ?? 0) + Number(args.quantity ?? 1)); return cartResult("Ajouté.");
    case "update_quantity":
      if (Number(args.quantity) <= 0) state.cart.delete(args.product_id); else state.cart.set(args.product_id, Number(args.quantity));
      return cartResult("Quantité mise à jour.");
    case "remove_from_cart": state.cart.delete(args.product_id); return cartResult("Retiré.");
    case "find_stores": return storesResult(String(args.query));
    case "set_store": state.store = String(args.store_id); return { content: [{ type: "text", text: `Magasin actif : ${state.store}` }] };
    default: return { content: [{ type: "text", text: "unknown" }], isError: true };
  }
}

// ---- host bundle + static server -----------------------------------------
const hostJs = (await build({ entryPoints: [resolve(root, "test/host.ts")], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", logLevel: "warning" })).outputFiles[0].text;
const appHtml = await readFile(resolve(root, "dist/ui/app.html"), "utf8");
const server = createServer((req, res) => {
  if (req.url === "/app.html") return void res.writeHead(200, { "content-type": "text/html" }).end(appHtml);
  if (req.url === "/host.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(hostJs);
  res.writeHead(200, { "content-type": "text/html" }).end(
    `<!doctype html><body style="margin:0;background:#fff"><iframe id="app" style="width:640px;height:800px;border:0" sandbox="allow-scripts allow-same-origin"></iframe><script src="/host.js"></script>`,
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

// ---- run ------------------------------------------------------------------
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failures++; };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 700, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") pageErrors.push(m.text()); });
await page.exposeFunction("__callTool", (n, a) => callTool(n, a));
await page.goto(url);
await page.evaluate(() => window.__ready);
const view = page.frameLocator("#app");
const shot = async (name) => { if (shotsDir) await page.screenshot({ path: resolve(shotsDir, `${name}.png`), fullPage: true }); };
const deliver = (r) => page.evaluate((x) => window.__deliver(x), r);
const calls = () => state.calls.map((c) => `${c.name}(${JSON.stringify(c.args)})`);

try {
  // 1. Product search
  await deliver(productsResult("lait"));
  await view.locator(".product").first().waitFor({ timeout: 8000 });
  check((await view.locator(".product").count()) === 4, "4 product cards rendered");
  check((await view.locator(".product img.photo").count()) === 3, "3 photos shown, 1 placeholder");
  check((await view.locator(".product .photo--empty").count()) === 1, "placeholder for the product without a photo");
  check((await view.locator("img.photo").first().evaluate((i) => i.naturalWidth > 0)), "photo decoded from its data: URI");
  check((await view.locator(".product__name").nth(1).innerText()).includes("<b>1L</b>"), "product name is text, not markup");
  check((await view.locator(".nutri").count()) === 3, "Nutri-Score badges");
  check((await view.locator(".product.is-unavailable").count()) === 1, "unavailable product greyed, no add button for it");
  check((await view.locator(".product .btn", { hasText: "Ajouter" }).count()) === 3, "3 add buttons");
  check((await view.locator(".section-header h2").first().innerText()).includes("lait"), "header shows the query");
  await shot("1-products");

  // 2. Add to cart from the product list keeps the list and bumps the badge
  await view.locator(".product .btn", { hasText: "Ajouter" }).first().click();
  await view.locator(".product__incart").first().waitFor({ timeout: 5000 });
  check(calls().includes('add_to_cart({"product_id":"101","quantity":1})'), "Ajouter calls add_to_cart(101)");
  check((await view.locator(".product").count()) === 4, "list still shown after add");
  check((await view.locator(".product__incart").first().innerText()).includes("1"), "in-cart badge = 1");
  check((await view.locator(".product .btn:enabled", { hasText: "Ajouter" }).count()) === 3, "add buttons usable again after the add");
  await shot("2-added");

  // 3. Search from the search bar uses the data-model query
  await view.locator(".search-bar input").fill("yaourt");
  await view.locator(".search-bar .btn").click();
  await view.locator(".section-header h2", { hasText: "yaourt" }).waitFor({ timeout: 5000 });
  check(calls().includes('search_product({"query":"yaourt"})'), "search bar sends the typed query");

  // 4. Cart (two lines, to check spacing)
  state.cart.set("102", 2);
  await deliver(cartResult("Panier"));
  await view.locator(".cart-line").first().waitFor({ timeout: 5000 });
  check((await view.locator(".cart-line").count()) === 2, "2 cart lines");
  check((await view.locator(".cart-summary__total").innerText()).replace(/\s/g, " ").includes("10,18"), "cart total 10,18 €");
  await shot("3-cart");
  await view.locator(".cart-line").first().locator(".stepper__btn[aria-label='Ajouter un']").click();
  await view.locator(".cart-line").first().locator(".stepper__qty", { hasText: "2" }).waitFor({ timeout: 5000 });
  check(calls().includes('update_quantity({"product_id":"101","quantity":2})'), "+ calls update_quantity(2)");
  check((await view.locator(".cart-summary__total").innerText()).replace(/\s/g, " ").includes("17,32"), "total updated to 17,32 €");
  await view.locator(".cart-summary .btn--primary").click();
  await page.waitForFunction(() => window.__opened.length > 0);
  check((await page.evaluate(() => window.__opened[0])).startsWith(`https://${HOST}/`), "checkout opens the Drive site through the host");
  await view.locator(".icon-btn").first().click();
  await view.locator(".cart-line").nth(1).waitFor({ state: "detached", timeout: 5000 });
  check(calls().includes('remove_from_cart({"product_id":"101"})'), "trash calls remove_from_cart");
  await view.locator(".cart-line .btn, .cart-line .stepper__btn[aria-label='Retirer un']").first().click();
  await view.locator(".stepper__qty", { hasText: "1" }).waitFor({ timeout: 5000 });
  await view.locator(".stepper__btn[aria-label='Retirer un']").click();
  await view.locator(".empty").waitFor({ timeout: 5000 });
  check(calls().includes('update_quantity({"product_id":"102","quantity":0})'), "− at 1 calls update_quantity(0) and empties the cart");
  await shot("4-empty-cart");

  // 5. Stores
  await deliver(storesResult("44000"));
  await view.locator(".store").first().waitFor({ timeout: 5000 });
  check((await view.locator(".store").count()) === 3, "3 store cards");
  check((await view.locator(".store.is-active").count()) === 1, "one active store");
  check((await view.locator(".store .btn", { hasText: "Choisir" }).count()) === 1, "one Choisir button (relais cannot be chosen)");
  await view.locator(".store .btn", { hasText: "Choisir" }).click();
  await view.locator(".store.is-active .store__name", { hasText: "Rezé" }).waitFor({ timeout: 5000 });
  check(calls().includes('set_store({"store_id":"2"})'), "Choisir calls set_store(2)");
  await shot("5-stores");

  // 6. Dark theme
  await deliver(productsResult("lait"));
  await view.locator(".product").first().waitFor();
  await page.evaluate(() => window.__theme("dark"));
  await page.waitForTimeout(300);
  check((await view.locator("html").getAttribute("data-theme")) === "dark", "dark theme applied from host context");
  await shot("6-dark");
} catch (err) {
  failures++;
  console.log("FAIL exception:", err.message.split("\n")[0]);
  await shot("error");
}
check(pageErrors.length === 0, `no console errors${pageErrors.length ? `: ${pageErrors.slice(0, 3).join(" | ")}` : ""}`);
console.log(`calls: ${calls().join(", ")}`);
await browser.close();
server.close();
process.exit(failures ? 1 : 0);
