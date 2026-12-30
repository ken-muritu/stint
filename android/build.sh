#!/bin/bash
# Builds, tests and signs stint.apk with a JDK and Google's build-tools only.
# KIT holds jdk/, bt/ (build-tools), android.jar, lib/ (okhttp, okio, kotlin-stdlib), test/ (junit, hamcrest, org.json). KEY holds stint.p12 and pass.
set -euo pipefail
cd "$(dirname "$0")"; KIT=${KIT:-/tmp/tools/abuild}; KEY=${KEY:-/tmp/tools/stint-key}; J=$KIT/jdk/bin; B=$(dirname "$(find "$KIT/bt" -name aapt2 | head -1)"); export JAVA_HOME=$KIT/jdk PATH=$KIT/jdk/bin:$PATH
O=$(mktemp -d); trap 'rm -rf "${O:?}"' EXIT; S=app/src/main; V=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' ../package.json); IFS=. read -r a b c <<< "$V"
mkdir -p "$O"/{gen/tech/daelus/stint,cls,tst,dex}; libs=$(ls "$KIT"/lib/*.jar | paste -sd:); tests=$(ls "$KIT"/test/*.jar | paste -sd:)
echo "package tech.daelus.stint; final class BuildConfig { static final String VERSION_NAME = \"$V\"; }" > "$O/gen/tech/daelus/stint/BuildConfig.java"
"$B/aapt2" compile --dir $S/res -o "$O/res.zip"
"$B/aapt2" link -o "$O/a.apk" -I "$KIT/android.jar" --manifest $S/AndroidManifest.xml --java "$O/gen" --min-sdk-version 26 --target-sdk-version 35 --version-code $((a * 10000 + b * 100 + c)) --version-name "$V" "$O/res.zip"
"$J/javac" -nowarn -source 11 -target 11 -Xlint:-options -cp "$KIT/android.jar:$libs" -d "$O/cls" $(find $S/java "$O/gen" -name '*.java')
"$J/javac" -cp "$tests" -d "$O/tst" $S/java/tech/daelus/stint/Core.java $S/java/tech/daelus/stint/Lan.java app/src/test/java/tech/daelus/stint/*.java; "$J/java" -cp "$O/tst:$tests" org.junit.runner.JUnitCore tech.daelus.stint.CoreTest | grep -E 'OK|Fail|Assert'
printf '%s\n' '-keep class tech.daelus.stint.MainActivity,tech.daelus.stint.TimerService,tech.daelus.stint.Signals,tech.daelus.stint.UpdateJob { <init>(); }' '-dontwarn **' '-dontobfuscate' > "$O/rules"
"$J/jar" cf "$O/app.jar" -C "$O/cls" .
"$J/java" -Xmx1g -cp "$B/lib/d8.jar" com.android.tools.r8.R8 --release --min-api 26 --lib "$KIT/android.jar" --pg-conf "$O/rules" --output "$O/dex" "$O/app.jar" "$KIT"/lib/*.jar 2>&1 | grep -iE '^error' || true
(cd "$O/dex"; zip -q -j ../a.apk classes*.dex); "$B/zipalign" -f 4 "$O/a.apk" "$O/b.apk"
"$B/apksigner" sign --ks "$KEY/stint.p12" --ks-type PKCS12 --ks-key-alias stint --ks-pass "file:$KEY/pass" --out ../stint.apk "$O/b.apk"; rm -f ../stint.apk.idsig
"$B/apksigner" verify --print-certs ../stint.apk | grep -m1 SHA-256 | cut -c1-90; ls -la ../stint.apk | awk '{print $5}'
