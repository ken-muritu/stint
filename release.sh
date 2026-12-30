#!/bin/bash
# Tests, builds and publishes every Stint from a clean, pushed main. See README, Release.
set -euo pipefail
cd "$(dirname "$0")"; v=$(node -p 'require("./package.json").version')
grep -q "VERSION = '$v'" linux/stint.py && grep -q "AssemblyVersion(\"$v.0\")" windows/Stint.cs || { echo "versions differ from $v"; exit 1; }
cmp web/core.js gnome/stint@daelus.co.ke/core.js; cmp web/link.js gnome/stint@daelus.co.ke/link.js; cmp web/lan.js gnome/stint@daelus.co.ke/lan.js
node --test tests/*.test.js | grep -E '^. (pass|fail)'; python3 linux/test_rules.py; python3 linux/test_lan.py; android/build.sh
rm -f stint-*.zip; (cd gnome/stint@daelus.co.ke && zip -q -r ../../stint-gnome.zip extension.js core.js link.js lan.js air.js live.js prefs.js metadata.json stylesheet.css schemas/*.xml $(ls schemas/gschemas.compiled 2>/dev/null))
linux/build.sh
[ -f stint-setup.exe ] && strings -el stint-setup.exe | grep -A2 ProductVersion | grep -q "$v" || { echo "stint-setup.exe for $v is missing: build it on Windows with windows\\build.ps1"; exit 1; }
# The Windows and Linux apps accept an update only with this signature.
KEY=${KEY:-/tmp/tools/stint-key}
for f in stint-setup.exe stint-linux.zip; do openssl pkcs12 -in "$KEY/stint.p12" -passin "file:$KEY/pass" -nocerts -nodes 2>/dev/null | openssl dgst -sha256 -sign /dev/stdin -out $f.sig $f; done
python3 -c "import sys; sys.path.insert(0,'linux'); import stint; [sys.exit('bad signature: '+f) for f in ('stint-setup.exe','stint-linux.zip') if not stint.ours(open(f,'rb').read(), open(f+'.sig','rb').read())]"
[ "${1:-}" = --build ] && exit
[ -z "$(git status --porcelain)" ] && git fetch -q && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo 'commit and push main first'; exit 1; }
gh release view "v$v" >/dev/null 2>&1 || gh release create "v$v" --draft --target main --title "Stint $v" --notes "${NOTES:-Stint $v}"
for f in stint.apk stint-setup.exe stint-setup.exe.sig stint.deb stint.rpm stint-linux.tar.gz stint-linux.zip stint-linux.zip.sig stint-gnome.zip; do for try in 1 2 3; do gh release upload "v$v" $f --clobber && break; [ $try -lt 3 ]; done; done
gh release edit "v$v" --draft=false --latest      # public only once every file is there
