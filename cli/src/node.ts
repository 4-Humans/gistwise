// The tool runs in Node, outside Obsidian. Node's own modules are loaded when it starts,
// and a clear message is shown where Node is missing.
let modules;
try {
	modules = {
		fs: await import("node:fs"),
		path: await import("node:path"),
		os: await import("node:os"),
		crypto: await import("node:crypto"),
		timers: await import("node:timers"),
	};
} catch {
	process.stderr.write("GistWise's command line tool runs in Node 18 or newer.\n");
	process.exit(1);
}

export const { fs, path, os, crypto, timers } = modules;
