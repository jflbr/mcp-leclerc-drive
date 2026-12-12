import { createContext, useContext, useState } from "react";

import { Icon } from "./icons.js";

/**
 * Product photos. The server delivers thumbnails as data: URIs next to the
 * surface, keyed by the https URL the surface names (`structuredContent.images`).
 * The sandboxed view never loads a remote image: CSP forbids it, and the Drive
 * site's bot protection would refuse it anyway.
 */
export const ImagesContext = createContext<Readonly<Record<string, string>>>({});

/** What the grocery components need from the MCP Apps host. */
export interface HostActions {
  /** Ask the host to open a link in the user's browser. */
  openLink(url: string): void;
}
export const HostActionsContext = createContext<HostActions>({
  openLink: (url) => window.open(url, "_blank", "noopener"),
});
export const useHostActions = () => useContext(HostActionsContext);

/** True while a tool call started from the view is running. */
export const BusyContext = createContext(false);

/** A product photo from the delivered thumbnails, or a neutral placeholder. */
export function Photo({ src, alt, className = "" }: { src?: string; alt: string; className?: string }) {
  const images = useContext(ImagesContext);
  const [failed, setFailed] = useState(false);
  const resolved = src ? (src.startsWith("data:image/") ? src : images[src]) : undefined;
  if (!resolved || failed) {
    return (
      <div className={`photo photo--empty ${className}`} role="img" aria-label={alt}>
        <Icon name="photo" size={28} />
      </div>
    );
  }
  return <img className={`photo ${className}`} src={resolved} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}
