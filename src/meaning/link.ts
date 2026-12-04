import { normalizePath, Notice, Platform, requestUrl } from "obsidian";
import { quantize } from "../engine/engine";
import { t } from "../i18n";
import type GistWisePlugin from "../main";
import { buildMeaningFile } from "./convert";
import { StaticModel } from "./model";
import { ORT_WASM_SIZE, ortWasm, PreciseModel } from "./precise";
import { PRECISE_NAME } from "./precise-info";
import { VectorCache } from "./vector-cache";

export const MEANING_FILE = "meaning.bin";
/** The precise model's folder inside the plugin's folder; the command line tool looks for it there too. */
export const PRECISE_DIR = "meaning-precise";
const KEY_ON = "gistwise-meaning";
const KEY_KIND = "gistwise-meaning-model";
/** Set while the precise model loads: still set at the next start means Obsidian closed during the load, likely out of memory. */
const KEY_LOADING = "gistwise-meaning-loading";

/** Fast: a table of word vectors, small and instant. Precise: a small transformer, it understands phrases better. */
export type MeaningKind = "fast" | "precise";
export const MEANING_KINDS: MeaningKind[] = ["fast", "precise"];

/**
 * The models offered on this device. The precise model needs about 650 MB of memory while it runs, more than a phone
 * gives an app: Obsidian on Android closed while loading it. Phones get the fast one.
 */
export function meaningKinds(): MeaningKind[] {
	return Platform.isMobile ? ["fast"] : MEANING_KINDS;
}

interface Source {
	path: string;
	size: number;
	sha256: string;
}

/**
 * The fast model: sentence-transformers/static-similarity-mrl-multilingual-v1 (Apache-2.0), pinned to one revision,
 * so every download is the same file and is checked byte for byte.
 */
const FAST = {
	page: "https://huggingface.co/sentence-transformers/static-similarity-mrl-multilingual-v1",
	revision: "b68f4122911bcffcd6e1f695f2d99cd6788972d8",
	model: { path: "onnx/model_int8.onnx", size: 108424888, sha256: "9eaf678438a0c2669e7388e90fd8ef25c3138dd3155cb0d62fd8114760405a3a" },
	tokenizer: { path: "0_StaticEmbedding/tokenizer.json", size: 2563370, sha256: "11aaf894a4ccf3d95e8830e27c0f8152791fbbff2b988e29a265580b86edd216" },
};
/** The file GistWise makes from them. */
const FAST_RESULT_SHA256 = "1ff2f38b511f7b3892c2f1e0d3334e94d024a98fa602421675117714be64d3ff";
const FAST_RESULT_SIZE = 27976930;

/** The precise model: hotchpotch/bekko-embedding-v1-a8m (MIT), pinned to one revision and checked byte for byte. */
const PRECISE = {
	name: PRECISE_NAME,
	page: "https://huggingface.co/hotchpotch/bekko-embedding-v1-a8m",
	revision: "c721113d59a1d91b447450324f51c4b3332c924a",
	files: {
		"tokenizer_config.json": { path: "tokenizer_config.json", size: 46634, sha256: "2ee40d1066ac855e1ea38ac422dbe1f3ddf84c9d415e79272adce569668f3de4" },
		"tokenizer.json": { path: "tokenizer.json", size: 34363442, sha256: "8bd47075711f75a143d1b78e01a41cc65c1c591b00d3cfeffc23db07adce1392" },
		"model.onnx": { path: "onnx/model.onnx", size: 130099079, sha256: "96d8cc6199e96357b21b2fb12f6d7ffd2d4abc7b182fe94b5468fbd6dc819af7" },
	} as Record<string, Source>,
};

/** Download sizes, in megabytes. */
export const DOWNLOAD_MB: Record<MeaningKind, number> = {
	fast: Math.round((FAST.model.size + FAST.tokenizer.size) / 1e6),
	precise: Math.round(Object.values(PRECISE.files).reduce((s, f) => s + f.size, 0) / 1e6),
};
/** Sizes on disk, in megabytes. */
export const DISK_MB: Record<MeaningKind, number> = {
	fast: Math.round(FAST_RESULT_SIZE / 1e6),
	precise: DOWNLOAD_MB.precise,
};

