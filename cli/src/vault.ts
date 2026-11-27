import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { DEFAULT_OPTIONS, DEFAULT_WEIGHTS, Engine, EngineState, NoteInput, SearchOptions } from "../../src/engine/engine";
import { frontmatterLines } from "../../src/engine/markdown";
import { BaseSearch, Profile, readProfiles } from "../../src/profiles";
import { estimateTokens, fold } from "../../src/text/fold";

/** Folders an agent never needs: app config, version control, trash, packages. */
const SKIP_DIRS = new Set([".obsidian", ".git", ".trash", ".gistwise", "node_modules"]);
const SKIP_PROPS = new Set(["aliases", "alias", "tags", "tag", "cssclasses", "cssclass", "position"]);
const INLINE_TAG = /(?:^|[\s(])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
const FENCE = /^\s*(```|~~~)/;

/** What the tool keeps about a note; the text itself is read from disk when needed. */
export interface StoredNote {
	path: string;
	title: string;
	aliases: string[];
	tags: string[];
	mtime: number;
	size: number;
	tokens: number;
}

const CACHE_VERSION = 1;

interface CacheFile {
	v: number;
	root: string;
	notes: StoredNote[];
	engine: EngineState;
}

/** Where the index of a vault is kept: the user's cache folder, never inside the vault. */
export function cachePath(root: string): string {
	const base = process.env.GISTWISE_CACHE ?? (process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "gistwise") : join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "gistwise"));
	return join(base, createHash("sha1").update(root).digest("hex").slice(0, 16) + ".json");
}

function list(value: unknown): string[] {
	if (value == null) return [];
	if (Array.isArray(value)) return value.flatMap(list);
	if (typeof value === "string") return value.split(",").map((x) => x.trim()).filter(Boolean);
	if (typeof value === "number" || typeof value === "boolean") return [String(value)];
	return [];
}

function propValues(value: unknown): string[] {
	if (value == null) return [];
	if (Array.isArray(value)) return value.flatMap(propValues);
	if (typeof value === "string") return [value];
	if (typeof value === "number" || typeof value === "boolean") return [String(value)];
	if (value instanceof Date) return [value.toISOString().slice(0, 10)];
	return [];
}

/** Same fields the plugin takes from Obsidian's metadata cache, read straight from the file. */
export function noteFromText(path: string, content: string): NoteInput {
	const title = (path.split("/").pop() ?? path).replace(/\.md$/i, "");
	const skip = frontmatterLines(content);
	const lines = content.split(/\r?\n/);
	let fm: Record<string, unknown> = {};
	if (skip > 0) {
		try {
			const parsed: unknown = parseYaml(lines.slice(1, skip - 1).join("\n"));
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fm = parsed as Record<string, unknown>;
		} catch {
			// Broken properties: index the note without them, like Obsidian does.
		}
	}
	const tags = [...list(fm.tags), ...list(fm.tag)].map((t) => t.replace(/^#/, ""));
	let inFence = false;
	for (let i = skip; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (FENCE.test(line)) inFence = !inFence;
		if (inFence) continue;
		for (const m of line.replace(/`[^`]*`/g, "").matchAll(INLINE_TAG)) if (m[1]) tags.push(m[1]);
	}
	const props: Record<string, string[]> = {};
	for (const [k, v] of Object.entries(fm)) if (!SKIP_PROPS.has(k.toLowerCase())) props[k] = propValues(v);
	return {
		path,
		title,
		aliases: [...list(fm.aliases), ...list(fm.alias)],
		tags: [...new Set(tags)],
		props,
		content,
	};
}

/** Settings the person chose in the plugin, if it is installed in this vault. */
export function readPluginSettings(root: string): Partial<SearchOptions> {
	try {
		const raw = JSON.parse(readFileSync(join(root, ".obsidian", "plugins", "gistwise", "data.json"), "utf8")) as Record<string, unknown>;
		const out: Partial<SearchOptions> = {};
		if (typeof raw.fuzzy === "boolean") out.fuzzy = raw.fuzzy;
		if (typeof raw.layout === "boolean") out.layout = raw.layout;
		if (Array.isArray(raw.exclude)) out.exclude = raw.exclude.filter((x): x is string => typeof x === "string").map((x) => fold(x));
		if (raw.weights && typeof raw.weights === "object") out.weights = { ...DEFAULT_WEIGHTS, ...(raw.weights as Partial<typeof DEFAULT_WEIGHTS>) };
		return out;
	} catch {
		return {};
	}
}

/** The person's search profiles from the plugin's settings, and the settings "All" stands for. */
export function readPluginProfiles(root: string): { base: BaseSearch; profiles: Profile[] } {
	const base: BaseSearch = { granularity: "section", limit: 50, fuzzy: true, layout: true, exclude: [], weights: { ...DEFAULT_WEIGHTS } };
	try {
		const raw = JSON.parse(readFileSync(join(root, ".obsidian", "plugins", "gistwise", "data.json"), "utf8")) as Record<string, unknown>;
		const o = readPluginSettings(root);
		const b: BaseSearch = { ...base, fuzzy: o.fuzzy ?? base.fuzzy, layout: o.layout ?? base.layout, exclude: o.exclude ?? [], weights: o.weights ?? base.weights };
		return { base: b, profiles: readProfiles(raw.profiles, b) };
	} catch {
		return { base, profiles: [] };
	}
}

