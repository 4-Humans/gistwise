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
		// The tokenizer first: its peak passes before the model's memory is taken, and that memory is never given back.
		const tok = makeTokenizer(f);
		const { session, words } = await openModel(f);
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
		// The tensors live in WebAssembly's memory: they are freed also when the model fails.
		let res: ort.InferenceSession.OnnxValueMapType | null = null;
		let v: Float32Array;
		try {
			res = await this.session.run(feeds);
			const h = res.last_hidden_state ?? res[this.session.outputNames[0] ?? ""];
			if (!h) throw new Error("the model gave no output");
			const dim = h.dims[2] ?? 0;
			const data = h.data as Float32Array;
			v = new Float32Array(dim);
			for (let t = 0; t < n; t++) for (let i = 0; i < dim; i++) v[i] = (v[i] ?? 0) + (data[t * dim + i] ?? 0);
		} finally {
			for (const k of Object.keys(feeds)) feeds[k]?.dispose();
			if (res) for (const k of Object.keys(res)) res[k]?.dispose();
		}
		const dim = v.length;
		let s = 0;
		for (let i = 0; i < dim; i++) s += (v[i] ?? 0) * (v[i] ?? 0);
		s = 1 / Math.sqrt(s || 1);
		for (let i = 0; i < dim; i++) v[i] = (v[i] ?? 0) * s;
		return v;
	}
}

/** Reads the tokenizer and lets go of its file; the merges are kept by word numbers (see slimTokenizer). */
function makeTokenizer(f: PreciseFiles): Tokenizer {
	const src = f.tokenizer;
	f.tokenizer = null;
	const json = JSON.parse(typeof src === "string" ? src : new TextDecoder().decode(src ?? new Uint8Array(0))) as { model?: { type?: string; merges?: unknown } };
	// Without its merges the tokenizer builds no text keys for them; they are put back by number right after.
	const merges = json.model?.type === "BPE" && Array.isArray(json.model.merges) ? (json.model.merges as unknown[]) : null;
	if (merges && json.model) json.model.merges = [];
	const tok = new Tokenizer(json, JSON.parse(f.tokenizerConfig || "{}") as object);
	if (merges) slimTokenizer(tok, merges);
	return tok;
}

/** The model, without its word table when it is built for that (see precise-split.ts); the file's bytes are let go of first. */
async function openModel(f: PreciseFiles): Promise<{ session: ort.InferenceSession; words: SplitModel | null }> {
	let bytes: Uint8Array | null = f.model instanceof Uint8Array ? f.model : new Uint8Array(f.model ?? new ArrayBuffer(0));
	f.model = null;
	const words = splitModel(bytes);
	let model: Uint8Array = words ? words.model : bytes;
	bytes = null;
	if (words) words.model = new Uint8Array(0);
	const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
	model = new Uint8Array(0);
	return { session, words };
}

interface BpeNode {
	token: string;
	bias: number;
	score?: number;
	next: BpeNode | null;
}

interface BpeModel {
	tokens_to_ids?: unknown;
	bpe_ranks?: unknown;
	merges?: unknown;
	config?: Record<string, unknown>;
	add_node?: unknown;
}

/**
 * The tokenizer keeps what it was made from: the whole tokenizer.json (256,000 words, 580,000 merges)
 * and the merges once more as text keys, about 250 MB in all. What encoding needs is kept, in less room:
 * a merge is found by the two words' numbers instead of by their text. Tokens come out exactly the same.
 * If the tokenizer is not built the way this expects, it is left as it is.
 */
export function slimTokenizer(tok: Tokenizer, given?: unknown[]): void {
	const t = tok as unknown as { tokenizer?: Record<string, unknown>; model?: BpeModel };
	const model = t.model;
	if (!model || !(model.tokens_to_ids instanceof Map) || !(model.bpe_ranks instanceof Map) || !Array.isArray(model.merges)) return;
	const merges = given ?? (model.merges as unknown[]);
	// The text keys go first, so they and the numbers are not held at once.
	model.bpe_ranks = new Map();
	model.merges = [];
	const ids = model.tokens_to_ids as Map<string, number>;
	let size = 0;
	for (const id of ids.values()) if (id >= size) size = id + 1;
	const ranks = new Map<number, number>();
	/** Merges of pieces that are not words of their own (none in a well-made tokenizer), by text as before. */
	const odd = new Map<string, number>();
	for (let i = 0; i < merges.length; i++) {
		const m = merges[i];
		const [a, b] = Array.isArray(m) ? (m as string[]) : String(m).split(" ", 2);
		const ia = ids.get(a ?? "");
		const ib = ids.get(b ?? "");
		// A merge listed twice counts at its last place, as in the tokenizer itself.
		if (ia !== undefined && ib !== undefined) ranks.set(ia * size + ib, i);
		else odd.set(JSON.stringify([a, b]), i);
	}
	model.add_node = (queue: { push(n: BpeNode): void }, node: BpeNode): void => {
		const next = node.next;
		if (!next) return;
		const ia = ids.get(node.token);
		const ib = ids.get(next.token);
		let rank = ia !== undefined && ib !== undefined ? ranks.get(ia * size + ib) : undefined;
		if (rank === undefined && odd.size) rank = odd.get(JSON.stringify([node.token, next.token]));
		if (rank !== undefined) {
			node.score = rank + node.bias;
			queue.push(node);
		}
	};
	merges.length = 0;
	if (model.config) model.config = { ...model.config, vocab: undefined, merges: undefined };
	if (t.tokenizer) t.tokenizer = { ...t.tokenizer, model: undefined };
}
