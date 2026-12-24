/**
 * Hal yang di Vercel diurus platform (vercel.json, edge), untuk hosting lain. Tanpa env di bawah, tidak berbuat apa-apa.
 *
 * - NUXT_CLIENT_IP_HEADER (mis. cf-connecting-ip): header berisi IP pengunjung yang DITULIS ULANG oleh proxy
 *   di depan server ini. x-real-ip / x-forwarded-for dari pengunjung ditimpa dengannya, karena Cloudflare
 *   meneruskan keduanya apa adanya dan rate limit BE (login pemilih) dihitung dari situ.
 * - NUXT_NOINDEX=true: seluruh situs noindex (draft/staging).
 */
import { applyClientIp } from "../utils/clientIp";

export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  applyClientIp(event.node.req.headers, String(config.clientIpHeader || ""));
  if (String(config.noindex) === "true") {
    setResponseHeader(event, "x-robots-tag", "noindex, nofollow, noarchive");
  }
});
