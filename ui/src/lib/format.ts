/** French number formatting shared by the grocery components. */

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const km = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

export const money = (n: number): string => eur.format(n);
export const kilometres = (n: number): string => `${km.format(n)} km`;

/** "1 article", "2 articles" (0 is singular in French). */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n < 2 ? one : many}`;

/** Service types the store locator returns, as shown to the user. */
export const SERVICE_LABEL: Record<string, string> = {
  drive: "Drive",
  relais: "Point relais",
  livraison: "Livraison",
};
