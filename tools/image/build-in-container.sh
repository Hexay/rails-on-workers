#!/usr/bin/env bash
# Runs inside ruby:3.4-bookworm with /work mounted. Produces /work/out/*.wasm via wasmify-rails.
# Steps are idempotent so a failed run can be resumed.
set -euxo pipefail
export MAKEFLAGS="-j${JOBS:-5}" BUNDLE_JOBS="${JOBS:-5}" DEBIAN_FRONTEND=noninteractive
RAILS_VERSION="${RAILS_VERSION:-8.1.4.1}"
WASI_VFS_VERSION="${WASI_VFS_VERSION:-0.5.4}"

if ! command -v wasm-opt >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq build-essential git curl unzip autoconf bison pkg-config libyaml-dev libsqlite3-dev binaryen clang >/dev/null
fi
if ! command -v wasi-vfs >/dev/null; then
  curl -fsSL -o /tmp/wasi-vfs.zip \
    "https://github.com/kateinoigakukun/wasi-vfs/releases/download/v${WASI_VFS_VERSION}/wasi-vfs-cli-x86_64-unknown-linux-gnu.zip"
  unzip -o -q /tmp/wasi-vfs.zip -d /usr/local/bin && chmod +x /usr/local/bin/wasi-vfs
fi

cd /work
gem list -i rails -v "$RAILS_VERSION" >/dev/null || gem install rails -v "$RAILS_VERSION" --no-document
[ -d app ] || rails "_${RAILS_VERSION}_" new app --minimal --skip-git
cd app
# railsapp/Gemfile in the repo decides which gems are in the image
cmp -s /work/Gemfile.app Gemfile || cp /work/Gemfile.app Gemfile
bundle install
[ -f config/wasmify.yml ] || bin/rails wasmify:install
# bigdecimal is not in the 3.4 stdlib so it must be built; erb's C ext fails to cross-build and has a Ruby fallback
sed -i '/^  - bigdecimal/d' config/wasmify.yml
grep -q '^ - erb' config/wasmify.yml || sed -i 's/^ - websocket-driver/ - websocket-driver\n - erb/' config/wasmify.yml
bundle install
# gotcha: mkmf prefers host headers at the cross ruby's prefix (/usr/local) over $top_srcdir, breaking every gem ext
[ -d /usr/local/include/ruby-3.4.0 ] && mv /usr/local/include/ruby-3.4.0 /usr/local/include/ruby-3.4.0.host


# gotcha: rbwasm's cache ignores source patches and linker flags, so drop its Ruby when either changes
STACK_SIZE="${WASM_STACK_SIZE:-4194304}"
INPUTS="$(cat /work/patches/* | sha256sum | cut -d' ' -f1) stack=$STACK_SIZE"
if [ "$(cat .ruby-inputs 2>/dev/null)" != "$INPUTS" ]; then
  rm -rf ruby_wasm_patches build/checkouts/3.4 build/wasm32-unknown-wasip1/ruby-3.4-* rubies/ruby-3.4-*
  cp -r /work/patches ruby_wasm_patches
  echo "$INPUTS" > .ruby-inputs
fi
sed -i "s/stack-size=16777216/stack-size=$STACK_SIZE/" "$(bundle show ruby_wasm)/lib/ruby_wasm/packager/core.rb"
bin/rails wasmify:build:core
bin/rails wasmify:pack

mkdir -p /work/out
cp -v tmp/wasmify/*.wasm dist/*.wasm /work/out/ 2>/dev/null || true
find . -name '*.wasm' -newer Gemfile -not -path './vendor/*' -exec ls -la {} +
cp Gemfile Gemfile.lock config/wasmify.yml /work/out/
# the interpreter without packed files is what the snapshot is built from
cp -v "$(ls -td rubies/*/usr/local/bin/ruby | head -n 1)" /work/out/ruby-unpacked.wasm
echo BUILD_OK
