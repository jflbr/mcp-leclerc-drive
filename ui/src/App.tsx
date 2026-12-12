/**
 * The MCP App shell: connects to the host, turns each tool result into an A2UI
 * surface (web_core `MessageProcessor` + `@a2ui/react`), and routes button
 * presses back to the server's tools.
 *
 * Flow: the host calls a tool → pushes its result here (`ontoolresult`) → we
 * feed `structuredContent.a2ui` to a fresh `MessageProcessor` and render its
 * surfaces. A button's A2UI action is named after a tool, so we call that tool
 * with `app.callServerTool` and render the new result in place. Two actions keep
 * the current view instead of replacing it: `add_to_cart` from a product list
 * (the cards' in-cart counts update through the data model) and `set_store`
 * (the active mark moves).
 */

import { A2uiSurface, MarkdownComponentContext } from "@a2ui/react";
import { MessageProcessor, type ActionPayload, type SurfaceModel } from "@a2ui/web_core";
import {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type App as McpApp,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { groceryCatalog } from "./catalog/index.js";
import { BusyContext, HostActionsContext, ImagesContext, type HostActions } from "./lib/context.js";
import { money } from "./lib/format.js";
import { Markdown } from "./lib/markdown.js";
import { readPayload, textOf, UI_TOOLS, type UiPayload } from "./payload.js";

interface View {
  payload: UiPayload;
  processor: MessageProcessor<never>;
  surfaces: SurfaceModel<never>[];
}

interface Toast {
  text: string;
  tone: "ok" | "error";
}

const pointer = (segment: string) => segment.replace(/~/g, "~0").replace(/\//g, "~1");

function applyHostContext(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

export function GroceryApp() {
  const [view, setView] = useState<View | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  const viewRef = useRef<View | null>(null);
  const appRef = useRef<McpApp | null>(null);
  const actionRef = useRef<(a: ActionPayload) => void>(() => undefined);

  const show = useCallback((next: View | null) => {
    viewRef.current = next;
    setView(next);
  }, []);

  /** A new processor per result: the server mints fresh surface ids, and v1.0 forbids reusing one. */
  const buildView = useCallback((payload: UiPayload): View => {
    const processor = new MessageProcessor<never>([groceryCatalog as never], (a) => actionRef.current(a));
    processor.processMessages(payload.a2ui as never);
    return { payload, processor, surfaces: [...processor.model.surfacesMap.values()] };
  }, []);

  const render = useCallback(
    (result: CallToolResult) => {
      const payload = readPayload(result);
      if (!payload) {
        setNotice(textOf(result) || "Aucun contenu à afficher.");
        return false;
      }
      try {
        show(buildView(payload));
        setNotice(null);
        return true;
      } catch (err) {
        console.error("A2UI payload rejected", err);
        setNotice(`Interface invalide : ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    },
    [buildView, show],
  );

  const flash = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    setToast({ text, tone });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const { app, error } = useApp({
    appInfo: { name: "Leclerc Drive", version: "0.4.0" },
    capabilities: {},
    onAppCreated: (a) => {
      appRef.current = a;
      a.ontoolresult = (result) => {
        setToast(null); // a stale confirmation must not sit over a new result
        render(result as CallToolResult);
      };
      a.onhostcontextchanged = (ctx) => applyHostContext({ ...a.getHostContext(), ...ctx });
      a.onteardown = async () => ({});
      a.onerror = console.error;
    },
  });
  useEffect(() => {
    if (app) applyHostContext(app.getHostContext());
  }, [app]);

  /** Keep the product list on screen and just bump the in-cart counts. */
  const patchCart = useCallback((quantities: Record<string, number>) => {
    for (const s of viewRef.current?.surfaces ?? []) {
      // `quantities` is already keyed like the data model (cartKey in src/a2ui.ts).
      for (const [key, q] of Object.entries(quantities)) s.dataModel.set(`/cart/${pointer(key)}`, q);
    }
  }, []);

  /** Move the "active" mark to the chosen store. */
  const markActiveStore = useCallback((storeId: string) => {
    for (const s of viewRef.current?.surfaces ?? []) {
      const stores = s.dataModel.get("/stores") as Record<string, unknown> | undefined;
      // Keys are prefixed by the server (storeKey in src/a2ui.ts) so numeric ids never read as array indexes.
      for (const key of Object.keys(stores ?? {})) s.dataModel.set(`/stores/${pointer(key)}/active`, key === `s${storeId}`);
    }
  }, []);

  actionRef.current = (action) => {
    const mcp = appRef.current;
    if (!mcp || !UI_TOOLS.has(action.name)) return;
    void (async () => {
      setBusy(true);
      try {
        const result = (await mcp.callServerTool({ name: action.name, arguments: action.context })) as CallToolResult;
        if (result.isError) {
          flash(textOf(result) || "L'action a échoué.", "error");
          return;
        }
        const payload = readPayload(result);
        const kind = viewRef.current?.payload.kind;
        const warning = payload?.cart?.warning;
        if (action.name === "add_to_cart" && kind === "products" && payload?.cart) {
          patchCart(payload.cart.quantities);
          if (warning) flash(warning, "error");
          else flash(`Ajouté au panier · ${money(payload.cart.total)}`);
        } else if (action.name === "set_store") {
          markActiveStore(String(action.context.store_id));
          flash(textOf(result) || "Magasin sélectionné.");
        } else {
          render(result);
          if (warning) flash(warning, "error");
        }
      } catch (err) {
        flash(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setBusy(false);
      }
    })();
  };

  const host = useMemo<HostActions>(
    () => ({
      openLink: (url) => {
        const mcp = appRef.current;
        if (mcp) void mcp.openLink({ url }).catch((e: unknown) => flash(String(e), "error"));
      },
    }),
    [flash],
  );

  if (error) return <div className="notice notice--error">Impossible de se connecter à l'hôte : {error.message}</div>;

  return (
    <HostActionsContext.Provider value={host}>
      <ImagesContext.Provider value={view?.payload.images ?? {}}>
        <MarkdownComponentContext.Provider value={Markdown}>
          <main className="app" aria-busy={busy}>
            {busy && <div className="progress" role="progressbar" aria-label="Chargement" />}
            <BusyContext.Provider value={busy}>
              {view?.surfaces.map((surface) => <A2uiSurface key={surface.id} surface={surface as never} />)}
            </BusyContext.Provider>
            {!view && !notice && <p className="notice">Chargement…</p>}
            {notice && <p className="notice">{notice}</p>}
            {toast && (
              <div className={`toast toast--${toast.tone}`} role="status">
                {toast.text}
              </div>
            )}
          </main>
        </MarkdownComponentContext.Provider>
      </ImagesContext.Provider>
    </HostActionsContext.Provider>
  );
}