/**
 * A vault read from disk, without Obsidian. The index is kept in the cache folder
 * and brought up to date by comparing file times before each request, at most every `freshMs`.
 */
export class DiskVault {
	readonly engine = new Engine();
	readonly notes = new Map<string, StoredNote>();
	options: SearchOptions;
	/** The search profiles made in the plugin, if it is installed in this vault. */
	profiles: Profile[];
	base: BaseSearch;
	/** Set when the saved index was loaded instead of reading every note. */
	fromCache = false;
	private checkedAt = 0;
	private dirty = false;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(
		readonly root: string,
		private freshMs = 2000,
		readonly cacheFile: string | null = cachePath(root),
	) {
		this.options = { ...DEFAULT_OPTIONS, ...readPluginSettings(root) };
		const pp = readPluginProfiles(root);
		this.profiles = pp.profiles;
		this.base = pp.base;
	}

	/** Loads the saved index, if there is one for this vault and this version. */
	load(): boolean {
		if (!this.cacheFile) return false;
		try {
			const c = JSON.parse(readFileSync(this.cacheFile, "utf8")) as CacheFile;
			if (c.v !== CACHE_VERSION || c.root !== this.root || !this.engine.importState(c.engine)) return false;
			for (const n of c.notes) this.notes.set(n.path, n);
			this.fromCache = true;
			return true;
		} catch {
			return false;
		}
	}

	/** Writes the index to the cache folder, replacing the old file in one step. */
	save(): void {
		if (!this.cacheFile || !this.dirty) return;
		const c: CacheFile = { v: CACHE_VERSION, root: this.root, notes: [...this.notes.values()], engine: this.engine.exportState() };
		try {
			mkdirSync(join(this.cacheFile, ".."), { recursive: true });
			const tmp = this.cacheFile + ".tmp";
			writeFileSync(tmp, JSON.stringify(c));
			renameSync(tmp, this.cacheFile);
			this.dirty = false;
		} catch {
			// No cache folder: search still works, it only starts slower next time.
		}
	}

	/** Saves a few seconds after the last change, so a burst of edits is written once. */
	saveSoon(ms = 5000): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.timer = null;
			this.save();
		}, ms);
		this.timer.unref?.();
	}

	private walk(dir: string, out: Map<string, { mtime: number; size: number }>): void {
		let names: string[];
		try {
			names = readdirSync(dir);
		} catch {
			return;
		}
		for (const name of names) {
			if (SKIP_DIRS.has(name)) continue;
			const full = join(dir, name);
			let st;
			try {
				st = statSync(full);
			} catch {
				continue;
			}
			if (st.isDirectory()) this.walk(full, out);
			else if (name.toLowerCase().endsWith(".md")) out.set(relative(this.root, full).split(sep).join("/"), { mtime: st.mtimeMs, size: st.size });
		}
	}

	/** Reads new and changed notes, forgets deleted ones. Returns how many changed. */
	refresh(force = false): number {
		const now = Date.now();
		if (!force && now - this.checkedAt < this.freshMs) return 0;
		this.checkedAt = now;
		const seen = new Map<string, { mtime: number; size: number }>();
		this.walk(this.root, seen);
		let changed = 0;
		for (const path of [...this.notes.keys()]) {
			if (!seen.has(path)) {
				this.notes.delete(path);
				this.engine.removeNote(path);
				changed++;
			}
		}
		for (const [path, st] of seen) {
			const old = this.notes.get(path);
			if (old && old.mtime === st.mtime && old.size === st.size) continue;
			try {
				const input = noteFromText(path, readFileSync(join(this.root, path), "utf8"));
				this.engine.addNote(input);
				this.notes.set(path, { path, title: input.title, aliases: input.aliases, tags: input.tags, ...st, tokens: estimateTokens(input.content) });
				changed++;
			} catch {
				// Unreadable file: skip it, try again next time.
			}
		}
		if (changed > 0) this.dirty = true;
		return changed;
	}

	/** The note's text as it is on disk now. */
	content(path: string): string {
		try {
			return readFileSync(join(this.root, path), "utf8");
		} catch {
			return "";
		}
	}

	/** Finds a note by path, with or without .md, or by its name alone when that is unique. */
	resolve(path: string): StoredNote | null {
		const p = path.replace(/\\/g, "/").replace(/^\/+/, "");
		const direct = this.notes.get(p) ?? this.notes.get(p + ".md");
		if (direct) return direct;
		const want = fold(p.replace(/\.md$/i, ""));
		const hits = [...this.notes.values()].filter((n) => fold(n.path.replace(/\.md$/i, "")).endsWith(want) || fold(n.title) === want);
		return hits.length === 1 ? (hits[0] ?? null) : null;
	}
}
