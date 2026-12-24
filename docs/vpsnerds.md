# Front end di VPSNerds (Coolify host)

Dibuat 24 Des 2026. himasif.id mati sejak 20 Des karena team Vercel Hobby melewati batas transfer (402
`DEPLOYMENT_DISABLED`). Hanya front end yang pindah; BE tetap di cPanel (`v2.himasif.id`).

**Status: LIVE di himasif.id sejak 24 Des 2026 17.34 UTC (25 Des 00.34 WIB).** Hostname draft (noindex):
https://fe-himasif.tiyoouw.my.id.
Draft memakai BE produksi: login, voting, dan formulir di draft adalah sungguhan.

## Operasi sehari-hari
**Merge ke main TIDAK lagi membuat situs berubah.** Tidak ada deploy otomatis; setelah merge, jalankan sendiri:

```bash
ssh enowx@vpsnerds                          # lewat Tailscale
~/ops/himasif-fe/deploy.sh main             # build ±1 menit, lalu ganti container
```
Situs terputus beberapa detik saat container diganti. Bila health check gagal, image sebelumnya dipasang lagi otomatis.

**Rollback**
```bash
~/ops/himasif-fe/deploy.sh <commit>         # build ulang versi mana pun; cari hash di `git log main`
# Lebih cepat (tanpa build), ke image sebelumnya yang masih disimpan:
sudo docker images himasif-fe               # lihat TAG
cd ~/ops/himasif-fe && echo TAG=<tag> > .env && sudo docker compose up -d --wait
```

**Log dan kondisi**
```bash
sudo docker logs -f --tail 100 himasif-fe     # app: galat SSR, [media], [ipx-cache], [webhooks/ses]
sudo docker logs --tail 100 himasif-edge      # proxy & sertifikat (tanpa access log: URL magic link memuat token)
sudo docker ps --filter name=himasif          # (healthy)?
sudo docker stats --no-stream himasif-fe himasif-edge
journalctl --user -u himasif-fe-tls -n 20     # pemeriksaan DNS/sertifikat
python deploy/vpsnerds/watch_cutover.py --once   # dari laptop: DNS, sertifikat, halaman
```
Log dibatasi 3 x 10 MB per container dan hilang saat container diganti oleh deploy.

## WebShield (diuji 24 Des 2026 dari 139.180.154.21)
20 dari 20 permintaan curl biasa lolos: 15 GET API berisi JSON, 5 gambar `/storage` berisi byte gambar asli,
tanpa halaman tantangan. Ini bukan jaminan ke depan: semua lalu lintas kini datang dari satu IP. Whitelist IP di
IDCloudHost sengaja tidak diminta (keputusan owner, 25 Des 2026). Bila gambar/API mulai gagal dengan log
"upstream bukan media ... text/html", itulah yang perlu diminta: **139.180.154.21** di Imunify360.

## Susunan
```
himasif.id: pengunjung -> container himasif-edge (Traefik, TLS) -> container himasif-fe (Nitro node-server) -> v2.himasif.id
draft:      pengunjung -> Cloudflare -> tunnel vpsnerds -> 127.0.0.1:8895 -> himasif-fe
```
- `~/ops/himasif-fe/`: `src/`, `compose.yml`, `.env` (`TAG`). Rahasia: `~/.config/himasif-fe/fe.env` (0600).
- Container: 768 MB, 1,5 CPU, `unless-stopped`, read-only, health check `/api/health` (tidak memanggil BE).
- Volume `cache`: `/media` di disk, maksimal 2 GB (LRU), dicek ulang tiap 24 jam, paling banyak 6 pengambilan
  paralel ke BE. BE mati atau menantang: salinan lama tetap disajikan. Header `x-media-cache: HIT|MISS|STALE`.
- `/_ipx` (hasil `<NuxtImg>`) juga di-cache di disk, maksimal 256 MB, paling banyak 2 diproses bersamaan. Tanpa ini
  sharp memproses ulang gambar untuk setiap pengunjung dan container kehabisan memori (terjadi 24 Des 17.37 UTC).
- Build memakai builder terpisah dengan batas 3 GB / 2 CPU.

## Env
| Nama | Nilai dari |
|---|---|
| `NUXT_BE_API_KEY` | vault `himasif-api-key` (sama dengan Production di Vercel) |
| `NUXT_BE_PROXY_SECRET` | vault `himasif-fe-proxy-secret` (sama dengan Vercel) |
| `NUXT_BE_API_BASE` | `https://v2.himasif.id/api` (di Vercel: `API_BASE_URL`) |
| `NUXT_PUBLIC_REVEAL_PREVIEW` | `false` |
| `NUXT_CLIENT_IP_HEADER` | `cf-connecting-ip,x-real-ip` |
| `NUXT_INDEX_HOSTS` | `himasif.id,www.himasif.id` (hostname lain noindex) |
| `NUXT_MEDIA_CACHE_MAX_MB` | `2048` |

## Yang bergantung pada Vercel / hostname
| Hal | Hasil |
|---|---|
| `VERCEL_ENV` -> `revealPreview` | **diperbaiki**: di luar Vercel dulu menyala di produksi |
| `vercel.json` CSP `/app/vote`, noindex dev | **diperbaiki**: `routeRules` dan `NUXT_INDEX_HOSTS`. Tidak ada rewrite atau cron |
| IP pengunjung (`x-real-ip`) untuk rate limit BE | **diperbaiki**: di belakang Cloudflare bisa dipalsukan; kini ditimpa header tepercaya |
| Cache CDN `/media` | **diganti** cache disk |
| `<NuxtImg>` | otomatis memakai `ipx` + sharp, tanpa perubahan |
| `/email-assets`, `POST /webhooks/ses` | jalan di server Node; alamat `https://himasif.id/...` tidak berubah |
| Cookie | tanpa atribut domain; sesi tetap berlaku di himasif.id |
| CORS / CSRF / OAuth | CORS BE `*`; FE memakai Bearer token (tanpa CSRF); tidak ada OAuth di FE |
| `FE_PROXY_SECRET` di BE | tidak berubah; tidak terikat IP |

