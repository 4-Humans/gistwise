import { CachedMetadata, getAllTags, Notice, parseFrontMatterAliases, Plugin, TAbstractFile, TFile } from "obsidian";
import { searchMatchLook, trackOwnFont, trackStockTheme, trackThemeLooks } from "./theme-mode";
import { AgentLink } from "./agent";
import { Engine, NoteInput } from "./engine/engine";
import { MeaningLink } from "./meaning/link";
import { t } from "./i18n";
import { ALL, allProfile, findProfile, Profile, readProfiles } from "./profiles";
import { DEFAULT_SETTINGS, GistWiseSettings, GistWiseSettingTab } from "./settings";
import { NoteHighlighter } from "./ui/highlight";
import { QueryHistory } from "./ui/history";
import { SearchModal } from "./ui/search-modal";
import { SearchPanel } from "./ui/search-panel";
import { HOVER_SOURCE } from "./ui/search-view";
import { SideView, VIEW_SIDE } from "./ui/side-view";
import type { SearchView } from "./ui/search-view";

const KEY_HISTORY = "gistwise-history";
const KEY_PROFILE = "gistwise-profile";

const SKIP_PROPS = new Set(["aliases", "alias", "tags", "tag", "cssclasses", "cssclass", "position"]);

/** Property values as plain strings: lists are flattened, links lose their brackets. */
function propValues(v: unknown): string[] {
	if (v === null || v === undefined) return [];
	if (Array.isArray(v)) return v.flatMap(propValues);
	if (typeof v === "string") return [v.replace(/^\[\[|\]\]$/g, "")];
	if (typeof v === "number" || typeof v === "boolean") return [String(v)];
	return [];
}

export default class GistWisePlugin extends Plugin {
	settings: GistWiseSettings = { ...DEFAULT_SETTINGS };
	engine = new Engine();
	/** Notes indexed so far while the index is being built, and how many there are. */
	progress = { done: 0, all: 0, ready: false };
	private building: Promise<void> | null = null;
	history = new QueryHistory([], 0);
	panel: SearchPanel | null = null;
	highlighter: NoteHighlighter | null = null;
	/** The command line tool for AI agents, put next to the plugin on request. */
	readonly agent = new AgentLink(this);
	settingTab: GistWiseSettingTab | null = null;
	/** Search by meaning, with a model kept on this device. */
	readonly meaning = new MeaningLink(this);
	/** The search fields on screen (the panel, a search window), told when the profile changes. */
	readonly views = new Set<SearchView>();
	/** The profile chosen on this device; "All" until another is picked. */
	private profileId = ALL;
	private profileCommands: string[] = [];
	/** Puts the text size chosen in the settings on every window again. */
	updateFont: (() => void) | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		trackStockTheme(this, "gistwise-stock-theme");
		// Found words take the color of found words in Obsidian's own search, kept under a name of their own,
		// so a theme can still set --gistwise-mark-bg and --gistwise-mark-text.
		trackThemeLooks(this, "gistwise-probe", [searchMatchLook("--gistwise-theme-mark-bg", "--gistwise-theme-mark-text")]);
		this.updateFont = trackOwnFont(this, "gistwise-own-font", "--gistwise-font-size", () =>
			this.settings.themeFont ? null : this.settings.fontSize,
		);
		this.history = new QueryHistory(this.loadHistory(), this.settings.history ? this.settings.historySize : 0, (items) => this.saveHistory(items));
		this.settingTab = new GistWiseSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.addCommand({ id: "open-search", name: t().commandOpen, callback: () => this.openSearch() });
		this.addRibbonIcon("search", t().ribbon, () => this.openSearch());
		this.registerView(VIEW_SIDE, (leaf) => new SideView(leaf, this));
		this.registerHoverLinkSource(HOVER_SOURCE, { display: "GistWise", defaultMod: true });
		this.addCommand({ id: "open-side", name: t().cmdSide, callback: () => void this.openSide() });
		this.highlighter = new NoteHighlighter(this);
		this.addCommand({ id: "next-match", name: t().cmdNext, checkCallback: (check) => this.hlCommand(check, () => this.highlighter?.step(1)) });
		this.addCommand({ id: "previous-match", name: t().cmdPrev, checkCallback: (check) => this.hlCommand(check, () => this.highlighter?.step(-1)) });
		this.addCommand({ id: "clear-marks", name: t().cmdClear, checkCallback: (check) => this.hlCommand(check, () => this.highlighter?.clear()) });
		this.profileId = this.loadLocal(KEY_PROFILE) as string;
		if (typeof this.profileId !== "string" || !findProfile(this.profileList(), this.profileId)) this.profileId = ALL;
		this.syncProfileCommands();

