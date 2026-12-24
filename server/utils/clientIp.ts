import { isIP } from "node:net";

/**
 * Timpa x-real-ip & x-forwarded-for dengan IP dari `trusted` (header yang ditulis proxy di depan, dipisah koma;
 * yang pertama berisi IP dipakai).
 * Tanpa header itu (panggilan internal Nitro saat SSR, health check) header dibiarkan: panggilan SSR
 * membawa x-real-ip yang sudah dibersihkan di permintaan luarnya.
 */
export function applyClientIp(headers: Record<string, string | string[] | undefined>, trusted: string): void {
  const ip = trusted
    .split(",")
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean)
    .map((n) => String(headers[n] ?? "").trim())
    .find((v) => isIP(v));
  if (!ip) return;
  headers["x-real-ip"] = ip;
  headers["x-forwarded-for"] = ip;
}

/** Boleh diindeks? Tanpa daftar: selalu (Vercel). Dengan daftar: hanya hostname di dalamnya. */
export function isIndexable(host: string | undefined, allowed: string): boolean {
  const list = allowed.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return true;
  return list.includes(String(host || "").toLowerCase().replace(/:\d+$/, ""));
}
