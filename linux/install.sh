#!/bin/sh
# Installs Stint for you alone, without administrator rights. ./install.sh remove takes it out again.
set -e; here=$(cd "$(dirname "$0")" && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}; bin=$HOME/.local/bin; lib=$data/stint/lib; id=tech.daelus.stint
if [ "$1" = remove ]; then
    "$bin/stint" quit 2>/dev/null || true
    rm -rf "$data/stint" "$bin/stint" "$data/applications/$id.desktop" "$data/icons/hicolor/scalable/apps/$id.svg" "${XDG_CONFIG_HOME:-$HOME/.config}/autostart/$id.desktop"
    echo 'Stint is removed.'; exit
fi
mkdir -p "$lib" "$bin" "$data/applications" "$data/icons/hicolor/scalable/apps"
cp "$here"/lib/*.py "$lib/"; cp "$here/$id.svg" "$data/icons/hicolor/scalable/apps/"
sed "s|@LIB@|$lib|" "$here/stint" > "$bin/stint"; chmod 755 "$bin/stint"
sed "s|^Exec=stint|Exec=\"$bin/stint\"|" "$here/$id.desktop" > "$data/applications/$id.desktop"
for t in "gtk-update-icon-cache -q -t $data/icons/hicolor" "update-desktop-database -q $data/applications"; do $t 2>/dev/null || true; done
"$bin/stint" --version && echo 'Stint is installed. Open it from your apps.'