		this.app.workspace.onLayoutReady(() => {
			this.updatePanel();
			void this.agent.check();
			void this.meaning.check();
			// Notes changed while the model is on are read by it in the background.
			this.registerInterval(window.setInterval(() => this.meaning.pump(), 2000));
			void this.buildIndex().then(() => this.panel?.refresh());
			this.registerEvent(this.app.metadataCache.on("changed", (file, data, cache) => this.indexFile(file, data, cache)));
			this.registerEvent(this.app.vault.on("delete", (file) => this.forget(file)));
			this.registerEvent(
				this.app.vault.on("rename", (file, oldPath) => {
					this.engine.removeNote(oldPath);
					if (file instanceof TFile && file.extension === "md") void this.readAndIndex(file);
				}),
			);
		});
	}

	onunload(): void {
		this.panel?.destroy();
		this.panel = null;
		this.engine.setMeaning(null);
		void this.meaning.unload();
		this.engine.clear();
	}

	/** The search lives in the panel; with the panel switched off, in a window. */
	openSearch(initial = ""): void {
		if (this.panel) {
			this.panel.open();
			if (initial) this.panel.view.setQuery(initial);
			return;
		}
		new SearchModal(this.app, this, initial).open();
	}

	/** The search in the right side panel; with a query, it is searched there at once. */
	async openSide(query?: string): Promise<void> {
		const ws = this.app.workspace;
		let leaf = ws.getLeavesOfType(VIEW_SIDE)[0];
		if (!leaf) {
			const right = ws.getRightLeaf(false);
			if (!right) return;
			await right.setViewState({ type: VIEW_SIDE, active: true });
			leaf = right;
		}
		await ws.revealLeaf(leaf);
		const view = leaf.view;
		if (!(view instanceof SideView)) return;
		if (query !== undefined && query !== view.search?.query) view.setQuery(query);
		view.focus();
	}

	private hlCommand(check: boolean, run: () => void): boolean {
		if (!this.highlighter?.isActive) return false;
		if (!check) run();
		return true;
	}

	/** Shows or removes the search panel to match the settings. */
	updatePanel(): void {
		const want = this.settings.showPanel;
		if (want && !this.panel) this.panel = new SearchPanel(this);
		else if (!want && this.panel) {
			this.panel.destroy();
			this.panel = null;
		}
	}

	/** History follows the settings: switched off, it keeps nothing. */
	updateHistory(): void {
		this.history.setMax(this.settings.history ? this.settings.historySize : 0);
		this.panel?.refresh();
	}

	/** "All" first, then the person's profiles in their order. */
	profileList(): Profile[] {
		return [allProfile(this.settings, t().profileAll), ...this.settings.profiles];
	}

	get profile(): Profile {
		const list = this.profileList();
		return list.find((p) => p.id === this.profileId) ?? list[0];
	}

	/** Picks the profile for the searches on this device and tells the search fields on screen. */
	setProfile(id: string): void {
		this.profileId = this.settings.profiles.some((p) => p.id === id) ? id : ALL;
		this.saveLocal(KEY_PROFILE, this.profileId === ALL ? null : this.profileId);
		for (const v of this.views) v.profileChanged();
	}

	/** After profiles were added, removed, renamed or changed: commands, the chosen profile and the open searches follow. */
	profilesChanged(): void {
		if (!this.settings.profiles.some((p) => p.id === this.profileId)) this.profileId = ALL;
		this.syncProfileCommands();
		for (const v of this.views) v.profileChanged();
	}

	/** One command per profile, so each can have its own hotkey. */
	private syncProfileCommands(): void {
		for (const id of this.profileCommands) this.removeCommand(id);
		this.profileCommands = [];
		for (const p of this.profileList()) {
			const id = `profile-${p.id}`;
			this.addCommand({
				id,
				name: t().profileCommand(p.name),
				callback: () => {
					this.setProfile(p.id);
					this.openSearch();
				},
			});
			this.profileCommands.push(id);
		}
	}

	/** The plugin's own page in Obsidian's settings. */
	openSettings(): void {
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		if (!setting) return;
		setting.open();
		setting.openTabById(this.manifest.id);
	}

	private loadHistory(): string[] {
		const v = this.loadLocal(KEY_HISTORY);
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
	}

	loadLocal(key: string): unknown {
		try {
			return this.app.loadLocalStorage(key) as unknown;
		} catch {
			return null;
		}
	}

	saveLocal(key: string, value: unknown): void {
		try {
			this.app.saveLocalStorage(key, value);
		} catch {
			// Storage can be unavailable: the choice then lasts until Obsidian closes.
		}
	}

	/** Kept on this device for this vault, inside Obsidian, never in the vault's files. */
	private saveHistory(items: string[]): void {
		try {
			this.app.saveLocalStorage(KEY_HISTORY, items.length ? items : null);
		} catch {
			// Storage can be unavailable: the history then lasts until Obsidian closes.
		}
	}

	async loadSettings(): Promise<void> {
		const data = ((await this.loadData()) ?? {}) as Partial<GistWiseSettings>;
		this.settings = { ...DEFAULT_SETTINGS, ...data, weights: { ...DEFAULT_SETTINGS.weights, ...(data.weights ?? {}) } };
		this.settings.profiles = readProfiles(data.profiles, this.settings);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** Obsidian's "Excluded files" (Settings → Files and links): plain paths match from the start, /patterns/ as written. */
	private ignoreFilters: (string | RegExp)[] = [];

	private async readIgnoreFilters(): Promise<void> {
		try {
			const raw = JSON.parse(await this.app.vault.adapter.read(`${this.app.vault.configDir}/app.json`)) as { userIgnoreFilters?: unknown };
			const list = Array.isArray(raw.userIgnoreFilters) ? raw.userIgnoreFilters.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
			this.ignoreFilters = list.flatMap((f): (string | RegExp)[] => {
				if (f.length > 2 && f.startsWith("/") && f.endsWith("/")) {
					try {
						return [new RegExp(f.slice(1, -1))];
					} catch {
						return [];
					}
				}
				return [f];
			});
		} catch {
			this.ignoreFilters = [];
		}
	}

	private ignored(path: string): boolean {
		return this.ignoreFilters.some((f) => (typeof f === "string" ? path.startsWith(f) : f.test(path)));
	}

	/** Reads every note, a portion at a time so Obsidian stays responsive. */
	buildIndex(force = false): Promise<void> {
		if (this.building && !force) return this.building;
		this.building = (async () => {
			await this.readIgnoreFilters();
			if (force) this.engine.clear();
			const files = this.app.vault.getMarkdownFiles();
			this.progress = { done: 0, all: files.length, ready: false };
			for (let i = 0; i < files.length; i += 100) {
				for (const file of files.slice(i, i + 100)) {
					try {
						if (this.ignored(file.path)) continue;
						const content = await this.app.vault.cachedRead(file);
						this.engine.addNote(this.toInput(file, content, this.app.metadataCache.getFileCache(file)));
					} catch (e) {
						console.warn("GistWise: could not index", file.path, e);
					}
					this.progress.done++;
				}
				await new Promise((r) => window.setTimeout(r, 0));
			}
			this.progress.ready = true;
			if (force) new Notice(t().rebuilt);
		})();
		return this.building;
	}

	private indexFile(file: TFile, data: string, cache: CachedMetadata): void {
		if (file.extension !== "md") return;
		// Obsidian's "Excluded files" stay out of the search, as they do in Obsidian's own search.
		if (this.ignored(file.path)) return this.engine.removeNote(file.path);
		this.engine.addNote(this.toInput(file, data, cache));
	}

	private async readAndIndex(file: TFile): Promise<void> {
		if (this.ignored(file.path)) return this.engine.removeNote(file.path);
		const content = await this.app.vault.cachedRead(file);
		this.engine.addNote(this.toInput(file, content, this.app.metadataCache.getFileCache(file)));
	}

	private forget(file: TAbstractFile): void {
		this.engine.removeNote(file.path);
	}

	toInput(file: TFile, content: string, cache: CachedMetadata | null): NoteInput {
		const fm = cache?.frontmatter;
		const props: Record<string, string[]> = {};
		if (fm) {
			for (const [k, v] of Object.entries(fm)) {
				if (SKIP_PROPS.has(k.toLowerCase())) continue;
				props[k] = propValues(v);
			}
		}
		return {
			path: file.path,
			title: file.basename,
			aliases: parseFrontMatterAliases(fm ?? null) ?? [],
			tags: cache ? (getAllTags(cache) ?? []) : [],
			props,
			content,
		};
	}
}
