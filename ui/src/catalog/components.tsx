/**
 * React implementations of the grocery catalog (see `api.ts` for the schemas).
 *
 * `createComponentImplementation` runs a component's props through web_core's
 * generic binder first, so by the time these render, every `DynamicString`,
 * `DynamicNumber` and `DynamicBoolean` is already a plain value, every `Action`
 * is a ready-to-call function (its context bindings resolved), and a two-way
 * bound `value` comes with a `setValue`.
 */

import { createComponentImplementation } from "@a2ui/react";
import { useContext, useState } from "react";
import { BusyContext, Photo, useHostActions } from "../lib/context.js";
import { kilometres, money, plural, SERVICE_LABEL } from "../lib/format.js";
import { Icon } from "../lib/icons.js";
import {
  CartLineApi,
  CartSummaryApi,
  EmptyStateApi,
  ProductCardApi,
  ProductGridApi,
  SearchBarApi,
  SectionHeaderApi,
  StoreCardApi,
} from "./api.js";

const NUTRI = ["A", "B", "C", "D", "E"] as const;

function NutriScore({ grade }: { grade: string }) {
  const g = grade.trim().toUpperCase();
  if (!NUTRI.includes(g as (typeof NUTRI)[number])) return null;
  return (
    <span className="nutri" role="img" aria-label={`Nutri-Score ${g}`}>
      {NUTRI.map((l) => (
        <span key={l} className={`nutri__chip nutri__chip--${l}${l === g ? " is-on" : ""}`}>
          {l}
        </span>
      ))}
    </span>
  );
}

export const SectionHeader = createComponentImplementation(SectionHeaderApi, ({ props }) => (
  <header className="section-header">
    {props.icon && (
      <span className="section-header__icon">
        <Icon name={props.icon} size={22} />
      </span>
    )}
    <div className="section-header__text">
      <h2>{props.title}</h2>
      {props.subtitle && <p>{props.subtitle}</p>}
    </div>
  </header>
));

export const SearchBar = createComponentImplementation(SearchBarApi, ({ props }) => (
  // Not a <form>: MCP Apps hosts sandbox the view without allow-forms, which blocks submission.
  <div className="search-bar" role="search">
    <Icon name="search" className="search-bar__icon" />
    <input
      type="search"
      aria-label={props.label}
      placeholder={props.placeholder}
      value={props.value ?? ""}
      onChange={(e) => props.setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") props.onSearch();
      }}
    />
    <button type="button" className="btn btn--primary" onClick={() => props.onSearch()}>
      Rechercher
    </button>
  </div>
));

export const ProductGrid = createComponentImplementation(ProductGridApi, ({ props, buildChild }) => (
  <div className="product-grid">
    {((props.children ?? []) as string[]).map((id) => (
      <div key={id} className="product-grid__cell">
        {buildChild(id)}
      </div>
    ))}
  </div>
));

export const ProductCard = createComponentImplementation(ProductCardApi, ({ props }) => {
  const available = props.available !== false;
  const inCart = props.inCartQuantity ?? 0;
  // Feedback sits on the button: the view can be taller than the screen, out of reach of the toast.
  const busy = useContext(BusyContext);
  const [before, setBefore] = useState<number | null>(null);
  const clicked = before !== null;
  const pending = clicked && busy;
  const failed = clicked && !busy && inCart <= before;
  return (
    <article className={`card product${available ? "" : " is-unavailable"}`}>
      <div className="product__photo">
        <Photo src={props.imageUrl} alt={props.label} />
        {inCart > 0 && (
          <span className="product__incart" title="Déjà dans le panier">
            <Icon name="check" size={14} /> {inCart}
          </span>
        )}
      </div>
      <div className="product__body">
        {props.brand && <p className="caption">{props.brand}</p>}
        <h3 className="product__name">{props.label}</h3>
        <div className="product__meta">
          {props.pricePerUnit && <span className="caption">{props.pricePerUnit}</span>}
          {props.nutriScore && <NutriScore grade={props.nutriScore} />}
        </div>
      </div>
      <div className="product__buy">
        <strong className="price">{money(props.price)}</strong>
        {available ? (
          props.onAdd && (
            <button
              type="button"
              className="btn btn--primary btn--small"
              disabled={busy}
              onClick={() => {
                setBefore(inCart);
                props.onAdd?.();
              }}
            >
              <Icon name="add" size={16} /> {pending ? "Ajout…" : failed ? "Réessayer" : "Ajouter"}
            </button>
          )
        ) : (
          <span className="tag tag--warn">
            <Icon name="warning" size={14} /> Indisponible
          </span>
        )}
      </div>
    </article>
  );
});

