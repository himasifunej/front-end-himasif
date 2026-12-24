import { isIP } from "node:net";

/**
 * Timpa x-real-ip & x-forwarded-for dengan IP dari `trusted` (header yang ditulis proxy di depan).
 * Tanpa header itu (panggilan internal Nitro saat SSR, health check) header dibiarkan: panggilan SSR
 * membawa x-real-ip yang sudah dibersihkan di permintaan luarnya.
 */
export function applyClientIp(headers: Record<string, string | string[] | undefined>, trusted: string): void {
  const name = trusted.trim().toLowerCase();
  if (!name) return;
  const ip = String(headers[name] ?? "").trim();
  if (!isIP(ip)) return;
  headers["x-real-ip"] = ip;
  headers["x-forwarded-for"] = ip;
}
