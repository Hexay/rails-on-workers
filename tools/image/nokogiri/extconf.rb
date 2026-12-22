# Replaces nokogiri's extconf.rb in the wasm build: its own probes by running programs and downloads through gems.
require "mkmf"

gem_dir = File.expand_path("../..", __dir__)
sdk = File.expand_path("../..", RbConfig::CONFIG["CC"].split.first)
libs = File.expand_path("../../nokogiri-libs", sdk)
system("bash", "/work/nokogiri/build-libs.sh", sdk, gem_dir, libs, exception: true)

gumbo = "#{gem_dir}/gumbo-parser/src"
$INCFLAGS << " -I#{__dir__} -I#{gumbo} -I#{libs}/include -I#{libs}/include/libxml2"
$VPATH << gumbo
$srcs = Dir["#{__dir__}/*.c", "#{gumbo}/*.c"]
$CFLAGS << " -O2 -std=gnu99"
# what nokogiri would have detected in the libxml2 it pins
%w[XMLCTXTSETOPTIONS XMLSWITCHENCODINGNAME XMLADDIDSAFE RB_CATEGORY_WARNING].each { |name| $defs << "-DHAVE_#{name}" }
$defs << %(-DNOKOGIRI_OTHER_LIBRARY_VERSIONS=\\"\\")

create_makefile("nokogiri/nokogiri")
# rbwasm links whatever this file lists
File.write("link.filelist", ["#{Dir.pwd}/nokogiri.a", *%w[exslt xslt xml2].map { |l| "#{libs}/lib/lib#{l}.a" }].join("\n"))
