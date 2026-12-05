import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import { brotliCompressSync, constants } from "node:zlib";
import { splitModel, wordVectors, slimTokenizer, Tokenizer, unpack } from "./precise.bundle.mjs";

// The word table taken out of the model gives the same numbers, bit for bit, as the model with it.
ort.env.wasm.wasmBinary = readFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm");
ort.env.wasm.numThreads = 1;
const file = new Uint8Array(readFileSync("tests/fixtures/word-table.onnx"));
const split = splitModel(file);
assert.ok(split, "the model is split");
assert.equal(split.dims, 8);
assert.equal(split.table.length, 50 * 8);
assert.equal(split.scale.length, 50);
assert.equal(split.embeds, "embeds");
assert.ok(split.model.length < file.length - 400, "the table is no longer in the model");

const whole = await ort.InferenceSession.create(file);
const part = await ort.InferenceSession.create(split.model);
assert.deepEqual([...part.inputNames].sort(), ["attention_mask", "embeds", "input_ids"].filter((x) => part.inputNames.includes(x)).sort());
assert.ok(part.inputNames.includes("embeds"));
for (const ids of [[1, 2, 3], [49, 0, 7, 7, 13], [5]]) {
	const ints = (f) => new ort.Tensor("int64", BigInt64Array.from(ids, (x) => BigInt(f(x))), [1, ids.length]);
	const a = await whole.run({ input_ids: ints((x) => x), attention_mask: ints(() => 1) });
	const feeds = { embeds: new ort.Tensor("float32", wordVectors(split, ids), [1, ids.length, 8]) };
	if (part.inputNames.includes("input_ids")) feeds.input_ids = ints((x) => x);
	if (part.inputNames.includes("attention_mask")) feeds.attention_mask = ints(() => 1);
	const b = await part.run(feeds);
	assert.deepEqual([...b.last_hidden_state.data], [...a.last_hidden_state.data], `same numbers for ${ids}`);
}

// A model built another way is used whole.
assert.equal(splitModel(new Uint8Array([0x3a, 0x00])), null);

// The slimmer tokenizer gives the same tokens. A small one built like the model's (Metaspace, byte fallback, merges).
const chars = [..."▁абвгдеёжзийклмнопрстуфхцчшщъыьэюяabcdefghijklmnopqrstuvwxyz"];
const vocab = { "<unk>": 0, "<s>": 1, "</s>": 2 };
for (let i = 0; i < 256; i++) vocab[`<0x${i.toString(16).toUpperCase().padStart(2, "0")}>`] = Object.keys(vocab).length;
for (const c of chars) vocab[c] = Object.keys(vocab).length;
const merges = [];
for (const w of ["▁с", "▁со", "▁сон", "▁и", "▁св", "▁све", "▁свет", "ет", "▁t", "▁th", "▁the", "▁d", "▁do", "▁dog", "ог", "▁с", "ер"]) {
	const parts = [...w];
	let left = parts[0];
	for (let i = 1; i < parts.length; i++) {
		const right = parts[i];
		if (!(left + right in vocab)) vocab[left + right] = Object.keys(vocab).length;
		merges.push([left, right]);
		left = left + right;
	}
}
merges.push(["Ω", "ω"]);
const json = () => ({
	version: "1.0",
	added_tokens: [{ id: 0, content: "<unk>", special: true, normalized: false, single_word: false, lstrip: false, rstrip: false }],
	normalizer: { type: "Replace", pattern: { String: " " }, content: "▁" },
	pre_tokenizer: { type: "Metaspace", replacement: "▁", prepend_scheme: "first", split: false },
	post_processor: null,
	decoder: null,
	model: { type: "BPE", vocab: { ...vocab }, merges: merges.map((m) => [...m]), unk_token: "<unk>", byte_fallback: true, ignore_merges: false },
});
const plain = new Tokenizer(json(), {});
const slim = new Tokenizer(json(), {});
slimTokenizer(slim);
assert.equal(slim.tokenizer.model, undefined, "the source is let go of");
// As the plugin loads it: built without its merges, which are then put back by number.
const bare = json();
const kept = bare.model.merges;
bare.model.merges = [];
const early = new Tokenizer(bare, {});
slimTokenizer(early, kept);
assert.equal(kept.length, 0, "the merges' text is let go of");
for (const text of ["сон и свет", "the dog", "Сон и свет, the dog dog", "сосна сон", "Ωω ж 😀 ёж", ""]) {
	assert.deepEqual(slim.encode(text).ids, plain.encode(text).ids, text);
	assert.deepEqual(early.encode(text).ids, plain.encode(text).ids, text);
	if (text === "сон и свет") assert.ok(plain.encode(text).tokens.includes("▁сон"), "the merges are used");
}

// ONNX Runtime's WebAssembly, packed as the build packs it and unpacked as the plugin does: byte for byte.
{
	const wasm = readFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm");
	const packed = brotliCompressSync(wasm, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: wasm.length } }).toString("base64");
	const out = unpack(packed, wasm.length);
	assert.ok(Buffer.from(out.buffer, out.byteOffset, out.byteLength).equals(wasm), "the WebAssembly comes back whole");
	assert.equal(out.buffer.byteLength, wasm.length, "its buffer is the file, with no second copy");
	assert.throws(() => unpack(packed, wasm.length + 1), /damaged/, "a wrong size is caught");
}
console.log("precise split: ok");
