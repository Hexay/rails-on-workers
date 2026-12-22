import snapshot from "../build/image/snapshot.wasm";
import memoryBlob from "../build/image/snapshot.memory.bin";
import lazyIndex from "../build/image/snapshot.lazyfs.json";
import lazyBlob from "../build/image/snapshot.lazyfs.bin";
import meta from "../build/image/snapshot.meta.json";
import { railsApp, unrouted } from "./worker.mjs";

export const RailsApp = railsApp({ snapshot, memoryBlob, lazyIndex, lazyBlob, meta });
export default unrouted;
