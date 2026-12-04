/**
 * Takes the word table out of the precise model's ONNX file, so the model needs far less memory.
 *
 * The model keeps its 256,000 × 384 word table as signed bytes with a scale per row (about 100 MB).
 * Given to ONNX Runtime whole, the table ends up in WebAssembly's memory up to three times (the file,
 * the parsed model, the session), and that memory never shrinks: about 1 GB in all, more than a phone
 * lets an app keep. Here the table stays in one compact copy in JavaScript, the few rows a text needs
 * are turned into numbers the same way the model does (byte × the row's scale), and the rest of the
 * model gets them as its input. The numbers that come out are the same, bit for bit.
 *
 * Pure byte work on the ONNX protobuf: nothing is decoded that is not needed.
 */

export interface SplitModel {
	/** The ONNX file without the word table; its input `embeds` takes the words' vectors. */
	model: Uint8Array;
	embeds: string;
	/** Row after row, `dims` signed bytes each. */
	table: Int8Array;
	scale: Float32Array;
	dims: number;
}

/** A field of a protobuf message: its number, wire type, where it starts (with the tag) and where its value lies. */
interface Field {
	n: number;
	wire: number;
	start: number;
	end: number;
	/** The varint value (wire 0), or the bytes of a length-delimited value (wire 2). */
	value: number;
	from: number;
	to: number;
}

function varint(b: Uint8Array, p: { i: number }): number {
	let x = 0;
	let mul = 1;
	for (;;) {
		const c = b[p.i++];
		if (c === undefined) throw new Error("model file is cut off");
		x += (c & 0x7f) * mul;
		if (c < 0x80) return x;
		mul *= 128;
	}
}

function fields(b: Uint8Array, from: number, to: number): Field[] {
	const out: Field[] = [];
	const p = { i: from };
	while (p.i < to) {
		const start = p.i;
		const tag = varint(b, p);
		const n = Math.floor(tag / 8);
		const wire = tag % 8;
		let value = 0;
		let vf = 0;
		let vt = 0;
		if (wire === 0) value = varint(b, p);
		else if (wire === 1) p.i += 8;
		else if (wire === 5) p.i += 4;
		else if (wire === 2) {
			const len = varint(b, p);
			vf = p.i;
			vt = p.i + len;
			p.i = vt;
		} else throw new Error("model file has an unknown field");
		if (p.i > to) throw new Error("model file is cut off");
		out.push({ n, wire, start, end: p.i, value, from: vf, to: vt });
	}
	return out;
}

const decoder = new TextDecoder();
const text = (b: Uint8Array, f: Field): string => decoder.decode(b.subarray(f.from, f.to));

function writeVarint(out: number[], x: number): void {
	while (x >= 0x80) {
		out.push((x % 128) | 0x80);
		x = Math.floor(x / 128);
	}
	out.push(x);
}

/** A length-delimited field: tag, length, then the parts as they are. */
function lengthField(n: number, parts: Uint8Array[]): Uint8Array[] {
	const head: number[] = [];
	writeVarint(head, n * 8 + 2);
	writeVarint(
		head,
		parts.reduce((s, x) => s + x.length, 0),
	);
	return [Uint8Array.from(head), ...parts];
}

