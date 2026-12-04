import { parse as parseYaml } from "yaml";
import { DEFAULT_OPTIONS, DEFAULT_WEIGHTS, Engine, EngineState, NoteInput, quantize, SearchOptions } from "../../src/engine/engine";
import { frontmatterLines } from "../../src/engine/markdown";
import { StaticModel } from "../../src/meaning/model";
import { PreciseCore } from "../../src/meaning/precise-core";
import { PRECISE_BY_SECTION, PRECISE_NAME, PRECISE_SCALE, PRECISE_WORDS_WEIGHT, preciseText } from "../../src/meaning/precise-info";
import { VectorCache } from "../../src/meaning/vector-cache";
import { BaseSearch, Profile, readProfiles } from "../../src/profiles";
import { estimateTokens, fold } from "../../src/text/fold";
import { crypto, fs, os, path as nodePath, timers } from "./node";

/** Folders an agent never needs. Hidden ones (the app's config, version control, trash) are skipped too, as Obsidian does. */
const SKIP_DIRS = new Set(["node_modules"]);

/**
 * Obsidian's config folder, which the person may have renamed: the hidden folder at the top
 * of the vault that holds the plugin's settings. GISTWISE_CONFIG_DIR names it outright.
 */
export function configDir(root: string): string {
	const set = process.env.GISTWISE_CONFIG_DIR;
	if (set) return set;
	let names: string[] = [];
	try {
		names = fs.readdirSync(root).filter((n) => n.startsWith("."));
	} catch {
		return "";
	}
	const has = (n: string, file: string): boolean => {
		try {
			return fs.statSync(nodePath.join(root, n, file)).isFile();
		} catch {
			return false;
		}
	};
	// The plugin's folder holds manifest.json from the start; data.json only once a setting was changed.
	const plugin = (file: string): string | undefined => names.find((n) => has(n, nodePath.join("plugins", "gistwise", file)));
	return plugin("data.json") ?? plugin("manifest.json") ?? "";
}

/** The folder for the tool's own settings: the list of vaults by name and a model shared by all of them. */
export function settingsDir(): string {
	if (process.env.GISTWISE_HOME) return process.env.GISTWISE_HOME;
	return process.platform === "win32" ? nodePath.join(process.env.APPDATA ?? nodePath.join(os.homedir(), "AppData", "Roaming"), "gistwise") : nodePath.join(process.env.XDG_CONFIG_HOME ?? nodePath.join(os.homedir(), ".config"), "gistwise");
}

/** The precise model's folder, as the plugin keeps it (see src/meaning/link.ts). */
const PRECISE_DIR = "meaning-precise";
const PRECISE_FILES = ["model.onnx", "tokenizer.json", "tokenizer_config.json", "ort.wasm"];

export type ModelPick = { kind: "fast"; file: string } | { kind: "precise"; dir: string } | null;

function isFile(p: string): boolean {
	try {
		return fs.statSync(p).isFile();
	} catch {
		return false;
	}
}

function isPreciseDir(d: string): boolean {
	return PRECISE_FILES.every((f) => isFile(nodePath.join(d, f)));
}

/**
 * The model for search by meaning: the one named by --model or GISTWISE_MODEL ("fast", "precise", a meaning.bin file
 * or a folder of the precise model), else the one the plugin downloaded into this vault, else one put in the tool's
 * settings folder for every vault. The precise model goes first when both are there. Null when there is none.
 */
export function pickModel(root: string, named?: string): ModelPick {
	const plugin = nodePath.join(root, configDir(root), "plugins", "gistwise");
	const preciseDirs = [nodePath.join(plugin, PRECISE_DIR), nodePath.join(settingsDir(), PRECISE_DIR)];
	const fastFiles = [nodePath.join(plugin, "meaning.bin"), nodePath.join(settingsDir(), "meaning.bin")];
	const precise = (): ModelPick => {
		const d = preciseDirs.find(isPreciseDir);
		return d ? { kind: "precise", dir: d } : null;
	};
	const fast = (): ModelPick => {
		const f = fastFiles.find(isFile);
		return f ? { kind: "fast", file: f } : null;
	};
	const want = named ?? process.env.GISTWISE_MODEL;
	if (want === "precise") return precise();
	if (want === "fast") return fast();
	if (want) return isPreciseDir(want) ? { kind: "precise", dir: want } : isFile(want) ? { kind: "fast", file: want } : null;
	return precise() ?? fast();
}

/** Vaults known by name, from vaults.json in the settings folder: { "work": "D:/Notes/Work", ... }. */
export function readVaultList(): Record<string, string> {
	try {
		const raw = JSON.parse(fs.readFileSync(nodePath.join(settingsDir(), "vaults.json"), "utf8")) as unknown;
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
		return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
	} catch {
		return {};
	}
}

export function writeVaultList(list: Record<string, string>): string {
	const file = nodePath.join(settingsDir(), "vaults.json");
	fs.mkdirSync(settingsDir(), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(list, null, 2) + "\n");
	return file;
}

