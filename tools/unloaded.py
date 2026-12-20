#!/usr/bin/env python3
"""Tally Ruby files on the load path that the snapshot did not load, per gem. usage: unloaded.py build-dir"""
import collections
import json
import os
import sys

build = sys.argv[1]
loaded = set(json.load(open(f"{build}/image/snapshot.wasm.loaded.json")))
unloaded = collections.Counter()
for base in ("bundle/gems", "usr/local/lib/ruby/3.4.0"):
    for d, _, files in os.walk(f"{build}/fs/{base}"):
        for f in files:
            rel = "/" + os.path.relpath(os.path.join(d, f), f"{build}/fs")
            if not rel.endswith(".rb") or rel in loaded:
                continue
            if base == "bundle/gems" and "/lib/" not in rel:
                continue
            key = rel.split("/")[3] if base == "bundle/gems" else "stdlib"
            unloaded[key] += os.path.getsize(os.path.join(d, f))
print(f"loaded features: {len(loaded)}, unloaded .rb: {sum(unloaded.values()) / 2**20:.1f} MiB")
for gem, size in unloaded.most_common(int(sys.argv[2]) if len(sys.argv) > 2 else 20):
    print(f"  {gem:34} {size / 2**20:5.2f} MiB")
