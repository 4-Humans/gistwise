import { App, Notice, Platform, PluginSettingTab, Setting, SettingDefinitionItem, SettingPage } from "obsidian";
import type { AgentFile } from "./agent";
import { DISK_MB, DOWNLOAD_MB, MEANING_KINDS } from "./meaning/link";
import { DEFAULT_WEIGHTS, Field, FIELDS, Granularity, Weights } from "./engine/engine";
import { Strings, t } from "./i18n";
import type GistWisePlugin from "./main";
import { allProfile, Emphasis, makeProfile, parseFolders, parseTags, Profile, Scope } from "./profiles";
import { AgentTextModal } from "./ui/agent-modal";
import { makeProfilePage } from "./ui/profile-page";

/** The site of 4 Humans, who make GistWise. */
const SITE = "https://4humans.io";
const MAKER = "4 Humans";

/** "Made by 4 Humans." with the name as a link to the site. */
function madeBy(text: string): DocumentFragment {
	const at = text.indexOf(MAKER);
	return createFragment((f) => {
		if (at < 0) {
			f.appendText(`${text} `);
			f.createEl("a", { text: SITE.replace("https://", ""), href: SITE });
			return;
		}
		f.appendText(text.slice(0, at));
		f.createEl("a", { text: MAKER, href: SITE });
		f.appendText(text.slice(at + MAKER.length));
	});
}

/** The control that chooses the model for search by meaning. */
const KEY_MODEL = "meaningModel";

export interface GistWiseSettings {
	granularity: Granularity;
	limit: number;
	fuzzy: boolean;
	layout: boolean;
	exclude: string[];
	weights: Weights;
	showPanel: boolean;
	history: boolean;
	historySize: number;
	highlight: boolean;
	/** The panels' text has the sizes of the theme's interface text; off: `fontSize` below. */
	themeFont: boolean;
	/** Own size of the panels' text, in pixels (the theme's "small" interface text). */
	fontSize: number;
	/** The person's search profiles; "All" is not among them, it is the settings above. */
	profiles: Profile[];
}

export const DEFAULT_SETTINGS: GistWiseSettings = {
	granularity: "note",
	limit: 50,
	fuzzy: true,
	layout: true,
	exclude: [],
	weights: { ...DEFAULT_WEIGHTS },
	showPanel: true,
	history: true,
	historySize: 20,
	highlight: true,
	themeFont: true,
	fontSize: 13,
	profiles: [],
};

const capitalize = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1);

/**
 * A row that deletes something (the search history, the model): a button in the theme's warning look,
 * as Obsidian draws its own deleting buttons, so every theme shows it as dangerous in its own way.
 * The row also has the class gistwise-danger-row, for themes that mark the whole row.
 */
function dangerRow(setting: Setting, text: string, run: () => void): void {
	setting.settingEl.addClass("gistwise-danger-row");
	setting.addButton((b) => b.setButtonText(text).setDestructive().onClick(run));
}

/** A profile in one line: where it looks, its tags and its view. */
function profileSummary(p: Profile, s: Strings): string {
	const folders = p.folders.join(", ") || "—";
	const where = p.scope === "only" ? s.profileSummaryOnly(folders) : p.scope === "except" ? s.profileSummaryExcept(folders) : s.profileSummaryAll;
	const view = { note: s.viewNote, section: s.viewSection, block: s.viewBlock }[p.granularity];
	return [where, ...p.tags.map((x) => "#" + x), view.toLowerCase()].join(" · ");
}

