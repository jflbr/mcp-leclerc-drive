/**
 * A2UI payload builders for the Leclerc Drive MCP App.
 *
 * The plugin ships its own A2UI v1.0 component catalog (see
 * `ui/src/catalog/api.ts` and the generated
 * `catalogs/leclerc-grocery/v1/catalog.json`): SectionHeader, SearchBar,
 * ProductGrid, ProductCard, CartLine, CartSummary, StoreCard and EmptyState,
 * plus the Basic Catalog's layout primitives. A React view (`ui/`, built on
 * `@a2ui/web_core` and `@a2ui/react`) renders surfaces made of those components
 * inside the host as an MCP App.
 *
 * Every UI tool returns its plain-text answer in `content` (what the model reads
 * and what text-only clients show) and, in `structuredContent`, a {@link UiPayload}:
 * the A2UI messages plus the product photos as data: URIs. MCP Apps hands
 * `structuredContent` to the view but not to the model, so the heavy part never
 * enters the conversation.
 *
 * Surface components are flat (`{ id, component: "ProductCard", ... }`). Button
 * actions are events named after the MCP tool they correspond to, with that tool's
 * arguments as `context`: the view calls the tool when the button is pressed.
 * The checkout button only opens the Drive site: this server builds a cart but
 * never pays for it.
 *
 * A2UI v1.0 notes: the envelope version is the string "1.0"; bindings use the
 * `@path` key; a surfaceId must be unique for the renderer's lifetime, so every
 * tool result gets a fresh one.
 */

import type { FoundStore } from "./leclerc/locator.js";
import type { Cart, Product } from "./types.js";

export const A2UI_VERSION = "1.0";
export const A2UI_MIME_TYPE = "application/a2ui+json";
/** Id of the plugin's own catalog (must match `GROCERY_CATALOG_ID` in ui/src/catalog/api.ts). */
export const GROCERY_CATALOG_ID =
  "https://raw.githubusercontent.com/skunkobi/mcp-leclerc-drive/main/catalogs/leclerc-grocery/v1/catalog.json";

type Dict = Record<string, unknown>;
export interface A2uiComponent extends Dict {
  id: string;
  component: string;
}
export type A2uiMessage = Dict & { version: typeof A2UI_VERSION };

export type SurfaceKind = "products" | "cart" | "stores";

/** What a UI tool puts in `structuredContent` for the view (mirrors ui/src/payload.ts). */
export interface UiPayload {
  kind: SurfaceKind;
  a2ui: A2uiMessage[];
  /** Thumbnails as data: URIs, keyed by the absolute https URL the surface names. */
  images: Record<string, string>;
  /** Cart results only: lets a product list show what the cart already holds. */
  cart?: { total: number; itemCount: number; quantities: Record<string, number>; warning?: string };
}

/** Keep surfaces small: the text result still lists everything. */
const MAX_PRODUCTS = 12;
const MAX_STORES = 8;

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const money = (n: number) => eur.format(n);

/** Plural helper for French counts: 1 produit, 2 produits (0 is singular too). */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n < 2 ? one : many}`;

/** Optional url → data: URI map of locally cached thumbnails. */
export type ImageMap = ReadonlyMap<string, string>;

/**
 * The backend's thumbnail field may hold an absolute, protocol-relative or
 * host-relative URL; normalise to an absolute https URL.
 */
export function absoluteUrl(url: string | undefined, host: string): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `https://${host}${url.startsWith("/") ? "" : "/"}${url}`;
}

/**
 * Data-model keys. Ids are numeric strings, and a numeric path segment could be
 * read as an array index, so every key gets a letter prefix. The view uses the
 * same keys to patch the model (`ui/src/App.tsx`).
 */
export const cartKey = (productId: string) => `p${productId}`;
export const storeKey = (storeId: string) => `s${storeId}`;
/** JSON Pointer segment escaping (RFC 6901). */
const seg = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");

/**
 * Surface ids must be unique for the renderer's lifetime (v1.0), and the same
 * tool is called many times per conversation: process nonce + counter.
 */
