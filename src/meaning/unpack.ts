import decompress from "brotli/decompress";

/**
 * Unpacks what the build packed with Brotli and wrote as base64 (see esbuild.config.mjs).
 * Brotli packs ONNX Runtime's WebAssembly a third smaller than deflate, which keeps main.js under 5 MB
 * (the largest file Obsidian Sync Standard syncs). The decoder is the brotli package (MIT), in plain JS.
 */
export function unpack(base64: string, size: number): Uint8Array {
	const bin = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
	const out = decompress(bin, size);
	if (out.length !== size) throw new Error("the packed WebAssembly is damaged");
	return out;
}
