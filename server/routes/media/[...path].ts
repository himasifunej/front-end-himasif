/**
 * /media/<path> -> `${storage BE}/<path>` (Spatie medialibrary), diambil dari server.
 *
 * Sementara, sampai media pindah ke Cloudflare R2: hosting BE (Imunify360 WebShield)
 * memberi halaman tantangan JS ke browser untuk /storage/*, sedangkan permintaan dari
 * server Vercel lolos. URL di respons API ditulis ulang oleh utils/media.ts (plugin $api).
 *
 * - Hanya GET/HEAD, hanya di bawah /storage/ milik BE yang dikonfigurasi (bukan open proxy),
 *   path divalidasi (tanpa traversal / karakter aneh).
 * - Range / If-None-Match / If-Modified-Since diteruskan (video bisa di-seek).
 * - Respons upstream yang bukan gambar/video/audio (mis. HTML tantangan) -> 502, tidak disajikan.
 * - Tidak ada header auth/cookie yang dikirim ke upstream atau diteruskan ke browser.
 * - Cache panjang di CDN Vercel (s-maxage + stale-while-revalidate). Di luar Vercel:
 *   cache disk di server ini bila NUXT_MEDIA_CACHE_DIR diisi (server/utils/mediaCache.ts).
 */
import type { H3Event } from "h3";
import { pipeline } from "node:stream/promises";
import { createMediaCache, notModified, parseRange } from "../../utils/mediaCache";
import { encodeStoragePath, isAllowedMediaType, safeStoragePath } from "../../../utils/media";

const UPSTREAM_TIMEOUT_MS = 20_000;
const ACCEPT = "image/*,video/*,audio/*;q=0.9,*/*;q=0.1";
const PASS_REQUEST_HEADERS = ["range", "if-none-match", "if-modified-since", "if-range"];
const PASS_RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
];
const CACHE_OK = "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800";

function storageBase(config: { beMediaBase?: string; beApiBase?: string }): string {
  if (config.beMediaBase) return String(config.beMediaBase).replace(/\/+$/, "");
  const api = new URL(String(config.beApiBase));
  return `${api.origin}/storage`;
}

let diskCache: ReturnType<typeof createMediaCache> | undefined;

function getDiskCache(config: { mediaCacheDir?: string; mediaCacheMaxMb?: number | string }) {
  if (!config.mediaCacheDir) return undefined;
  return (diskCache ??= createMediaCache({
    dir: String(config.mediaCacheDir),
    maxBytes: (Number(config.mediaCacheMaxMb) || 2048) * 1024 * 1024,
    maxFileBytes: 64 * 1024 * 1024,
    ttlMs: 24 * 60 * 60 * 1000,
    maxParallel: 6,
    isAllowedType: isAllowedMediaType,
    fetcher: (url, headers) =>
      fetch(url, {
        headers: { accept: ACCEPT, ...headers },
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      }),
  }));
}

