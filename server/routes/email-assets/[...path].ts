/**
 * /email-assets/<path> -> `${origin BE}/<path>`: gambar email Pusat Email (logo, ilustrasi,
 * banner, unggahan poster, GIF countdown). Lihat utils/emailAssets.ts.
 *
 * - Hanya GET/HEAD, hanya folder aset email (bukan open proxy), path divalidasi.
 * - Respons upstream yang bukan gambar (mis. HTML tantangan) -> 502, tidak disajikan.
 * - GIF countdown tidak di-cache (BE mengirim no-store); aset lain di-cache di CDN Vercel.
 */
import { COUNTDOWN_PATH, beOrigin, emailAssetQuery, isImageType, safeEmailAssetPath } from "../../../utils/emailAssets";

const UPSTREAM_TIMEOUT_MS = 15_000;
const CACHE_STATIC = "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400";
const CACHE_NONE = "no-store, no-cache, must-revalidate, max-age=0";

export default defineEventHandler(async (event) => {
  const method = event.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    setResponseHeader(event, "allow", "GET, HEAD");
    throw createError({ statusCode: 405, statusMessage: "Method Not Allowed" });
  }

  const path = safeEmailAssetPath(String(getRouterParam(event, "path", { decode: false }) || ""));
  if (!path) {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }
  const countdown = path === COUNTDOWN_PATH;
  const query = emailAssetQuery(path, getQuery(event));
  if (countdown && !query) {
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  const target = `${beOrigin(useRuntimeConfig(event).beApiBase)}/${path}${query}`;

  let res: Response;
  try {
    res = await fetch(target, {
      method,
      headers: { accept: "image/*" },
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[email-assets] upstream gagal", path, (err as Error)?.message);
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }

  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel();
    setResponseHeader(event, "cache-control", "public, max-age=60, s-maxage=300");
    throw createError({ statusCode: 404, statusMessage: "Not Found" });
  }

  const contentType = res.headers.get("content-type");
  if (res.status !== 200 || !isImageType(contentType)) {
    console.error("[email-assets] upstream bukan gambar", path, res.status, contentType);
    await res.body?.cancel();
    setResponseHeader(event, "cache-control", "no-store");
    throw createError({ statusCode: 502, statusMessage: "Bad Gateway" });
  }

  setResponseStatus(event, 200);
  setResponseHeader(event, "content-type", contentType as string);
  const len = res.headers.get("content-length");
  if (len) setResponseHeader(event, "content-length", Number(len));
  if (countdown) {
    setResponseHeader(event, "cache-control", CACHE_NONE);
    setResponseHeader(event, "pragma", "no-cache");
    setResponseHeader(event, "expires", "0");
  } else {
    setResponseHeader(event, "cache-control", CACHE_STATIC);
    for (const h of ["etag", "last-modified"]) {
      const v = res.headers.get(h);
      if (v) setResponseHeader(event, h, v);
    }
  }
  setResponseHeader(event, "x-content-type-options", "nosniff");
  setResponseHeader(event, "access-control-allow-origin", "*");

  if (method === "HEAD" || !res.body) {
    await res.body?.cancel();
    event.node.res.end();
    return;
  }
  return sendStream(event, res.body);
});
