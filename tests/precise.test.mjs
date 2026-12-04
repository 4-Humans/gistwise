import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import { splitModel, wordVectors } from "./precise.bundle.mjs";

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
console.log("precise split: ok");
