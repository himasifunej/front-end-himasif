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