/** The vault a name stands for (any letter case), or the name itself when it is not in the list. */
export function vaultByName(name: string): string {
	const list = readVaultList();
	const hit = Object.entries(list).find(([k]) => k.toLowerCase() === name.toLowerCase());
	return hit ? hit[1] : name;
}

/**
 * Obsidian's "Excluded files" (Settings → Files and links): folders and files the person hid from search.
 * Plain paths only; patterns written as /regex/ are left to Obsidian.
 */
export function obsidianExcluded(root: string): string[] {
	let dir = configDir(root);
	if (!dir) {
		try {
			dir = fs.readdirSync(root).find((n) => n.startsWith(".") && fs.existsSync(nodePath.join(root, n, "app.json"))) ?? "";
		} catch {
			return [];
		}
	}
	if (!dir) return [];
	try {
		const raw = JSON.parse(fs.readFileSync(nodePath.join(root, dir, "app.json"), "utf8")) as { userIgnoreFilters?: unknown };
		if (!Array.isArray(raw.userIgnoreFilters)) return [];
		return raw.userIgnoreFilters
			.filter((x): x is string => typeof x === "string" && !(x.startsWith("/") && x.endsWith("/") && x.length > 1))
			.map((x) => fold(x.replace(/\/+$/, "")))
			.filter(Boolean);
	} catch {
		return [];
	}
}

