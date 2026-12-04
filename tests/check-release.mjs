// Checks what the release and the Obsidian directory expect before a version goes out:
// the version is the same everywhere, the code creates elements only with Obsidian's helpers,
// and the styles avoid what the directory's review warns about.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const read = (file) => readFileSync(file, "utf8");
const errors = [];

const manifest = JSON.parse(read("manifest.json"));
const pkg = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
const cliPkg = JSON.parse(read("cli/package.json"));
const cliLock = JSON.parse(read("cli/package-lock.json"));
const versions = JSON.parse(read("versions.json"));
// The version being prepared. Obsidian installs the release named by manifest.json on main,
// so manifest.json keeps the published version until the release itself raises it.
const v = pkg.version;
const releasing = process.env.GITHUB_EVENT_NAME === "release";
const older = (a, b) => {
	const [x, y] = [a, b].map((s) => s.split(".").map(Number));
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
	return false;
};

if (!/^\d+\.\d+\.\d+$/.test(v)) errors.push(`package.json: version "${v}" is not x.y.z`);
if (manifest.version !== v && (releasing || !older(manifest.version, v))) {
	errors.push(`manifest.json: version ${manifest.version}, package.json has ${v}${releasing ? "" : " (before the release manifest.json may only be the published, older version)"}`);
}
if (!versions[manifest.version]) errors.push(`versions.json: no "${manifest.version}"`);
if (lock.version !== v || lock.packages?.[""]?.version !== v) errors.push(`package-lock.json: version differs from ${v}`);
if (cliPkg.version !== v) errors.push(`cli/package.json: version ${cliPkg.version}, manifest.json has ${v}`);
if (cliLock.version !== v || cliLock.packages?.[""]?.version !== v) errors.push(`cli/package-lock.json: version differs from ${v}`);
if (versions[v] !== manifest.minAppVersion) errors.push(`versions.json: "${v}" must be "${manifest.minAppVersion}"`);
if (!new RegExp(`^## ${v.replaceAll(".", "\\.")} \\(\\d{4}-\\d{2}-\\d{2}\\)$`, "m").test(read("CHANGELOG.md"))) {
	errors.push(`CHANGELOG.md: no "## ${v} (date)" section`);
}

// The directory's own rules for the manifest.
if (/obsidian/i.test(manifest.id) || /obsidian/i.test(manifest.name)) errors.push("manifest.json: no 'obsidian' in id or name");
if (manifest.description.length > 250 || !manifest.description.endsWith(".")) errors.push("manifest.json: description up to 250 characters, ending with a period");
if (/obsidian/i.test(manifest.description)) errors.push("manifest.json: the description should not say 'Obsidian'");
for (const field of ["id", "name", "version", "minAppVersion", "description", "author", "isDesktopOnly"]) {
	if (manifest[field] === undefined) errors.push(`manifest.json: no ${field}`);
}

// Nested overrides broke the directory's install once (npm reads them differently in newer versions).
for (const [name, value] of Object.entries(pkg.overrides ?? {})) {
	if (typeof value !== "string") errors.push(`package.json: override of ${name} must be a plain version`);
}

// The directory's review is stricter than eslint here (it fails on these even where the linter is silent).
const banned = /document\.createElement|\.innerHTML|\.outerHTML|insertAdjacentHTML/;
const walk = (dir) =>
	readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
for (const file of walk("src").filter((f) => f.endsWith(".ts"))) {
	read(file)
		.split("\n")
		.forEach((line, i) => {
			if (banned.test(line)) errors.push(`${file}:${i + 1}: use createEl, createDiv or createSpan`);
			if (/console\.log\(/.test(line)) errors.push(`${file}:${i + 1}: no console.log in the plugin`);
		});
}
read("styles.css")
	.split("\n")
	.forEach((line, i) => {
		if (/:has\(/.test(line)) errors.push(`styles.css:${i + 1}: the directory warns about :has`);
	});

// The plugin runs on phones too: nothing from Node may end up in it.
const nodeOnly = /require\("(?:node:)?(fs|path|os|child_process|crypto|url|util)"\)/;
if (nodeOnly.test(read("main.js"))) errors.push("main.js: uses a Node module, the plugin would break on phones");

if (errors.length > 0) {
	console.error(errors.join("\n"));
	process.exit(1);
}
console.log(`Release checks passed for ${v}.`);
