import { PreciseCore, PreciseFiles } from "./precise-core";

/**
 * Runs the precise model in a worker of its own, so Obsidian stays responsive while notes are read.
 * Built separately and carried inside the plugin as text (see esbuild.config.mjs).
 */
type Request = { id: number; type: "load"; files: PreciseFiles } | { id: number; type: "embed"; texts: string[] };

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
				core = await PreciseCore.load(m.files);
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
