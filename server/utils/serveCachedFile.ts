import type { H3Event } from "h3";
import { pipeline } from "node:stream/promises";
import { notModified, parseRange, type MediaResult } from "./mediaCache";

/** Akhiri respons tanpa body dengan status yang sudah diset (h3 mengubah `return null` jadi 204). */
export function endEmpty(event: H3Event) {
  event.node.res.end();
}

/** Sajikan file dari cache disk: 200/206/304/416. Header keamanan & cache-control diset pemanggil lebih dulu. */
export async function serveCachedFile(event: H3Event, { meta, file, state }: Extract<MediaResult, { kind: "hit" }>) {
  try {
    setResponseHeader(event, "x-media-cache", state);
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
    if (event.method === "HEAD" || meta.size === 0) return endEmpty(event);
    // Pengunjung yang menutup halaman di tengah jalan bukan kesalahan.
    await pipeline(file.createReadStream({ start, end, autoClose: false }), event.node.res).catch(() => {});
  } finally {
    await file.close().catch(() => {});
  }
}
