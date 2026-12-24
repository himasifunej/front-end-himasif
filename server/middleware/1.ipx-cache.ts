/**
 * Cache disk untuk hasil <NuxtImg> (/_ipx/**) di hosting tanpa CDN. Aktif bersama NUXT_MEDIA_CACHE_DIR.
 *
 * ipx memproses ulang gambar dengan sharp di SETIAP permintaan. Tanpa CDN di depan, beberapa pengunjung bersamaan
 * menghabiskan memori container (OOM 24 Des 2026). Di sini tiap ukuran dibuat sekali, paling banyak 2 bersamaan.
 */
import { randomUUID } from "node:crypto";
import { createMediaCache } from "../utils/mediaCache";
import { serveCachedFile } from "../utils/serveCachedFile";

const BYPASS_HEADER = "x-ipx-bypass";
const bypass = randomUUID(); // penanda permintaan ke diri sendiri; tidak bisa ditebak dari luar
let cache: ReturnType<typeof createMediaCache> | undefined;

export default defineEventHandler(async (event) => {
  if (!event.path.startsWith("/_ipx/")) return;
  const dir = String(useRuntimeConfig(event).mediaCacheDir || "");
  if (!dir || (event.method !== "GET" && event.method !== "HEAD")) return;
  if (getRequestHeader(event, BYPASS_HEADER) === bypass) return;

  const path = event.path.split("?")[0];
  if (path.length > 512) throw createError({ statusCode: 404, statusMessage: "Not Found" });

  cache ??= createMediaCache({
    dir: `${dir}-ipx`,
    maxBytes: 256 * 1024 * 1024,
    maxFileBytes: 16 * 1024 * 1024,
    ttlMs: 24 * 60 * 60 * 1000,
    maxParallel: 2,
    isAllowedType: (t) => /^image\//.test(t || ""),
    fetcher: (url, headers) =>
      fetch(url, { headers: { ...headers, [BYPASS_HEADER]: bypass }, signal: AbortSignal.timeout(30_000) }),
  });

  const port = process.env.NITRO_PORT || process.env.PORT || 3000;
  let r: Awaited<ReturnType<typeof cache.get>>;
  try {
    r = await cache.get(`http://127.0.0.1:${port}${path}`);
  } catch (err) {
    console.error("[ipx-cache]", path, (err as Error)?.message);
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }
  if (r.kind === "hit") {
    setResponseHeader(event, "cache-control", "public, max-age=86400");
    setResponseHeader(event, "content-security-policy", "default-src 'none'"); // sama dengan ipx (SVG)
    setResponseHeader(event, "x-content-type-options", "nosniff");
    return serveCachedFile(event, r);
  }
  if (r.kind === "bypass") return; // terlalu besar: biarkan ipx menjawab
  throw createError({ statusCode: r.kind === "bad" && r.status >= 400 && r.status < 500 ? r.status : 404, statusMessage: "Not Found" });
});
