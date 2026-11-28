import { MeaningTable, readMeaningFile } from "./convert";
import { WordPiece } from "./wordpiece";

/** Something that turns a text into a vector of unit length; null when it has no words the model knows. */
export interface Embedder {
	readonly dims: number;
	embed(text: string): Float32Array | null;
}

/** Texts longer than this are cut: a paragraph's meaning is in its first thousands of letters. */
const MAX_TEXT = 4000;

/** The model GistWise uses for search by meaning: a table of word-piece vectors, a text's vector is their mean. */
export class StaticModel implements Embedder {
	readonly dims: number;
	private table: Int8Array;
	private pieces: WordPiece;

	constructor(t: MeaningTable) {
		this.dims = t.dims;
		this.table = t.table;
		this.pieces = new WordPiece(t.vocab);
	}

	static fromFile(data: ArrayBuffer | Uint8Array): StaticModel {
		return new StaticModel(readMeaningFile(data));
	}

	embed(text: string): Float32Array | null {
		const ids = this.pieces.encode(text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text);
		if (ids.length === 0) return null;
		const d = this.dims;
		const v = new Float32Array(d);
		for (const id of ids) {
			const at = id * d;
			for (let i = 0; i < d; i++) v[i] = (v[i] ?? 0) + (this.table[at + i] ?? 0);
		}
		let s = 0;
		for (let i = 0; i < d; i++) s += (v[i] ?? 0) * (v[i] ?? 0);
		if (s === 0) return null;
		s = 1 / Math.sqrt(s);
		for (let i = 0; i < d; i++) v[i] = (v[i] ?? 0) * s;
		return v;
	}
}
