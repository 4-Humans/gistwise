import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web/wasm";

/**
 * The more precise model for search by meaning: a small transformer (hotchpotch/bekko-embedding-v1-a8m, MIT),
 * run by ONNX Runtime for the web (MIT) in WebAssembly. A text's vector is the mean of its tokens' vectors.
 * The same code runs in the plugin's worker and in the command line tool.
 */

/** Longer texts are cut to this many tokens: a part's meaning is in its beginning, and time grows with length. */
export const PRECISE_MAX_TOKENS = 256;

export interface PreciseFiles {
	/** ONNX Runtime's WebAssembly, the build that comes with the plugin. */
	wasm: ArrayBuffer | Uint8Array;
	model: ArrayBuffer | Uint8Array;
	/** tokenizer.json and tokenizer_config.json, as text. */
	tokenizer: string;
	tokenizerConfig: string;
}

export class PreciseCore {
	private constructor(
		private session: ort.InferenceSession,
		private tok: Tokenizer,
		readonly dims: number,
	) {}

	static async load(f: PreciseFiles): Promise<PreciseCore> {
		ort.env.wasm.wasmBinary = f.wasm instanceof Uint8Array ? f.wasm : new Uint8Array(f.wasm);
		// One thread and no helper worker: the plugin already runs this in a worker of its own.
		ort.env.wasm.numThreads = 1;
		ort.env.wasm.proxy = false;
		const model = f.model instanceof Uint8Array ? f.model : new Uint8Array(f.model);
		const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
		const tok = new Tokenizer(JSON.parse(f.tokenizer) as object, JSON.parse(f.tokenizerConfig || "{}") as object);
		const core = new PreciseCore(session, tok, 0);
		const probe = await core.run("a");
		return new PreciseCore(session, tok, probe.length);
	}

	/** Unit-length vectors of the texts, one after another (one at a time: no padding, so no time lost on it). */
	async embed(texts: string[]): Promise<Float32Array[]> {
		const out: Float32Array[] = [];
		for (const t of texts) out.push(await this.run(t));
		return out;
	}

	private async run(text: string): Promise<Float32Array> {
		let ids = this.tok.encode(text.length > 4000 ? text.slice(0, 4000) : text).ids;
		// Long texts are cut the way Transformers.js cuts them, which is how the model was measured on real notes.
		if (ids.length > PRECISE_MAX_TOKENS) ids = ids.slice(0, PRECISE_MAX_TOKENS);
		const n = ids.length;
		const ints = (f: (id: number) => number) => new ort.Tensor("int64", BigInt64Array.from(ids, (id) => BigInt(f(id))), [1, n]);
		const feeds: Record<string, ort.Tensor> = {};
		for (const name of this.session.inputNames) {
			if (name === "input_ids") feeds[name] = ints((id) => id);
			else if (name === "attention_mask") feeds[name] = ints(() => 1);
			else if (name === "token_type_ids") feeds[name] = ints(() => 0);
		}
		const res = await this.session.run(feeds);
		const h = res.last_hidden_state ?? res[this.session.outputNames[0] ?? ""];
		if (!h) throw new Error("the model gave no output");
		const dim = h.dims[2] ?? 0;
		const data = h.data as Float32Array;
		for (const k of Object.keys(feeds)) feeds[k]?.dispose();
		const v = new Float32Array(dim);
		for (let t = 0; t < n; t++) for (let i = 0; i < dim; i++) v[i] = (v[i] ?? 0) + (data[t * dim + i] ?? 0);
		for (const k of Object.keys(res)) res[k]?.dispose();
		let s = 0;
		for (let i = 0; i < dim; i++) s += (v[i] ?? 0) * (v[i] ?? 0);
		s = 1 / Math.sqrt(s || 1);
		for (let i = 0; i < dim; i++) v[i] = (v[i] ?? 0) * s;
		return v;
	}
}