/** The plugin's settings file, if the plugin is installed in this vault. */
function pluginDataFile(root: string): string {
	return nodePath.join(root, configDir(root), "plugins", "gistwise", "data.json");
}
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
	const base = process.env.GISTWISE_CACHE ?? (process.platform === "win32" ? nodePath.join(process.env.LOCALAPPDATA ?? nodePath.join(os.homedir(), "AppData", "Local"), "gistwise") : nodePath.join(process.env.XDG_CACHE_HOME ?? nodePath.join(os.homedir(), ".cache"), "gistwise"));
	return nodePath.join(base, crypto.createHash("sha1").update(root).digest("hex").slice(0, 16) + ".json");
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
		const raw = JSON.parse(fs.readFileSync(pluginDataFile(root), "utf8")) as Record<string, unknown>;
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
		const raw = JSON.parse(fs.readFileSync(pluginDataFile(root), "utf8")) as Record<string, unknown>;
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
	private timer: ReturnType<typeof timers.setTimeout> | null = null;

	constructor(
		readonly root: string,
		private freshMs = 2000,
		readonly cacheFile: string | null = cachePath(root),
		/** The model file for search by meaning, when named outright (--model). */
		readonly modelFile?: string,
	) {
		this.options = { ...DEFAULT_OPTIONS, ...readPluginSettings(root) };
		const pp = readPluginProfiles(root);
		this.profiles = pp.profiles;
		this.base = pp.base;
		const hidden = obsidianExcluded(root);
		this.options.exclude = [...new Set([...this.options.exclude, ...hidden])];
		this.base.exclude = [...new Set([...this.base.exclude, ...hidden])];
	}

	/** How many notes the last look at the disk read again, and when it was. */
	lastChanged = 0;
	lastChecked = 0;

	/** Loads the saved index, if there is one for this vault and this version. */
	load(): boolean {
		if (!this.cacheFile) return false;
		try {
			const c = JSON.parse(fs.readFileSync(this.cacheFile, "utf8")) as CacheFile;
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
			fs.mkdirSync(nodePath.join(this.cacheFile, ".."), { recursive: true });
			const tmp = this.cacheFile + ".tmp";
			fs.writeFileSync(tmp, JSON.stringify(c));
			fs.renameSync(tmp, this.cacheFile);
			this.dirty = false;
		} catch {
			// No cache folder: search still works, it only starts slower next time.
		}
	}

	/** Saves a few seconds after the last change, so a burst of edits is written once. */
	saveSoon(ms = 5000): void {
		if (this.timer) timers.clearTimeout(this.timer);
		this.timer = timers.setTimeout(() => {
			this.timer = null;
			this.save();
		}, ms);
		this.timer.unref?.();
	}

	private walk(dir: string, out: Map<string, { mtime: number; size: number }>): void {
		let names: string[];
		try {
			names = fs.readdirSync(dir);
		} catch {
			return;
		}
		for (const name of names) {
			if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
			const full = nodePath.join(dir, name);
			let st;
			try {
				st = fs.statSync(full);
			} catch {
				continue;
			}
			if (st.isDirectory()) this.walk(full, out);
			else if (name.toLowerCase().endsWith(".md")) out.set(nodePath.relative(this.root, full).split(nodePath.sep).join("/"), { mtime: st.mtimeMs, size: st.size });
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
				const input = noteFromText(path, fs.readFileSync(nodePath.join(this.root, path), "utf8"));
				this.engine.addNote(input);
				this.notes.set(path, { path, title: input.title, aliases: input.aliases, tags: input.tags, ...st, tokens: estimateTokens(input.content) });
				changed++;
			} catch {
				// Unreadable file: skip it, try again next time.
			}
		}
		if (changed > 0) this.dirty = true;
		this.lastChanged = changed;
		this.lastChecked = now;
		return changed;
	}

	private pick: ModelPick = null;
	private precise: PreciseCore | null = null;
	/** Vectors the plugin read (left as they are) and those this tool read itself (kept in its cache folder). */
	private pluginVectors: VectorCache | null = null;
	private ownVectors: VectorCache | null = null;

	/** The model search by meaning uses here: looked for until there is one (the person may download it meanwhile), then kept. */
	get model(): ModelPick {
		this.pick ??= pickModel(this.root, this.modelFile);
		return this.pick;
	}

	/**
	 * Search by meaning with the fast model: loads it the first time, then reads every new or changed note with it.
	 * With the precise model, see prepareMeaning. Returns false when there is no model.
	 */
	meaning(): boolean {
		const pick = this.model;
		if (!pick) return false;
		if (pick.kind === "precise") return this.precise !== null;
		if (!this.engine.hasMeaning) this.engine.setMeaning(StaticModel.fromFile(fs.readFileSync(pick.file)));
		this.engine.embedPending();
		return true;
	}

	/**
	 * Search by meaning with the precise model: loads it, takes the vectors already read (by the plugin or by this tool),
	 * reads the rest, and reads the query. Returns the query's vectors; undefined with the fast model or none.
	 */
	async prepareMeaning(query: string, progress?: (done: number, all: number) => void): Promise<Map<string, Float32Array> | undefined> {
		const pick = this.model;
		if (pick?.kind !== "precise") return undefined;
		const core = this.precise ?? (await this.loadPrecise(pick.dir));
		const engine = this.engine;
		const plugin = this.pluginVectors;
		const own = this.ownVectors;
		let read = 0;
		for (;;) {
			const items = engine.pendingTexts(256);
			if (items.length === 0) break;
			const known: [number, Int8Array | null][] = [];
			const todo: { id: number; text: string }[] = [];
			for (const it of items) {
				const v = own?.get(it.text) ?? plugin?.get(it.text);
				if (v) known.push([it.id, v]);
				else todo.push(it);
			}
			engine.putVectors(known);
			if (todo.length) {
				const vecs = await core.embed(todo.map((x) => x.text));
				engine.putVectors(
					todo.map((x, i) => {
						const v = vecs[i];
						const q = v ? quantize(v) : null;
						if (q) own?.set(x.text, q);
						return [x.id, q];
					}),
				);
				read += todo.length;
				const p = engine.meaningProgress;
				progress?.(p.done, p.all);
			}
		}
		if (read > 0) this.saveVectors();
		const texts = engine.meaningQueries(query);
		const vecs = await core.embed(texts);
		return new Map(texts.map((t, i) => [t, vecs[i] ?? new Float32Array(core.dims)] as [string, Float32Array]));
	}

	private async loadPrecise(dir: string): Promise<PreciseCore> {
		const read = (f: string): Buffer => fs.readFileSync(nodePath.join(dir, f));
		const core = await PreciseCore.load({ wasm: read("ort.wasm"), model: read("model.onnx"), tokenizer: read("tokenizer.json").toString("utf8"), tokenizerConfig: read("tokenizer_config.json").toString("utf8") });
		const readCache = (f: string | null): VectorCache => {
			let data: Buffer | null = null;
			try {
				if (f) data = fs.readFileSync(f);
			} catch {
				data = null;
			}
			return VectorCache.fromBytes(PRECISE_NAME, core.dims, data);
		};
		this.pluginVectors = readCache(nodePath.join(dir, "vectors.bin"));
		this.ownVectors = readCache(this.vectorsFile);
		this.engine.setMeaning({ dims: core.dims, scale: PRECISE_SCALE, partText: preciseText, bySection: PRECISE_BY_SECTION, wordsWeight: PRECISE_WORDS_WEIGHT });
		this.precise = core;
		return core;
	}

	/** Where this tool keeps the vectors it read itself: next to its index. */
	private get vectorsFile(): string | null {
		return this.cacheFile ? this.cacheFile.replace(/\.json$/, "") + ".vectors" : null;
	}

	private saveVectors(): void {
		const f = this.vectorsFile;
		const c = this.ownVectors;
		if (!f || !c) return;
		c.prune();
		if (!c.dirty) return;
		try {
			fs.mkdirSync(nodePath.join(f, ".."), { recursive: true });
			fs.writeFileSync(f + ".tmp", c.toBytes());
			fs.renameSync(f + ".tmp", f);
		} catch {
			// No cache folder: the notes are read again next time.
		}
	}

	/** The note's text as it is on disk now. */
	content(path: string): string {
		try {
			return fs.readFileSync(nodePath.join(this.root, path), "utf8");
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
