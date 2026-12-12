#!/usr/bin/env node
/**
 * MCP server for E.Leclerc Drive.
 *
 * Exposes search / cart tools over stdio so Claude Desktop, Claude Code, or any
 * MCP client can drive grocery ordering natively instead of via browser
 * automation.
 *
 * The tool *contracts* are final; the underlying client (src/leclerc/client.ts)
 * still needs its endpoints wired up from a network capture — until then tools
 * return a clear "not reverse-engineered yet" error.
 */

import { readFileSync } from "node:fs";

import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import {
  A2uiMessage,
  ImageMap,
  SurfaceKind,
  absoluteUrl,
  cartSurface,
  productsSurface,
  storesSurface,
  uiPayload,
} from "./a2ui.js";
import { ChromeSession } from "./browser.js";
import { loadConfig, storePath } from "./config.js";
import { CachedImage, ImageCache, firstOf, httpFetcher } from "./images.js";
import { LeclercClient } from "./leclerc/client.js";
import { FoundStore, StoreLocator } from "./leclerc/locator.js";
import { StoreState } from "./store.js";
import { Cart, Product } from "./types.js";

// Single source of truth for the version: read it from package.json (one dir up
// from dist/index.js) so serverInfo never drifts from the published package.
const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const config = loadConfig();
const browser = new ChromeSession({
  chromePath: config.chromePath,
  profileDir: config.chromeProfileDir,
  port: config.chromePort,
  headless: config.headless,
});
const store = new StoreState(config);
const client = new LeclercClient(config, browser, store);
const locator = new StoreLocator(config, browser);
const images = new ImageCache(
  config.imageCacheDir,
  config.imageMaxBytes,
  firstOf(
    httpFetcher(() => `https://${store.current().host}/`),
    (url) => browser.fetchBinary(`https://${store.current().host}/`, url, config.imageMaxBytes),
  ),
);

// Cache of the last find_stores results, so set_store can resolve the host
// (and noPR) from just a store id the user picked.
const lastFound = new Map<string, FoundStore>();

const server = new McpServer({
  name: "mcp-leclerc-drive",
  version: pkg.version,
}, {
  instructions:
    "Ajout au panier : cherche d'abord avec lookup_product (rien n'est affiché). " +
    "Si un seul produit correspond clairement à la demande, appelle add_to_cart, sans search_product. " +
    "Si plusieurs produits sont plausibles, appelle search_product pour afficher le choix, " +
    "n'ajoute rien et demande à l'utilisateur de choisir. " +
    "N'appelle jamais search_product et add_to_cart pour la même demande : le bouton « Ajouter » " +
    "de la liste ajouterait le produit une deuxième fois.",
});

function formatProduct(p: Product): string {
  const bits = [
    p.label,
    p.brand ? `(${p.brand})` : null,
    `— ${p.price.toFixed(2)} €`,
    p.pricePerUnit ? `[${p.pricePerUnit}]` : null,
    p.nutriScore ? `Nutri-Score ${p.nutriScore}` : null,
    p.available ? null : "⚠️ indisponible",
    p.cartQuantity ? `· déjà au panier : ${p.cartQuantity}` : null,
    `id=${p.id}`,
  ].filter(Boolean);
  return bits.join(" ");
}

function formatCart(cart: Cart): string {
  if (cart.items.length === 0) return "Panier vide.";
  const lines = cart.items.map(
    (it) =>
      `• ${it.quantity}× ${it.product.label} — ${it.lineTotal.toFixed(2)} € ` +
      `(id=${it.product.id})`,
  );
  return (
    `Panier (magasin ${cart.storeId}) — ${cart.itemCount} article(s) :\n` +
    lines.join("\n") +
    `\n\nTotal : ${cart.total.toFixed(2)} €`
  );
}

/** Wrap a tool body so thrown errors become structured MCP error content. */
function asText(text: string) {
  return { content: [{ type: "text" as const, text }] };
}
/** A product thumbnail resolved through the local cache, with a caption for the host. */
interface Photo {
  caption: string;
  image: CachedImage;
}

/**
 * Cache (downloading on first use) the thumbnails of `products`. Returns the
 * images to attach plus a url → data: URI map for the A2UI surface. Cosmetic:
 * any failure just means no images.
 */
async function loadPhotos(
  products: Product[],
): Promise<{ photos: Photo[]; dataUris: ImageMap }> {
  const dataUris = new Map<string, string>();
  const photos: Photo[] = [];
  if (!config.images) return { photos, dataUris };
  try {
    const host = store.current().host;
    const urlOf = (p: Product) => absoluteUrl(p.imageUrl, host);
    const got = await images.getMany(products.map(urlOf), config.imageMax);
    for (const p of products) {
      const url = urlOf(p);
      const image = url ? got.get(url) : undefined;
      if (!url || !image) continue;
      dataUris.set(url, `data:${image.mimeType};base64,${image.data}`);
      photos.push({ caption: `${p.label} (id=${p.id})`, image });
    }
  } catch (err) {
    console.error("images skipped:", err); // never fail a tool over cosmetics
  }
  return { photos, dataUris };
}

