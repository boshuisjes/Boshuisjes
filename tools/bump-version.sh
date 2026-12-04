#!/usr/bin/env bash
# Sets one version number on every page of the site, plus boshuisjes/version.txt.
# Format: vYYYY.MM.DD.N (N = count of releases that day). Run before every push.
set -euo pipefail
cd "$(dirname "$0")/../boshuisjes"
today=$(TZ=Europe/Amsterdam date +%Y.%m.%d)
prev=$(cat version.txt 2>/dev/null || echo "")
if [[ "$prev" == v$today.* ]]; then n=$(( ${prev##*.} + 1 )); else n=1; fi
ver="v$today.$n"
echo "$ver" > version.txt
tag='<p class="site-ver" style="margin:0;padding:10px 16px 18px;text-align:center;font:12px/1.4 system-ui,sans-serif;letter-spacing:.04em;opacity:.5">'"$ver"'</p>'
find . -name '*.html' | while read -r f; do
  if grep -q '<!--ver-->' "$f"; then
    perl -0pi -e "s#<!--ver-->.*?<!--/ver-->#<!--ver-->$tag<!--/ver-->#s" "$f"
  else
    perl -0pi -e "s#</body>#<!--ver-->$tag<!--/ver-->\n</body>#" "$f"
  fi
done
echo "$ver"
