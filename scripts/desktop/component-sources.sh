#!/usr/bin/env bash
# Run from the project root on the Linux downloads job.
set -euo pipefail
export LC_ALL=C
test "$(node -p "require('./package-lock.json').packages['node_modules/electron'].version")" = 45.4.1
test "$(node -p "require('./package-lock.json').packages['node_modules/app-builder-lib'].version")" = 26.18.0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{ffmpeg,patches,ubuntu}
fetch() {
  curl --fail --silent --show-error --location --retry 3 "$1" -o "$2"
  printf '%s  %s\n' "$3" "$2" | sha256sum -c -
}

# Gitiles changes the gzip timestamp. Verify the actual Git tree, including modes.
base=https://chromium.googlesource.com/chromium/third_party/ffmpeg
rev=9db86ce5b5b454dfc96c435f9f0723012980c37f
curl -fsSL --retry 3 "$base/+archive/$rev.tar.gz" | tar -xz -C "$work/ffmpeg"
git -C "$work/ffmpeg" init -q
git -C "$work/ffmpeg" -c core.autocrlf=false add -f .
test "$(git -C "$work/ffmpeg" write-tree)" = 92494155280ad804b8f3da29425fb0b32b6c27e4
patches=https://raw.githubusercontent.com/electron/electron/deaded07eebdfe9a3737884933b1acbe65971f64/patches/ffmpeg
while read -r hash name; do
  fetch "$patches/$name" "$work/patches/$name" "$hash"
  git -C "$work/ffmpeg" apply "$work/patches/$name"
  echo "$name" >> "$work/patches/series"
done <<'PATCHES'
e2f63a2036ffa803db9a50dfec74c4f5628abc476cb44a5ede9d7e775bc7b238 link_with_loader_path.patch
058d8da4c2c7ca0ca6a78a6b70b8f9d7f599f2b8244aadd8a14283e0988c36e6 cherry-pick-f4bee18dadeb.patch
f036e4f0c6d131ec832c3727bb0dc5da51810cedcc146c0c8128c3a89e2e4ade cherry-pick-5eed87f44b0a.patch
37bf2d50981a61f42cb3907aa9e3e612eecb5322c6a0ca53a6c68b3415df868f cherry-pick-fb424c4f78d1.patch
bfb1114ccb772126576e172c03abbc883fde5aa1d49b878a06e61101f56c06bd cherry-pick-42a2a7a2b2ce.patch
PATCHES

# The six unmodified Ubuntu libraries in electron-builder's AppImage x64 toolset.
while read -r hash url; do
  fetch "$url" "$work/ubuntu/${url##*/}" "$hash"
done <<'PACKAGES'
5a9510dbdc1f643df058686e881b93570dd0e70688c927077a8c0b9f1812cdc9 https://mirrors.edge.kernel.org/ubuntu/pool/main/liba/libappindicator/libappindicator_12.10.1+13.10.20130920-0ubuntu4.dsc
0b93526101c07cce65a3d8dc3d43e77e06780ce023ab82605e32c8babc139a2c https://mirrors.edge.kernel.org/ubuntu/pool/main/liba/libappindicator/libappindicator_12.10.1+13.10.20130920.orig.tar.gz
eba447e640f1df6537b55c5c94703f4faf6ba365fefe15730a29f6578d75a14e https://mirrors.edge.kernel.org/ubuntu/pool/main/liba/libappindicator/libappindicator_12.10.1+13.10.20130920-0ubuntu4.diff.gz
f82088533828540a3b1ca97f58b87568003eca1cdc3a1f5b1d83b0b91161715e https://mirrors.edge.kernel.org/ubuntu/pool/main/g/gconf/gconf_3.2.6-0ubuntu2.dsc
1912b91803ab09a5eed34d364bf09fe3a2a9c96751fde03a4e0cfa51a04d784c https://mirrors.edge.kernel.org/ubuntu/pool/main/g/gconf/gconf_3.2.6.orig.tar.xz
7ef4d5a3d4149c6707d645cc1f57189a48da87c41ebc235a6d51a62653ac38de https://mirrors.edge.kernel.org/ubuntu/pool/main/g/gconf/gconf_3.2.6-0ubuntu2.debian.tar.gz
68d6d1b6a3f9177e8306a1aeb3cb1bcb0d1c86a06ee18c8dcbbaff90140b8866 https://mirrors.edge.kernel.org/ubuntu/pool/main/libi/libindicator/libindicator_12.10.2+14.04.20140402-0ubuntu1.dsc
89390bb92d7b2324f4c7396d7a15da37e2943d4f55d86ba6284fc0ce60223a67 https://mirrors.edge.kernel.org/ubuntu/pool/main/libi/libindicator/libindicator_12.10.2+14.04.20140402.orig.tar.gz
7ab838d01ad7f5213e6ab3bc9fe60d1be83a360976c88d30e9ae66a3881bf775 https://mirrors.edge.kernel.org/ubuntu/pool/main/libi/libindicator/libindicator_12.10.2+14.04.20140402-0ubuntu1.diff.gz
75fded2321055566ffda8a045cbd97e078994f70f743f3c266c9916192314607 https://mirrors.edge.kernel.org/ubuntu/pool/main/libn/libnotify/libnotify_0.7.6-1ubuntu3.dsc
0ef61ca400d30e28217979bfa0e73a7406b19c32dd76150654ec5b2bdf47d837 https://mirrors.edge.kernel.org/ubuntu/pool/main/libn/libnotify/libnotify_0.7.6.orig.tar.xz
fcf89036400453d43c3181aecccea1bb51c8ae1304a84bccbb6951918d6bfdfa https://mirrors.edge.kernel.org/ubuntu/pool/main/libn/libnotify/libnotify_0.7.6-1ubuntu3.debian.tar.gz
22379490d80d7661c793f0f016a5e12255fdb53a0b2b58b6fe14afa805fcac3f https://mirrors.edge.kernel.org/ubuntu/pool/main/libx/libxss/libxss_1.2.2-1.dsc
e12ba814d44f7b58534c0d8521e2d4574f7bf2787da405de4341c3b9f4cc8d96 https://mirrors.edge.kernel.org/ubuntu/pool/main/libx/libxss/libxss_1.2.2.orig.tar.gz
fcc9c125f3af01da27f6cee798410a7907a63802f5c6360f972e12b1ff59e6c1 https://mirrors.edge.kernel.org/ubuntu/pool/main/libx/libxss/libxss_1.2.2-1.diff.gz
92507fe81ab453ee4e9de52e3b638e33429f74f175ea496c310bffb8434e4b4d https://mirrors.edge.kernel.org/ubuntu/pool/main/libx/libxtst/libxtst_1.2.2-1.dsc
221838960c7b9058cd6795c1c3ee8e25bae1c68106be314bc3036a4f26be0e6c https://mirrors.edge.kernel.org/ubuntu/pool/main/libx/libxtst/libxtst_1.2.2.orig.tar.gz
3f1ae4cee26b1d93d037610bb7397f324eb293a0520e2be5f5bd822c115cd639 https://mirrors.edge.kernel.org/ubuntu/pool/main/libx/libxtst/libxtst_1.2.2-1.diff.gz
PACKAGES

