/**
 * What the server puts in a tool result's `structuredContent` for this view.
 *
 * MCP Apps hands `structuredContent` to the view but not to the model, so the
 * A2UI messages and the photo data URIs (the heavy part) stay out of the
 * conversation. The text `content` of the result is what the model reads.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type SurfaceKind = "products" | "cart" | "stores";

export interface UiPayload {
  kind: SurfaceKind;
  /** A2UI v1.0 messages: `createSurface` then `updateComponents`. */
  a2ui: Record<string, unknown>[];
  /** Thumbnails as data: URIs, keyed by the https URL a component names. */
  images: Record<string, string>;
  /** Present on cart results: what the cart holds, so product cards can show it. */
  /** `warning`: the change wasn't applied as requested. */
  cart?: { total: number; itemCount: number; quantities: Record<string, number>; warning?: string };
}

const KINDS = new Set<SurfaceKind>(["products", "cart", "stores"]);

/** The first text block of a result, for messages and errors. */
export function textOf(result: CallToolResult): string {
  for (const block of result.content ?? []) {
    if (block.type === "text") return block.text;
  }
  return "";
}

/** Reads a tool result's UI payload, or null when it carries none (e.g. set_store, errors). */
export function readPayload(result: CallToolResult): UiPayload | null {
  const sc = result.structuredContent as Partial<UiPayload> | undefined;
  if (!sc || !KINDS.has(sc.kind as SurfaceKind) || !Array.isArray(sc.a2ui) || sc.a2ui.length === 0) return null;
  return {
    kind: sc.kind as SurfaceKind,
    a2ui: sc.a2ui,
    images: sc.images && typeof sc.images === "object" ? sc.images : {},
    cart: sc.cart,
  };
}

/** Tools the view may call on a button press. Anything else an agent names is ignored. */
export const UI_TOOLS = new Set([
  "add_to_cart",
  "update_quantity",
  "remove_from_cart",
  "search_product",
  "find_stores",
  "set_store",
  "get_cart",
]);
