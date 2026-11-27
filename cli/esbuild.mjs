import esbuild from "esbuild";
import { readFileSync } from "fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

await esbuild.build({
	entryPoints: ["src/cli.ts"],
	bundle: true,
	platform: "node",
	format: "esm",
	target: "node18",
	minify: true,
	outfile: "dist/gistwise.mjs",
	banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
	define: { GISTWISE_VERSION: JSON.stringify(version) },
	nodePaths: ["node_modules"],
	logLevel: "warning",
});
