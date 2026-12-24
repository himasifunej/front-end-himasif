#!/bin/bash
# Nyalakan Let's Encrypt per hostname HANYA setelah kedua nameserver himasif.id menunjuk ke server ini.
# Dijalankan timer himasif-fe-tls tiap menit; selama DNS masih ke Vercel tidak ada permintaan ke Let's Encrypt.
set -euo pipefail
IP=139.180.154.21
F=$HOME/ops/himasif-fe/edge/himasif.yaml
ready() {
  local ns
  for ns in ns01.cloudhost.id ns02.cloudhost.id; do
    [ "$(dig +short +time=3 +tries=2 A "$1" "@$ns" | grep -E '^[0-9.]+$' | sort -u)" = "$IP" ] || return 1
  done
}
new=$(cat "$F")
for h in himasif.id www.himasif.id; do
  re=${h//./\\.}
  if grep -qE "tls: \{\} # $re\$" "$F" && ready "$h"; then
    new=$(sed -E "s/tls: \{\} # $re\$/tls: { certResolver: le } # $h/" <<<"$new")
    echo "$h: DNS sudah ke $IP, meminta sertifikat"
  fi
done
# Ditulis di tempat (bukan mv): satu kali tulis, Traefik memuat ulang sendiri.
[ "$new" = "$(cat "$F")" ] || printf '%s\n' "$new" >"$F"

# Penerbitan gagal (mis. DNS belum merata)? Traefik baru mencoba lagi saat start: restart proxy ini saja, paling
# sering tiap 20 menit, di bawah batas Let's Encrypt (5 kegagalan per jam per hostname).
STAMP=$HOME/ops/himasif-fe/.tls-retry
if [ "$new" != "$(cat "$STAMP.conf" 2>/dev/null)" ]; then printf '%s
' "$new" >"$STAMP.conf"; touch "$STAMP"; exit 0; fi
for h in himasif.id www.himasif.id; do
  grep -qF "certResolver: le } # $h" <<<"$new" || continue
  [ -z "$(find "$STAMP" -mmin -20)" ] || exit 0
  issuer=$(openssl s_client -connect 10.0.240.2:443 -servername "$h" </dev/null 2>/dev/null | openssl x509 -noout -issuer 2>/dev/null || true)
  if ! grep -q "Let's Encrypt" <<<"$issuer" && ready "$h"; then
    echo "$h: belum ada sertifikat Let's Encrypt, mencoba lagi"
    touch "$STAMP"; sudo -n docker restart himasif-edge >/dev/null; exit 0
  fi
done
