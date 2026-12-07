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
 * - Cache panjang di CDN Vercel (s-maxage + stale-while-revalidate).
 */
import type { H3Event } from "h3";
import { encodeStoragePath, isAllowedMediaType, safeStoragePath } from "../../../utils/media";

const UPSTREAM_TIMEOUT_MS = 20_000;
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

  const headers: Record<string, string> = { accept: "image/*,video/*,audio/*;q=0.9,*/*;q=0.1" };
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
  setResponseHeader(event, "cache-control", CACHE_OK);
  setResponseHeader(event, "x-content-type-options", "nosniff");
  // SVG dsb. tidak boleh menjalankan skrip di domain FE.
  setResponseHeader(event, "content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  setResponseHeader(event, "cross-origin-resource-policy", "same-site");

  if (method === "HEAD" || !res.body) {
    await res.body?.cancel();
    return endEmpty(event);
  }
  return sendStream(event, res.body);
});
