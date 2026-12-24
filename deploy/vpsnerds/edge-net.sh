#!/bin/bash
# Arahkan 80/443 TCP dari internet ke container himasif-edge SAJA. up|down|status, idempoten, butuh root.
# Dijalankan himasif-edge-net.service. Izin FORWARD ada di /etc/ufw/after.rules (docs/vpsnerds.md).
set -euo pipefail
IF=enp1s0 PUB=139.180.154.21 EDGE=10.0.240.2
JUMP=(PREROUTING -i "$IF" -d "$PUB" -p tcp -m multiport --dports 80,443 -j HIMASIF-EDGE)
off() { while iptables -t nat -D "${JUMP[@]}" 2>/dev/null; do :; done; }
case ${1:-} in
  up)
    iptables -t nat -N HIMASIF-EDGE 2>/dev/null || iptables -t nat -F HIMASIF-EDGE
    iptables -t nat -A HIMASIF-EDGE -p tcp --dport 80 -j DNAT --to-destination "$EDGE:80"
    iptables -t nat -A HIMASIF-EDGE -p tcp --dport 443 -j DNAT --to-destination "$EDGE:443"
    off; iptables -t nat -I "${JUMP[@]:0:1}" 1 "${JUMP[@]:1}" ;; # harus sebelum aturan Docker (Traefik Coolify)
  down) off; iptables -t nat -F HIMASIF-EDGE 2>/dev/null || true; iptables -t nat -X HIMASIF-EDGE 2>/dev/null || true ;;
  status) iptables -t nat -S PREROUTING; iptables -t nat -S HIMASIF-EDGE; iptables -S DOCKER-USER ;;
  *) echo "pakai: $0 up|down|status"; exit 2 ;;
esac