/**
 * The MCP App: one self-contained HTML page (React + @a2ui/web_core, built from
 * ui/ by `npm run build:ui`) that renders A2UI surfaces made of the grocery
 * catalog. It sits next to this file: dist/ui/app.html, or server/dist/ui/app.html
 * in the packaged plugin.
 */
const UI_URI = "ui://leclerc-drive/app.html";
const UI_FILE = new URL("./ui/app.html", import.meta.url);

/**
 * Text result, then product photos (caption + MCP image block each), then — in
 * `structuredContent`, for the app only — the A2UI surface and the photos as
 * data: URIs. Text always comes first so text-only clients lose nothing, and the
 * heavy payload stays out of the model's context.
 */
function uiResult(
  text: string,
  kind: SurfaceKind,
  build: () => A2uiMessage[],
  dataUris: ImageMap = new Map(),
  photos: Photo[] = [],
  cart?: Cart,
) {
  const content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [
    { type: "text" as const, text },
  ];
  for (const ph of photos) {
    content.push({ type: "text" as const, text: `Photo : ${ph.caption}` });
    content.push({ type: "image" as const, data: ph.image.data, mimeType: ph.image.mimeType });
  }
  if (!config.a2ui) return { content };
  try {
    return { content, structuredContent: uiPayload(kind, build(), dataUris, cart) as unknown as Record<string, unknown> };
  } catch (err) {
    console.error("A2UI surface skipped:", err); // never fail a tool over cosmetics
    return { content };
  }
}
async function cartResult(text: string, cart: Cart) {
  const { photos, dataUris } = await loadPhotos(cart.items.map((it) => it.product));
  return uiResult(
    text,
    "cart",
    () => {
      const cur = store.current();
      return cartSurface(cart, {
        host: cur.host,
        storeName: cur.name,
        // The server only builds the cart: slot and payment happen on the store's site.
        checkoutUrl: `https://${cur.host}/${storePath(cur.storeId, cur.noPR)}/`,
      });
    },
    dataUris,
    photos,
    cart,
  );
}

/** Register a tool whose result the host renders with the app (a plain tool when A2UI is off). */
function uiTool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  inputSchema: S,
  cb: (args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<ReturnType<typeof uiResult> | ReturnType<typeof asError> | ReturnType<typeof asText>>,
) {
  if (!config.a2ui) {
    server.registerTool(name, { description, inputSchema }, cb as never);
    return;
  }
  registerAppTool(server, name, { description, inputSchema, _meta: { ui: { resourceUri: UI_URI } } }, cb as never);
}

if (config.a2ui) {
  registerAppResource(
    server,
    "Leclerc Drive",
    UI_URI,
    { description: "Cartes produit, panier et choix du drive.", mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      // Photos arrive as data: URIs and links open through the host, so the default CSP (no network) is enough.
      contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: readFileSync(UI_FILE, "utf8") }],
    }),
  );
}

function asError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: `Erreur : ${message}` }], isError: true };
}

const searchInput = { query: z.string().describe("Termes de recherche, ex. 'lait demi-écrémé bio'") };

server.registerTool(
  "lookup_product",
  {
    description:
      "Recherche des produits sans rien afficher à l'utilisateur. À utiliser pour trouver l'id " +
      "avant add_to_cart, ou pour comparer. Si plusieurs produits sont plausibles pour un ajout, " +
      "appelle ensuite search_product pour laisser l'utilisateur choisir.",
    inputSchema: searchInput,
  },
  async ({ query }) => {
    try {
      const products = await client.searchProducts(query);
      if (products.length === 0) return asText(`Aucun produit trouvé pour « ${query} ».`);
      return asText(products.map(formatProduct).join("\n"));
    } catch (err) {
      return asError(err);
    }
  },
);

uiTool(
  "search_product",
  "Affiche à l'utilisateur une liste de produits avec des boutons « Ajouter », pour qu'il " +
    "choisisse. Ne l'utilise pas quand tu ajoutes toi-même un produit (utilise lookup_product), " +
    "et n'appelle pas add_to_cart ensuite tant que l'utilisateur n'a pas choisi. " +
    "Retourne label, prix, prix au kilo/litre, Nutri-Score, disponibilité et id.",
  searchInput,
  async ({ query }) => {
    try {
      const products = await client.searchProducts(query);
      if (products.length === 0) return asText(`Aucun produit trouvé pour « ${query} ».`);
      const { photos, dataUris } = await loadPhotos(products.slice(0, 12));
      return uiResult(
        products.map(formatProduct).join("\n"),
        "products",
        () => productsSurface(products, { query, host: store.current().host }),
        dataUris,
        photos,
      );
    } catch (err) {
      return asError(err);
    }
  },
);

