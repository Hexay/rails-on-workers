#!/usr/bin/env bash
# Runs inside ruby:3.4-bookworm with /work mounted. Writes the interpreter and its gems to the directory named in
# /work/outdir, via wasmify-rails.
# Steps are idempotent so a failed run can be resumed.
set -euxo pipefail
export MAKEFLAGS="-j${JOBS:-5}" BUNDLE_JOBS="${JOBS:-5}" DEBIAN_FRONTEND=noninteractive
export NOKOGIRI_USE_SYSTEM_LIBRARIES=1 # for the host's own copy, which only has to load
OUT="$(cat /work/outdir)"
RAILS_VERSION="${RAILS_VERSION:-8.1.4.1}"

if ! command -v wasm-opt >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq build-essential git curl autoconf bison pkg-config libyaml-dev libsqlite3-dev libxml2-dev \
    libxslt1-dev binaryen clang >/dev/null
fi

export CARGO_HOME=/usr/local/cargo RUSTUP_HOME=/usr/local/rustup PATH="/usr/local/cargo/bin:$PATH"
if grep -q commonmarker /work/gemfile/Gemfile && ! command -v cargo >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq libclang-dev >/dev/null
  curl -sSfL https://sh.rustup.rs | sh -s -- -y -q --profile minimal --target wasm32-wasip1
fi

cd /work
if [ ! -d app ]; then
  gem install rails -v "$RAILS_VERSION" --no-document
  rails "_${RAILS_VERSION}_" new app --minimal --skip-git
fi
cd app
rm -f Gemfile Gemfile.lock
cp /work/gemfile/* .
HEADERS=/usr/local/include/ruby-3.4.0
[ ! -d $HEADERS.host ] || mv $HEADERS.host $HEADERS # moved away below by an earlier run
bundle install
[ -f config/wasmify.yml ] || bin/rails wasmify:install
# bigdecimal and racc are not in the 3.4 stdlib; erb's and racc's C exts fail to cross-build and have Ruby fallbacks
sed -i -E '/^  - (bigdecimal|nokogiri|racc)( |$)/d' config/wasmify.yml
for gem in erb racc; do
  grep -q "^ - $gem$" config/wasmify.yml || sed -i "s/^ - websocket-driver$/ - websocket-driver\n - $gem/" config/wasmify.yml
done
# herb: Rails 8.2 depends on it for a template engine that apps have to opt in to; native code only
# strscan: newer ones redefine a function of Ruby 3.4, which has its own copy of the gem
for gem in herb strscan; do
  grep -q "^  - $gem$" config/wasmify.yml || sed -i "s/^exclude_gems:$/exclude_gems:\n  - $gem/" config/wasmify.yml
done

# wasmify-rails stubs Nokogiri and with it Rails' HTML sanitizer, which then lets any HTML through. See docs/image.md
WASMIFY="$(bundle show wasmify-rails)/lib/wasmify/rails"
rm -rf "$WASMIFY"/shims/{nokogiri,nokogiri.rb,rails-html-sanitizer.rb}
: > "$WASMIFY/patches/action_text.rb"
cp /work/nokogiri/extconf.rb "$(bundle show nokogiri)/ext/nokogiri/extconf.rb"
if COMMONMARKER="$(bundle show commonmarker 2>/dev/null)"; then
  cp /work/commonmarker/extconf.rb "$COMMONMARKER/ext/commonmarker/extconf.rb"
fi

# gotcha: mkmf prefers host headers at the cross ruby's prefix (/usr/local) over $top_srcdir, breaking every gem ext
mv $HEADERS $HEADERS.host

# gotcha: rbwasm's cache ignores source patches and linker flags, so drop its Ruby when either changes
STACK_SIZE="${WASM_STACK_SIZE:-4194304}"
INPUTS="$(cat /work/patches/* | sha256sum | cut -d' ' -f1) stack=$STACK_SIZE"
if [ "$(cat .ruby-inputs 2>/dev/null)" != "$INPUTS" ]; then
  rm -rf ruby_wasm_patches build/checkouts/3.4 build/wasm32-unknown-wasip1/ruby-3.4-* rubies/ruby-3.4-*
  cp -r /work/patches ruby_wasm_patches
  echo "$INPUTS" > .ruby-inputs
fi
sed -i "s/stack-size=16777216/stack-size=$STACK_SIZE/" "$(bundle show ruby_wasm)/lib/ruby_wasm/packager/core.rb"
bin/rails wasmify:build

mkdir -p "$OUT"
cp -v tmp/wasmify/ruby.wasm Gemfile Gemfile.lock config/wasmify.yml "$OUT/"
# the interpreter without packed files is what the snapshot is built from
cp -v "$(ls -td rubies/*/usr/local/bin/ruby | head -n 1)" "$OUT/ruby-unpacked.wasm"
echo BUILD_OK
