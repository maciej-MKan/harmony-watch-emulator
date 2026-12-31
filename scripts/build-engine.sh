#!/usr/bin/env bash
# Buduje silnik do build/hwemu-engine (albo $BUILD_DIR) i przygotowuje katalog czcionek.
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/fetch-deps.sh
gen=(); command -v ninja >/dev/null && gen=(-G Ninja)
out=${BUILD_DIR:-build}
cmake -S engine -B "$out" "${gen[@]}" -DCMAKE_BUILD_TYPE="${BUILD_TYPE:-Release}" "$@"
cmake --build "$out" --parallel "$(nproc)"
mkdir -p "$out/fonts" "$out/licenses"
cp third_party/system_fonts/fonts/HarmonyOS_Sans_{Regular,Medium,Bold,Naskh_Arabic_UI_Regular}.ttf third_party/system_fonts/LICENSE_Fonts "$out/fonts/"
cp third_party/noto/*.ttf "$out/fonts/"
cp third_party/noto/OFL.txt "$out/fonts/LICENSE_NotoSans.txt"
f=third_party/ui_lite/tools/qt/simulator/font
cp $f/SourceHanSansSC-Regular.otf $f/line_cj.brk "$out/fonts/"
cp $f/LICENSE.txt "$out/fonts/LICENSE_SourceHanSans.txt"
for f in third_party/*/LICENSE third_party/icu/icu4c/LICENSE "$out"/*_ep-prefix/src/*_ep/{LICENSE*,README.ijg,docs/FTL.TXT}; do
  [ -f "$f" ] || continue
  d=$(basename "$(dirname "${f/\/docs\///}")")
  cp "$f" "$out/licenses/${d%_ep}-$(basename "$f")"
done
echo "Gotowe: $out/hwemu-engine"