const NONCE = Date.now().toString(36);
let seq = 0;
const nextSurfaceId = (kind: string) => `leclerc_${kind}_${NONCE}${(++seq).toString(36)}`;

/** A button press: an event named after an MCP tool, carrying that tool's arguments. */
const event = (name: string, context: Dict = {}) => ({ event: { name, context } });

class Surface {
  private readonly components: A2uiComponent[] = [];
  readonly surfaceId: string;

  constructor(
    kind: SurfaceKind,
    private readonly dataModel?: Dict,
  ) {
    this.surfaceId = nextSurfaceId(kind);
  }

  add(id: string, component: string, props: Dict = {}): string {
    this.components.push({ id, component, ...props });
    return id;
  }
  column(id: string, children: string[]): string {
    return this.add(id, "Column", { children });
  }

  messages(): A2uiMessage[] {
    return [
      {
        version: A2UI_VERSION,
        createSurface: {
          surfaceId: this.surfaceId,
          catalogId: GROCERY_CATALOG_ID,
          ...(this.dataModel ? { dataModel: this.dataModel } : {}),
        },
      },
      {
        version: A2UI_VERSION,
        updateComponents: { surfaceId: this.surfaceId, components: this.components },
      },
    ];
  }
}

/** Absolute photo URL of a product, when it has one. */
const photoUrl = (p: Product, host: string) => absoluteUrl(p.imageUrl, host);

/** Product search results: a header, a search box, then a grid of product cards. */
export function productsSurface(products: Product[], ctx: { query: string; host: string }): A2uiMessage[] {
  const s = new Surface("products", {
    query: ctx.query,
    cart: Object.fromEntries(products.flatMap((p) => (p.cartQuantity ? [[cartKey(p.id), p.cartQuantity]] : []))),
  });
  const shown = products.slice(0, MAX_PRODUCTS);
  const unavailable = shown.filter((p) => !p.available).length;

  const body: string[] = [];
  body.push(
    s.add("hdr", "SectionHeader", {
      icon: "search",
      title: `Résultats pour « ${ctx.query} »`,
      subtitle:
        plural(products.length, "produit") + (unavailable > 0 ? ` · ${plural(unavailable, "indisponible")}` : ""),
    }),
    s.add("search", "SearchBar", {
      label: "Affiner la recherche",
      placeholder: "ex. lait demi-écrémé bio",
      value: { "@path": "/query" },
      onSearch: event("search_product", { query: { "@path": "/query" } }),
    }),
  );

  if (shown.length === 0) {
    body.push(s.add("empty", "EmptyState", { icon: "search", title: "Aucun produit trouvé", message: "Essaie d'autres mots-clés." }));
  } else {
    const cards = shown.map((p, i) =>
      s.add(`p${i}`, "ProductCard", {
        label: p.label,
        ...(p.brand ? { brand: p.brand } : {}),
        ...(photoUrl(p, ctx.host) ? { imageUrl: photoUrl(p, ctx.host) } : {}),
        price: p.price,
        ...(p.pricePerUnit ? { pricePerUnit: p.pricePerUnit } : {}),
        ...(p.nutriScore ? { nutriScore: p.nutriScore } : {}),
        available: p.available,
        inCartQuantity: { "@path": `/cart/${seg(cartKey(p.id))}` },
        ...(p.available ? { onAdd: event("add_to_cart", { product_id: p.id, quantity: 1 }) } : {}),
      }),
    );
    body.push(s.add("grid", "ProductGrid", { children: cards }));
    if (products.length > shown.length) {
      body.push(s.add("more", "Text", { text: `+ ${products.length - shown.length} autres résultats`, variant: "caption" }));
    }
  }
  s.column("root", body);
  return s.messages();
}

