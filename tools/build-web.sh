#!/usr/bin/env bash
# PC 홈페이지(docs/app) 만들기: 폰 앱과 같은 화면(www)을 복사하고 '홈페이지 모드'를 켜요.
# 배포할 때마다 실행해서 docs/app을 최신으로 맞춰요. (GitHub Pages가 docs/를 그대로 보여 줘요)
set -euo pipefail
cd "$(dirname "$0")/.."
V="${1:-web}"
rm -rf docs/app
cp -r www docs/app
sed -i "s/window.ARCHIVE_VERSION=\"0.1\"/window.ARCHIVE_VERSION=\"$V\";window.ARCHIVE_WEB=true;document.documentElement.classList.add(\"pcmode\")/" docs/app/index.html
grep -c "ARCHIVE_WEB=true" docs/app/index.html >/dev/null
echo "docs/app ← www ($V)"
