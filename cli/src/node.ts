// The tool runs in Node, outside Obsidian. Node's own modules are taken from Node itself
// when the tool starts, and a clear message is shown where Node is too old for that.
if (typeof process.getBuiltinModule !== "function") {
	process.stderr.write("GistWise's command line tool runs in Node 20.16 or newer.\n");
	process.exit(1);
}

export const fs = process.getBuiltinModule("node:fs");
export const path = process.getBuiltinModule("node:path");
export const os = process.getBuiltinModule("node:os");
export const crypto = process.getBuiltinModule("node:crypto");
export const timers = process.getBuiltinModule("node:timers");
