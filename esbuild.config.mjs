import esbuild from "esbuild";
import { readFileSync } from "fs";
import process from "process";
import { brotliCompressSync, constants } from "zlib";

const prod = process.argv[2] === "production";
const { version } = JSON.parse(readFileSync("manifest.json", "utf8"));

// The command line tool for AI agents is built first and carried inside the plugin as text:
// the settings put it next to the plugin when the person connects an agent, so nothing is downloaded.
// Its readable source is cli/src in this repository.
const cli = await esbuild.build({
	entryPoints: ["cli/src/cli.ts"],
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node20",
	minify: true,
	write: false,
	banner: { js: `#!/usr/bin/env node\n// GistWise ${version}: vault search for AI agents, put here by the GistWise plugin for Obsidian.\n// It reads the notes of this vault and keeps its index in the user's cache folder. https://github.com/4-Humans/gistwise\n// (c) 2026 4 Humans, https://4humans.io. Apache License 2.0, see LICENSE and NOTICE in the repository.\nconst require = process.getBuiltinModule?.("module").createRequire(import.meta.url);` },
	footer: { js: `/*! Includes onnxruntime-web (MIT, (c) Microsoft Corporation), @huggingface/tokenizers (Apache-2.0, (c) Hugging Face), Snowball stemmers (BSD-3-Clause, (c) Dr Martin Porter, Richard Boulton, Yoshiki Shibukawa, Olly Betts), yaml (ISC, (c) Eemeli Aro). Full license texts: https://github.com/4-Humans/gistwise/blob/main/THIRD-PARTY-LICENSES */` },
	define: { GISTWISE_VERSION: JSON.stringify(version) },
	logLevel: "warning",
});

// The precise model for search by meaning runs in a worker, so Obsidian stays responsive: built here and carried as text.
const worker = await esbuild.build({
	entryPoints: ["src/meaning/precise-worker.ts"],
	bundle: true,
	platform: "browser",
	format: "iife",
	target: "es2020",
	minify: true,
	write: false,
	logLevel: "warning",
});

// ONNX Runtime's WebAssembly, from the onnxruntime-web package (MIT), packed: the worker needs it and nothing is downloaded but the model.
const ortWasm = readFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm");

const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
	format: "cjs",
	target: "es2020",
	logLevel: "info",
	sourcemap: prod ? false : "inline",
	// Who made it and under which license, for anyone who finds this file on its own.
	banner: { js: `/*! GistWise ${version}, (c) 2026 4 Humans, https://4humans.io. Apache License 2.0, see LICENSE and NOTICE at https://github.com/4-Humans/gistwise */` },
	// The software of others inside it, with their copyrights (their licenses ask for this in every copy).
	footer: { js: `/*! Includes onnxruntime-web (MIT, (c) Microsoft Corporation), brotli.js (MIT, (c) Devon Govett and contributors), base64-js (MIT, (c) 2014 Jameson Little), @huggingface/tokenizers (Apache-2.0, (c) Hugging Face), Snowball stemmers (BSD-3-Clause, (c) Dr Martin Porter, Richard Boulton, Yoshiki Shibukawa, Olly Betts), yaml (ISC, (c) Eemeli Aro). Full license texts: https://github.com/4-Humans/gistwise/blob/main/THIRD-PARTY-LICENSES */` },
	treeShaking: true,
	minify: prod,
	define: {
		GISTWISE_CLI: JSON.stringify(cli.outputFiles[0].text),
		GISTWISE_PRECISE_WORKER: JSON.stringify(worker.outputFiles[0].text),
		// Brotli at its best, with a window as large as it goes: a third smaller than deflate, so main.js stays under 5 MB.
		GISTWISE_ORT_WASM: JSON.stringify(
			brotliCompressSync(ortWasm, {
				params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: ortWasm.length },
			}).toString("base64"),
		),
		GISTWISE_ORT_WASM_SIZE: String(ortWasm.length),
	},
	outfile: "main.js",
});

if (prod) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
