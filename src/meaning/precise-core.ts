import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web/wasm";
import { SplitModel, splitModel, wordVectors } from "./precise-split";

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
	model: ArrayBuffer | Uint8Array | null;
	/** tokenizer.json and tokenizer_config.json, as text or as the file's bytes. */
	tokenizer: string | ArrayBuffer | Uint8Array | null;
	tokenizerConfig: string;
}

export class PreciseCore {
	private constructor(
		private session: ort.InferenceSession,
		private tok: Tokenizer,
		/** The word table, kept here instead of in the model (see precise-split.ts); null when the model is used whole. */
		private words: SplitModel | null,
		readonly dims: number,
	) {}

	/**
	 * Loads the model and the tokenizer. The files' bytes are let go of as soon as they are read
	 * (the fields of `f` are emptied), so that memory can be given back before the next big step.
	 */
	static async load(f: PreciseFiles): Promise<PreciseCore> {
		ort.env.wasm.wasmBinary = f.wasm instanceof Uint8Array ? f.wasm : new Uint8Array(f.wasm);
		// One thread and no helper worker: the plugin already runs this in a worker of its own.
		ort.env.wasm.numThreads = 1;
		ort.env.wasm.proxy = false;
		if (!f.model || !f.tokenizer) throw new Error("the model files are missing");
		const bytes = f.model instanceof Uint8Array ? f.model : new Uint8Array(f.model);
		f.model = null;
		const words = splitModel(bytes);
		const session = await ort.InferenceSession.create(words ? words.model : bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
		if (words) words.model = new Uint8Array(0);
		const tokText = typeof f.tokenizer === "string" ? f.tokenizer : new TextDecoder().decode(f.tokenizer);
		f.tokenizer = null;
		const tok = new Tokenizer(JSON.parse(tokText) as object, JSON.parse(f.tokenizerConfig || "{}") as object);
		const core = new PreciseCore(session, tok, words, 0);
		const probe = await core.run("a");
		return new PreciseCore(session, tok, words, probe.length);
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
			if (this.words && name === this.words.embeds) feeds[name] = new ort.Tensor("float32", wordVectors(this.words, ids), [1, n, this.words.dims]);
			else if (name === "input_ids") feeds[name] = ints((id) => id);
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
