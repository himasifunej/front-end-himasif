# Proxy media `/media/**` (sementara)

**Masalah (7 Des 2026):** hosting BE (idcloudhost cPanel, Imunify360 WebShield) membalas
permintaan browser ke `https://v2.himasif.id/storage/*` dengan halaman tantangan JS
("One moment, please...", 200 `text/html`). Browser memblokirnya (`ERR_BLOCKED_BY_ORB`), jadi
gambar/video proker, blog, banner dan video hover rusak. Permintaan dari server Vercel lolos.

**Solusi sementara (sampai media pindah ke Cloudflare R2):**

- `plugins/api.ts`: setiap respons `$api` (termasuk `useAPI`) melewati `rewriteMediaUrls`
  (`utils/media.ts`): `https://(v2|preview).himasif.id/storage/<path>` → `<origin FE>/media/<path>`,
  juga yang tertanam di HTML (isi blog). URL lain tidak disentuh.
  Origin absolut dipakai supaya `<NuxtImg>` tidak mengirim file ke optimizer Vercel
  (sama seperti sebelumnya: URL eksternal dipakai apa adanya).
- `server/routes/media/[...path].ts`: GET/HEAD saja, path divalidasi (`safeStoragePath`),
  hanya ke `${NUXT_BE_MEDIA_BASE}` atau origin `beApiBase` + `/storage`. Range diteruskan
  (video bisa di-seek). Respons upstream yang bukan `image|video|audio/*` → 502 (tidak
  menyajikan HTML tantangan). Tanpa header auth/cookie. `Cache-Control: public, max-age=86400,
  s-maxage=2592000, stale-while-revalidate=604800` → CDN Vercel menyimpan file 200.

**Batasan Vercel (Hobby):** respons function maks 4,5 MB (video BE saat ini ≤ 3,7 MB);
setiap cache miss memakai invocation + bandwidth function. File yang sama berikutnya dilayani CDN.

**Mencabut:** setelah media di R2, hapus `onResponse` di `plugins/api.ts` (atau ganti `MEDIA_HOSTS`)
dan hapus `server/routes/media/`.