function varintField(n: number, x: number): Uint8Array {
	const out: number[] = [];
	writeVarint(out, n * 8);
	writeVarint(out, x);
	return Uint8Array.from(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
	let at = 0;
	for (const x of parts) {
		out.set(x, at);
		at += x.length;
	}
	return out;
}

interface Node {
	field: Field;
	op: string;
	inputs: string[];
	outputs: string[];
}

interface Init {
	field: Field;
	name: string;
	dims: number[];
	type: number;
	raw: Field | undefined;
	floats: Field | undefined;
}

const INT8 = 3;
const FLOAT = 1;
/** What may compute a row's scale from the word numbers: picking it, and shaping it for the multiplication. */
const SCALE_OPS = new Set(["Gather", "Unsqueeze", "Reshape", "Squeeze", "Cast", "Constant"]);

/** The model without its word table, or null when the file is not built the way this expects (then it is used whole). */
export function splitModel(b: Uint8Array): SplitModel | null {
	const top = fields(b, 0, b.length);
	const graphField = top.find((f) => f.n === 7 && f.wire === 2);
	if (!graphField) return null;
	const graph = fields(b, graphField.from, graphField.to);

	const nodes: Node[] = graph
		.filter((f) => f.n === 1 && f.wire === 2)
		.map((field) => {
			const nf = fields(b, field.from, field.to);
			return {
				field,
				op: text(b, nf.find((f) => f.n === 4) ?? field),
				inputs: nf.filter((f) => f.n === 1).map((f) => text(b, f)),
				outputs: nf.filter((f) => f.n === 2).map((f) => text(b, f)),
			};
		});
	const inits = new Map<string, Init>();
	for (const field of graph.filter((f) => f.n === 5 && f.wire === 2)) {
		const tf = fields(b, field.from, field.to);
		const nameField = tf.find((f) => f.n === 8);
		if (!nameField) continue;
		const dims: number[] = [];
		for (const f of tf.filter((f) => f.n === 1)) {
			if (f.wire === 0) dims.push(f.value);
			else {
				const p = { i: f.from };
				while (p.i < f.to) dims.push(varint(b, p));
			}
		}
		const name = text(b, nameField);
		inits.set(name, { field, name, dims, type: tf.find((f) => f.n === 2)?.value ?? 0, raw: tf.find((f) => f.n === 9 && f.wire === 2), floats: tf.find((f) => f.n === 4 && f.wire === 2) });
	}
	const inputFields = graph.filter((f) => f.n === 11 && f.wire === 2);
	const inputName = (f: Field): string => {
		const nameField = fields(b, f.from, f.to).find((x) => x.n === 1);
		return nameField ? text(b, nameField) : "";
	};
	const graphInputs = new Set(inputFields.map(inputName));
	const graphOutputs = new Set(graph.filter((f) => f.n === 12 && f.wire === 2).map(inputName));
	const producer = new Map<string, Node>();
	for (const n of nodes) for (const o of n.outputs) producer.set(o, n);
	const users = (name: string): Node[] => nodes.filter((n) => n.inputs.includes(name));

	// Gather(table, word numbers) → Cast → Mul(·, scale of the row) gives the words' vectors.
	const gather = nodes.find((n) => {
		const t = inits.get(n.inputs[0] ?? "");
		return n.op === "Gather" && t?.type === INT8 && t.dims.length === 2 && t.raw !== undefined && graphInputs.has(n.inputs[1] ?? "");
	});
	if (!gather) return null;
	const tableInit = inits.get(gather.inputs[0] ?? "");
	const ids = gather.inputs[1] ?? "";
	const cast = users(gather.outputs[0] ?? "");
	if (!tableInit || cast.length !== 1 || cast[0]?.op !== "Cast") return null;
	const mul = users(cast[0].outputs[0] ?? "");
	if (mul.length !== 1 || mul[0]?.op !== "Mul") return null;
	const embeds = mul[0].outputs[0] ?? "";
	if (!embeds || graphOutputs.has(embeds)) return null;
	const scaleName = mul[0].inputs.find((x) => x !== cast[0]?.outputs[0]) ?? "";
	const [vocab, dims] = tableInit.dims as [number, number];

	// Everything that computes the scale goes too; it must start from one float list with a number per row.
	const removed = new Set<Node>([gather, cast[0], mul[0]]);
	const stack = [scaleName];
	let scaleInit: Init | null = null;
	while (stack.length) {
		const name = stack.pop() ?? "";
		const init = inits.get(name);
		if (init) {
			if (init.type === FLOAT && init.dims.reduce((s, d) => s * d, 1) === vocab) {
				if (scaleInit && scaleInit !== init) return null;
				scaleInit = init;
			}
			continue;
		}
		if (name === ids || graphInputs.has(name)) continue;
		const p = producer.get(name);
		if (!p) return null;
		if (!SCALE_OPS.has(p.op)) return null;
		if (removed.has(p)) continue;
		removed.add(p);
		stack.push(...p.inputs.filter((x) => x));
	}
	if (!scaleInit || (!scaleInit.raw && !scaleInit.floats)) return null;
	// A node the rest of the model still needs (a shared constant, say) stays; the table's own three must go.
	const core = new Set<Node>([gather, cast[0], mul[0]]);
	for (let again = true; again; ) {
		again = false;
		for (const n of removed) {
			const needed = n.outputs.some((o) => o !== embeds && (graphOutputs.has(o) || users(o).some((u) => !removed.has(u))));
			if (!needed) continue;
			if (core.has(n)) return null;
			removed.delete(n);
			again = true;
		}
	}
	const kept = nodes.filter((n) => !removed.has(n));
	const stillUsed = new Set(kept.flatMap((n) => n.inputs));
	const dropInits = new Set([...inits.values()].filter((i) => !stillUsed.has(i.name) && !graphOutputs.has(i.name)));
	if (!dropInits.has(tableInit)) return null;

	// The words' vectors come in as an input: float, [batch, words, dims].
	const dim = (d: string | number): Uint8Array[] => lengthField(1, typeof d === "number" ? [varintField(1, d)] : lengthField(2, [new TextEncoder().encode(d)]));
	const shape = lengthField(2, [...dim("batch"), ...dim("words"), ...dim(dims)]);
	const tensorType = lengthField(1, [varintField(1, FLOAT), ...shape]);
	const valueInfo = lengthField(11, [...lengthField(1, [new TextEncoder().encode(embeds)]), ...lengthField(2, tensorType)]);

	const skip = new Set<Field>([...[...removed].map((n) => n.field), ...[...dropInits].map((i) => i.field)]);
	const dropNames = new Set([...dropInits].map((i) => i.name));
	for (const f of inputFields) if (dropNames.has(inputName(f))) skip.add(f);
	const graphParts = graph.filter((f) => !skip.has(f)).map((f) => b.subarray(f.start, f.end));
	const newGraph = lengthField(7, [...graphParts, ...valueInfo]);
	const model = concat([...top.filter((f) => f !== graphField).map((f) => b.subarray(f.start, f.end)), ...newGraph]);

	const raw = tableInit.raw;
	if (!raw || raw.to - raw.from !== vocab * dims) return null;
	// Copies of their own (not views into the file), so the file's bytes can be let go of.
	const copy = (from: number, to: number): Uint8Array => {
		const x = new Uint8Array(to - from);
		x.set(b.subarray(from, to));
		return x;
	};
	const table = new Int8Array(copy(raw.from, raw.to).buffer);
	const sf = scaleInit.raw ?? scaleInit.floats;
	if (!sf || sf.to - sf.from !== vocab * 4) return null;
	const bytes = copy(sf.from, sf.to);
	const view = new DataView(bytes.buffer);
	const scale = new Float32Array(vocab);
	for (let i = 0; i < vocab; i++) scale[i] = view.getFloat32(i * 4, true);
	return { model, embeds, table, scale, dims };
}

/** The words' vectors the way the model makes them: the row's byte times the row's scale, in 32-bit floats. */
export function wordVectors(s: SplitModel, ids: readonly number[]): Float32Array {
	const d = s.dims;
	const out = new Float32Array(ids.length * d);
	for (let t = 0; t < ids.length; t++) {
		const id = ids[t] ?? 0;
		const k = s.scale[id] ?? 0;
		const row = id * d;
		for (let i = 0; i < d; i++) out[t * d + i] = (s.table[row + i] ?? 0) * k;
	}
	return out;
}
