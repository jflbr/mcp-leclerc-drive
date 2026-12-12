---
name: leclerc-drive-shopping
description: Use when the user wants to do their groceries on E.Leclerc Drive — find products, build or edit a cart, or choose a store — through the leclerc-drive MCP tools.
---

# E.Leclerc Drive shopping

Drive the `leclerc-drive` MCP tools (`find_stores`, `set_store`, `get_store`,
`lookup_product`, `search_product`, `add_to_cart`, `update_quantity`, `remove_from_cart`,
`get_cart`). The server cannot place or pay for an order: it only builds the
cart. Tell the user to finish checkout themselves on the Leclerc Drive site.

## Workflow

1. **Store first.** Call `get_store`. If the user names a town or postcode, or
   the active store is clearly not theirs, call `find_stores`, then `set_store`
   with the id of a `drive` result (relais / livraison stores can't be shopped).
   The choice is remembered across sessions.
2. **Search.** Use `lookup_product` (shows nothing) with short French keywords
   ("lait demi-écrémé bio"), one query per item. Prefer available products
   (no "indisponible" flag) and compare `pricePerUnit` rather than unit price
   when sizes differ.
3. **Add or let them pick.**
   - One product clearly matches: call `add_to_cart` with its `id` — never a
     guessed id — and say which one you chose. Don't call `search_product`.
   - Several are plausible (brand, organic, size): call `search_product` to show
     the list, add nothing, and ask them to choose.
   Never do both for one request: the list's add button would add it again.
4. **Review.** End with `get_cart` and summarise lines and the total.

## Notes

- The first call opens a Chrome window: the user logs into Leclerc Drive there
  once; the session then persists. If a call fails with a session-expired or
  blocked-page error, ask them to complete the login/challenge in that window
  and retry. Don't loop on retries — the site throttles bursts.
- Search, cart and store results may be drawn as an interactive card (photos,
  Ajouter / − / + / Choisir buttons) when the host supports MCP Apps; pressing a
  button runs the matching tool itself (`add_to_cart`, `update_quantity`,
  `remove_from_cart`, `set_store`, `search_product`, `find_stores`) and updates
  the card without a new message. Not every host draws the card, so keep every
  answer complete in text and never tell the user to press a button unless they
  say they can see one.
- Checkout: the server only builds the cart. Say in text that the pickup slot
  and payment happen on the Leclerc Drive site.
- Summarise results in text (best pick, price per kilo, availability caveats)
  without re-listing every product: the card, when shown, already lists them.