## Proxy publik `himasif-edge`
```
internet :80/:443 -> iptables (himasif-edge-net) -> container himasif-edge (Traefik) -> himasif-fe:3000
```
Terpisah dari Traefik Coolify, yang tetap tertutup dari internet: kalau dibuka, semua aplikasi Coolify yang seharusnya
hanya lewat tunnel bisa dibuka dari IP publik dengan menebak hostname. `himasif-edge` hanya mengenal `himasif.id` dan
`www.himasif.id`; hostname lain mendapat 404 (HTTP) atau handshake ditolak (HTTPS). Tanpa docker.sock.

- NAT: `/usr/local/sbin/himasif-edge-net` + `himasif-edge-net.service` (dari `edge-net.sh`).
- Izin: `/etc/ufw/after.rules`, rantai DOCKER-USER, sebelum `-i enp1s0 -j DROP`. Maks 500 koneksi per IP, lalu terima
  80/443 yang menuju 10.0.240.2 saja.
- Batas: 300 permintaan/dtk per IP (lonjakan 2000), 500 bersamaan, body 3 MB. Sengaja longgar: Wi-Fi kampus keluar
  lewat satu IP. Rate limit login/voting tetap di BE.
- IP pengunjung: Traefik menulis `X-Real-Ip` dan membuang `Cf-Connecting-Ip`; draft lewat Cloudflare memakai `cf-connecting-ip`.
- TLS: timer user `himasif-fe-tls` (`tls-when-ready.sh`) mengecek kedua nameserver tiap menit dan baru meminta
  sertifikat per hostname setelah menunjuk ke sini. apex dan www independen. Perpanjangan otomatis oleh Traefik.
- Tutup semuanya: `sudo systemctl disable --now himasif-edge-net`. Coolify, spacedev, dan tunnel tidak terpengaruh.

## Cutover (selesai 24 Des 2026 17.34 UTC)
Dua record DNS yang diubah owner di cPanel:

| Nama | Sebelum (TTL 14400) | Sekarang |
|---|---|---|
| `himasif.id.` | A `216.198.79.193` | A `139.180.154.21` |
| `www.himasif.id.` | CNAME `68cb8357c5f8edd9.vercel-dns-017.com` | CNAME `himasif.id` |

EDIT, jangan hapus lalu buat lagi: ada wildcard `*.himasif.id` ke server lain yang akan menjawab untuk `www` bila
record-nya hilang. Jangan tambah AAAA (IPv6 server tertutup).

**Kembali ke Vercel:** kembalikan dua record ke kolom "Sebelum". Berguna hanya setelah Vercel membuka blokir. Jangan hapus
domain dari proyek Vercel sebelum stabil.

### Catatan DNS sebelum cutover (dibaca 24 Des 2026 dari ns01 dan ns02.cloudhost.id, SOA 2026121001)
```
himasif.id.                     14400  A      216.198.79.193
www.himasif.id.                 14400  CNAME  68cb8357c5f8edd9.vercel-dns-017.com.
dev.himasif.id.                 14400  CNAME  9edfda40e4095fbe.vercel-dns-017.com.
himasif.id.                     86400  NS     ns01.cloudhost.id. ns02.cloudhost.id.
himasif.id.                     14400  MX     10 mail.himasif.id.
mail.himasif.id.                14400  A      103.76.121.148
v2.himasif.id.                  14400  A      103.76.121.148
himasif.id.                     14400  TXT    "v=spf1 include:spf.idcloudhost.com include:spf.antispamcloud.com include:amazonses.com ip4:103.76.121.148 a mx ~all"
himasif.id.                     14400  TXT    "google-site-verification=yH2BpSMKytQkTsNNN5ljUD_GayV66W-_owDq1J3jn80"
_dmarc.himasif.id.              14400  TXT    "v=DMARC1; p=none;"
default._domainkey.himasif.id.  14400  TXT    "v=DKIM1; h=sha256; k=rsa; p=..." (tidak disentuh)
*.himasif.id.                   14400  A      104.192.1.244 dan 162.0.227.145
```
Tidak ada AAAA atau CAA. CNAME DKIM Amazon SES dan record ZeptoMail tidak terdaftar di sini (nama selektornya tidak
diketahui dari luar); jangan disentuh.

**Setelah cutover**
- SES: langganan SNS tetap `https://himasif.id/webhooks/ses`. Cek statusnya masih *Confirmed*; notifikasi bounce sejak 20 Des kemungkinan hilang.
- Gambar email lama pulih sendiri karena alamatnya sama.
- `dev.himasif.id` masih di Vercel dan ikut mati; belum termasuk pemindahan ini.
- Teks "di Vercel" pada runbook pemilihan BE perlu diganti dengan `fe.env` di server ini.

**Kuota:** paket Server44 (dulu VPSNerds) 7 TB per bulan, hanya trafik keluar; lewat kuota ditagih per GB, tidak
diblokir. Server mengirim ±1,4 GB/hari (sysstat 16–24 Des) dan himasif.id ±3–5 GB/minggu: total ±65 GB/bulan.
