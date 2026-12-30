#!/bin/bash
# Tests, builds and publishes every Stint from a clean, pushed main. See README, Release.
set -euo pipefail
cd "$(dirname "$0")"; v=$(node -p 'require("./package.json").version')
grep -q "VERSION = '$v'" linux/stint.py && grep -q "AssemblyVersion(\"$v.0\")" windows/Stint.cs || { echo "versions differ from $v"; exit 1; }
cmp web/core.js gnome/stint@daelus.co.ke/core.js; cmp web/link.js gnome/stint@daelus.co.ke/link.js
node --test tests/*.test.js | grep -E '^. (pass|fail)'; python3 linux/test_rules.py; android/build.sh
rm -f stint-*.zip; (cd gnome/stint@daelus.co.ke && zip -q -r ../../stint-gnome.zip extension.js core.js link.js live.js prefs.js metadata.json stylesheet.css schemas/*.xml $(ls schemas/gschemas.compiled 2>/dev/null))
zip -q -r stint-windows.zip windows web/core.js web/link.js web/favicon.ico web/icons package.json; zip -q -j stint-linux.zip linux/stint.py linux/stint_link.py linux/test_rules.py
[ "${1:-}" = --build ] && exit
[ -z "$(git status --porcelain)" ] && git fetch -q && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo 'commit and push main first'; exit 1; }
gh release view "v$v" >/dev/null 2>&1 || gh release create "v$v" --draft --target main --title "Stint $v" --notes "${NOTES:-Stint $v}"
for f in stint.apk stint-gnome.zip stint-windows.zip stint-linux.zip; do for try in 1 2 3; do gh release upload "v$v" $f --clobber && break; [ $try -lt 3 ]; done; done
gh release edit "v$v" --draft=false --latest      # public only once every file is there
