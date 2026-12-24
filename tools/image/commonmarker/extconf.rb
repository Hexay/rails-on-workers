# Replaces commonmarker's extconf.rb in the wasm build: compiles its Rust into a static library for rbwasm to link.
# See docs/image.md
require "mkmf"
require "fileutils"

sdk = File.expand_path("../..", RbConfig::CONFIG["CC"].split.first)
sysroot = "#{sdk}/share/wasi-sysroot"
emulated = "-D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_MMAN -D_WASI_EMULATED_GETPID -D_WASI_EMULATED_PROCESS_CLOCKS"
headers = "#{ENV.fetch("top_srcdir")}/include"
arch_headers = "#{ENV.fetch("extout")}/include/wasm32-wasi"

# rbwasm rebuilds Ruby when a file of the gem changes, so work on a copy
work = "#{Dir.pwd}/crate"
FileUtils.rm_rf(work)
FileUtils.cp_r(File.expand_path("../..", __dir__), work)
manifest = "#{work}/ext/commonmarker/Cargo.toml"

def edit(path, changes)
  text = File.read(path)
  changes.each { |from, to| text.sub!(from, to) || raise("#{path} no longer has #{from.inspect}") }
  File.write(path, text)
end

# Like Windows, a static build must not bring a second copy of Ruby's own regular expression engine
edit manifest, '"cdylib"' => '"staticlib"', "cfg(not(windows))" => "cfg(any())", "cfg(windows)" => "cfg(all())"

# libclang only has to read these headers; clang 14 lacks one that Ruby's configure found in the SDK's newer clang
FileUtils.mkdir_p("#{work}/clang")
FileUtils.cp(Dir["#{sdk}/lib/clang/*/include/*stdckdint.h"], "#{work}/clang")

# rb-sys reads the host Ruby's configuration except for what RBCONFIG_ variables replace
host_flags = %w[CFLAGS cflags warnflags optflags debugflags DLDFLAGS LIBRUBYARG LIBRUBYARG_SHARED LIBRUBYARG_STATIC MAINLIBS LIBS]
environment = host_flags.to_h { |name| ["RBCONFIG_#{name}", ""] }.merge(
  "RBCONFIG_rubyhdrdir" => headers, "RBCONFIG_rubyarchhdrdir" => arch_headers,
  "RBCONFIG_arch" => "wasm32-wasi", "RBCONFIG_platform" => "wasm32-wasi", "RBCONFIG_CPPFLAGS" => emulated,
  "BINDGEN_EXTRA_CLANG_ARGS" => "--target=wasm32-wasip1 --sysroot=#{sysroot} #{emulated} -fvisibility=default -I#{work}/clang",
  "CC_wasm32_wasip1" => "#{sdk}/bin/clang", "AR_wasm32_wasip1" => "#{sdk}/bin/llvm-ar",
  "CFLAGS_wasm32_wasip1" => "--sysroot=#{sysroot} #{emulated} -I#{headers} -I#{arch_headers}"
)

# magnus wraps `waitpid`, for which this target has no exit status to convert
system("cargo", "fetch", "--target", "wasm32-wasip1", "--manifest-path", manifest, exception: true)
FileUtils.cp_r(Dir["#{ENV.fetch("CARGO_HOME")}/registry/src/*/magnus-0.8.2"].fetch(0), "#{work}/magnus")
edit "#{work}/magnus/src/process.rs", "ExitStatus::from_raw(status as _)" => "{ let _ = status; ExitStatus::default() }"

system(environment, "cargo", "build", "--release", "--target", "wasm32-wasip1", "--manifest-path", manifest,
  "--config", %(patch.crates-io.magnus.path="#{work}/magnus"), exception: true)

# wasi-vfs is written in Rust too, and this is the one symbol of the standard library whose name is not made unique.
# A name of the same length keeps the offsets in the file right.
library = "#{work}/target/wasm32-wasip1/release/libcommonmarker.a"
File.binwrite(library, File.binread(library).gsub("rust_eh_personality", "cmrk_eh_personality"))

$target = "commonmarker/commonmarker" # rbwasm reads it
File.write("Makefile", ".PHONY: clean static install-rb\nclean static install-rb:\n\t@true\n")
system("#{sdk}/bin/clang", "--sysroot=#{sysroot}", "-O2", "-c", "/work/commonmarker/pthread_keys.c", "-o", "pthread_keys.o", exception: true)
File.write("link.filelist", [library, "#{Dir.pwd}/pthread_keys.o"].join("\n"))
