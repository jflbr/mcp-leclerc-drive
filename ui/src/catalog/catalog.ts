/**
 * Assembles the grocery catalog. Node-safe: with no arguments it is a
 * schema-only catalog (used by `gen:catalog` and `check:a2ui`); the React view
 * passes implementations of the same components, and its own `openUrl`.
 */

import type { ComponentApi, FunctionApi } from "@a2ui/web_core";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";

import { BASIC_PRIMITIVES, GROCERY_APIS, GROCERY_CATALOG_ID, GROCERY_INSTRUCTIONS } from "./api.js";

export { GROCERY_CATALOG_ID };

export function createGroceryCatalog<T extends ComponentApi = ComponentApi>(
  components: readonly (string | T)[] = [...BASIC_PRIMITIVES, ...(GROCERY_APIS as unknown as T[])],
  functions: readonly (string | FunctionApi)[] = [],
) {
  return basicCatalog.derive({
    catalogId: GROCERY_CATALOG_ID,
    components,
    functions,
    instructions: GROCERY_INSTRUCTIONS,
  });
}
