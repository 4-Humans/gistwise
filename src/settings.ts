import { App, Notice, PluginSettingTab, requireApiVersion, Setting, SettingDefinitionItem, SettingPage } from "obsidian";
import { DEFAULT_WEIGHTS, Field, FIELDS, Granularity, Weights } from "./engine/engine";
import { Strings, t } from "./i18n";
import type GistWisePlugin from "./main";
import { allProfile, Emphasis, makeProfile, parseFolders, parseTags, Profile, Scope } from "./profiles";
import { makeProfilePage } from "./ui/profile-page";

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
	profiles: [],
};

const capitalize = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1);

/** A profile in one line: where it looks, its tags and its view. */
function profileSummary(p: Profile, s: Strings): string {
	const folders = p.folders.join(", ") || "—";
	const where = p.scope === "only" ? s.profileSummaryOnly(folders) : p.scope === "except" ? s.profileSummaryExcept(folders) : s.profileSummaryAll;
	const view = { note: s.viewNote, section: s.viewSection, block: s.viewBlock }[p.granularity];
	return [where, ...p.tags.map((x) => "#" + x), view.toLowerCase()].join(" · ");
}

export class GistWiseSettingTab extends PluginSettingTab {
	/** Older Obsidian: the profile whose settings are unfolded. */
	private openProfile: string | null = null;

	constructor(app: App, private plugin: GistWisePlugin) {
		super(app, plugin);
	}

