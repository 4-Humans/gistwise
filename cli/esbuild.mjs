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
	banner: { js: "#!/usr/bin/env node\nconst require = process.getBuiltinModule?.(\"module\").createRequire(import.meta.url);" },
	define: { GISTWISE_VERSION: JSON.stringify(version) },
	nodePaths: ["node_modules"],
	logLevel: "warning",
});
