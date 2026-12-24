# The Ruby image

`tools/image/build.sh` compiles Ruby 3.4 and an app's gems to WebAssembly in a Docker container, and leaves the result in
`build/image` (the demo) or `build/apps/<name>/image`:

- `ruby-bare.wasm`: the interpreter with all native gems linked in, without debug information
- `../fs`: the Ruby files of the standard library and gems, which the snapshot build loads from
- `Gemfile.lock`: what was installed. Copy it next to the app's `Gemfile` to get the same versions next time

The container is kept, so a later build reuses its packages and compiled Ruby. Remove it with
`docker rm rails-on-workers-build` to start over. Do that too before building from a second clone, as the container
writes to the folder it was created for. `BUILD_HOST=name` runs the build on another machine over ssh.

The container runs as root, so its files in `build/docker` belong to root. To delete them without `sudo`:

    docker run --rm -v "$PWD/build:/b" ruby:3.4-bookworm rm -rf /b/docker

## What differs from wasmify-rails

**Nokogiri is real.** wasmify-rails replaces it with a stub, and with it Rails' HTML sanitizer, whose stand-in returns
its input unchanged. An app that relies on `sanitize` would then serve any script a visitor writes.
`tools/image/nokogiri/build-libs.sh` compiles the libxml2 and libxslt versions that the gem pins, with the gem's own
patches, and `extconf.rb` links them in.

**A gem in Rust works.** Commonmarker, which Redmine renders Markdown with, is compiled as a static library and linked in like
the C gems. `tools/image/commonmarker/` has its `extconf.rb` and stand-ins for the thread functions that Rust's
standard library expects. The build installs Rust only if the `Gemfile` has this gem.

**Less memory is reserved.** See "Memory" in [snapshot.md](snapshot.md).

**Left out:** the native parts of `erb` and `racc`, which have Ruby versions; `herb`, which Rails 8.2 only uses for
a template engine that apps opt in to; and the `strscan` gem, which clashes with the one in Ruby 3.4.

## Gaps filled at run time

`ruby/no_network.rb` and `ruby/stdlib_gaps.rb` make missing features fail the way a library expects. Connecting raises
`SocketError`, as on a machine without network. Temporary files live in memory. `Timeout.timeout` runs its block
without a limit.