/** Header yang sama untuk file dari disk maupun langsung dari BE. */
function setMediaHeaders(event: H3Event) {
  setResponseHeader(event, "cache-control", CACHE_OK);
  setResponseHeader(event, "x-content-type-options", "nosniff");
  // SVG dsb. tidak boleh menjalankan skrip di domain FE.
  setResponseHeader(event, "content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  setResponseHeader(event, "cross-origin-resource-policy", "same-site");
}

/** Akhiri respons tanpa body dengan status yang sudah diset (h3 mengubah `return null` jadi 204). */
function endEmpty(event: H3Event) {
  event.node.res.end();
}

export default defineEventHandler(async (event) => {
  const method = event.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    setResponseHeader(event, "allow", "GET, HEAD");
    throw createError({ statusCode: 405, statusMessage: "Method Not Allowed" });
  }

  const path = safeStoragePath(String(getRouterParam(event, "path", { decode: false }) || ""));
  if (!path) {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  const target = `${storageBase(useRuntimeConfig(event))}/${encodeStoragePath(path)}`;

  const cache = getDiskCache(useRuntimeConfig(event));
  if (cache) {
    let r: Awaited<ReturnType<typeof cache.get>>;
    try {
      r = await cache.get(target);
    } catch (err) {
      console.error("[media] cache/upstream gagal", path, (err as Error)?.message);
      setResponseHeader(event, "cache-control", "no-store");
      throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
    }
    if (r.kind === "notfound") {
      setResponseHeader(event, "cache-control", "public, max-age=60, s-maxage=300");
      throw createError({ statusCode: 404, statusMessage: "Not Found" });
    }
    if (r.kind === "bad") {
      console.error("[media] upstream bukan media", path, r.status, r.type);
      setResponseHeader(event, "cache-control", "no-store");
      throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
    }
    if (r.kind === "hit") {
      const { meta, file } = r;
      try {
        setMediaHeaders(event);
        setResponseHeader(event, "x-media-cache", r.state);
        setResponseHeader(event, "accept-ranges", "bytes");
        if (meta.etag) setResponseHeader(event, "etag", meta.etag);
        if (meta.lastModified) setResponseHeader(event, "last-modified", meta.lastModified);
        if (notModified(meta, getRequestHeader(event, "if-none-match"), getRequestHeader(event, "if-modified-since"))) {
          setResponseStatus(event, 304);
          return endEmpty(event);
        }
        const ifRange = getRequestHeader(event, "if-range");
        const range =
          !ifRange || ifRange === meta.etag || ifRange === meta.lastModified
            ? parseRange(getRequestHeader(event, "range"), meta.size)
            : null;
        if (range === "invalid") {
          setResponseStatus(event, 416);
          setResponseHeader(event, "content-range", `bytes */${meta.size}`);
          setResponseHeader(event, "cache-control", "no-store");
          return endEmpty(event);
        }
        const { start, end } = range ?? { start: 0, end: meta.size - 1 };
        setResponseStatus(event, range ? 206 : 200);
        setResponseHeader(event, "content-type", meta.type);
        setResponseHeader(event, "content-length", end - start + 1);
        if (range) setResponseHeader(event, "content-range", `bytes ${start}-${end}/${meta.size}`);
        if (method === "HEAD" || meta.size === 0) return endEmpty(event);
        // Pengunjung yang menutup halaman di tengah jalan bukan kesalahan.
        await pipeline(file.createReadStream({ start, end, autoClose: false }), event.node.res).catch(() => {});
        return;
      } finally {
        await file.close().catch(() => {});
      }
    }
    // "bypass": file terlalu besar untuk cache, teruskan langsung di bawah.
  }

  const headers: Record<string, string> = { accept: ACCEPT };
  for (const h of PASS_REQUEST_HEADERS) {
    const v = getRequestHeader(event, h);
    if (v) headers[h] = v;
  }

  let res: Response;
  try {
    res = await fetch(target, {
      method,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[media] upstream gagal", path, (err as Error)?.message);
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }

  const noStore = () => setResponseHeader(event, "cache-control", "no-store");

  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel();
    setResponseHeader(event, "cache-control", "public, max-age=60, s-maxage=300");
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  if (res.status === 304) {
    setResponseStatus(event, 304);
    for (const h of ["etag", "last-modified"]) {
      const v = res.headers.get(h);
      if (v) setResponseHeader(event, h, v);
    }
    setResponseHeader(event, "cache-control", CACHE_OK);
    return endEmpty(event);
  }

  if (res.status === 416) {
    await res.body?.cancel();
    setResponseStatus(event, 416);
    const cr = res.headers.get("content-range");
    if (cr) setResponseHeader(event, "content-range", cr);
    noStore();
    return endEmpty(event);
  }

  const contentType = res.headers.get("content-type");
  if ((res.status !== 200 && res.status !== 206) || !isAllowedMediaType(contentType)) {
    // Termasuk halaman tantangan WebShield (200 text/html) dan redirect.
    console.error("[media] upstream bukan media", path, res.status, contentType);
    await res.body?.cancel();
    noStore();
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }

  setResponseStatus(event, res.status);
  for (const h of PASS_RESPONSE_HEADERS) {
    const v = res.headers.get(h);
    if (v) setResponseHeader(event, h, v);
  }
  setMediaHeaders(event);

  if (method === "HEAD" || !res.body) {
    await res.body?.cancel();
    return endEmpty(event);
  }
  return sendStream(event, res.body);
});