export class GistWiseSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: GistWisePlugin) {
		super(app, plugin);
	}

	/** Settings are declared, so they show up in the app's settings search. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		const s = t();
		const e = this.plugin.engine;
		return [
			{
				type: "group",
				heading: s.settingsSearch,
				items: [
					{
						name: s.defaultView,
						desc: s.defaultViewDesc,
						control: {
							type: "dropdown",
							key: "granularity",
							options: { note: s.viewNote, section: s.viewSection, block: s.viewBlock },
							defaultValue: DEFAULT_SETTINGS.granularity,
						},
					},
					{
						name: s.limit,
						control: { type: "slider", key: "limit", min: 10, max: 200, step: 10, defaultValue: DEFAULT_SETTINGS.limit },
					},
					{ name: s.typos, desc: s.typosDesc, control: { type: "toggle", key: "fuzzy", defaultValue: true } },
					{ name: s.layout, desc: s.layoutDesc, control: { type: "toggle", key: "layout", defaultValue: true } },
					{ name: s.highlight, desc: s.highlightDesc, control: { type: "toggle", key: "highlight", defaultValue: true } },
					{ name: s.exclude, desc: s.excludeDesc, control: { type: "textarea", key: "exclude", rows: 4 } },
				],
			},
			{
				type: "list",
				heading: s.profiles,
				emptyState: s.profilesEmpty,
				addItem: { name: s.profileAdd, action: () => this.addProfile() },
				onDelete: (i) => this.deleteProfile(i),
				onReorder: (from, to) => this.moveProfile(from, to),
				items: this.plugin.settings.profiles.map((p) => ({
					type: "page" as const,
					name: p.name,
					displayValue: () => profileSummary(p, s),
					page: () => this.profilePage(p),
				})),
			},
			{
				type: "group",
				heading: s.settingsPanel,
				items: [
					{ name: s.showPanel, desc: s.showPanelDesc, control: { type: "toggle", key: "showPanel", defaultValue: true } },
					{ name: s.themeFont, desc: s.themeFontDesc, control: { type: "toggle", key: "themeFont", defaultValue: true } },
					{
						name: s.fontSize,
						desc: s.fontSizeDesc,
						visible: () => !this.plugin.settings.themeFont,
						control: { type: "slider", key: "fontSize", min: 10, max: 20, step: 1, defaultValue: DEFAULT_SETTINGS.fontSize },
					},
					{
						name: s.resetPanel,
						desc: Platform.isMobile ? s.resetPanelDescPhone : s.resetPanelDesc,
						action: () => this.plugin.panel?.resetPlace(),
					},
				],
			},
			{
				type: "group",
				heading: s.history,
				items: [
					{ name: s.historyOn, desc: s.historyOnDesc, control: { type: "toggle", key: "history", defaultValue: true } },
					{
						name: s.historySize,
						control: { type: "slider", key: "historySize", min: 5, max: 100, step: 5, defaultValue: DEFAULT_SETTINGS.historySize },
					},
					{
						name: s.historyClear,
						desc: s.historyCount(this.plugin.history.size),
						render: (setting: Setting) =>
							dangerRow(setting, s.historyClearButton, () => {
								this.plugin.history.clear();
								this.plugin.panel?.refresh();
								this.update();
							}),
					},
				],
			},
			{
				type: "group",
				heading: s.weights,
				items: [
					...FIELDS.filter((f) => f !== "body").map((f) => ({
						name: capitalize(s.field[f] ?? f),
						desc: f === FIELDS[0] ? s.weightsDesc : undefined,
						control: { type: "slider" as const, key: `weights.${f}`, min: 0, max: 10, step: 0.5, defaultValue: DEFAULT_WEIGHTS[f] },
					})),
					{
						name: s.resetWeights,
						action: () => {
							this.plugin.settings.weights = { ...DEFAULT_WEIGHTS };
							void this.plugin.saveSettings().then(() => this.update());
						},
					},
				],
			},
			this.meaningGroup(),
			...this.agentGroup(),
			{
				type: "group",
				heading: s.index,
				items: [
					{
						name: s.rebuild,
						desc: s.indexStats(e.noteCount, e.blockCount, e.wordCount),
						action: () => {
							void this.plugin.buildIndex(true).then(() => this.update());
						},
					},
				],
			},
			{
				type: "group",
				heading: s.about,
				items: [
					{
						name: `GistWise ${this.plugin.manifest.version}`,
						desc: madeBy(s.madeBy),
						aliases: ["4 Humans"],
					},
				],
			},
		];
	}

	/** Search by meaning: one of two models, downloaded on request and removable. */
	private meaningGroup(): SettingDefinitionItem {
		const s = t();
		const m = this.plugin.meaning;
		const mb = Math.round(m.size / 1e6);
		const kind = m.kind;
		return {
			type: "group",
			heading: s.meaning,
			items: [
				{
					name: s.meaningModel,
					desc: s.meaningModelDesc,
					aliases: ["semantic", "embeddings", "смысл", "model", "модель"],
					control: {
						type: "dropdown",
						key: KEY_MODEL,
						options: Object.fromEntries(MEANING_KINDS.map((k) => [k, s.meaningKind(k, DISK_MB[k], m.has(k))])),
					},
				},
				{
					name: m.outdated && kind === "fast" ? s.meaningUpdate : s.meaningGet,
					desc: m.downloading ? s.meaningDownloading : m.outdated && kind === "fast" ? s.meaningUpdateDesc(DOWNLOAD_MB.fast) : s.meaningGetDesc(kind, DOWNLOAD_MB[kind], DISK_MB[kind]),
					visible: () => !m.installed || (m.kind === "fast" && m.outdated),
					action: () => {
						const done = m.download();
						this.update();
						void done.then(() => this.update());
					},
				},
				{
					name: s.meaningRemove,
					desc: s.meaningRemoveDesc(mb),
					visible: () => m.installed,
					render: (setting: Setting) =>
						dangerRow(setting, s.meaningRemoveButton, () => {
							void m.remove().then(() => {
								new Notice(s.meaningRemoved);
								this.update();
							});
						}),
				},
			],
		};
	}

	/** Connecting an AI agent: only on a computer, where agents run. Rows that need the tool show once it is in place. */
	private agentGroup(): SettingDefinitionItem[] {
		const s = t();
		const link = this.plugin.agent;
		if (!link.available) return [];
		const ready = () => link.ready;
		const write = (name: AgentFile) => () =>
			void link.addTo(name, s.agentLang).then(() => {
				new Notice(s.agentDone(name));
				this.update();
			});
		return [
			{
				type: "group",
				heading: s.agents,
				items: [
					{
						name: s.agentConnect,
						desc: link.ready ? s.agentConnected(link.fullPath) : s.agentConnectDesc,
						aliases: ["Claude Code", "Codex", "MCP", "CLI"],
						action: () =>
							void link.install().then(() => {
								new Notice(s.agentInstalled);
								this.update();
							}),
					},
					{ name: s.agentClaude, desc: link.written.has("CLAUDE.md") ? s.agentWritten("CLAUDE.md") : s.agentClaudeDesc, visible: ready, action: write("CLAUDE.md") },
					{ name: s.agentAgents, desc: link.written.has("AGENTS.md") ? s.agentWritten("AGENTS.md") : s.agentAgentsDesc, visible: ready, action: write("AGENTS.md") },
					{
						name: s.agentShow,
						desc: s.agentShowDesc,
						visible: ready,
						action: () => new AgentTextModal(this.app, link.instructions(s.agentLang), link.mcpConfig()).open(),
					},
				],
			},
		];
	}

	/** One profile on its own page. */
	private profilePage(p: Profile): SettingPage {
		return makeProfilePage(p, (el, redraw, renamed, leave) => this.profileFields(el, p, redraw, renamed, leave), () => this.update());
	}

	/** The settings of one profile, on its own page. */
	profileFields(box: HTMLElement, p: Profile, redraw: () => void, renamed?: (name: string) => void, leave?: () => void): void {
		const s = t();
		const set = (field: string, sub?: string) => (v: unknown) =>
			void this.setProfileValue(p, field, v, sub).then(() => {
				if (field === "scope" || field === "emphasis") redraw();
				if (field === "name") renamed?.(p.name);
			});
		new Setting(box).setName(s.profileName).addText((x) => x.setValue(p.name).onChange(set("name")));
		new Setting(box).setName(s.profileScope).addDropdown((d) =>
			d.addOptions({ all: s.scopeAll, only: s.scopeOnly, except: s.scopeExcept }).setValue(p.scope).onChange(set("scope")),
		);
		if (p.scope !== "all") {
			new Setting(box).setName(s.profileFolders).setDesc(s.profileFoldersDesc).addTextArea((x) => x.setValue(p.folders.join("\n")).onChange(set("folders")));
		}
		new Setting(box).setName(s.profileTags).setDesc(s.profileTagsDesc).addText((x) => x.setValue(p.tags.map((y) => "#" + y).join(" ")).onChange(set("tags")));
		new Setting(box).setName(s.defaultView).addDropdown((d) =>
			d.addOptions({ note: s.viewNote, section: s.viewSection, block: s.viewBlock }).setValue(p.granularity).onChange(set("granularity")),
		);
		new Setting(box).setName(s.typos).addToggle((x) => x.setValue(p.fuzzy).onChange(set("fuzzy")));
		new Setting(box).setName(s.limit).addSlider((x) => x.setLimits(10, 200, 10).setValue(p.limit).onChange(set("limit")));
		new Setting(box).setName(s.profileEmphasis).setDesc(s.profileEmphasisDesc).addDropdown((d) =>
			d.addOptions({ balanced: s.emphBalanced, titles: s.emphTitles, text: s.emphText, custom: s.emphCustom }).setValue(p.emphasis).onChange(set("emphasis")),
		);
		if (p.emphasis === "custom") {
			for (const f of FIELDS) {
				if (f === "body") continue;
				new Setting(box).setName(capitalize(s.field[f] ?? f)).addSlider((x) => x.setLimits(0, 10, 0.5).setValue(p.weights[f]).onChange(set("w", f)));
			}
		}
		// Copy, move and delete change the list: from a page, go back to it first.
		const then = (act: () => void) => () => {
			leave?.();
			act();
		};
		const list = this.plugin.settings.profiles;
		const row = new Setting(box);
		row.addButton((b) => b.setButtonText(s.profileCopy).onClick(then(() => this.copyProfile(p))));
		if (list.indexOf(p) > 0) row.addButton((b) => b.setButtonText(s.profileUp).onClick(then(() => this.moveProfile(list.indexOf(p), list.indexOf(p) - 1))));
		row.addButton((b) => {
			b.setButtonText(s.profileDelete).onClick(then(() => this.deleteProfile(list.indexOf(p))));
			b.setDestructive();
		});
	}

	private async setProfileValue(p: Profile, field: string, value: unknown, sub?: string): Promise<void> {
		switch (field) {
			case "name": {
				const name = String(value).trim();
				if (name) p.name = name;
				break;
			}
			case "scope":
				p.scope = value as Scope;
				break;
			case "folders":
				p.folders = parseFolders(String(value));
				break;
			case "tags":
				p.tags = parseTags(String(value));
				break;
			case "granularity":
				p.granularity = value as Granularity;
				break;
			case "fuzzy":
				p.fuzzy = Boolean(value);
				break;
			case "limit":
				p.limit = Number(value);
				break;
			case "emphasis":
				p.emphasis = value as Emphasis;
				break;
			case "w":
				p.weights[sub as Field] = Number(value);
				break;
		}
		await this.plugin.saveSettings();
		this.plugin.profilesChanged();
	}

	private async commitProfiles(): Promise<void> {
		await this.plugin.saveSettings();
		this.plugin.profilesChanged();
		this.update();
	}

	/** A new profile starts from the settings above, under a free name. */
	private addProfile(): void {
		const s = t();
		const st = this.plugin.settings;
		const base = allProfile(st, s.profileAll);
		const same = FIELDS.every((f) => st.weights[f] === DEFAULT_WEIGHTS[f]);
		st.profiles.push(makeProfile(st.profiles, { ...base, emphasis: same ? "balanced" : "custom" }, s.profileAdd, s.profileAll));
		void this.commitProfiles();
	}

	private copyProfile(p: Profile): void {
		const s = t();
		const list = this.plugin.settings.profiles;
		const i = list.indexOf(p);
		list.splice(i + 1, 0, makeProfile(list, p, s.profileCopyName(p.name), s.profileAll));
		void this.commitProfiles();
	}

	private moveProfile(from: number, to: number): void {
		const list = this.plugin.settings.profiles;
		const [p] = list.splice(from, 1);
		if (!p) return;
		list.splice(to, 0, p);
		void this.commitProfiles();
	}

	/** Deleting is undone from the message, like clearing the history in the panel. */
	private deleteProfile(i: number): void {
		const s = t();
		const list = this.plugin.settings.profiles;
		const [p] = list.splice(i, 1);
		if (!p) return;
		void this.commitProfiles();
		let notice: Notice | null = null;
		const msg = createFragment((f) => {
			f.createSpan({ text: s.profileDeleted(p.name) + " " });
			const b = f.createEl("button", { cls: "gistwise-flash-button gistwise-flash-undo mod-warning", text: s.historyRestore });
			b.addEventListener("click", () => {
				if (!this.plugin.settings.profiles.some((x) => x.id === p.id)) {
					this.plugin.settings.profiles.splice(Math.min(i, this.plugin.settings.profiles.length), 0, p);
					void this.commitProfiles();
				}
				notice?.hide();
			});
		});
		notice = new Notice(msg, 8000);
	}

	getControlValue(key: string): unknown {
		const st = this.plugin.settings;
		if (key === KEY_MODEL) return this.plugin.meaning.kind;
		if (key.startsWith("weights.")) return st.weights[key.slice(8) as keyof Weights];
		if (key === "exclude") return st.exclude.join("\n");
		return st[key as keyof GistWiseSettings];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const st = this.plugin.settings;
		// The model is chosen for this device, not kept with the settings that sync between devices.
		if (key === KEY_MODEL) {
			await this.plugin.meaning.choose(value === "precise" ? "precise" : "fast");
			this.update();
			return;
		}
		if (key.startsWith("weights.")) st.weights[key.slice(8) as keyof Weights] = Number(value);
		else if (key === "exclude") st.exclude = parseFolders(String(value));
		else if (key === "granularity") st.granularity = value as Granularity;
		else if (key === "limit") st.limit = Number(value);
		else if (key === "fuzzy" || key === "layout") st[key] = Boolean(value);
		else if (key === "showPanel") st.showPanel = Boolean(value);
		else if (key === "highlight") st.highlight = Boolean(value);
		else if (key === "themeFont") st.themeFont = Boolean(value);
		else if (key === "fontSize") st.fontSize = Math.min(20, Math.max(10, Number(value) || DEFAULT_SETTINGS.fontSize));
		else if (key === "history") st.history = Boolean(value);
		else if (key === "historySize") st.historySize = Number(value);
		await this.plugin.saveSettings();
		if (key === "showPanel") this.plugin.updatePanel();
		if (key === "highlight" && !st.highlight) this.plugin.highlighter?.clear();
		if (key === "history" || key === "historySize") this.plugin.updateHistory();
		if (key === "themeFont" || key === "fontSize") this.plugin.updateFont?.();
		// The own size shows only while the theme's size is off.
		if (key === "themeFont") this.update();
	}
}
