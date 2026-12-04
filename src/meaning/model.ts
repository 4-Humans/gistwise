import { MeaningTable, readMeaningFile } from "./convert";
import { WordPiece } from "./wordpiece";

/** Something that turns a text into a vector of unit length; null when it has no words the model knows. */
export interface Embedder {
	readonly dims: number;
	/** Models that run right here read texts with this; one that runs elsewhere (a worker) leaves it out and is fed with Engine.putVectors. */
	embed?(text: string): Float32Array | null;
	/** For a model that runs elsewhere: the text a part of a note is read as, with what the note is about. */
	partText?(about: string, text: string): string;
	/** A part of a note, read together with what the note is about (title, aliases, tags, description). */
	embedPart?(about: string, text: string): Float32Array | null;
	/** A query, when the model reads queries differently from notes. */
	embedQuery?(text: string): Float32Array | null;
	/** Reads a section whole (its headings, then its text) instead of each paragraph: a transformer understands a part better with what is around it. */
	readonly bySection?: boolean;
	/** How much the place by words counts next to the place by meaning, when every word is found and when only some are. */
	readonly wordsWeight?: { all: number; some: number };
	/** How cosines of this model turn into percentages: points [cosine, percent], rising. */
	readonly scale?: [number, number][];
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

	/** How much the note's title and description weigh against the part's own words, when a part is read. */
	aboutWeight = 0.4;

	embedPart(about: string, text: string): Float32Array | null {
		const t = this.embed(text);
		if (!about || this.aboutWeight === 0) return t;
		const a = this.embed(about);
		if (!t || !a) return t ?? a;
		const v = new Float32Array(this.dims);
		let s = 0;
		for (let i = 0; i < v.length; i++) {
			v[i] = (t[i] ?? 0) + this.aboutWeight * (a[i] ?? 0);
			s += (v[i] ?? 0) * (v[i] ?? 0);
		}
		s = 1 / Math.sqrt(s || 1);
		for (let i = 0; i < v.length; i++) v[i] = (v[i] ?? 0) * s;
		return v;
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
