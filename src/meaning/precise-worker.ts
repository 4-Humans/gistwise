import { PreciseCore, PreciseFiles } from "./precise-core";
import { unpack } from "./unpack";

/**
 * Runs the precise model in a worker of its own, so Obsidian stays responsive while notes are read.
 * Built separately and carried inside the plugin as text (see esbuild.config.mjs).
 */
/** ONNX Runtime's WebAssembly comes packed (see unpack.ts) and is unpacked here, off Obsidian's main thread. */
type Load = Omit<PreciseFiles, "wasm"> & { wasmPacked: string; wasmSize: number };
type Request = { id: number; type: "load"; files: Load } | { id: number; type: "embed"; texts: string[] };

interface WorkerScope {
	onmessage: ((e: MessageEvent<Request>) => void) | null;
	postMessage(message: unknown, transfer?: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;
let core: PreciseCore | null = null;
/** One request at a time: the model's session does not run two texts at once. */
let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e) => {
	const m = e.data;
	queue = queue.then(async () => {
		try {
			if (m.type === "load") {
				const { wasmPacked, wasmSize, ...rest } = m.files;
				core = await PreciseCore.load({ ...rest, wasm: unpack(wasmPacked, wasmSize) });
				scope.postMessage({ id: m.id, dims: core.dims });
			} else {
				if (!core) throw new Error("the model is not loaded");
				const vecs = await core.embed(m.texts);
				scope.postMessage({ id: m.id, vecs }, vecs.map((v) => v.buffer));
			}
		} catch (err) {
			scope.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) });
		}
	});
};
