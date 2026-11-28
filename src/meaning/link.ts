import { normalizePath, Notice, requestUrl } from "obsidian";
import { t } from "../i18n";
import type GistWisePlugin from "../main";
import { buildMeaningFile } from "./convert";
import { StaticModel } from "./model";

export const MEANING_FILE = "meaning.bin";
const KEY_ON = "gistwise-meaning";

/**
 * The model: sentence-transformers/static-similarity-mrl-multilingual-v1 (Apache-2.0), pinned to one revision,
 * so every download is the same file and is checked byte for byte.
 */
const MODEL_PAGE = "https://huggingface.co/sentence-transformers/static-similarity-mrl-multilingual-v1";
const REVISION = "b68f4122911bcffcd6e1f695f2d99cd6788972d8";
const SOURCES = {
	model: { path: "onnx/model_int8.onnx", size: 108424888, sha256: "9eaf678438a0c2669e7388e90fd8ef25c3138dd3155cb0d62fd8114760405a3a" },
	tokenizer: { path: "0_StaticEmbedding/tokenizer.json", size: 2563370, sha256: "11aaf894a4ccf3d95e8830e27c0f8152791fbbff2b988e29a265580b86edd216" },
};
/** The file GistWise makes from them. */
const RESULT_SHA256 = "1ff2f38b511f7b3892c2f1e0d3334e94d024a98fa602421675117714be64d3ff";
const RESULT_SIZE = 27976930;
export const DOWNLOAD_MB = Math.round((SOURCES.model.size + SOURCES.tokenizer.size) / 1e6);

async function sha256(data: ArrayBuffer): Promise<string> {
	const d = await window.crypto.subtle.digest("SHA-256", data);
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchChecked(src: { path: string; size: number; sha256: string }): Promise<ArrayBuffer> {
	const r = await requestUrl({ url: `${MODEL_PAGE}/resolve/${REVISION}/${src.path}`, throw: false });
	if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
	const data = r.arrayBuffer;
	if (data.byteLength !== src.size || (await sha256(data)) !== src.sha256) throw new Error("checksum");
	return data;
}

export type MeaningState = "none" | "downloading" | "installed" | "loading" | "ready";

/**
 * Search by meaning: the model is downloaded once on request, made into a small table and kept in the plugin's folder.
 * It runs on this device; notes are never sent anywhere. Switched on, it reads the notes a portion at a time.
 */
export class MeaningLink {
	state: MeaningState = "none";
	/** Size of the model file on disk, in bytes. */
	size = 0;
	/** The search by meaning is switched on (on this device). */
	on = false;
	/** The file on disk is from an earlier model: a newer one comes with this version of the plugin. */
	outdated = false;
	private pumping = false;

	constructor(private plugin: GistWisePlugin) {}

	get file(): string {
		const p = this.plugin;
		return normalizePath(`${p.manifest.dir ?? `${p.app.vault.configDir}/plugins/${p.manifest.id}`}/${MEANING_FILE}`);
	}

	get installed(): boolean {
		return this.state !== "none" && this.state !== "downloading";
	}

	get downloading(): boolean {
		return this.state === "downloading";
	}

	/** On start: is the model here, and was the search by meaning left on. */
	async check(): Promise<void> {
		const a = this.plugin.app.vault.adapter;
		if (!(await a.exists(this.file))) return;
		this.size = (await a.stat(this.file))?.size ?? 0;
		this.outdated = this.size !== RESULT_SIZE;
		this.state = "installed";
		if (this.plugin.loadLocal(KEY_ON) === true) await this.setOn(true);
		else this.changed();
	}

	/** Downloads the model (or a newer one in place of the old), checks it, and keeps the small table made from it. */
	async install(): Promise<void> {
		if (this.state === "downloading" || (this.installed && !this.outdated)) return;
		const was = this.state;
		await this.setOn(false);
		this.state = "downloading";
		this.changed();
		try {
			const [model, tokenizer] = await Promise.all([fetchChecked(SOURCES.model), fetchChecked(SOURCES.tokenizer)]);
			const table = buildMeaningFile(new Uint8Array(model), new TextDecoder().decode(tokenizer));
			if ((await sha256(table.buffer)) !== RESULT_SHA256) throw new Error("checksum");
			await this.plugin.app.vault.adapter.writeBinary(this.file, table.buffer);
			this.size = table.byteLength;
			this.outdated = false;
			this.state = "installed";
		} catch (e) {
			this.state = was === "none" ? "none" : "installed";
			this.changed();
			throw e;
		}
		await this.setOn(true);
	}

	/** Downloads the model with a message when it is done. Returns null when it worked, or what went wrong. */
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

	/** Removes the model from this device; the search by meaning goes off. */
	async remove(): Promise<void> {
		await this.setOn(false);
		const a = this.plugin.app.vault.adapter;
		if (await a.exists(this.file)) await a.remove(this.file);
		this.state = "none";
		this.size = 0;
		this.changed();
	}

	async setOn(on: boolean): Promise<void> {
		if (on && !this.installed) return;
		this.on = on;
		this.plugin.saveLocal(KEY_ON, on ? true : null);
		const engine = this.plugin.engine;
		if (!on) {
			engine.setMeaning(null);
			if (this.installed) this.state = "installed";
			this.changed();
			return;
		}
		if (this.state === "installed") {
			this.state = "loading";
			this.changed();
			try {
				const data = await this.plugin.app.vault.adapter.readBinary(this.file);
				if (!this.on) {
					this.state = "installed";
					return;
				}
				engine.setMeaning(StaticModel.fromFile(data));
				this.state = "ready";
			} catch (e) {
				console.warn("GistWise: could not read the model", e);
				this.state = "installed";
				this.on = false;
				this.plugin.saveLocal(KEY_ON, null);
			}
		}
		this.changed();
		this.pump();
	}

	/** Reads notes with the model while there are any left, a few milliseconds at a time, so Obsidian stays responsive. */
	pump(): void {
		if (this.pumping || this.state !== "ready") return;
		const engine = this.plugin.engine;
		const { done, all } = engine.meaningProgress;
		if (done === all) return;
		// A few edited notes are read quietly; after many, the results on screen are searched again.
		const many = all - done > 50;
		this.pumping = true;
		const step = (): void => {
			if (this.state !== "ready") {
				this.pumping = false;
				return;
			}
			if (engine.embedPending(20)) {
				window.setTimeout(step, 0);
				return;
			}
			this.pumping = false;
			if (many) for (const v of this.plugin.views) v.refresh();
		};
		window.setTimeout(step, 0);
	}

	private changed(): void {
		this.plugin.settingTab?.update();
		for (const v of this.plugin.views) v.meaningChanged();
	}
}
