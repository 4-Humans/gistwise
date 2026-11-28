/**
 * Turns the published model files into the small table GistWise keeps:
 * the int8 ONNX file of sentence-transformers/static-similarity-mrl-multilingual-v1 and its tokenizer.json.
 * The model is a table of word-piece vectors; a text's vector is the mean of its pieces' vectors.
 * Only the first 256 numbers of each vector are kept (the model was trained so that they stand on their own),
 * as signed bytes: the shared scale of the int8 file does not change the angle between vectors.
 */

export const MEANING_DIMS = 256;
const MAGIC = 0x314d5747; // "GWM1"

interface Tensor {
	name: string;
	dims: number[];
	type: number;
	raw: Uint8Array | null;
	int32: number[];
}

class Reader {
	pos: number;
	constructor(
		private buf: Uint8Array,
		start: number,
		readonly end: number,
	) {
		this.pos = start;
	}
	varint(): number {
		let x = 0;
		let mul = 1;
		for (;;) {
			const b = this.buf[this.pos++];
			if (b === undefined) throw new Error("model file is cut off");
			x += (b & 0x7f) * mul;
			if (b < 0x80) return x;
			mul *= 128;
		}
	}
	/** Field number, wire type; null at the end. */
	tag(): [number, number] | null {
		if (this.pos >= this.end) return null;
		const t = this.varint();
		return [Math.floor(t / 8), t % 8];
	}
	skip(wire: number): void {
		if (wire === 0) this.varint();
		else if (wire === 1) this.pos += 8;
		else if (wire === 2) {
			const n = this.varint();
			this.pos += n;
		}
		else if (wire === 5) this.pos += 4;
		else throw new Error("model file has an unknown field");
	}
	/** Start and end of a length-delimited field. */
	slice(): [number, number] {
		const n = this.varint();
		const s = this.pos;
		this.pos += n;
		if (this.pos > this.end) throw new Error("model file is cut off");
		return [s, this.pos];
	}
}

function readTensor(buf: Uint8Array, start: number, end: number): Tensor {
	const r = new Reader(buf, start, end);
	const t: Tensor = { name: "", dims: [], type: 0, raw: null, int32: [] };
	for (let f = r.tag(); f; f = r.tag()) {
		const [field, wire] = f;
		if (field === 1 && wire === 0) t.dims.push(r.varint());
		else if (field === 1 && wire === 2) {
			const [s, e] = r.slice();
			const p = new Reader(buf, s, e);
			while (p.pos < e) t.dims.push(p.varint());
		} else if (field === 2 && wire === 0) t.type = r.varint();
		else if (field === 5 && wire === 0) t.int32.push(r.varint());
		else if (field === 5 && wire === 2) {
			const [s, e] = r.slice();
			const p = new Reader(buf, s, e);
			while (p.pos < e) t.int32.push(p.varint());
		} else if (field === 8 && wire === 2) {
			const [s, e] = r.slice();
			t.name = new TextDecoder().decode(buf.subarray(s, e));
		} else if (field === 9 && wire === 2) {
			const [s, e] = r.slice();
			t.raw = buf.subarray(s, e);
		} else r.skip(wire);
	}
	return t;
}

/** The weights stored in an ONNX file (ModelProto.graph.initializer), by name. */
function initializers(buf: Uint8Array): Map<string, Tensor> {
	const out = new Map<string, Tensor>();
	const model = new Reader(buf, 0, buf.length);
	for (let f = model.tag(); f; f = model.tag()) {
		if (f[0] !== 7 || f[1] !== 2) {
			model.skip(f[1]);
			continue;
		}
		const [gs, ge] = model.slice();
		const graph = new Reader(buf, gs, ge);
		for (let g = graph.tag(); g; g = graph.tag()) {
			if (g[0] !== 5 || g[1] !== 2) {
				graph.skip(g[1]);
				continue;
			}
			const [ts, te] = graph.slice();
			const t = readTensor(buf, ts, te);
			out.set(t.name, t);
		}
	}
	return out;
}

/** Word pieces in id order, from tokenizer.json. */
export function vocabFromTokenizer(json: string): string[] {
	const data = JSON.parse(json) as { model?: { type?: string; vocab?: Record<string, number> } };
	const vocab = data.model?.vocab;
	if (data.model?.type !== "WordPiece" || !vocab) throw new Error("tokenizer.json is not a WordPiece tokenizer");
	const list: string[] = [];
	for (const [piece, id] of Object.entries(vocab)) list[id] = piece;
	for (let i = 0; i < list.length; i++) if (list[i] === undefined || list[i]?.includes("\n")) throw new Error("tokenizer.json has a gap in its word pieces");
	return list;
}

/**
 * The file GistWise keeps: "GWM1", dims, piece count, length of the pieces' text,
 * the pieces joined by line breaks, then dims signed bytes for every piece.
 */
export function buildMeaningFile(onnx: Uint8Array, tokenizerJson: string, dims = MEANING_DIMS): Uint8Array<ArrayBuffer> {
	const vocab = vocabFromTokenizer(tokenizerJson);
	const w = initializers(onnx);
	const q = w.get("embedding.weight_quantized");
	const zp = w.get("embedding.weight_zero_point");
	if (!q?.raw || q.type !== 2 || q.dims.length !== 2) throw new Error("model file has no int8 word table");
	const [rows, width] = q.dims as [number, number];
	if (rows !== vocab.length || width < dims || q.raw.length !== rows * width) throw new Error("model file does not match its tokenizer");
	const zero = zp?.raw?.[0] ?? zp?.int32[0] ?? 0;
	const text = new TextEncoder().encode(vocab.join("\n"));
	const head = 16;
	const out = new Uint8Array(head + text.length + rows * dims);
	const view = new DataView(out.buffer);
	view.setUint32(0, MAGIC, true);
	view.setUint32(4, dims, true);
	view.setUint32(8, rows, true);
	view.setUint32(12, text.length, true);
	out.set(text, head);
	const table = new Int8Array(out.buffer, head + text.length, rows * dims);
	for (let i = 0; i < rows; i++) {
		const from = i * width;
		const to = i * dims;
		for (let d = 0; d < dims; d++) table[to + d] = (q.raw[from + d] ?? zero) - zero;
	}
	return out;
}

export interface MeaningTable {
	dims: number;
	vocab: string[];
	table: Int8Array;
}

export function readMeaningFile(data: ArrayBuffer | Uint8Array): MeaningTable {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 16 || view.getUint32(0, true) !== MAGIC) throw new Error("not a GistWise model file");
	const dims = view.getUint32(4, true);
	const rows = view.getUint32(8, true);
	const len = view.getUint32(12, true);
	if (bytes.length !== 16 + len + rows * dims) throw new Error("model file is damaged");
	const vocab = new TextDecoder().decode(bytes.subarray(16, 16 + len)).split("\n");
	if (vocab.length !== rows) throw new Error("model file is damaged");
	const table = new Int8Array(bytes.buffer, bytes.byteOffset + 16 + len, rows * dims);
	return { dims, vocab, table };
}