export const CartLine = createComponentImplementation(CartLineApi, ({ props }) => (
  <article className="card cart-line">
    <Photo src={props.imageUrl} alt={props.label} className="cart-line__photo" />
    <div className="cart-line__info">
      <h3 className="cart-line__name">{props.label}</h3>
      <p className="caption">
        {[props.brand, `${money(props.unitPrice)} l'unité`, props.pricePerUnit].filter(Boolean).join(" · ")}
      </p>
    </div>
    <div className="stepper" role="group" aria-label={`Quantité de ${props.label}`}>
      <button type="button" className="stepper__btn" aria-label="Retirer un" onClick={() => props.onDecrement()}>
        <Icon name="remove" size={18} />
      </button>
      <output className="stepper__qty" aria-live="polite">
        {props.quantity}
      </output>
      <button type="button" className="stepper__btn" aria-label="Ajouter un" onClick={() => props.onIncrement()}>
        <Icon name="add" size={18} />
      </button>
    </div>
    <strong className="price cart-line__total">{money(props.lineTotal)}</strong>
    <button
      type="button"
      className="icon-btn"
      aria-label={`Retirer ${props.label} du panier`}
      onClick={() => props.onRemove()}
    >
      <Icon name="delete" />
    </button>
  </article>
));

export const CartSummary = createComponentImplementation(CartSummaryApi, ({ props }) => {
  const host = useHostActions();
  const detail = [
    plural(props.itemCount, "article"),
    props.lineCount !== undefined ? plural(props.lineCount, "produit") : undefined,
    props.storeName ? `Drive ${props.storeName}` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="card cart-summary" aria-label="Récapitulatif du panier">
      <div className="cart-summary__row">
        <div>
          <p className="caption">Total du panier</p>
          <strong className="cart-summary__total">{money(props.total)}</strong>
        </div>
        <p className="caption cart-summary__detail">{detail}</p>
      </div>
      {props.checkoutUrl && (
        <>
          <button type="button" className="btn btn--primary btn--block" onClick={() => host.openLink(props.checkoutUrl as string)}>
            {props.checkoutLabel ?? "Finaliser sur E.Leclerc Drive"} <Icon name="openInNew" size={16} />
          </button>
          <p className="caption cart-summary__hint">Le créneau de retrait et le paiement se font sur le site du drive.</p>
        </>
      )}
    </section>
  );
});

export const StoreCard = createComponentImplementation(StoreCardApi, ({ props }) => {
  const service = SERVICE_LABEL[props.serviceType] ?? props.serviceType;
  const meta = [service, props.distanceKm !== undefined ? kilometres(props.distanceKm) : undefined]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className={`card store${props.active ? " is-active" : ""}`}>
      <span className="store__pin">
        <Icon name="locationOn" size={22} />
      </span>
      <div className="store__info">
        <h3 className="store__name">{props.name}</h3>
        <p className="caption">{meta}</p>
      </div>
      {props.active ? (
        <span className="tag tag--ok">
          <Icon name="check" size={14} /> Magasin actif
        </span>
      ) : props.selectable && props.onSelect ? (
        <button type="button" className="btn btn--primary btn--small" onClick={() => props.onSelect?.()}>
          Choisir
        </button>
      ) : (
        <span className="tag">
          <Icon name="info" size={14} /> Pas de courses ici
        </span>
      )}
    </article>
  );
});

export const EmptyState = createComponentImplementation(EmptyStateApi, ({ props }) => (
  <div className="empty">
    {props.icon && (
      <span className="empty__icon">
        <Icon name={props.icon} size={36} />
      </span>
    )}
    <h2>{props.title}</h2>
    {props.message && <p className="caption">{props.message}</p>}
  </div>
));

/** The grocery implementations, in the same order as `GROCERY_APIS`. */
export const GROCERY_IMPLEMENTATIONS = [
  SectionHeader,
  SearchBar,
  ProductGrid,
  ProductCard,
  CartLine,
  CartSummary,
  StoreCard,
  EmptyState,
] as const;
