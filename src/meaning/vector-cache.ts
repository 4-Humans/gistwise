/**
 * Vectors the precise model has already read, by a hash of the text. A transformer takes milliseconds per part,
 * so the vectors are kept on disk: when Obsidian starts again, only new and changed parts are read.
 * File: "GWV1", model name, dimensions, count, then for each text its hash (float64) and its vector (signed bytes).
 */
const MAGIC = 0x31565747; // "GWV1"

/** A 53-bit hash of a text: two 32-bit FNV-1a hashes with different seeds, put together. */
export function textKey(text: string): number {
	let a = 0x811c9dc5;
	let b = 0x01000193 ^ text.length;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b ^ c, 0x5bd1e995);
		b ^= b >>> 15;
	}
	return (a >>> 0) * 0x200000 + ((b >>> 0) & 0x1fffff);
}

export class VectorCache {
	private map = new Map<number, Int8Array>();
	private used = new Set<number>();
	/** Changed since it was read from disk or last saved. */
	dirty = false;

	constructor(
		readonly model: string,
		readonly dims: number,
	) {}

	get size(): number {
		return this.map.size;
	}

	get(text: string): Int8Array | undefined {
		const k = textKey(text);
		const v = this.map.get(k);
		if (v) this.used.add(k);
		return v;
	}

	/** Whether the text was read before, without counting it as asked for. */
	has(text: string): boolean {
		return this.map.has(textKey(text));
	}

	set(text: string, v: Int8Array): void {
		const k = textKey(text);
		this.map.set(k, v);
		this.used.add(k);
		this.dirty = true;
	}

	/** Forgets vectors of texts not asked for since the cache was read: notes changed or removed. */
	prune(): void {
		for (const k of this.map.keys()) {
			if (!this.used.has(k)) {
				this.map.delete(k);
				this.dirty = true;
			}
		}
	}

	toBytes(): Uint8Array {
		const name = new TextEncoder().encode(this.model);
		const head = 4 + 2 + name.length + 4 + 4;
		const pad = (8 - (head % 8)) % 8;
		const each = 8 + this.dims;
		const buf = new ArrayBuffer(head + pad + this.map.size * each);
		const dv = new DataView(buf);
		const bytes = new Uint8Array(buf);
		dv.setUint32(0, MAGIC, true);
		dv.setUint16(4, name.length, true);
		bytes.set(name, 6);
		dv.setUint32(6 + name.length, this.dims, true);
		dv.setUint32(10 + name.length, this.map.size, true);
		let at = head + pad;
		for (const [k, v] of this.map) {
			dv.setFloat64(at, k, true);
			bytes.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), at + 8);
			at += each;
		}
		this.dirty = false;
		return bytes;
	}

	/** Reads a saved cache; one from another model, or a damaged one, gives an empty cache. */
	static fromBytes(model: string, dims: number, data: ArrayBuffer | Uint8Array | null): VectorCache {
		const c = new VectorCache(model, dims);
		if (!data) return c;
		try {
			const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
			const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			if (dv.getUint32(0, true) !== MAGIC) return c;
			const n = dv.getUint16(4, true);
			if (new TextDecoder().decode(bytes.subarray(6, 6 + n)) !== model) return c;
			if (dv.getUint32(6 + n, true) !== dims) return c;
			const count = dv.getUint32(10 + n, true);
			const head = 14 + n;
			const each = 8 + dims;
			let at = head + ((8 - (head % 8)) % 8);
			if (at + count * each > bytes.byteLength) return c;
			for (let i = 0; i < count; i++) {
				// A copy of the bytes: in Node a file's buffer may be a view on a larger shared one.
				c.map.set(dv.getFloat64(at, true), new Int8Array(bytes.buffer, bytes.byteOffset + at + 8, dims).slice());
				at += each;
			}
		} catch {
			return new VectorCache(model, dims);
		}
		return c;
	}
}
