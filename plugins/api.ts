// Semua panggilan ke BE lewat proxy server Nuxt (/api/be/...).
// x-api-key ditambahkan di server (server/api/be/[...path].ts) dari
// runtimeConfig privat, jadi tidak ada di bundle JS publik.
//
// URL media BE (https://v2.himasif.id/storage/...) di setiap respons ditulis ulang ke
// /media/... (proxy server, lihat utils/media.ts dan server/routes/media/[...path].ts).
import { rewriteMediaUrls } from "~/utils/media";

export default defineNuxtPlugin(() => {
  // Saat SSR, teruskan IP pengunjung ke proxy supaya rate limit BE tetap per IP.
  const forwarded = import.meta.server
    ? useRequestHeaders(["x-forwarded-for", "x-real-ip"])
    : {};

  // Origin FE (dev.himasif.id / himasif.id / localhost), SSR maupun browser.
  const origin = useRequestURL().origin;

  const $api = $fetch.create({
    baseURL: "/api/be",
    headers: forwarded,
    onResponse({ response }) {
      if (response._data && typeof response._data === "object") {
        response._data = rewriteMediaUrls(response._data, origin);
      }
    },
  });

  return {
    provide: {
      api: $api,
    },
  };
});
