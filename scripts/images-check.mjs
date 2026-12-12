#!/usr/bin/env node
/**
 * Offline check of the image cache (no network, no Chrome): fetch-once caching,
 * disk persistence, format sniffing, size cap, host allow-list, fetcher
 * fallback. Requires `npm run build` first.
 *
 *   npm run build && npm run check:images
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ImageCache, firstOf, isAllowedImageUrl, sniffMime } from "../dist/images.js";

const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const URL1 = "https://fd4-photos.leclercdrive.fr/image.ashx?id=1&use=l&cat=p";
const URL2 = "https://fd4-photos.leclercdrive.fr/image.ashx?id=2&use=l&cat=p";

const dir = mkdtempSync(join(tmpdir(), "leclerc-img-"));
try {
  assert.equal(sniffMime(WEBP), "image/webp");
  assert.equal(sniffMime(JPEG), "image/jpeg");
  assert.equal(sniffMime(Buffer.from("<html>blocked</html>")), undefined);

  assert.ok(isAllowedImageUrl(URL1));
  assert.ok(!isAllowedImageUrl("http://fd4-photos.leclercdrive.fr/x.webp"), "http refused");
  assert.ok(!isAllowedImageUrl("https://evil.example/x.webp"), "foreign host refused");
  assert.ok(!isAllowedImageUrl("https://leclercdrive.fr.evil.example/x.webp"), "suffix trick refused");

  // fetch once, then served from memory
  let calls = 0;
  const cache = new ImageCache(dir, 1000, async () => (calls++, { bytes: WEBP, contentType: "text/plain" }));
  const a = await cache.get(URL1);
  assert.equal(a.mimeType, "image/webp", "sniffed type wins over a wrong header");
  assert.equal(a.data, WEBP.toString("base64"));
  await cache.get(URL1);
  assert.equal(calls, 1, "second get is cached");
  assert.equal(readdirSync(dir).length, 1);

  // a fresh instance (new process) reads the disk cache, no download
  let calls2 = 0;
  const cache2 = new ImageCache(dir, 1000, async () => (calls2++, null));
  assert.equal((await cache2.get(URL1)).mimeType, "image/webp");
  assert.equal(calls2, 0, "served from disk");

  // rejects non-images, oversize, foreign hosts, failures
  const bad = new ImageCache(mkdtempSync(join(tmpdir(), "leclerc-img-")), 8, async (u) =>
    u === URL1 ? { bytes: Buffer.from("<html>DataDome</html>") } : { bytes: Buffer.alloc(50, 1) });
  assert.equal(await bad.get(URL1), null, "html block page is not an image");
  assert.equal(await bad.get(URL2), null, "over max bytes");
  assert.equal(await bad.get("https://evil.example/x.webp"), null);
  const boom = new ImageCache(dir + "-x", 1000, async () => { throw new Error("net down"); });
  assert.equal(await boom.get(URL2), null, "fetcher errors never throw");

  // fallback chain and getMany (dedupe + limit)
  const chain = firstOf(async () => null, async () => ({ bytes: JPEG }));
  const c3 = new ImageCache(dir + "-y", 1000, chain);
  const many = await c3.getMany([URL1, URL2, URL1, undefined], 5);
  assert.equal(many.size, 2);
  assert.equal(many.get(URL2).mimeType, "image/jpeg");
  assert.equal((await c3.getMany([URL1, URL2], 1)).size, 1, "limit applied");

  console.log("images-check: all assertions passed");
} finally {
  for (const d of [dir, dir + "-x", dir + "-y"]) rmSync(d, { recursive: true, force: true });
}
