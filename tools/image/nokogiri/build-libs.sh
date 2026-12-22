#!/usr/bin/env bash
# Cross-compile the libxml2 and libxslt that a nokogiri gem pins, with its patches, as static WASI libraries.
# usage: build-libs.sh wasi-sdk-dir nokogiri-gem-dir prefix
set -euo pipefail
SDK="$1" GEM="$2" PREFIX="$3"
STAMP="$PREFIX/inputs"
INPUTS="$(cat "$0" "$GEM/dependencies.yml" "$GEM"/patches/lib*/*.patch | sha256sum)"
[ "$(cat "$STAMP" 2>/dev/null)" = "$INPUTS" ] && exit 0

rm -rf "$PREFIX" && mkdir -p "$PREFIX/src"
export CC="$SDK/bin/clang" AR="$SDK/bin/llvm-ar" RANLIB="$SDK/bin/llvm-ranlib"
HERE="$(cd "$(dirname "$0")" && pwd)"
export CFLAGS="-O2 -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_GETPID -D_WASI_EMULATED_PROCESS_CLOCKS -include $HERE/wasi_missing.h"

pinned() { awk -v lib="$1:" -v key="$2:" '$1 == lib { f = 1 } f && $1 == key { gsub(/"/, "", $2); print $2; exit }' "$GEM/dependencies.yml"; }

unpack() {
  local name="$1" version tarball
  version="$(pinned "$name" version)"
  tarball="$PREFIX/src/$name.tar.xz"
  curl -fsSL -o "$tarball" "https://download.gnome.org/sources/$name/${version%.*}/$name-$version.tar.xz"
  echo "$(pinned "$name" sha256)  $tarball" | sha256sum -c --quiet
  tar xf "$tarball" -C "$PREFIX/src"
  cd "$PREFIX/src/$name-$version"
  for p in "$GEM/patches/$name"/*.patch; do patch -s -p1 < "$p"; done
}
configure() { ./configure --quiet --host=wasm32-wasi --prefix="$PREFIX" --disable-shared --enable-static --without-python "$@"; }

unpack libxml2
configure --with-iconv --with-c14n --without-threads --without-http --without-modules --without-zlib --without-lzma \
  --without-readline --without-history --without-debug
# only the libraries: the command line tools need functions WASI lacks
make -s install bin_PROGRAMS= noinst_PROGRAMS= check_PROGRAMS=

unpack libxslt
configure --with-libxml-prefix="$PREFIX" --without-crypto --without-plugins --without-debug
make -s install SUBDIRS="libxslt libexslt"

rm -rf "$PREFIX/src"
echo "$INPUTS" > "$STAMP"