/** Cart: one line per product (photo, stepper, total, remove) and a summary with the checkout button. */
export function cartSurface(
  cart: Cart,
  ctx: { host: string; storeName?: string; checkoutUrl?: string },
): A2uiMessage[] {
  const s = new Surface("cart");
  if (cart.items.length === 0) {
    s.column("root", [
      s.add("hdr", "SectionHeader", { icon: "shoppingCart", title: "Mon panier" }),
      s.add("empty", "EmptyState", {
        icon: "shoppingCart",
        title: "Panier vide",
        message: "Cherche un produit pour commencer tes courses.",
      }),
    ]);
    return s.messages();
  }

  const units = cart.items.reduce((n, it) => n + it.quantity, 0);
  const lines = cart.items.map((it, i) => {
    const { product: p, quantity: q } = it;
    return s.add(`c${i}`, "CartLine", {
      label: p.label,
      ...(p.brand ? { brand: p.brand } : {}),
      ...(photoUrl(p, ctx.host) ? { imageUrl: photoUrl(p, ctx.host) } : {}),
      unitPrice: p.price,
      ...(p.pricePerUnit ? { pricePerUnit: p.pricePerUnit } : {}),
      quantity: q,
      lineTotal: it.lineTotal,
      onIncrement: event("update_quantity", { product_id: p.id, quantity: q + 1 }),
      onDecrement: event("update_quantity", { product_id: p.id, quantity: q - 1 }),
      onRemove: event("remove_from_cart", { product_id: p.id }),
    });
  });

  s.column("root", [
    s.add("hdr", "SectionHeader", {
      icon: "shoppingCart",
      title: "Mon panier",
      subtitle: [plural(units, "article"), ctx.storeName ? `Drive ${ctx.storeName}` : undefined].filter(Boolean).join(" · "),
    }),
    s.column("lines", lines),
    s.add("summary", "CartSummary", {
      total: cart.total,
      itemCount: units,
      lineCount: cart.items.length,
      ...(ctx.storeName ? { storeName: ctx.storeName } : {}),
      ...(ctx.checkoutUrl ? { checkoutUrl: ctx.checkoutUrl } : {}),
    }),
  ]);
  return s.messages();
}

/** Store picker: a postcode / city box, then one card per store; only drive stores can be chosen. */
export function storesSurface(stores: FoundStore[], ctx: { query: string; activeStoreId?: string }): A2uiMessage[] {
  const shown = stores.slice(0, MAX_STORES);
  const s = new Surface("stores", {
    query: ctx.query,
    stores: Object.fromEntries(shown.map((st) => [storeKey(st.storeId), { active: st.storeId === ctx.activeStoreId }])),
  });

  const cards = shown.map((st, i) =>
    s.add(`s${i}`, "StoreCard", {
      name: st.name,
      serviceType: st.serviceType,
      ...(st.distanceKm !== undefined ? { distanceKm: st.distanceKm } : {}),
      active: { "@path": `/stores/${seg(storeKey(st.storeId))}/active` },
      selectable: st.serviceType === "drive",
      ...(st.serviceType === "drive" ? { onSelect: event("set_store", { store_id: st.storeId }) } : {}),
    }),
  );

  s.column("root", [
    s.add("hdr", "SectionHeader", {
      icon: "locationOn",
      title: `Drives autour de « ${ctx.query} »`,
      subtitle: plural(stores.length, "magasin", "magasins"),
    }),
    s.add("search", "SearchBar", {
      label: "Code postal ou ville",
      placeholder: "ex. 44000 ou Nantes",
      value: { "@path": "/query" },
      onSearch: event("find_stores", { query: { "@path": "/query" } }),
    }),
    s.column("list", cards),
  ]);
  return s.messages();
}

/** Assemble the `structuredContent` the view reads. */
export function uiPayload(
  kind: SurfaceKind,
  a2ui: A2uiMessage[],
  images: ImageMap,
  cart?: Cart,
): UiPayload {
  return {
    kind,
    a2ui,
    images: Object.fromEntries(images),
    ...(cart
      ? {
          cart: {
            total: cart.total,
            itemCount: cart.items.reduce((n, it) => n + it.quantity, 0),
            quantities: Object.fromEntries(cart.items.map((it) => [cartKey(it.product.id), it.quantity])),
            ...(cart.warning ? { warning: cart.warning } : {}),
          },
        }
      : {}),
  };
}
