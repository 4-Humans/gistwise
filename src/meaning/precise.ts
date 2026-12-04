import type { Embedder } from "./model";
import { PRECISE_BY_SECTION, PRECISE_SCALE, PRECISE_WORDS_WEIGHT, preciseText } from "./precise-info";

/** The worker that runs the precise model, built with the plugin and carried inside it as text (see esbuild.config.mjs). */
declare const GISTWISE_PRECISE_WORKER: string;
/**
 * ONNX Runtime's WebAssembly (onnxruntime-web, MIT), taken from the package at build time,
 * compressed (deflate) and written as base64. Its readable source is github.com/microsoft/onnxruntime.
 */
declare const GISTWISE_ORT_WASM: string;
/** Size of that WebAssembly once unpacked, to tell whether a copy on disk is this one. */
declare const GISTWISE_ORT_WASM_SIZE: number;

export const ORT_WASM_SIZE: number = GISTWISE_ORT_WASM_SIZE;

/** Unpacks the WebAssembly the plugin carries. */
export async function ortWasm(): Promise<ArrayBuffer> {
	const bin = Uint8Array.from(atob(GISTWISE_ORT_WASM), (c) => c.charCodeAt(0));
	const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	return await new Response(stream).arrayBuffer();
}

type Reply = { id: number; error?: string; dims?: number; vecs?: Float32Array[] };

/** The precise model, run in a worker: vectors come asynchronously, see MeaningLink.pump and MeaningLink.queryVectors. */
export class PreciseModel implements Embedder {
	readonly scale = PRECISE_SCALE;
	readonly bySection = PRECISE_BY_SECTION;
	readonly wordsWeight = PRECISE_WORDS_WEIGHT;
	private nextId = 1;
	private waiting = new Map<number, { ok: (r: Reply) => void; fail: (e: Error) => void }>();

	private constructor(
		private worker: Worker,
		private url: string,
		public dims: number,
	) {
		worker.onmessage = (e: MessageEvent<Reply>) => {
			const w = this.waiting.get(e.data.id);
			if (!w) return;
			this.waiting.delete(e.data.id);
			if (e.data.error !== undefined) w.fail(new Error(e.data.error));
			else w.ok(e.data);
		};
		worker.onerror = (e) => {
			for (const w of this.waiting.values()) w.fail(new Error(e.message || "worker failed"));
			this.waiting.clear();
		};
	}

	/** The files are handed over to the worker (not copied), so the buffers given here are empty afterwards. */
	static async start(files: { model: ArrayBuffer; tokenizer: ArrayBuffer; tokenizerConfig: string }): Promise<PreciseModel> {
		const url = URL.createObjectURL(new Blob([GISTWISE_PRECISE_WORKER], { type: "text/javascript" }));
		const m = new PreciseModel(new Worker(url, { name: "gistwise-meaning" }), url, 0);
		try {
			const wasm = await ortWasm();
			const r = await m.ask({ type: "load", files: { ...files, wasm } }, [wasm, files.model, files.tokenizer]);
			m.dims = r.dims ?? 0;
		} catch (e) {
			m.close();
			throw e;
		}
		return m;
	}

	partText(about: string, text: string): string {
		return preciseText(about, text);
	}

	async embedTexts(texts: string[]): Promise<Float32Array[]> {
		const r = await this.ask({ type: "embed", texts });
		return r.vecs ?? [];
	}

	close(): void {
		this.worker.terminate();
		URL.revokeObjectURL(this.url);
		for (const w of this.waiting.values()) w.fail(new Error("closed"));
		this.waiting.clear();
	}

	private ask(msg: object, transfer: Transferable[] = []): Promise<Reply> {
		const id = this.nextId++;
		return new Promise<Reply>((ok, fail) => {
			this.waiting.set(id, { ok, fail });
			this.worker.postMessage({ ...msg, id }, transfer);
		});
	}
}
