#!/bin/bash
# Makes the Linux packages beside this repo's other builds: stint.deb, stint.rpm, stint-linux.tar.gz and stint-linux.zip (updates).
# Needs dpkg-deb and rpmbuild (apt install rpm).
set -euo pipefail; cd "$(dirname "$0")"; v=$(sed -n "s/^VERSION = '\(.*\)'/\1/p" stint.py); id=tech.daelus.stint
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; code="stint.py stint_app.py stint_lan.py stint_link.py test_rules.py"
R=$W/root; install -Dm644 -t $R/usr/share/stint $code; install -Dm644 -t $R/usr/share/applications $id.desktop
install -Dm644 ../web/icons/icon.svg $R/usr/share/icons/hicolor/scalable/apps/$id.svg; install -Dm644 -t $R/usr/share/metainfo $id.metainfo.xml
sed 's|@LIB@|/usr/share/stint|' stint | install -Dm755 /dev/stdin $R/usr/bin/stint; install -Dm644 ../LICENSE $R/usr/share/doc/stint/copyright

D=$W/deb; cp -r $R $D; mkdir $D/DEBIAN; cat > $D/DEBIAN/control <<C
Package: stint
Version: $v
Architecture: all
Maintainer: Daelus <hello@daelus.co.ke>
Section: utils
Priority: optional
Homepage: https://focus.daelus.co.ke
Depends: python3 (>= 3.9), python3-gi, python3-gi-cairo, gir1.2-gtk-4.0
Recommends: adwaita-icon-theme, pipewire-bin | pulseaudio-utils | alsa-utils, iproute2
Description: Focus and break timer
 Work in stints, rest in between. Links with Stint on your phone and
 other computers over the same Wi-Fi, without a server or an account.
C
dpkg-deb --root-owner-group -Zxz -b $D ../stint.deb >/dev/null

cat > $W/stint.spec <<C
Name: stint
Version: $v
Release: 1
Summary: Focus and break timer
License: MIT
URL: https://focus.daelus.co.ke
BuildArch: noarch
AutoReqProv: no
# Fedora's names, or openSUSE's.
Requires: python3 >= 3.9, python3-gobject, (python3-gobject-cairo or python3-cairo)
Requires: (typelib(Gtk) = 4.0 if distribution-release else gtk4), (typelib(cairo) if distribution-release else gobject-introspection)
Recommends: adwaita-icon-theme
%description
Work in stints, rest in between. Links with Stint on your phone and other computers over the same Wi-Fi, without a server or an account.
%install
cp -r $R/. %{buildroot}
%files
/usr/bin/stint
/usr/share/stint
/usr/share/applications/$id.desktop
/usr/share/icons/hicolor/scalable/apps/$id.svg
/usr/share/metainfo/$id.metainfo.xml
%doc /usr/share/doc/stint
C
rpmbuild --quiet -bb --define "_topdir $W/rpm" --define '__brp_python_bytecompile %{nil}' --define '_build_id_links none' $W/stint.spec; cp $W/rpm/RPMS/noarch/stint-$v-1.noarch.rpm ../stint.rpm

T=$W/stint-$v; mkdir -p $T/lib; cp $code $T/lib/; cp stint install.sh $id.desktop $T/; cp ../web/icons/icon.svg $T/$id.svg; cp ../LICENSE $T/
tar -C $W --owner=0 --group=0 -czf ../stint-linux.tar.gz stint-$v; rm -f ../stint-linux.zip; zip -q -j -X ../stint-linux.zip $code
ls -la ../stint.deb ../stint.rpm ../stint-linux.* | awk '{print $5,$9}'
