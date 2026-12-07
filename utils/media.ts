/*
 * Media BE (Spatie medialibrary di v2.himasif.id/storage/...) lewat proxy FE /media/...
 *
 * Kenapa: hosting BE (Imunify360 WebShield) membalas permintaan browser ke /storage/*
 * dengan halaman tantangan JS (HTML), jadi <img>/<video> diblokir browser (ORB).
 * Permintaan dari server Vercel lolos, jadi file diambil di server
 * (server/routes/media/[...path].ts) dan disajikan dari domain FE.
 * Sementara, sampai media pindah ke Cloudflare R2.
 *
 * File ini tanpa import Nuxt supaya bisa dites langsung (tests/media.test.mjs).
 */

/** Host BE yang URL storage-nya ditulis ulang (production + staging). */
export const MEDIA_HOSTS = ["v2.himasif.id", "preview.himasif.id"];

export const MEDIA_PREFIX = "/media/";

const MAX_PATH_LENGTH = 512;
// Satu segmen nama file Spatie: huruf, angka, spasi dan tanda baca aman. Tanpa "/" "\" "?" "#" ":".
const SEGMENT = /^[A-Za-z0-9 _.,()'+&=@!~%\[\]-]{1,200}$/;

/**
 * Path relatif di bawah /storage/ yang boleh diambil proxy, sudah dinormalisasi
 * (ter-decode), atau null bila tidak aman (traversal, kosong, karakter aneh).
 */
export function safeStoragePath(raw: string): string | null {
  if (typeof raw !== "string" || !raw || raw.length > MAX_PATH_LENGTH) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (decoded.includes("\\") || decoded.includes("\0")) return null;
  const parts = decoded.split("/");
  if (parts.length > 6) return null;
  for (const p of parts) {
    if (!p || p === "." || p === ".." || !SEGMENT.test(p)) return null;
  }
  return parts.join("/");
}

/** Path ter-decode -> path aman untuk URL upstream (tiap segmen di-encode). */
export function encodeStoragePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/**
 * URL media BE -> URL proxy FE. Selain URL storage BE dikembalikan apa adanya.
 *   https://v2.himasif.id/storage/12/a.png -> `${origin}/media/12/a.png`
 * `origin` dipakai supaya NuxtImg tidak melempar file ke optimizer Vercel
 * (URL absolut di luar `image.domains` dipakai apa adanya, sama seperti sebelumnya).
 */
export function toMediaUrl(url: string, origin = ""): string {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (!MEDIA_HOSTS.includes(u.hostname.toLowerCase())) return url;
  if (u.username || u.password || (u.port && u.port !== "443" && u.port !== "80")) return url;
  if (!u.pathname.startsWith("/storage/")) return url;
  const path = safeStoragePath(u.pathname.slice("/storage/".length));
  if (!path) return url;
  return `${origin.replace(/\/+$/, "")}${MEDIA_PREFIX}${encodeStoragePath(path)}`;
}

const EMBEDDED = /https?:\/\/(?:v2|preview)\.himasif\.id\/storage\/[^\s"'<>`?#&]+/gi;

/** Teks (mis. HTML isi blog) dengan URL storage BE tertanam -> URL proxy. */
export function rewriteMediaText(text: string, origin = ""): string {
  if (typeof text !== "string" || !text.includes("/storage/")) return text;
  if (/^https?:\/\/[^\s]+$/i.test(text)) return toMediaUrl(text, origin);
  // Berhenti di ? # & supaya query / &amp; HTML tetap di tempatnya.
  return text.replace(EMBEDDED, (m) => toMediaUrl(m, origin));
}

/**
 * Tulis ulang semua URL storage BE di dalam respons JSON (objek/array bersarang).
 * Mengembalikan nilai baru; input tidak diubah. Selain string URL storage tidak disentuh.
 */
export function rewriteMediaUrls<T>(data: T, origin = "", depth = 0): T {
  if (depth > 12 || data == null) return data;
  if (typeof data === "string") return rewriteMediaText(data, origin) as T;
  if (Array.isArray(data)) return data.map((v) => rewriteMediaUrls(v, origin, depth + 1)) as T;
  if (typeof data === "object") {
    const proto = Object.getPrototypeOf(data);
    if (proto !== Object.prototype && proto !== null) return data; // Blob, Date, dsb.
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      out[k] = rewriteMediaUrls(v, origin, depth + 1);
    }
    return out as T;
  }
  return data;
}

/**
 * Content-Type upstream yang boleh disajikan proxy: gambar/video/audio saja, bukan HTML
 * (mis. halaman tantangan WebShield). SVG boleh; route memasang CSP sandbox supaya
 * skrip di dalamnya tidak jalan di domain FE.
 */
export function isAllowedMediaType(contentType: string | null | undefined): boolean {
  const t = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!t) return false;
  return /^(image|video|audio)\/[a-z0-9.+-]+$/.test(t);
}
