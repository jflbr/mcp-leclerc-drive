# mcp-leclerc-drive

> The first open-source **MCP server for E.Leclerc Drive** — let Claude search products, manage a cart, and prepare grocery orders natively, instead of clicking through the website.

> 🟢 **v0.3 — working & DataDome-proof.** All tools are validated end-to-end against the live site. Requests run inside a **real Chrome driven over CDP**, so they pass DataDome's bot protection (which blocks headless clients and cookie-replay). You log into Leclerc Drive once in the window that opens; the session persists. See [`docs/api-capture.md`](docs/api-capture.md) for the reverse-engineered API.

This is a fork of
[skunkobi/mcp-leclerc-drive](https://github.com/skunkobi/mcp-leclerc-drive), the
original server, with a card view, a Claude plugin and cart fixes.

## What it looks like

Results are drawn as interactive cards where the host supports MCP Apps, and as
text elsewhere. See the [plugin guide](plugins/leclerc-drive/README.md) for where
that works.

| Product search | Cart |
| --- | --- |
| <img src="docs/images/search.png" width="420" alt="Search results as product cards with prices, add buttons and unavailable badges"> | <img src="docs/images/cart.png" width="420" alt="Cart card with quantity steppers, total and a button to finish the order on the drive site"> |

## Why

E.Leclerc Drive has no public API. Today the only way to automate it is browser automation — slow (~3–5 s per item) and fragile (blind clicks). This project exposes the underlying operations as proper MCP tools so any MCP client (Claude Desktop, Claude Code) can drive it directly.

## Tools

| Tool | Description |
| --- | --- |
| `find_stores(query)` | Find drives near a postal code or city → name, id, service type, distance, host. |
| `set_store(store_id)` | Select & remember the active store (resolves the right host automatically). |
| `get_store()` | Show the currently selected store. |
| `lookup_product(query)` | Search the catalogue without showing anything → products with price, price/kg, Nutri-Score, availability, cart quantity and an `id`. |
| `search_product(query)` | Same search, shown as a product list with add buttons for the user to pick from. |
| `add_to_cart(product_id, quantity?)` | Add `quantity` units of a product (on top of what the cart holds). |
| `remove_from_cart(product_id)` | Remove a line from the cart. |
| `update_quantity(product_id, quantity)` | Set a line's quantity (0 removes it). |
| `get_cart()` | Read the full cart with total. |

## Status

- [x] Reverse-engineer Leclerc Drive endpoints (search / cart / store locator — see [`docs/api-capture.md`](docs/api-capture.md))
- [x] All tools validated end-to-end against the live store
- [x] Runtime store selection with persistence (`find_stores` / `set_store`)
- [x] **v0.3: DataDome-proof via real-Chrome CDP driving** (beats active bot-challenge that killed cookie-replay) ✅
- [ ] Checkout / delivery-slot booking

## Requirements

- **Node.js ≥ 22** (uses the built-in `WebSocket`)
- **Google Chrome** installed (the server drives it via CDP)

## Install (development)

```bash
git clone https://github.com/jflbr/mcp-leclerc-drive.git
cd mcp-leclerc-drive
npm install
npm run build
```

## How auth works (real Chrome via CDP)

Leclerc Drive is protected by [DataDome](https://datadome.co/), which blocks
non-browser traffic (headless clients, cookie-replay) with HTTP 403 once it
escalates to active challenge mode. The only thing that reliably passes is a
**real browser** that executes the challenge. So that's what the server uses:

1. On first request it launches **your installed Google Chrome** with a
   dedicated, persistent profile (`~/.mcp-leclerc-drive/chrome`) and a debug
   port — **no automation flags**, so `navigator.webdriver` stays `false`.
2. A Chrome window opens. **Log into Leclerc Drive once** in it. The persistent
   profile keeps you logged in across restarts.
3. Every request runs *inside* that page via CDP, so it carries the browser's
   cookies, TLS fingerprint, and solved DataDome challenge — and passes.

No cookies are read or stored; there's no Keychain prompt. The server must run
on the same machine as Chrome, and a window does open (headless is detectable by
DataDome — don't enable it unless you know the risk).

| Env var | Default | Description |
| --- | --- | --- |
| `LECLERC_STORE_ID` | `053701` | Default store id (overridden at runtime by `set_store`). |
| `LECLERC_HOST` | `fd9-courses.leclercdrive.fr` | Default backend host (the `fdN` prefix varies by store). |
| `LECLERC_CHROME_PATH` | auto | Path to the Chrome binary, if not in the default location. |
| `LECLERC_CHROME_PROFILE_DIR` | `~/.mcp-leclerc-drive/chrome` | Persistent Chrome profile dir. |
| `LECLERC_CHROME_PORT` | `9222` | CDP remote-debugging port. |
| `LECLERC_HEADLESS` | `false` | Run Chrome headless (⚠️ DataDome-detectable — not recommended). |
| `LECLERC_MIN_INTERVAL_MS` | `1000` | Minimum delay between two requests (hygiene). |
| `LECLERC_JITTER_MS` | `400` | Extra random jitter added between requests. |
| `LECLERC_MAX_RETRIES` | `3` | Retries on a transient 403/429 before giving up. |
| `LECLERC_BACKOFF_BASE_MS` | `1500` | Base retry backoff (doubles each attempt). |
| `LECLERC_A2UI` | `true` | Render results with the [MCP App](#rich-ui-mcp-app--a2ui) (A2UI grocery catalog). Set `0` / `false` to return text only. |

The server still serializes and spaces out requests (single queue, ~1 s + jitter,
retry with backoff) to stay polite — good hygiene even though the browser now
handles DataDome.

### Choosing your store (no env needed)

The easiest way: just **ask, in the conversation**. No env vars required.

```
> "trouve mon drive vers 44000"     → find_stores lists nearby drives
> "prends Rezé Atout Sud"           → set_store remembers it (correct host resolved)
> "cherche du lait"                  → runs on that store
```

`set_store` persists your choice to `~/.mcp-leclerc-drive/config.json`, so it
sticks across sessions, and it resolves the correct backend host for you (the
`fdN` prefix genuinely varies per store — `fd8`, `fd9`, `fd14`…).

> ⚠️ **One drive at a time.** Leclerc binds your session to a single drive. The
> store you `set_store` to must be the one your Chrome session is logged into —
> which is the normal case (your own drive). Switching to an arbitrary other
> drive your browser isn't on will return a "session expired" error.

You can still hard-set the store via `LECLERC_STORE_ID` / `LECLERC_HOST` env vars
if you prefer (e.g. for headless deploys). To find them manually: your Drive URL
looks like `https://fd9-courses.leclercdrive.fr/magasin-053701-053701-Your-Town/`
— the 6-digit number is the store id, the `fdN-courses.leclercdrive.fr` part is
the host.

### Claude Desktop / Claude Code (`mcp` config)

Install straight from GitHub, no clone needed (the first start builds the
server, so it takes longer):

```bash
# Claude Code
claude mcp add leclerc-drive -- npx -y github:jflbr/mcp-leclerc-drive
```

Or in a Claude Desktop config:

```json
{
  "mcpServers": {
    "leclerc-drive": {
      "command": "npx",
      "args": ["-y", "github:jflbr/mcp-leclerc-drive"]
    }
  }
}
```

No env needed — pick your store in-conversation with `find_stores` / `set_store`.
On first use a Chrome window opens: log into Leclerc Drive once and you're set.

### Claude plugin

See the **[plugin guide](plugins/leclerc-drive/README.md)** for screenshots,
install steps, where it works and troubleshooting.

The repo is also a Claude Code plugin marketplace. The plugin bundles the MCP
server (launched with `npx -y github:jflbr/mcp-leclerc-drive`) and a `leclerc-drive-shopping`
skill that teaches Claude the store → search → cart workflow:

```
/plugin marketplace add jflbr/mcp-leclerc-drive
/plugin install leclerc-drive@leclerc-drive-plugins
```

Layout (everything except `.claude-plugin/` is host-neutral, so a Codex
`.codex-plugin/plugin.json` can later point at the same files):

```
.claude-plugin/marketplace.json            # marketplace: leclerc-drive-plugins
plugins/leclerc-drive/
├── .claude-plugin/plugin.json             # Claude manifest
├── .mcp.json                              # MCP server definition (shared)
└── skills/leclerc-drive-shopping/SKILL.md # shopping workflow (shared)
```

### Rich UI (MCP App + A2UI)

`search_product`, `get_cart` (and the cart mutations) and `find_stores` render as
an interactive card inside hosts that support
[MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview). The tool
result still carries its plain-text answer first, so text-only hosts lose nothing.

The UI is **A2UI v1.0 with a catalog made for groceries**, drawn by a React
renderer built on `@a2ui/web_core` and `@a2ui/react`:

```
tool result ── structuredContent ──▶ MCP App view (ui://leclerc-drive/app.html)
  text (the model reads this)         MessageProcessor + grocery catalog → React
  structuredContent.a2ui   (view only)        │ button press
  structuredContent.images (view only)        ▼
                                      app.callServerTool(<tool>, <arguments>)
```

- **Catalog** — [`catalogs/leclerc-grocery/v1/catalog.json`](catalogs/leclerc-grocery/v1/catalog.json),
  generated from the Zod schemas in `ui/src/catalog/api.ts` (`npm run gen:catalog`).
  It re-exports the Basic Catalog's layout primitives (`Text`, `Icon`, `Image`,
  `Row`, `Column`, `List`, `Divider`) and adds `SectionHeader`, `SearchBar`,
  `ProductGrid`, `ProductCard` (photo, price, price per kilo/litre, Nutri-Score,
  in-cart badge, **Ajouter**), `CartLine` (photo, − / + stepper, total, remove),
  `CartSummary` (total and a **Finaliser sur E.Leclerc Drive** button that opens
  the store's site: this server builds the cart, it never pays), `StoreCard`
  (service type, distance, **Choisir** / active mark) and `EmptyState`. The
  catalog document also carries usage instructions an agent can read.
- **Renderer** — `ui/` (React 19). `ui/src/catalog/components.tsx` implements each
  catalog entry with `createComponentImplementation`; `ui/src/App.tsx` connects
  to the host, feeds `structuredContent.a2ui` to a `MessageProcessor`, and turns
  button events into tool calls. Colours and fonts follow the host's theme
  variables (light/dark). `npm run build:ui` bundles it into one HTML file,
  `dist/ui/app.html`, which the server serves as the `ui://` resource.
- **Photos** travel as `data:` URIs in `structuredContent.images` (the sandboxed
  view can't load remote images), so they never enter the model's context. The
  text result also keeps the MCP `image` blocks for hosts that don't render the app.
- **Actions** — a button's A2UI event is named after the tool it calls and carries
  that tool's arguments as `context`: `add_to_cart {product_id, quantity}`,
  `update_quantity`, `remove_from_cart`, `set_store {store_id}`,
  `search_product {query}`, `find_stores {query}`. The search boxes are bound to
  the surface's data model (`/query`). Adding to the cart from a product list
  keeps the list and bumps the card's in-cart badge; the other actions replace
  the view with the tool's new result.

Set `LECLERC_A2UI=0` to return text only (no UI metadata, no resource).

A2UI v1.0 notes: envelopes carry `"version": "1.0"`; a `surfaceId` must be unique
for the renderer's lifetime, so each tool result gets a fresh one (and the view a
fresh `MessageProcessor`). Hosts sandbox the view without `allow-forms`, so the
search box is not a `<form>`.

Checks (all offline, no Leclerc account needed): `npm run check` runs the type
checks, `check:a2ui` (surfaces → a real `MessageProcessor` with the catalog's
schemas, plus a drift check of `catalog.json`), `check:app` (the server process
advertises the tools' `_meta.ui` and serves the view) and `check:ui` (headless
Chrome, a mock MCP Apps host, clicks through products → cart → stores; pass
`-- --shots dir` to save screenshots).

To build a self-contained, importable plugin zip (bundles this checkout's
server, so it works without publishing to npm): `npm run zip` or `make zip`,
which writes `leclerc-drive.plugin` (plain `make` does the same).

## Development

```bash
npm run dev        # tsc --watch
npm run typecheck  # type-check the server and the view without emitting
npm run build:ui   # bundle the React view into dist/ui/app.html
npm run check      # typecheck + build + a2ui / app / ui checks
npm run inspect    # run under the MCP Inspector
```

## Architecture

```
src/
  index.ts          # MCP server: registers the 8 tools over stdio + the ui:// app resource
  a2ui.ts           # A2UI v1.0 surfaces (grocery catalog) for products / cart / stores
  config.ts         # env-based config (store, host, Chrome/CDP, throttle)
  types.ts          # Product / CartItem / Cart
  store.ts          # active store selection + persistence (~/.mcp-leclerc-drive)
  browser.ts        # ChromeSession: drives real Chrome via CDP → beats DataDome
  leclerc/
    client.ts       # Leclerc Drive backend client (search + cart)
    locator.ts      # store finder: postal code / city → nearby drives
    throttle.ts     # request serialization + spacing + retry (hygiene)
ui/                 # the MCP App: React renderer on @a2ui/web_core + @a2ui/react
  src/catalog/      # grocery catalog: api.ts (schemas) + components.tsx (React)
catalogs/leclerc-grocery/v1/catalog.json   # generated catalog document
docs/
  api-capture.md    # the reverse-engineered Leclerc Drive API
```

## Contributing

This is a community tool — **contributions are very welcome**, whether it's a
bug fix, support for your store, or a whole new capability (checkout, delivery
slots, saved lists…).

See **[CONTRIBUTING.md](CONTRIBUTING.md)** for dev setup, how to smoke-test
against your own account (`npm run smoke`), and — most useful for this project —
a short guide on **how to reverse-engineer a new Leclerc Drive endpoint** and
wire it in. Good first issues are listed in the status checklist above.

## Feedback & contact

Feedback, bug reports, and ideas are very welcome.

- **Pull requests:** [on this fork](https://github.com/jflbr/mcp-leclerc-drive/pulls).

## Disclaimer

Unofficial. Not affiliated with or endorsed by E.Leclerc. Use with your own account, at your own risk, in line with the site's terms of service. Intended for personal automation of your own grocery shopping.

## License

MIT
