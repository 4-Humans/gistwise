import esbuild from "esbuild";
import { readFileSync } from "fs";
import process from "process";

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
	target: "node18",
	minify: true,
	write: false,
	banner: { js: `#!/usr/bin/env node\n// GistWise ${version}: vault search for AI agents, put here by the GistWise plugin for Obsidian.\n// It reads the notes of this vault and keeps its index in the user's cache folder. https://github.com/4-Humans/gistwise\nimport { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);` },
	define: { GISTWISE_VERSION: JSON.stringify(version) },
	logLevel: "warning",
});

const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
	format: "cjs",
	target: "es2020",
	logLevel: "info",
	sourcemap: prod ? false : "inline",
	treeShaking: true,
	minify: prod,
	define: { GISTWISE_CLI: JSON.stringify(cli.outputFiles[0].text) },
	outfile: "main.js",
});

if (prod) {
	await context.rebuild();
	process.exit(0);
} else {
	await context.watch();
}