# Windows NSIS plug-ins. Include source and documentation, excluding prebuilt tools.
mkdir "$work/windows"
cp build/nsis/windows-notices.txt "$work/windows/"
fetch https://codeload.github.com/lordmulder/stdutils/tar.gz/refs/tags/1.14 "$work/stdutils.tar.gz" 4fb469e7e962ddf9cc83bc22fcca71d34009ae5ff6efdaef37591b771ef8f0ca
tar -xzf "$work/stdutils.tar.gz" -C "$work/windows" --exclude='*.exe'
fetch https://nsis.sourceforge.io/mediawiki/images/6/69/Nsis7z_19.00.7z "$work/plugin.7z" 6f2f3730049926f40442ee0c8b7d3e3dee7ace544d82467ff8059ea3f4201c58
fetch https://www.7-zip.org/a/lzma1900.7z "$work/sdk.7z" 00f569e624b3d9ed89cf8d40136662c4c5207eaceb92a70b1044c77f84234bad
extractor=$(command -v 7z || command -v 7zz)
"$extractor" x "$work/plugin.7z" "-o$work/windows" Contrib
"$extractor" x "$work/sdk.7z" "-o$work/windows/lzma1900" '-x!bin'

cat > "$work/README.txt" <<'BUILD'
ClassAct desktop library sources

Electron v45.4.1 / Chromium 156.0.8078.100
https://github.com/electron/electron/tree/v45.4.1
https://github.com/electron/electron/blob/v45.4.1/docs/development/build-instructions-gn.md
The ffmpeg directory contains the Chromium checkout at
9db86ce5b5b454dfc96c435f9f0723012980c37f with the five patches from
Electron applied in patches/series order. ClassAct uses the prebuilt
runtime with no further library changes. To rebuild, follow Electron's
GN build instructions for that tag, using this tree at src/third_party/ffmpeg
after syncing dependencies and patches. See BUILD.gn and chromium/config
in ffmpeg for the upstream target definitions and platform settings.

Windows installer
See windows/windows-notices.txt. StdUtils 1.14 includes the upstream
project files and build instructions. For Nsis7z 19.00 use the sources
under Contrib/nsis7z with LZMA SDK 19.00. See DOC/nsis7z.txt and the
Visual Studio project under CPP/7zip/Bundles/Nsis7z.

Linux x64 AppImage / Ubuntu packages
In ubuntu, use dpkg-source -x on each .dsc to unpack its upstream source
and packaging changes. Install the declared build dependencies and use
dpkg-buildpackage -b -us -uc in each unpacked source directory. The build
rules and licensing records are under debian/. The original libraries
are in usr/lib of the extracted AppImage. Preserve the source and notices
when distributing the covered libraries.
BUILD
tar --exclude=.git -czf component-sources.tar.gz -C "$work" README.txt ffmpeg patches ubuntu windows
