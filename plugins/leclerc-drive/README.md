# E.Leclerc Drive plugin

Do your E.Leclerc Drive groceries from Claude: find your drive, search products
and build your cart. The plugin never pays: you pick the pickup slot and pay on
the drive's website.

Unofficial, not affiliated with or endorsed by E.Leclerc.

## What it looks like

Where the host supports MCP Apps, results are drawn as interactive cards.
Elsewhere you get the same answers as text.

**Product search**: photos, price, price per kilo, availability and an
**Ajouter** button. Here the request was ambiguous, so nothing was added and
Claude asks which one to take.

<img src="../../docs/images/search.png" width="600" alt="Search results for Belvita: four product cards, two with an Ajouter button and two marked unavailable, followed by Claude's text summary">

**Cart**: quantity steppers, remove buttons, total and a link to finish the order
on the drive's site.

<img src="../../docs/images/cart.png" width="600" alt="Cart card with five products, quantity steppers, a total of 14,06 € and a Finaliser sur E.Leclerc Drive button">

## What's inside

- The `mcp-leclerc-drive` MCP server, which runs on your computer.
- The `leclerc-drive-shopping` skill, which teaches Claude the store → search →
  cart workflow.

## Requirements

- Node.js 22 or later, available as `node` to the app that starts the server
- Google Chrome
- An E.Leclerc Drive account

## Where it works

The server is local, so support depends on where you use Claude
([plugin platform support](https://claude.com/docs/plugins/platform-support.md)):

| Surface | Plugin's server and tools |
| --- | --- |
| Claude Desktop, Cowork session running on your computer | Loads |
| Claude Code | Loads (text only, no cards) |
| Claude Desktop, Chat | **Ignored** |
| Cloud sessions | Not available from the plugin itself |

Loading the tools doesn't guarantee the cards: in one cloud session that reached
the server through the computer link, only text and thumbnails showed.

**To use it in Chat**, register the server in `claude_desktop_config.json`
instead of (not as well as) the plugin, then quit and reopen Claude Desktop:

```json
{
  "mcpServers": {
    "leclerc-drive": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/mcp-leclerc-drive/dist/index.js"]
    }
  }
}
```

Use `which node` for the first path, and run `npm install && npm run build` in the
checkout first. Voice mode doesn't have access to these tools.

## Install

### Upload a build of this checkout (Claude Desktop)

```bash
npm install
make          # writes leclerc-drive.plugin at the repo root
```

Then open **Plugins** (or **Customize → Plugins**) and choose
**Add → Upload plugin**, and select `leclerc-drive.plugin`.

The file is self-contained: it bundles this checkout's server and card view, so
nothing needs to be published to npm. After changing the code, run `make` again,
upload the new file and restart Claude Desktop. Bump the version when you do, so
you can tell which build is answering.

### From the marketplace (Claude Code)

```
/plugin marketplace add jflbr/mcp-leclerc-drive
/plugin install leclerc-drive@leclerc-drive-plugins
```

This variant runs `npx -y github:jflbr/mcp-leclerc-drive`, which builds the server from this
fork's default branch. The first start is slow, and `npx` may keep serving a
cached build after the branch changes.

## First use

1. Ask something like *"trouve mon drive vers 44000"*, then *"prends celui de …"*.
   The choice is remembered.
2. A dedicated Chrome window opens. Log into E.Leclerc Drive there once; the
   session persists. Keep that Chrome window available.
3. Ask for what you need.

| You say | What happens |
| --- | --- |
| *"ajoute 1 kg de spaghetti Barilla"* | One clear match is added to the cart. |
| *"cherche des Belvita"* | A product list to choose from; nothing is added. |
| *"montre mon panier"* | The cart with its total. |
| *"retire les carottes"* | The line is removed. |

Which of the first two happens depends on the model following the server's
instructions. A card from an earlier message doesn't refresh when the cart
changes later: ask for the cart again.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| No Leclerc tools at all | Check [where it works](#where-it-works), and that `node` is found. With a version manager such as nvm, the app may not see it; the config-file setup takes a full path. |
| Session expired or blocked page | Complete the login or challenge in the Chrome window, then retry once. The site throttles bursts. |
| `Failed to fetch` | Retry once. |
| The wrong drive | Ask to find and select your drive. It must be the one your Chrome session uses. |
| Duplicate tools | Keep either the plugin or the config-file entry, not both. |

Environment variables (store, Chrome path and port, `LECLERC_A2UI=0` for text
only) and internals are described in the [project README](../../README.md).
