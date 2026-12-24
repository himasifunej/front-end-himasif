# Front end di VPSNerds (Coolify host)

Dibuat 24 Des 2026. himasif.id mati sejak 20 Des karena team Vercel Hobby melewati batas transfer (402
`DEPLOYMENT_DISABLED`). Hanya front end yang pindah; BE tetap di cPanel (`v2.himasif.id`).

**Status: DRAFT di https://fe-himasif.tiyoouw.my.id (noindex). himasif.id dan DNS-nya belum disentuh.**
Draft memakai BE produksi: login, voting, dan formulir di draft adalah sungguhan.

## WebShield (diuji 24 Des 2026 dari 139.180.154.21)
20 dari 20 permintaan curl biasa lolos: 15 GET API berisi JSON, 5 gambar `/storage` berisi byte gambar asli,
tanpa halaman tantangan. Ini bukan jaminan ke depan: semua lalu lintas kini datang dari satu IP. Sebagai
pencegahan, minta admin hosting (IDCloudHost, akun `himasifi`) memasukkan **139.180.154.21** ke whitelist Imunify360.

## Susunan
```
pengunjung -> Cloudflare -> tunnel vpsnerds -> 127.0.0.1:8895 -> container himasif-fe (Nitro node-server) -> v2.himasif.id
```
- `~/ops/himasif-fe/`: `src/`, `compose.yml`, `.env` (`TAG`). Rahasia: `~/.config/himasif-fe/fe.env` (0600).
- Container: 512 MB, 1,5 CPU, `unless-stopped`, read-only, health check `/api/health` (tidak memanggil BE).
- Volume `cache`: `/media` di disk, maksimal 2 GB (LRU), dicek ulang tiap 24 jam, paling banyak 6 pengambilan
  paralel ke BE. BE mati atau menantang: salinan lama tetap disajikan. Header `x-media-cache: HIT|MISS|STALE`.
- Deploy: `bash ~/ops/himasif-fe/src/deploy/vpsnerds/deploy.sh main`. Build ±1 menit dengan batas 3 GB / 2 CPU.
  **Merge ke main tidak lagi otomatis live**; jalankan perintah ini.

## Env
| Nama | Nilai dari |
|---|---|
| `NUXT_BE_API_KEY` | vault `himasif-api-key` (sama dengan Production di Vercel) |
| `NUXT_BE_PROXY_SECRET` | vault `himasif-fe-proxy-secret` (sama dengan Vercel) |
| `NUXT_BE_API_BASE` | `https://v2.himasif.id/api` (di Vercel: `API_BASE_URL`) |
| `NUXT_PUBLIC_REVEAL_PREVIEW` | `false` |
| `NUXT_CLIENT_IP_HEADER` | draft: `cf-connecting-ip`; setelah cutover lewat Traefik: `x-real-ip` |
| `NUXT_NOINDEX` | draft: `true`; setelah cutover: hapus |
| `NUXT_MEDIA_CACHE_MAX_MB` | `2048` |

## Yang bergantung pada Vercel / hostname
| Hal | Hasil |
|---|---|
| `VERCEL_ENV` -> `revealPreview` | **diperbaiki**: di luar Vercel dulu menyala di produksi |
| `vercel.json` CSP `/app/vote`, noindex dev | **diperbaiki**: `routeRules` dan `NUXT_NOINDEX`. Tidak ada rewrite atau cron |
| IP pengunjung (`x-real-ip`) untuk rate limit BE | **diperbaiki**: di belakang Cloudflare bisa dipalsukan; kini ditimpa header tepercaya |
| Cache CDN `/media` | **diganti** cache disk |
| `<NuxtImg>` | otomatis memakai `ipx` + sharp, tanpa perubahan |
| `/email-assets`, `POST /webhooks/ses` | jalan di server Node; alamat `https://himasif.id/...` tidak berubah |
| Cookie | tanpa atribut domain; sesi tetap berlaku di himasif.id |
| CORS / CSRF / OAuth | CORS BE `*`; FE memakai Bearer token (tanpa CSRF); tidak ada OAuth di FE |
| `FE_PROXY_SECRET` di BE | tidak berubah; tidak terikat IP |

## Cutover (BELUM DIJALANKAN)
Domain apex tidak bisa memakai CNAME di DNS cPanel, jadi tunnel Cloudflare tidak bisa dipakai untuk `himasif.id`
selama nameserver-nya di cloudhost.id. Pilihan yang dipakai: **IP publik + Traefik Coolify + Let's Encrypt**.
Dari internet semua port masuk server ini sekarang tertutup (22, 80, 443, 8000, 8080, 6001 diuji); yang perlu
dibuka hanya **80/tcp dan 443/tcp**.

