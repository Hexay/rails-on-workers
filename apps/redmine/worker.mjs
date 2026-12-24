import snapshot from "../../build/apps/redmine/image/snapshot.wasm";
import memoryBlob from "../../build/apps/redmine/image/snapshot.memory.bin";
import lazyIndex from "../../build/apps/redmine/image/snapshot.lazyfs.json";
import lazyBlob from "../../build/apps/redmine/image/snapshot.lazyfs.bin";
import meta from "../../build/apps/redmine/image/snapshot.meta.json";
import { railsApp, unrouted } from "../../src/worker.mjs";

export const RailsApp = railsApp({ snapshot, memoryBlob, lazyIndex, lazyBlob, meta });
export default unrouted;