async function sha256(data: ArrayBuffer): Promise<string> {
	const d = await window.crypto.subtle.digest("SHA-256", data);
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A file is fetched in pieces of this size: on a phone a whole file of 100 MB passed in one go made Obsidian stop responding. */
const PIECE = 8 * 1024 * 1024;

async function fetchChecked(page: string, revision: string, src: Source): Promise<ArrayBuffer> {
	const url = `${page}/resolve/${revision}/${src.path}`;
	const out = new Uint8Array(src.size);
	let at = 0;
	while (at < src.size) {
		const end = Math.min(src.size, at + PIECE) - 1;
		const r = await requestUrl({ url, headers: { Range: `bytes=${at}-${end}` }, throw: false });
		// A server that gives the whole file instead of the piece: take it as it is.
		if (r.status === 200 && at === 0) {
			const whole = r.arrayBuffer;
			if (whole.byteLength !== src.size) throw new Error("checksum");
			out.set(new Uint8Array(whole));
			break;
		}
		if (r.status !== 206) throw new Error(`HTTP ${r.status}`);
		const piece = new Uint8Array(r.arrayBuffer);
		if (piece.length !== end - at + 1) throw new Error("checksum");
		out.set(piece, at);
		at += piece.length;
		// Let the app draw and answer between pieces.
		await new Promise((done) => window.setTimeout(done, 0));
	}
	if ((await sha256(out.buffer)) !== src.sha256) throw new Error("checksum");
	return out.buffer;
}

/** From this many parts to read, a message says how long it takes and another says when it is done. */
const LOUD_PARTS = 300;
/** Time the precise model takes for a section, measured on a laptop on two real vaults (59 and 82 ms), rounded. */
const MS_PER_PART = 80;

export type MeaningState = "none" | "downloading" | "installed" | "loading" | "ready";

/**
 * Search by meaning: a model is downloaded once on request and kept in the plugin's folder.
 * It runs on this device; notes are never sent anywhere. Switched on, it reads the notes a portion at a time.
 * Two models: the fast one is read right here; the precise one runs in a worker, and the vectors it gives are kept on disk.
 */
export class MeaningLink {
	/** The model chosen on this device. */
	kind: MeaningKind = "fast";
	/** State of the chosen model. */
	state: MeaningState = "none";
	/** Models on this device, with their size on disk in bytes. */
	readonly sizes = new Map<MeaningKind, number>();
	/** The search by meaning is switched on (on this device). */
	on = false;
	/** The fast model on disk is from an earlier version: a newer one comes with this version of the plugin. */
	outdated = false;
	private downloadingKind: MeaningKind | null = null;
	/** Counts model loads: a load that finishes after another began, or after search by meaning went off, is dropped. */
	private loads = 0;
	/** The plugin is unloaded: nothing is loaded or started any more. */
	private unloaded = false;
	private pumping = false;
	private precise: PreciseModel | null = null;
	private cache: VectorCache | null = null;
	private savedAt = 0;
	/** Vectors of queries for the precise model, newest last. */
	private queries = new Map<string, Float32Array>();
	private asking = new Set<string>();

	constructor(private plugin: GistWisePlugin) {}

	private get dir(): string {
		const p = this.plugin;
		return p.manifest.dir ?? `${p.app.vault.configDir}/plugins/${p.manifest.id}`;
	}

	get file(): string {
		return normalizePath(`${this.dir}/${MEANING_FILE}`);
	}

	private preciseFile(name: string): string {
		return normalizePath(`${this.dir}/${PRECISE_DIR}/${name}`);
	}

	/** Size of the chosen model on disk, in bytes. */
	get size(): number {
		return this.sizes.get(this.kind) ?? 0;
	}

	has(kind: MeaningKind): boolean {
		return this.sizes.has(kind);
	}

	get installed(): boolean {
		return this.has(this.kind);
	}

	get downloading(): boolean {
		return this.downloadingKind !== null;
	}

	/** On start: which models are here, which is chosen, and was the search by meaning left on. */
	async check(): Promise<void> {
		const a = this.plugin.app.vault.adapter;
		if (await a.exists(this.file)) {
			const size = (await a.stat(this.file))?.size ?? 0;
			this.sizes.set("fast", size);
			this.outdated = size !== FAST_RESULT_SIZE;
		}
		// The precise model is here when every one of its files is, each of the right size.
		let whole = true;
		for (const [name, f] of Object.entries(PRECISE.files)) if ((await a.stat(this.preciseFile(name)))?.size !== f.size) whole = false;
		if (whole) this.sizes.set("precise", Object.values(PRECISE.files).reduce((s, f) => s + f.size, 0));
		const saved = this.plugin.loadLocal(KEY_KIND);
		this.kind = saved === "precise" || saved === "fast" ? saved : this.has("precise") && !this.has("fast") ? "precise" : "fast";
		if (!meaningKinds().includes(this.kind)) this.kind = "fast";
		this.state = this.installed ? "installed" : "none";
		if (this.has("precise")) await this.writeWasm();
		// The precise model was loading when Obsidian closed (a phone out of memory): it is not loaded again by itself.
		if (this.plugin.loadLocal(KEY_LOADING) === true) {
			this.plugin.saveLocal(KEY_LOADING, null);
			this.plugin.saveLocal(KEY_ON, null);
			new Notice(t().meaningDidNotStart, 20000);
		}
		if (this.installed && this.plugin.loadLocal(KEY_ON) === true) await this.setOn(true);
		else this.changed();
	}

	/** Chooses the model; with search by meaning on, the notes are read again by the new one. */
	async choose(kind: MeaningKind): Promise<void> {
		if (kind === this.kind || this.downloading || !meaningKinds().includes(kind)) return;
		// Search by meaning that was on stays wanted across a model not yet downloaded, and comes back with the next one that is here.
		const wasOn = this.on || this.onWhenHere;
		await this.setOn(false);
		this.kind = kind;
		this.plugin.saveLocal(KEY_KIND, kind === "fast" ? null : kind);
		this.state = this.installed ? "installed" : "none";
		this.onWhenHere = wasOn && !this.installed;
		if (wasOn && this.installed) await this.setOn(true);
		else this.changed();
	}

	/** Search by meaning was on when a model that is not downloaded was chosen. */
	private onWhenHere = false;

	/** Downloads the chosen model (or a newer one in place of the old), checks it and keeps it. */
	async install(): Promise<void> {
		const kind = this.kind;
		if (this.downloading || (this.installed && !(kind === "fast" && this.outdated))) return;
		this.downloadingKind = kind;
		await this.setOn(false);
		this.state = "downloading";
		this.changed();
		try {
			if (kind === "fast") await this.installFast();
			else await this.installPrecise();
		} finally {
			this.downloadingKind = null;
			this.state = this.has(this.kind) ? "installed" : "none";
			this.changed();
		}
		await this.setOn(true);
	}

	private async installFast(): Promise<void> {
		const [model, tokenizer] = await Promise.all([fetchChecked(FAST.page, FAST.revision, FAST.model), fetchChecked(FAST.page, FAST.revision, FAST.tokenizer)]);
		const table = buildMeaningFile(new Uint8Array(model), new TextDecoder().decode(tokenizer));
		if ((await sha256(table.buffer)) !== FAST_RESULT_SHA256) throw new Error("checksum");
		await this.plugin.app.vault.adapter.writeBinary(this.file, table.buffer);
		this.sizes.set("fast", table.byteLength);
		this.outdated = false;
	}

	private async installPrecise(): Promise<void> {
		const a = this.plugin.app.vault.adapter;
		const folder = normalizePath(`${this.dir}/${PRECISE_DIR}`);
		if (!(await a.exists(folder))) await a.mkdir(folder);
		let total = 0;
		// The model goes last: its file being in place is what tells the model is here.
		const names = Object.keys(PRECISE.files).sort((x, y) => (x === "model.onnx" ? 1 : y === "model.onnx" ? -1 : 0));
		for (const name of names) {
			const src = PRECISE.files[name];
			if (!src) continue;
			const data = await fetchChecked(PRECISE.page, PRECISE.revision, src);
			await a.writeBinary(this.preciseFile(name), data);
			total += data.byteLength;
		}
		this.sizes.set("precise", total);
		await this.writeWasm();
	}

	/** On a computer, ONNX Runtime's WebAssembly is put next to the precise model, for the command line tool. */
	private async writeWasm(): Promise<void> {
		if (!Platform.isDesktopApp) return;
		const a = this.plugin.app.vault.adapter;
		const file = this.preciseFile("ort.wasm");
		if ((await a.stat(file))?.size === ORT_WASM_SIZE) return;
		await a.writeBinary(file, await ortWasm());
	}

	/** Downloads the chosen model with a message when it is done. Returns null when it worked, or what went wrong. */
	async download(): Promise<string | null> {
		const s = t();
		try {
			await this.install();
			new Notice(s.meaningReady);
			return null;
		} catch (e) {
			const why = e instanceof Error ? e.message : String(e);
			new Notice(s.meaningFailed(why));
			return why;
		}
	}

	/** Removes the chosen model from this device; the search by meaning goes off. */
	async remove(): Promise<void> {
		if (this.downloading) return;
		await this.setOn(false);
		const a = this.plugin.app.vault.adapter;
		if (this.kind === "fast") {
			if (await a.exists(this.file)) await a.remove(this.file);
		} else {
			const folder = normalizePath(`${this.dir}/${PRECISE_DIR}`);
			if (await a.exists(folder)) await a.rmdir(folder, true);
			this.cache = null;
		}
		this.sizes.delete(this.kind);
		this.state = "none";
		this.changed();
	}

	async setOn(on: boolean): Promise<void> {
		if (this.unloaded || (on && !this.installed)) return;
		if (on) this.onWhenHere = false;
		const load = ++this.loads;
		this.on = on;
		this.plugin.saveLocal(KEY_ON, on ? true : null);
		const engine = this.plugin.engine;
		if (!on) {
			engine.setMeaning(null);
			await this.closePrecise();
			if (this.installed) this.state = "installed";
			this.changed();
			return;
		}
		if (this.state === "installed") {
			this.state = "loading";
			this.changed();
			// Watched on phones only, where memory runs out; on a computer closing Obsidian during the load is just closing it.
			const precise = this.kind === "precise" && Platform.isMobile;
			if (precise) this.plugin.saveLocal(KEY_LOADING, true);
			try {
				const model = this.kind === "fast" ? await this.loadFast() : await this.loadPrecise();
				if (precise) this.plugin.saveLocal(KEY_LOADING, null);
				if (load !== this.loads || this.unloaded || !this.on || this.state !== "loading") {
					if (model instanceof PreciseModel) model.close();
					if (load === this.loads && this.state === "loading") this.state = "installed";
					return;
				}
				engine.setMeaning(model);
				if (model instanceof PreciseModel) this.precise = model;
				this.state = "ready";
			} catch (e) {
				if (precise) this.plugin.saveLocal(KEY_LOADING, null);
				if (load !== this.loads || this.unloaded) return;
				console.warn("GistWise: could not load the model", e);
				this.state = "installed";
				this.on = false;
				this.plugin.saveLocal(KEY_ON, null);
			}
		}
		this.changed();
		this.pump();
	}

	private async loadFast(): Promise<StaticModel> {
		return StaticModel.fromFile(await this.plugin.app.vault.adapter.readBinary(this.file));
	}

	private async loadPrecise(): Promise<PreciseModel> {
		const a = this.plugin.app.vault.adapter;
		const [model, tokenizer, tokenizerConfig] = await Promise.all([
			a.readBinary(this.preciseFile("model.onnx")),
			a.read(this.preciseFile("tokenizer.json")),
			a.read(this.preciseFile("tokenizer_config.json")),
		]);
		const m = await PreciseModel.start({ model, tokenizer, tokenizerConfig });
		if (!this.cache || this.cache.dims !== m.dims) {
			const file = this.preciseFile("vectors.bin");
			const data = (await a.exists(file)) ? await a.readBinary(file) : null;
			this.cache = VectorCache.fromBytes(PRECISE.name, m.dims, data);
		}
		return m;
	}

	/** The plugin is unloaded: a model still loading is dropped when it arrives, the worker stops, the choice on this device is kept. */
	async unload(): Promise<void> {
		this.unloaded = true;
		this.loads++;
		this.on = false;
		await this.closePrecise();
	}

	/** Stops the precise model's worker and keeps the vectors it read. */
	async closePrecise(): Promise<void> {
		this.precise?.close();
		this.precise = null;
		this.queries.clear();
		this.asking.clear();
		await this.saveCache();
	}

	private async saveCache(prune = false): Promise<void> {
		const c = this.cache;
		if (!c || !this.has("precise")) return;
		if (prune) c.prune();
		if (!c.dirty) return;
		this.savedAt = Date.now();
		await this.plugin.app.vault.adapter.writeBinary(this.preciseFile("vectors.bin"), c.toBytes().slice().buffer);
	}

	/**
	 * Vectors of the query's texts for the precise model, when they are known; otherwise null,
	 * and they are read in the worker: the views search again once they are here.
	 */
	queryVectors(texts: string[]): Map<string, Float32Array> | null | undefined {
		const m = this.precise;
		if (!m) return undefined;
		const out = new Map<string, Float32Array>();
		const missing: string[] = [];
		for (const q of texts) {
			const v = this.queries.get(q);
			if (v) out.set(q, v);
			else missing.push(q);
		}
		if (missing.length === 0) return out;
		const ask = missing.filter((q) => !this.asking.has(q));
		if (ask.length) {
			for (const q of ask) this.asking.add(q);
			m.embedTexts(ask)
				.then((vecs) => {
					if (this.precise !== m) return;
					ask.forEach((q, i) => {
						const v = vecs[i];
						if (v) this.queries.set(q, v);
						this.asking.delete(q);
					});
					while (this.queries.size > 200) this.queries.delete(this.queries.keys().next().value ?? "");
					for (const v of this.plugin.views) v.refresh();
				})
				.catch((e) => {
					for (const q of ask) this.asking.delete(q);
					console.warn("GistWise: could not read the query", e);
					if (this.precise === m) for (const v of this.plugin.views) v.refresh();
				});
		}
		return null;
	}

	/** Reads notes with the model while there are any left, a portion at a time, so Obsidian stays responsive. */
	pump(): void {
		// While the index is built, wait: the model then reads all the notes in one go.
		if (this.pumping || this.state !== "ready" || !this.plugin.progress.ready) return;
		const engine = this.plugin.engine;
		const { done, all } = engine.meaningProgress;
		if (done === all) return;
		// A few edited notes are read quietly; after many, the results on screen are searched again.
		const many = all - done > 50;
		this.pumping = true;
		const finish = (): void => {
			this.pumping = false;
			if (many) for (const v of this.plugin.views) v.refresh();
		};
		if (this.precise) {
			void this.pumpPrecise(this.precise).then(finish, (e) => {
				this.pumping = false;
				console.warn("GistWise: the model could not read notes", e);
			});
			return;
		}
		const step = (): void => {
			if (this.state !== "ready") {
				this.pumping = false;
				return;
			}
			if (engine.embedPending(20)) {
				window.setTimeout(step, 0);
				return;
			}
			finish();
		};
		window.setTimeout(step, 0);
	}

	/** The precise model: vectors kept from before are taken at once, the rest are read in the worker a few at a time. */
	private async pumpPrecise(m: PreciseModel): Promise<void> {
		const engine = this.plugin.engine;
		const cache = this.cache;
		if (!cache) return;
		// Many parts to read (the first time, or after big changes): say how long it takes, and say when it is done.
		const toRead = engine.pendingTexts(Infinity).filter((x) => !cache.has(x.text)).length;
		const s = t();
		const started = Date.now();
		const loud = toRead >= LOUD_PARTS;
		const minutes = Math.max(1, Math.round((toRead * MS_PER_PART) / 60000));
		// The first reading after the model was downloaded, or many new notes at once.
		if (loud) new Notice(cache.size === 0 ? s.meaningFirstReading(minutes) : s.meaningReadingStart(minutes), 20000);
		let shown = Date.now();
		while (this.precise === m) {
			const items = engine.pendingTexts(64);
			if (items.length === 0) break;
			const known: [number, Int8Array | null][] = [];
			const todo: { id: number; text: string }[] = [];
			for (const it of items) {
				const v = cache.get(it.text);
				if (v) known.push([it.id, v]);
				else if (todo.length < 4) todo.push(it);
			}
			engine.putVectors(known);
			if (todo.length) {
				const vecs = await m.embedTexts(todo.map((x) => x.text));
				if (this.precise !== m) return;
				engine.putVectors(
					todo.map((x, i) => {
						const v = vecs[i];
						const q = v ? quantize(v) : null;
						if (q) cache.set(x.text, q);
						return [x.id, q];
					}),
				);
			}
			if (Date.now() - shown > 1000) {
				shown = Date.now();
				for (const v of this.plugin.views) v.meaningProgress();
			}
			if (Date.now() - this.savedAt > 60000) await this.saveCache();
		}
		if (this.precise !== m) return;
		await this.saveCache(true);
		for (const v of this.plugin.views) v.meaningProgress();
		if (loud) new Notice(s.meaningReadingDone(Math.max(1, Math.round((Date.now() - started) / 60000))), 10000);
	}

	private changed(): void {
		this.plugin.settingTab?.update();
		for (const v of this.plugin.views) v.meaningChanged();
	}
}