Konsekuensi: himasif.id tidak di belakang CDN, jadi seluruh transfer memakai kuota VPSNerds. Cek kuotanya dulu.

1. **Owner (cPanel > Zone Editor), beberapa jam sebelumnya:** turunkan TTL dua record di bawah dari 14400 ke 300.
2. **Server:** di `/etc/ufw/after.rules`, tepat SEBELUM baris `-A DOCKER-USER -i enp1s0 -j DROP`, tambahkan lalu `sudo ufw reload`:
   ```
   -A DOCKER-USER -i enp1s0 -p tcp -m conntrack --ctorigdstport 80 --ctdir ORIGINAL -j RETURN
   -A DOCKER-USER -i enp1s0 -p tcp -m conntrack --ctorigdstport 443 --ctdir ORIGINAL -j RETURN
   ```
   Uji dari luar: 80 dan 443 terbuka, 22/8000/8080/6001 tetap tertutup. Bila 80 tetap tertutup, periksa firewall di panel VPSNerds.
3. **Server:** di `fe.env` ubah `NUXT_CLIENT_IP_HEADER=x-real-ip` dan hapus `NUXT_NOINDEX`; salin
   `deploy/vpsnerds/compose.override.yml` ke `~/ops/himasif-fe/`; `sudo docker compose up -d`.
   Draft lewat tunnel harus dimatikan di langkah ini (hapus ingress dan CNAME `fe-himasif`), karena IP di jalur itu
   tidak lagi dibaca dengan benar.
4. **Owner (cPanel > Zone Editor), hanya dua record ini:**

   | Nama | Sekarang | Menjadi |
   |---|---|---|
   | `himasif.id.` | A `216.198.79.193` | A `139.180.154.21` |
   | `www.himasif.id.` | CNAME `68cb8357c5f8edd9.vercel-dns-017.com` | CNAME `himasif.id` |

   Jangan tambah AAAA (IPv6 server tertutup). **Jangan sentuh** MX, `mail`, SPF/TXT, DKIM (CNAME `_domainkey`),
   `_dmarc`, wildcard `*`, `v2`, `preview`, `space`, `spacedev`, `oprec`, `photobooth`. MX menunjuk ke
   `mail.himasif.id` (A sendiri), jadi email tidak terpengaruh. SPF berisi `a`: IP VPSNerds ikut diizinkan; tidak
   masalah, cPanel tetap tercantum lewat `ip4:`.
5. **Server**, setelah `nslookup himasif.id ns01.cloudhost.id` menjawab 139.180.154.21: salin
   `deploy/vpsnerds/traefik-himasif-fe.yaml` ke `/data/coolify/proxy/dynamic/himasif-fe.yaml`. Traefik memuatnya
   sendiri dan sertifikat keduanya terbit otomatis (HTTP-01), biasanya dalam semenit. Perpanjangan juga otomatis
   selama port 80 terbuka.
6. **Uji:** beranda, `/media`, `www` dialihkan ke apex, tidak ada `x-robots-tag`, link pendek, `/paste/...`, dan
   `x-ratelimit-remaining` di `/api/be/setting` terpisah per jaringan serta tidak berubah oleh header `X-Real-IP` palsu.

**Downtime:** tidak ada tambahan; situs sudah mati. Resolver yang menyimpan record lama melihat 402 sampai TTL habis
(5 menit bila langkah 1 sudah berlaku, paling lama 4 jam bila dilewati).

**Rollback:** kembalikan dua record ke kolom "Sekarang", hapus `himasif-fe.yaml`, tutup lagi port (hapus dua baris,
`ufw reload`). Berguna hanya setelah Vercel membuka blokir team. Jangan hapus domain dari proyek Vercel sebelum stabil.
Rollback versi: `deploy.sh <commit lama>`.

**Lain-lain setelah cutover**
- SES: langganan SNS tetap `https://himasif.id/webhooks/ses`. Cek statusnya masih *Confirmed*; notifikasi bounce sejak 20 Des kemungkinan hilang.
- Gambar email lama pulih sendiri karena alamatnya sama.
- `dev.himasif.id` masih di Vercel dan ikut mati; belum termasuk pemindahan ini.
- Teks "di Vercel" pada runbook pemilihan BE perlu diganti dengan `fe.env` di server ini.

**Belum teruji:** jalur Traefik + Let's Encrypt dan firewall panel VPSNerds (keduanya baru bisa diuji saat cutover).

**Alternatif jangka panjang:** pindahkan nameserver himasif.id ke Cloudflare. Apex bisa lewat tunnel (tanpa membuka
port) dan mendapat CDN, tetapi seluruh record, termasuk email, harus disalin tepat dulu.
