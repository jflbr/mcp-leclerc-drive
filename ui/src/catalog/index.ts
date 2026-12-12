import { BASIC_PRIMITIVES } from "./api.js";
import { createGroceryCatalog } from "./catalog.js";
import { GROCERY_IMPLEMENTATIONS } from "./components.js";

/** The grocery catalog with its React implementations: what the view renders surfaces with. */
export const groceryCatalog = createGroceryCatalog([...BASIC_PRIMITIVES, ...GROCERY_IMPLEMENTATIONS]);
