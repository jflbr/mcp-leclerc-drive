/**
 * Local product-image cache.
 *
 * Many MCP hosts cannot (or will not) load third-party image URLs: sandboxed
 * widgets block unknown hosts, and A2UI renderers are not universal. So the
 * server fetches each thumbnail itself, keeps it on disk, and hands the bytes
 * back to the host as MCP `image` content (and as `data:` URIs inside A2UI
 * surfaces). Each image is downloaded once and then served from the cache.
 *
 * Fetch order: plain HTTPS first (the image CDN is a static host), then — if
 * that is refused — through the logged-in Chrome session over CDP.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface CachedImage {
  mimeType: string;
  /** Base64 payload, no data: prefix. */
  data: string;
}

export interface FetchedBytes {
  bytes: Buffer;
  contentType?: string;
}

/** Download `url`; return null when it cannot be fetched. */
export type ImageFetcher = (url: string) => Promise<FetchedBytes | null>;

const EXT_BY_MIME: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
};
const MIME_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_MIME).map(([m, e]) => [e, m]));

/** Only ever fetch images from Leclerc's own hosts (the URLs come from API data). */
export function isAllowedImageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)leclercdrive\.fr$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** Identify the format from magic bytes; the Content-Type header can be wrong. */
export function sniffMime(b: Buffer): string | undefined {
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (b.length >= 4 && b.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  return undefined;
}

export class ImageCache {
  private readonly memory = new Map<string, CachedImage>();
  private readonly inflight = new Map<string, Promise<CachedImage | null>>();
  private dirReady?: Promise<unknown>;

  constructor(
    private readonly dir: string,
    private readonly maxBytes: number,
    private readonly fetcher: ImageFetcher,
  ) {}

  private key(url: string): string {
    return createHash("sha1").update(url).digest("hex");
  }

  private ensureDir(): Promise<unknown> {
    this.dirReady ??= mkdir(this.dir, { recursive: true });
    return this.dirReady;
  }

  private async readDisk(key: string): Promise<CachedImage | null> {
    for (const [ext, mimeType] of Object.entries(MIME_BY_EXT)) {
      try {
        const buf = await readFile(join(this.dir, `${key}.${ext}`));
        return { mimeType, data: buf.toString("base64") };
      } catch {
        /* not cached under this extension */
      }
    }
    return null;
  }

  private async load(url: string): Promise<CachedImage | null> {
    if (!isAllowedImageUrl(url)) return null;
    const key = this.key(url);

    const onDisk = await this.readDisk(key);
    if (onDisk) return onDisk;

    let got: FetchedBytes | null = null;
    try {
      got = await this.fetcher(url);
    } catch (err) {
      console.error(`image fetch failed (${url}):`, err instanceof Error ? err.message : err);
    }
    if (!got || got.bytes.length === 0 || got.bytes.length > this.maxBytes) return null;

    const mimeType =
      sniffMime(got.bytes) ?? (got.contentType?.split(";")[0].trim().toLowerCase() || "");
    const ext = EXT_BY_MIME[mimeType];
    if (!ext) return null; // not an image we can hand to a host (e.g. an HTML block page)

    try {
      await this.ensureDir();
      await writeFile(join(this.dir, `${key}.${ext}`), got.bytes);
    } catch (err) {
      console.error("image cache write skipped:", err instanceof Error ? err.message : err);
    }
    return { mimeType, data: got.bytes.toString("base64") };
  }

  /** Cached image for `url`, downloading it on first use. Never throws. */
  get(url: string): Promise<CachedImage | null> {
    const hit = this.memory.get(url);
    if (hit) return Promise.resolve(hit);
    let p = this.inflight.get(url);
    if (!p) {
      p = this.load(url)
        .then((img) => {
          if (img) this.memory.set(url, img);
          return img;
        })
        .catch(() => null)
        .finally(() => this.inflight.delete(url));
      this.inflight.set(url, p);
    }
    return p;
  }

  /** Resolve several URLs (deduplicated, capped at `limit`) a few at a time. */
  async getMany(urls: Array<string | undefined>, limit: number): Promise<Map<string, CachedImage>> {
    const unique = [...new Set(urls.filter((u): u is string => !!u))].slice(0, limit);
    const out = new Map<string, CachedImage>();
    const queue = [...unique];
    const worker = async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        const img = await this.get(url);
        if (img) out.set(url, img);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    return out;
  }
}

/** Plain-HTTPS fetcher, with a Leclerc referer and a short timeout. */
export function httpFetcher(referer: () => string): ImageFetcher {
  return async (url) => {
    const r = await fetch(url, {
      headers: { accept: "image/webp,image/*,*/*;q=0.8", referer: referer() },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return null;
    return {
      bytes: Buffer.from(await r.arrayBuffer()),
      contentType: r.headers.get("content-type") ?? undefined,
    };
  };
}

/** Try each fetcher in turn; the first one that returns bytes wins. */
export function firstOf(...fetchers: ImageFetcher[]): ImageFetcher {
  return async (url) => {
    for (const f of fetchers) {
      try {
        const got = await f(url);
        if (got) return got;
      } catch {
        /* fall through to the next fetcher */
      }
    }
    return null;
  };
}
