/*
 * Aset gambar email (Pusat Email BE) dan webhook SES lewat domain FE.
 *
 * Kenapa: hosting BE (Imunify360 WebShield) membalas permintaan dari luar (browser,
 * aplikasi email, AWS SNS) dengan halaman tantangan JS, jadi gambar email rusak dan
 * notifikasi bounce/complaint SES tidak pernah sampai ke Laravel. Permintaan dari
 * server Vercel lolos, jadi keduanya diteruskan dari server FE:
 *   /email-assets/<path>  -> `${origin BE}/<path>`     (BE: EMAIL_CENTER_ASSET_URL=https://<FE>/email-assets)
 *   POST /webhooks/ses    -> `${origin BE}/webhooks/ses` (langganan SNS menunjuk ke FE)
 *
 * File ini tanpa import Nuxt supaya bisa dites langsung (tests/emailAssets.test.mjs).
 */

/** Folder publik BE yang boleh diambil lewat /email-assets (lihat app/EmailCenter/Assets.php di BE). */
export const EMAIL_ASSET_PREFIXES = ["mail/", "cms/images/", "uploads/email-center/"];

export const COUNTDOWN_PATH = "mail/countdown.gif";

const SEGMENT = /^[A-Za-z0-9_.-]{1,120}$/;

/**
 * Path relatif aset email yang aman (di bawah salah satu prefix, tanpa traversal), atau null.
 * Path tidak di-decode: nama file aset BE hanya huruf, angka, - _ .
 */
export function safeEmailAssetPath(raw: string): string | null {
  if (typeof raw !== "string" || !raw || raw.length > 300) return null;
  if (!EMAIL_ASSET_PREFIXES.some((p) => raw.startsWith(p))) return null;
  const parts = raw.split("/");
  if (parts.length > 5) return null;
  for (const p of parts) {
    if (!SEGMENT.test(p) || p.startsWith(".")) return null;
  }
  return raw;
}

/** Query yang diteruskan: hanya `u` (angka) dan `s` (hex) untuk GIF countdown bertanda tangan. */
export function emailAssetQuery(path: string, query: Record<string, unknown>): string {
  if (path !== COUNTDOWN_PATH) return "";
  const u = String(query?.u ?? "");
  const s = String(query?.s ?? "");
  if (!/^\d{1,12}$/.test(u) || !/^[a-f0-9]{8,64}$/.test(s)) return "";
  return `?u=${u}&s=${s}`;
}

/** Hanya gambar raster yang disajikan (bukan HTML tantangan WebShield, bukan SVG). */
export function isImageType(contentType: string | null | undefined): boolean {
  const t = String(contentType || "").split(";")[0].trim().toLowerCase();
  return /^image\/(png|jpe?g|gif|webp)$/.test(t);
}

/** Respons BE yang boleh diteruskan ke SNS: JSON dari Laravel, bukan halaman tantangan. */
export function isJsonType(contentType: string | null | undefined): boolean {
  return String(contentType || "").split(";")[0].trim().toLowerCase() === "application/json";
}

/** Origin BE dari runtimeConfig.beApiBase (https://v2.himasif.id/api -> https://v2.himasif.id). */
export function beOrigin(beApiBase: string): string {
  return new URL(String(beApiBase)).origin;
}

/** Header SNS yang diteruskan ke BE (isi & tanda tangan ada di body; ini hanya pelengkap). */
export const SNS_HEADERS = [
  "x-amz-sns-message-type",
  "x-amz-sns-message-id",
  "x-amz-sns-topic-arn",
  "x-amz-sns-subscription-arn",
];
