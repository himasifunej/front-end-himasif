#!/bin/bash
# Build & jalankan front end di VPSNerds: ~/ops/himasif-fe/deploy.sh [branch|commit]   (bawaan: main)
# Repo publik, tanpa token. Gagal health check -> kembali ke image sebelumnya. Lihat docs/vpsnerds.md.
set -euo pipefail
REF=${1:-main}
BASE=$HOME/ops/himasif-fe
SRC=$BASE/src
REPO=https://github.com/himasifunej/front-end-himasif.git
mkdir -p "$BASE"
exec 9>"$BASE/deploy.lock"; flock -n 9 || { echo "deploy lain sedang berjalan"; exit 1; }

[ -d "$SRC/.git" ] || { rm -rf "$SRC"; git clone -q "$REPO" "$SRC"; }
git -C "$SRC" fetch -q --prune origin
commit=$(git -C "$SRC" rev-parse -q --verify "origin/$REF^{commit}" || git -C "$SRC" rev-parse -q --verify "$REF^{commit}") ||
  { echo "tidak ada branch atau commit: $REF"; exit 1; }
git -C "$SRC" checkout -q --detach "$commit"
git -C "$SRC" clean -qfdx
tag=$(git -C "$SRC" rev-parse --short=12 HEAD)
prev=$(sed -n 's/^TAG=//p' "$BASE/.env" 2>/dev/null || true)

# Builder terpisah dengan batas memori/CPU supaya app lain di server ini tidak terganggu.
sudo docker buildx inspect himasif-fe >/dev/null 2>&1 || sudo docker buildx create --name himasif-fe \
  --driver docker-container --driver-opt memory=3g --driver-opt cpu-period=100000 --driver-opt cpu-quota=200000 >/dev/null
sudo docker buildx build --builder himasif-fe --load -t "himasif-fe:$tag" "$SRC"
sudo docker buildx stop himasif-fe >/dev/null

cp "$SRC/deploy/vpsnerds/compose.yml" "$BASE/compose.yml"
# Rute proxy: ambil yang baru, pertahankan hostname yang sertifikatnya sudah dinyalakan tls-when-ready.sh.
mkdir -p "$BASE/edge"
routes=$(cat "$SRC/deploy/vpsnerds/edge/himasif.yaml")
for h in himasif.id www.himasif.id; do
  grep -qsF "certResolver: le } # $h" "$BASE/edge/himasif.yaml" &&
    routes=$(sed -E "s/tls: \{\} # ${h//./\\.}\$/tls: { certResolver: le } # $h/" <<<"$routes")
done
[ "$routes" = "$(cat "$BASE/edge/himasif.yaml" 2>/dev/null)" ] || printf '%s\n' "$routes" >"$BASE/edge/himasif.yaml"
up() { echo "TAG=$1" >"$BASE/.env"; (cd "$BASE" && sudo docker compose up -d --wait --wait-timeout 90); }
if up "$tag"; then
  # Salinan di luar src/ (berkas baru, bukan ditimpa: bash sedang membaca yang lama).
  install -m 755 "$SRC/deploy/vpsnerds/deploy.sh" "$BASE/deploy.sh.new" && mv "$BASE/deploy.sh.new" "$BASE/deploy.sh"
  echo "live: $tag (sebelumnya: ${prev:-tidak ada})"
  sudo docker images himasif-fe --format '{{.Tag}}' | grep -vxF -e "$tag" -e "${prev:-$tag}" | sed 's/^/himasif-fe:/' | xargs -r sudo docker rmi >/dev/null || true
else
  echo "health check gagal"; sudo docker logs --tail 40 himasif-fe || true
  [ -n "$prev" ] && { echo "kembali ke $prev"; up "$prev"; }
  exit 1
fi
