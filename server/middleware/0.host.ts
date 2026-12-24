/**
 * Hal yang di Vercel diurus platform (vercel.json, edge), untuk hosting lain. Tanpa env di bawah, tidak berbuat apa-apa.
 *
 * - NUXT_CLIENT_IP_HEADER (mis. "cf-connecting-ip,x-real-ip"): header berisi IP pengunjung yang DITULIS ULANG
 *   oleh proxy di depan server ini; yang pertama ada dipakai. Proxy tanpa Cloudflare di depannya WAJIB membuang
 *   cf-connecting-ip dari pengunjung (deploy/vpsnerds/edge/). x-real-ip / x-forwarded-for dari pengunjung ditimpa dengannya, karena Cloudflare
 *   meneruskan keduanya apa adanya dan rate limit BE (login pemilih) dihitung dari situ.
 * - NUXT_INDEX_HOSTS (mis. "himasif.id,www.himasif.id"): hostname lain (draft/staging) noindex.
 */
import { applyClientIp, isIndexable } from "../utils/clientIp";

export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  applyClientIp(event.node.req.headers, String(config.clientIpHeader || ""));
  if (!isIndexable(getRequestHeader(event, "host"), String(config.indexHosts || ""))) {
    setResponseHeader(event, "x-robots-tag", "noindex, nofollow, noarchive");
  }
});