uiTool(
  "add_to_cart",
  "Ajoute un produit au panier. Utilise l'id retourné par lookup_product (ou search_product).",
  {
    product_id: z.string().describe("Identifiant produit (champ id de lookup_product ou search_product)"),
    quantity: z.number().int().positive().default(1).describe("Quantité à ajouter à celle déjà au panier"),
  },
  async ({ product_id, quantity }) => {
    try {
      const cart = await client.addToCart(product_id, quantity);
      return await cartResult(`${cart.warning ?? "Ajouté."}\n\n${formatCart(cart)}`, cart);
    } catch (err) {
      return asError(err);
    }
  },
);

uiTool(
  "remove_from_cart",
  "Retire complètement un produit du panier.",
  { product_id: z.string().describe("Identifiant produit à retirer") },
  async ({ product_id }) => {
    try {
      const cart = await client.removeFromCart(product_id);
      return await cartResult(`${cart.warning ?? "Retiré."}\n\n${formatCart(cart)}`, cart);
    } catch (err) {
      return asError(err);
    }
  },
);

uiTool(
  "update_quantity",
  "Modifie la quantité d'un produit déjà présent dans le panier.",
  {
    product_id: z.string().describe("Identifiant produit"),
    quantity: z.number().int().nonnegative().describe("Nouvelle quantité (0 pour retirer)"),
  },
  async ({ product_id, quantity }) => {
    try {
      const cart = await client.updateQuantity(product_id, quantity);
      return await cartResult(`${cart.warning ?? "Quantité mise à jour."}\n\n${formatCart(cart)}`, cart);
    } catch (err) {
      return asError(err);
    }
  },
);

uiTool(
  "get_cart",
  "Affiche le contenu complet du panier avec le total.",
  {},
  async () => {
    try {
      const cart = await client.getCart();
      return await cartResult(formatCart(cart), cart);
    } catch (err) {
      return asError(err);
    }
  },
);

uiTool(
  "find_stores",
  "Recherche les drives E.Leclerc proches d'un code postal ou d'une ville, triés " +
    "par distance. Retourne pour chacun : nom, identifiant (à passer à set_store), " +
    "type de service (drive/relais/livraison), distance et magasin.",
  { query: z.string().describe("Code postal ou ville, ex. '44000' ou 'Nantes'") },
  async ({ query }) => {
    try {
      const stores = await locator.findStores(query);
      if (stores.length === 0) return asText(`Aucun drive trouvé pour « ${query} ».`);
      lastFound.clear();
      for (const s of stores) lastFound.set(s.storeId, s);
      const lines = stores.map((s) => {
        const dist = s.distanceKm !== undefined ? `${s.distanceKm.toFixed(1)} km` : "";
        return `• ${s.name} — ${s.serviceType} ${dist} (id=${s.storeId})`;
      });
      return uiResult(
        `Drives autour de « ${query} » :\n${lines.join("\n")}\n\n` +
          `Pour en choisir un : set_store avec son id. Les courses fonctionnent sur les « drive ».`,
        "stores",
        () => storesSurface(stores, { query, activeStoreId: store.current().storeId }),
      );
    } catch (err) {
      return asError(err);
    }
  },
);

server.tool(
  "set_store",
  "Sélectionne le magasin actif (et le mémorise pour les prochaines sessions). " +
    "Utilise l'id renvoyé par find_stores.",
  {
    store_id: z.string().describe("Identifiant magasin (champ id de find_stores)"),
    host: z
      .string()
      .optional()
      .describe("Host backend (optionnel) si le magasin n'a pas été trouvé via find_stores"),
  },
  async ({ store_id, host }) => {
    try {
      const found = lastFound.get(store_id);
      if (!found && !host) {
        return asError(
          new Error(
            `Magasin ${store_id} inconnu. Lance d'abord find_stores, puis set_store avec un id ` +
              `de la liste (ou fournis le paramètre host).`,
          ),
        );
      }
      const selection = found
        ? { storeId: found.storeId, noPR: found.noPR, host: found.host, name: found.name }
        : { storeId: store_id, noPR: store_id, host: host as string };
      store.set(selection);
      return asText(
        `Magasin actif : ${selection.name ?? selection.storeId} ` +
          `(id=${selection.storeId} @ ${selection.host}). Mémorisé.`,
      );
    } catch (err) {
      return asError(err);
    }
  },
);

server.tool(
  "get_store",
  "Affiche le magasin actuellement sélectionné (id, host).",
  {},
  async () => {
    const s = store.current();
    return asText(`Magasin actif : ${s.name ?? s.storeId} (id=${s.storeId} @ ${s.host}).`);
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const s = store.current();
  // stderr only — stdout is the MCP channel.
  console.error(
    `mcp-leclerc-drive ready (store ${s.storeId} @ ${s.host}, ` +
      `auth: real Chrome via CDP${config.headless ? " [headless]" : ""})`,
  );
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