	/** Obsidian 1.13+: settings are declared, so they show up in the app's settings search. */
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
					{
						name: s.resetPanel,
						desc: s.resetPanelDesc,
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
						action: () => {
							this.plugin.history.clear();
							this.plugin.panel?.refresh();
							this.display();
						},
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
							void this.plugin.saveSettings().then(() => this.display());
						},
					},
				],
			},
			{
				type: "group",
				heading: s.index,
				items: [
					{
						name: s.rebuild,
						desc: s.indexStats(e.noteCount, e.blockCount, e.wordCount),
						action: () => {
							void this.plugin.buildIndex(true).then(() => this.display());
						},
					},
				],
			},
		];
	}

	/** One profile on its own page (Obsidian 1.13+, where pages exist). */
	private profilePage(p: Profile): SettingPage {
		const page = makeProfilePage(p, (el, redraw, renamed, leave) => this.profileFields(el, p, redraw, renamed, leave), () => this.display());
		// Declared settings, and so this page, are used only from Obsidian 1.13 on.
		if (!page) throw new Error("GistWise: settings pages need Obsidian 1.13");
		return page;
	}

	/** The settings of one profile: on its page, or unfolded under its row in older Obsidian. */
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
			if (requireApiVersion("1.13.0")) b.setDestructive();
			else b.buttonEl.addClass("mod-warning");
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
		this.display();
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
			const b = f.createEl("button", { cls: "gistwise-flash-button gistwise-flash-undo", text: s.historyRestore });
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
		if (key.startsWith("weights.")) return st.weights[key.slice(8) as keyof Weights];
		if (key === "exclude") return st.exclude.join("\n");
		return st[key as keyof GistWiseSettings];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const st = this.plugin.settings;
		if (key.startsWith("weights.")) st.weights[key.slice(8) as keyof Weights] = Number(value);
		else if (key === "exclude") st.exclude = parseFolders(String(value));
		else if (key === "granularity") st.granularity = value as Granularity;
		else if (key === "limit") st.limit = Number(value);
		else if (key === "fuzzy" || key === "layout") st[key] = Boolean(value);
		else if (key === "showPanel") st.showPanel = Boolean(value);
		else if (key === "highlight") st.highlight = Boolean(value);
		else if (key === "history") st.history = Boolean(value);
		else if (key === "historySize") st.historySize = Number(value);
		await this.plugin.saveSettings();
		if (key === "showPanel") this.plugin.updatePanel();
		if (key === "highlight" && !st.highlight) this.plugin.highlighter?.clear();
		if (key === "history" || key === "historySize") this.plugin.updateHistory();
	}

	/** Re-render; on 1.13+ the app draws the declared settings, older apps get the hand-built tab. */
	display(): void {
		if (requireApiVersion("1.13.0")) {
			this.update();
			super.display();
			return;
		}
		this.displayLegacy();
	}

	private displayLegacy(): void {
		const s = t();
		const { containerEl } = this;
		containerEl.empty();
		const settings = this.plugin.settings;
		const save = (): Promise<void> => this.plugin.saveSettings();

		new Setting(containerEl).setName(s.settingsSearch).setHeading();
		new Setting(containerEl)
			.setName(s.defaultView)
			.setDesc(s.defaultViewDesc)
			.addDropdown((d) =>
				d
					.addOption("note", s.viewNote)
					.addOption("section", s.viewSection)
					.addOption("block", s.viewBlock)
					.setValue(settings.granularity)
					.onChange(async (v) => {
						settings.granularity = v as Granularity;
						await save();
					}),
			);
		new Setting(containerEl).setName(s.limit).addSlider((sl) =>
			sl
				.setLimits(10, 200, 10)
				.setValue(settings.limit)
				.onChange(async (v) => {
					settings.limit = v;
					await save();
				}),
		);
		new Setting(containerEl)
			.setName(s.typos)
			.setDesc(s.typosDesc)
			.addToggle((tg) =>
				tg.setValue(settings.fuzzy).onChange(async (v) => {
					settings.fuzzy = v;
					await save();
				}),
			);
		new Setting(containerEl)
			.setName(s.layout)
			.setDesc(s.layoutDesc)
			.addToggle((tg) =>
				tg.setValue(settings.layout).onChange(async (v) => {
					settings.layout = v;
					await save();
				}),
			);
		new Setting(containerEl)
			.setName(s.highlight)
			.setDesc(s.highlightDesc)
			.addToggle((tg) =>
				tg.setValue(settings.highlight).onChange(async (v) => {
					settings.highlight = v;
					await save();
					if (!v) this.plugin.highlighter?.clear();
				}),
			);
		new Setting(containerEl)
			.setName(s.exclude)
			.setDesc(s.excludeDesc)
			.addTextArea((ta) =>
				ta.setValue(settings.exclude.join("\n")).onChange(async (v) => {
					settings.exclude = parseFolders(v);
					await save();
				}),
			);

		this.legacyProfiles(containerEl);

		new Setting(containerEl).setName(s.settingsPanel).setHeading();
		new Setting(containerEl)
			.setName(s.showPanel)
			.setDesc(s.showPanelDesc)
			.addToggle((tg) =>
				tg.setValue(settings.showPanel).onChange(async (v) => {
					settings.showPanel = v;
					await save();
					this.plugin.updatePanel();
				}),
			);
		new Setting(containerEl)
			.setName(s.resetPanel)
			.setDesc(s.resetPanelDesc)
			.addButton((b) => b.setButtonText(s.resetPanel).onClick(() => this.plugin.panel?.resetPlace()));

		new Setting(containerEl).setName(s.history).setHeading();
		new Setting(containerEl)
			.setName(s.historyOn)
			.setDesc(s.historyOnDesc)
			.addToggle((tg) =>
				tg.setValue(settings.history).onChange(async (v) => {
					settings.history = v;
					await save();
					this.plugin.updateHistory();
				}),
			);
		new Setting(containerEl).setName(s.historySize).addSlider((sl) =>
			sl
				.setLimits(5, 100, 5)
				.setValue(settings.historySize)
				.onChange(async (v) => {
					settings.historySize = v;
					await save();
					this.plugin.updateHistory();
				}),
		);
		new Setting(containerEl)
			.setName(s.historyClear)
			.setDesc(s.historyCount(this.plugin.history.size))
			.addButton((b) =>
				b.setButtonText(s.historyClear).onClick(() => {
					this.plugin.history.clear();
					this.plugin.panel?.refresh();
					this.displayLegacy();
				}),
			);

		new Setting(containerEl).setName(s.weights).setDesc(s.weightsDesc).setHeading();
		for (const f of FIELDS) {
			if (f === "body") continue;
			new Setting(containerEl).setName(capitalize(s.field[f] ?? f)).addSlider((sl) =>
				sl
					.setLimits(0, 10, 0.5)
					.setValue(settings.weights[f])
					.onChange(async (v) => {
						settings.weights[f] = v;
						await save();
					}),
			);
		}
		new Setting(containerEl).addButton((b) =>
			b.setButtonText(s.resetWeights).onClick(async () => {
				settings.weights = { ...DEFAULT_WEIGHTS };
				await save();
				this.displayLegacy();
			}),
		);

		new Setting(containerEl).setName(s.index).setHeading();
		const e = this.plugin.engine;
		new Setting(containerEl).setName(s.indexStats(e.noteCount, e.blockCount, e.wordCount)).addButton((b) =>
			b.setButtonText(s.rebuild).onClick(async () => {
				await this.plugin.buildIndex(true);
				this.displayLegacy();
			}),
		);
	}

	/** Older Obsidian: each profile is a row; the pencil opens its settings under it. */
	private legacyProfiles(containerEl: HTMLElement): void {
		const s = t();
		const list = this.plugin.settings.profiles;
		new Setting(containerEl)
			.setName(s.profiles)
			.setHeading()
			.addExtraButton((b) => b.setIcon("plus").setTooltip(s.profileAdd).onClick(() => this.addProfile()));
		if (list.length === 0) {
			containerEl.createDiv({ cls: "setting-item-description gistwise-profiles-empty", text: s.profilesEmpty });
			return;
		}
		list.forEach((p) => {
			const row = new Setting(containerEl).setName(p.name).setDesc(profileSummary(p, s));
			row.addExtraButton((b) =>
				b
					.setIcon(this.openProfile === p.id ? "chevron-up" : "pencil")
					.setTooltip(s.profileName)
					.onClick(() => {
						this.openProfile = this.openProfile === p.id ? null : p.id;
						this.display();
					}),
			);
			if (this.openProfile !== p.id) return;
			this.profileFields(containerEl.createDiv({ cls: "gistwise-profile-edit" }), p, () => this.display());
		});
	}
}
