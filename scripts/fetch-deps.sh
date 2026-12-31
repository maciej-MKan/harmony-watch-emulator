#!/usr/bin/env bash
# Pobiera przypięte źródła upstream (sparse + shallow) i nakłada poprawki z engine/patches.
set -euo pipefail
cd "$(dirname "$0")/../third_party"
patches=$(cd ../engine/patches && pwd)
# Dwa buildy naraz nie mogą zmieniać tych samych repozytoriów.
exec 9>.lock
flock 9

fetch_one() {
  local name=$1 url=$2 commit=$3 paths=$4 stamp
  stamp="$commit $({ echo "$paths"; cat "$patches/$name"-*.patch 2>/dev/null || true; } | sha256sum | cut -d" " -f1)"
  if [ "$(cat "$name/.hwemu-stamp" 2>/dev/null)" = "$stamp" ]; then return; fi
  if [ ! -d "$name/.git" ]; then
    git init -q "$name"
    git -C "$name" remote add origin "$url"
  fi
  git -C "$name" sparse-checkout set --no-cone ${paths//,/ }
  git -C "$name" cat-file -e "$commit^{commit}" 2>/dev/null ||
    git -C "$name" fetch -q --depth 1 --filter=blob:none origin "$commit"
  git -C "$name" -c advice.detachedHead=false checkout -qf "$commit"
  local p
  for p in "$patches/$name"-*.patch; do
    [ -e "$p" ] || continue
    git -C "$name" apply --whitespace=nowarn "$p"
  done
  echo "$stamp" > "$name/.hwemu-stamp"
  echo "$name @ ${commit:0:10}"
}

pids=()
while read -r name url commit paths; do
  [[ -z $name || $name == \#* ]] && continue
  fetch_one "$name" "$url" "$commit" "$paths" & pids+=($!)
done < deps.lock
for p in "${pids[@]}"; do wait "$p"; done

# Hebrajski i tajski: Noto Sans na licencji OFL. HarmonyOS Sans nie ma tych pism.
noto() {
  [ "$(sha256sum "noto/$1" 2>/dev/null | cut -d" " -f1)" = "$2" ] && return
  curl -sSfL --retry 3 --create-dirs -o "noto/$1.part" "$3"
  echo "$2  noto/$1.part" | sha256sum -c --quiet
  mv "noto/$1.part" "noto/$1"
}
repo=https://raw.githubusercontent.com/notofonts/notofonts.github.io/e0ddd89f2ace818daaa29029b6f19374b8ce4d77/fonts
noto NotoSansHebrew-Regular.ttf cdefaf8efd47045f6820928eba84db5bed7557539328952b5f828315485e02ee $repo/NotoSansHebrew/hinted/ttf/NotoSansHebrew-Regular.ttf
noto NotoSansThai-Regular.ttf 61cf814eec46b294d6ea4401ac295d0cecd5207bd2331dcc5a15e7301d30ee44 $repo/NotoSansThai/hinted/ttf/NotoSansThai-Regular.ttf
noto OFL.txt e08036dbb38d9e7a033a721e0ca60befde2ed9d1a8075922dbd3429093dd793b https://raw.githubusercontent.com/notofonts/hebrew/3d639736161377dd9acf51441dd17e44daea0da4/OFL.txt
