import esbuild from "esbuild";
import { readFileSync } from "fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

await esbuild.build({
	entryPoints: ["src/cli.ts"],
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node20",
	minify: true,
	outfile: "dist/gistwise.mjs",
	banner: { js: "#!/usr/bin/env node\n// GistWise, (c) 2026 4 Humans, https://4humans.io. Apache License 2.0, see LICENSE and NOTICE.\nconst require = process.getBuiltinModule?.(\"module\").createRequire(import.meta.url);" },
	footer: { js: "/*! Includes onnxruntime-web (MIT, (c) Microsoft Corporation), @huggingface/tokenizers (Apache-2.0, (c) Hugging Face), stemmer (MIT, (c) 2014 Titus Wormer), yaml (ISC, (c) Eemeli Aro). Full license texts: https://github.com/4-Humans/gistwise/blob/main/THIRD-PARTY-LICENSES */" },
	define: { GISTWISE_VERSION: JSON.stringify(version) },
	nodePaths: ["node_modules"],
	logLevel: "warning",
});
