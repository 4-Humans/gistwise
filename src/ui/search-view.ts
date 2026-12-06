import { debounce, HoverParent, HoverPopover, Keymap, Menu, Platform, setIcon, setTooltip, TFile } from "obsidian";
import { Granularity, MatchKind, Result, SearchResponse } from "../engine/engine";
import { Strings, t } from "../i18n";
import type GistWisePlugin from "../main";
import { addOr, addPart, isCondition, PartKind, QueryPart, queryParts, removeGroup, removePart, togglePart } from "../engine/query";
import { ALL, allProfile, searchOptions } from "../profiles";
import { byCount, Pick, PickModal, vaultFacts } from "./builder";
import { MeaningModal } from "./meaning-modal";

const KIND: Record<MatchKind, keyof Strings> = { exact: "kindExact", form: "kindForm", typo: "kindTypo", prefix: "kindPrefix" };
const FLASH_MS = 8000;
/** How long results stay on screen before their query is kept in the history. */
const KEEP_MS = 2500;
const KEY_BUILDER = "gistwise-builder";
const PART_ICON: Record<PartKind | "or" | "open" | "close", string> = { or: "split", open: "parentheses", close: "parentheses", word: "type", phrase: "quote", path: "folder", file: "file-text", tag: "hash", link: "link", prop: "list" };
/** The name GistWise has in Obsidian's page preview settings. */
export const HOVER_SOURCE = "gistwise";

export interface SearchViewOptions {
	/** A result was opened: the panel folds back to its field, the window closes. */
	onOpened: () => void;
	/** Escape in the field. */
	onEscape: () => void;
	/** Something to put at the end of the field's row (the panel's collapse button). */
	barEnd?: (bar: HTMLElement) => void;
	/**
	 * The side panel: a click first chooses a result (and shows it below the list),
	 * a second click or Enter opens it, and the list stays.
	 */
	chooseFirst?: boolean;
	/** The chosen result changed (null: none). */
	onSelect?: (r: Result | null) => void;
}

/** Where a result opens: the first matching line, or the start of its part of the note. */
export function resultLine(r: Result): number {
	return r.snippets[0]?.line ?? r.startLine;
}

/**
 * Everything inside the search panel and the search window: the field, the choice of notes,
 * sections or blocks, back and forward through earlier searches, recent searches and results.
 */
export class SearchView implements HoverParent {
	/** Obsidian's page preview, shown on Ctrl+hover over a result. */
	hoverPopover: HoverPopover | null = null;
	private s = t();
	readonly el: HTMLElement;
	input!: HTMLInputElement;
	private clearBtn!: HTMLElement;
	private profileBtn!: HTMLElement;
	private backBtn!: HTMLElement;
	private forwardBtn!: HTMLElement;
	private clearHistoryBtn!: HTMLElement;
	/** Saves a query the person stays on, even if they open nothing. */
	private keepTimer: number | null = null;
	private hasResults = false;
	private flashEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private listEl!: HTMLElement;
	private builderBtn!: HTMLElement;
	private builderEl!: HTMLElement;
	private partsEl!: HTMLElement;
	/** A choice list of the builder is open: the panel must not fold while it is. */
	picking = false;
	private viewButtons = new Map<Granularity, HTMLButtonElement>();
	private meaningBtn!: HTMLButtonElement;
	private granularity: Granularity;
	/** What the rows on screen do when chosen: open a result, or run a recent search. */
	private rows: { el: HTMLElement; choose: (newTab: boolean) => void; result?: Result }[] = [];
	private selected = 0;
	private waitTimer: number | null = null;
	private flashTimer: number | null = null;

	constructor(
		private plugin: GistWisePlugin,
		parent: HTMLElement,
		private opts: SearchViewOptions,
	) {
		this.granularity = plugin.profile.granularity;
		this.el = parent.createDiv({ cls: "gistwise-view" });
		this.build();
		plugin.views.add(this);
	}

	private build(): void {
		const s = this.s;
		const bar = this.el.createDiv({ cls: "gistwise-bar" });
		const field = bar.createDiv({ cls: "gistwise-field" });
		setIcon(field.createSpan({ cls: "gistwise-field-icon" }), "search");
		// The profile in use; shown once the person has profiles of their own.
		this.profileBtn = field.createEl("button", { cls: "gistwise-profile" });
		this.profileBtn.createSpan({ cls: "gistwise-profile-name" });
		setIcon(this.profileBtn.createSpan({ cls: "gistwise-profile-caret" }), "chevron-down");
		this.profileBtn.addEventListener("click", () => this.profileMenu());
		this.input = field.createEl("input", {
			type: "text",
			cls: "gistwise-input",
			attr: { placeholder: s.placeholder, spellcheck: "false", "aria-label": s.panelExpand, enterkeyhint: "search" },
		});
		this.clearBtn = field.createEl("button", { cls: "gistwise-icon-button gistwise-clear clickable-icon", attr: { "aria-label": s.clearQuery } });
		setIcon(this.clearBtn, "x");
		this.clearBtn.addEventListener("click", () => {
			this.setQuery("");
			this.input.focus();
		});
		this.opts.barEnd?.(bar);

		const body = this.el.createDiv({ cls: "gistwise-body" });
		const tools = body.createDiv({ cls: "gistwise-tools" });
		const views = tools.createDiv({ cls: "gistwise-views", attr: { role: "radiogroup" } });
		for (const [g, label] of [["note", s.viewNote], ["section", s.viewSection], ["block", s.viewBlock]] as [Granularity, string][]) {
			const b = views.createEl("button", { text: label, cls: "gistwise-view-button", attr: { role: "radio" } });
			b.addEventListener("click", () => this.setGranularity(g));
			this.viewButtons.set(g, b);
		}
		// Search by meaning: a switch once the model is on this device; before that, it offers the download.
		this.meaningBtn = tools.createEl("button", { cls: "gistwise-meaning-button", attr: { "aria-pressed": "false" } });
		setIcon(this.meaningBtn.createSpan({ cls: "gistwise-meaning-icon" }), "sparkles");
		this.meaningBtn.createSpan({ text: s.meaningToggle });
		setTooltip(this.meaningBtn, s.meaningToggleTip, { delay: 600 });
		this.meaningBtn.addEventListener("click", () => {
			const m = this.plugin.meaning;
			// Without the model: a window says what it needs and downloads it.
			if (!m.installed) {
				new MeaningModal(this.plugin.app, m).open();
				return;
			}
			void m.setOn(!m.on);
			this.input.focus();
		});
		this.updateMeaning();
		const icons = tools.createDiv({ cls: "gistwise-tool-icons" });
		this.backBtn = this.toolButton(icons, "gistwise-back", "arrow-left", s.back, () => this.step(-1));
		this.forwardBtn = this.toolButton(icons, "gistwise-forward", "arrow-right", s.forward, () => this.step(1));
		this.clearHistoryBtn = this.toolButton(icons, "gistwise-clear-history", "eraser", s.clearHistory, () => this.clearHistory());
		this.builderBtn = this.toolButton(icons, "gistwise-build-toggle", "list-filter", s.builder, () => this.toggleBuilder());
		this.buildBuilder(body);

		this.flashEl = body.createDiv({ cls: "gistwise-flash is-hidden" });
		this.statusEl = body.createDiv({ cls: "gistwise-status" });
		this.listEl = body.createDiv({ cls: "gistwise-results" });
		const hints = body.createDiv({ cls: "gistwise-hints" });
		const mod = Platform.isMacOS ? "⌘" : "Ctrl";
		for (const [k, text] of [["↑↓", s.hintMove], ["↵", s.hintOpen], [mod + " ↵", s.hintNewTab], ["Alt ←→", s.hintHistory], ["Alt 1…9", s.profileHint]]) {
			const h = hints.createSpan({ cls: k === "Alt 1…9" ? "gistwise-hint gistwise-hint-profiles" : "gistwise-hint" });
			h.createEl("kbd", { text: k });
			h.createSpan({ text: " " + text });
		}

		const run = debounce(() => this.search(), 120, true);
		this.input.addEventListener("input", () => {
			this.plugin.history.typed();
			// A new search takes the old marks off the note.
			this.plugin.highlighter?.clear();
			this.updateClear();
			this.updateParts();
			run();
		});
		this.input.addEventListener("keydown", (e) => this.onKey(e));
		this.updateClear();
		this.updateProfile();
		this.showBuilder(this.plugin.loadLocal(KEY_BUILDER) === true);
		this.setGranularity(this.granularity, false);
	}

	// ── Query builder (0.7.0) ──────────────────────────────────────────────

	/** Buttons that write conditions into the query, and the conditions already in it, each one click away from gone or turned around. */
	private buildBuilder(body: HTMLElement): void {
		const s = this.s;
		this.builderEl = body.createDiv({ cls: "gistwise-builder" });
		const add = this.builderEl.createDiv({ cls: "gistwise-builder-add" });
		const button = (icon: string, label: string, tip: string, onClick: () => void): void => {
			const b = add.createEl("button", { cls: "gistwise-builder-button" });
			setIcon(b.createSpan({ cls: "gistwise-builder-icon" }), icon);
			b.createSpan({ text: label });
			setTooltip(b, tip, { delay: 600 });
			b.addEventListener("click", onClick);
		};
		button("folder", s.bFolder, s.bFolderTip, () => this.pickFolder());
		button("hash", s.bTag, s.bTagTip, () => this.pickTag());
		button("list", s.bProp, s.bPropTip, () => this.pickProp());
		button("file-text", s.bFile, s.bFileTip, () => this.pickNote("file"));
		button("link", s.bLink, s.bLinkTip, () => this.pickNote("link"));
		button("quote", s.bPhrase, s.bPhraseTip, () => this.typeInto('""', 1));
		button("minus-circle", s.bExclude, s.bExcludeTip, () => this.typeInto("-", 0));
		button("split", s.bOr, s.bOrTip, () => this.rewrite(addOr(this.input.value)));
		button("parentheses", s.bGroup, s.bGroupTip, () => this.typeInto("()", 1));
		this.partsEl = this.builderEl.createDiv({ cls: "gistwise-builder-parts" });
	}

	private toggleBuilder(): void {
		const on = !this.el.hasClass("has-builder");
		this.plugin.saveLocal(KEY_BUILDER, on);
		for (const v of this.plugin.views) v.showBuilder(on);
	}

	showBuilder(on: boolean): void {
		this.el.toggleClass("has-builder", on);
		this.builderBtn.toggleClass("is-active", on);
		this.builderBtn.setAttr("aria-pressed", String(on));
		this.updateParts();
	}

	/**
	 * The conditions in the query as chips: a click turns one around (with or without), the cross takes it out.
	 * With OR or brackets, every word is a chip too, OR stands between them and a group has a frame of its own.
	 */
	private updateParts(): void {
		const s = this.s;
		const q = this.input.value;
		const all = queryParts(q);
		const joined = all.some((p) => !isCondition(p));
		const parts = joined ? all : all.filter((p) => p.kind !== "word" || p.neg);
		this.builderBtn.toggleClass("has-parts", parts.length > 0);
		if (!this.el.hasClass("has-builder")) return;
		this.partsEl.empty();
		if (parts.length === 0) {
			this.partsEl.createSpan({ cls: "gistwise-builder-empty", text: s.bEmpty });
			return;
		}
		const stack: HTMLElement[] = [this.partsEl];
		const into = (): HTMLElement => stack[stack.length - 1] ?? this.partsEl;
		const remove = (parent: HTMLElement, onClick: () => void): void => {
			const x = parent.createEl("button", { cls: "gistwise-part-remove", attr: { "aria-label": s.partRemove } });
			setIcon(x, "x");
			x.addEventListener("click", onClick);
		};
		for (const p of parts) {
			if (p.kind === "close") {
				if (stack.length > 1) stack.pop();
				continue;
			}
			if (p.kind === "or") {
				const or = into().createDiv({ cls: "gistwise-part-or", attr: { role: "group" } });
				or.createSpan({ cls: "gistwise-part-or-label", text: s.partOr });
				remove(or, () => this.rewrite(removePart(q, p)));
				continue;
			}
			if (p.kind === "open") {
				const group = into().createDiv({ cls: "gistwise-part-group" + (p.neg ? " is-neg" : ""), attr: { role: "group" } });
				const head = group.createDiv({ cls: "gistwise-part gistwise-part-head" + (p.neg ? " is-neg" : "") });
				const main = head.createEl("button", { cls: "gistwise-part-main" });
				setIcon(main.createSpan({ cls: "gistwise-part-icon" }), "parentheses");
				main.createSpan({ cls: "gistwise-part-label", text: s.groupLabel(p.neg) });
				setTooltip(main, s.partFlip, { delay: 600 });
				main.addEventListener("click", () => this.rewrite(togglePart(q, p)));
				remove(head, () => this.rewrite(removeGroup(q, p)));
				stack.push(group);
				continue;
			}
			const chip = into().createDiv({ cls: "gistwise-part" + (p.neg ? " is-neg" : ""), attr: { role: "group" } });
			const main = chip.createEl("button", { cls: "gistwise-part-main" });
			setIcon(main.createSpan({ cls: "gistwise-part-icon" }), p.kind === "word" && p.neg ? "minus-circle" : PART_ICON[p.kind]);
			main.createSpan({ cls: "gistwise-part-label", text: s.partLabel(p.kind, p.neg) + ": " });
			main.createSpan({ cls: "gistwise-part-value", text: this.partValue(p) });
			const canFlip = p.kind !== "word" || joined;
			setTooltip(main, canFlip ? s.partFlip : s.partWordTip, { delay: 600 });
			if (canFlip) main.addEventListener("click", () => this.rewrite(togglePart(q, p)));
			remove(chip, () => this.rewrite(removePart(q, p)));
		}
	}

	private partValue(p: QueryPart): string {
		if (p.kind === "prop") return p.value ? `${p.key ?? ""} = ${p.value}` : (p.key ?? "");
		if (p.kind === "tag") return "#" + p.value.replace(/^#/, "");
		return p.value || "…";
	}

	/** Puts new query text in the field and searches; the cursor goes to the end. */
	private rewrite(q: string, caretBack = 0): void {
		this.setQuery(q);
		this.plugin.history.typed();
		this.plugin.highlighter?.clear();
		window.setTimeout(() => {
			this.input.focus();
			const at = this.input.value.length - caretBack;
			this.input.setSelectionRange(at, at);
		}, 0);
	}

	/** For a phrase or a word to leave out: the quotes or the minus are written, the cursor waits inside. */
	private typeInto(text: string, caretBack: number): void {
		const base = this.input.value.replace(/\s+$/, "");
		this.rewrite((base ? base + " " : "") + text, caretBack);
	}

	private add(part: Omit<QueryPart, "start" | "end">): void {
		this.rewrite(addPart(this.input.value, part));
	}

	private pick(items: Pick[], placeholder: string): void {
		this.picking = true;
		new PickModal(this.plugin.app, items, placeholder, this.s.bNothing, (chosen) => {
			this.picking = false;
			if (!chosen) this.input.focus();
		}).open();
	}

	private pickFolder(): void {
		const f = vaultFacts(this.plugin.app);
		this.pick(
			f.folders.map((path) => ({ text: path, choose: () => this.add({ kind: "path", neg: false, value: path }) })),
			this.s.bFolderPick,
		);
	}

	private pickTag(): void {
		const f = vaultFacts(this.plugin.app);
		this.pick(
			byCount(f.tags).map(([tag, n]) => ({ text: "#" + tag, note: String(n), choose: () => this.add({ kind: "tag", neg: false, value: tag }) })),
			this.s.bTagPick,
		);
	}

	private pickProp(): void {
		const f = vaultFacts(this.plugin.app);
		this.pick(
			byCount(f.propNotes).map(([key, n]) => ({
				text: key,
				note: String(n),
				choose: () => {
					const values = byCount(f.props.get(key) ?? new Map<string, number>());
					const any: Pick = { text: this.s.bAnyValue, choose: () => this.add({ kind: "prop", neg: false, key, value: "" }) };
					if (values.length === 0) return any.choose();
					// The second list opens after the first has closed.
					window.setTimeout(() => {
						this.pick(
							[any, ...values.map(([v, c]) => ({ text: v, note: String(c), choose: () => this.add({ kind: "prop", neg: false, key, value: v }) }))],
							this.s.bValuePick(key),
						);
					}, 0);
				},
			})),
			this.s.bPropPick,
		);
	}

	/** Note names: for file: (the name has these words) and link: (notes that link to it, backlinks as a condition). */
	private pickNote(kind: "file" | "link"): void {
		const f = vaultFacts(this.plugin.app);
		this.pick(
			f.files
				.map((file) => ({ text: file.basename, note: file.parent && !file.parent.isRoot() ? file.parent.path : "", choose: () => this.add({ kind, neg: false, value: file.basename }) }))
				.sort((a, b) => a.text.localeCompare(b.text)),
			kind === "file" ? this.s.bFilePick : this.s.bLinkPick,
		);
	}

	/** The model was downloaded, removed, loaded, or the search by meaning was switched. */
	meaningChanged(): void {
		this.updateMeaning();
		this.search();
	}

	private updateMeaning(): void {
		const m = this.plugin.meaning;
		this.meaningBtn.toggleClass("is-active", m.on);
		this.meaningBtn.setAttr("aria-pressed", m.on ? "true" : "false");
	}

	/** The profile was switched (here, by a command, in another field) or the profiles were edited. */
	profileChanged(): void {
		this.updateProfile();
		this.setGranularity(this.plugin.profile.granularity, false);
	}

	private updateProfile(): void {
		const p = this.plugin.profile;
		this.el.toggleClass("has-profiles", this.plugin.settings.profiles.length > 0);
		this.el.toggleClass("has-profile", p.id !== ALL);
		this.profileBtn.querySelector(".gistwise-profile-name")?.setText(p.name);
		const label = this.s.profileChip(p.name);
		this.profileBtn.setAttr("aria-label", label);
		setTooltip(this.profileBtn, label, { delay: 600 });
	}

	private profileMenu(): void {
		const p = this.plugin;
		const current = p.profile.id;
		const menu = new Menu();
		for (const pr of p.profileList()) {
			menu.addItem((item) =>
				item
					.setTitle(pr.name)
					.setChecked(pr.id === current)
					.onClick(() => {
						p.setProfile(pr.id);
						this.input.focus();
					}),
			);
		}
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(this.s.profileManage)
				.setIcon("settings")
				.onClick(() => p.openSettings()),
		);
		const r = this.profileBtn.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom + 4 }, this.el.doc);
	}

	private toolButton(parent: HTMLElement, cls: string, icon: string, label: string, onClick: () => void): HTMLElement {
		const b = parent.createEl("button", { cls: `gistwise-icon-button ${cls} clickable-icon`, attr: { "aria-label": label } });
		setIcon(b, icon);
		setTooltip(b, label);
		b.addEventListener("click", () => {
			if (b.hasClass("is-disabled")) return;
			onClick();
			this.input.focus();
		});
		return b;
	}

	focus(): void {
		this.input.focus();
	}

	/** The resting panel is narrow: there the field asks only "Search notes"; the full hint shows once it opens. */
	setShortPlaceholder(short: boolean): void {
		this.input.placeholder = short ? this.s.placeholderShort : this.s.placeholder;
	}

	get query(): string {
		return this.input.value;
	}

	setQuery(q: string): void {
		this.input.value = q;
		this.updateClear();
		this.updateParts();
		this.search();
	}

	/** Shows the results again (the index or the settings may have changed). */
	refresh(): void {
		this.search();
	}

	destroy(): void {
		this.plugin.views.delete(this);
		this.keep();
		if (this.waitTimer !== null) window.clearTimeout(this.waitTimer);
		if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
		this.el.remove();
	}

	private updateClear(): void {
		this.clearBtn.toggleClass("is-hidden", this.input.value === "");
	}

	private updateHistoryButtons(): void {
		const h = this.plugin.history;
		const on = this.plugin.settings.history;
		for (const b of [this.backBtn, this.forwardBtn, this.clearHistoryBtn]) b.toggleClass("is-off", !on);
		this.setEnabled(this.backBtn, h.canBack, this.s.back, this.s.nothingBack);
		this.setEnabled(this.forwardBtn, h.canForward, this.s.forward, this.s.nothingForward);
		this.setEnabled(this.clearHistoryBtn, h.size > 0, this.s.clearHistory, this.s.clearHistory);
	}

	private setEnabled(b: HTMLElement, can: boolean, yes: string, no: string): void {
		b.toggleClass("is-disabled", !can);
		b.setAttr("aria-disabled", String(!can));
		b.setAttr("aria-label", can ? yes : no);
		setTooltip(b, can ? yes : no);
	}

	private setGranularity(g: Granularity, focus = true): void {
		this.granularity = g;
		for (const [k, b] of this.viewButtons) {
			b.toggleClass("is-active", k === g);
			b.setAttr("aria-checked", String(k === g));
		}
		this.search();
		if (focus) this.input.focus();
	}

	/** Back (-1) to an older search, forward (+1) to a newer one. */
	private step(dir: -1 | 1): void {
		const h = this.plugin.history;
		const current = this.input.value;
		// What is on screen is kept first, so stepping back and forward again finds it.
		if (dir < 0 && !h.canForward) this.keep();
		let q = dir < 0 ? h.back(current) : h.forward();
		if (dir < 0 && q !== null && q === current.trim()) {
			q = h.back(current);
			// Nothing older than what is on screen: the cursor goes back to where it was.
			if (q === null) h.forward();
		}
		if (q === null) return;
		this.input.value = q;
		this.updateClear();
		this.updateParts();
		this.search();
	}

	private clearHistory(): void {
		const old = this.plugin.history.clear();
		if (old.length === 0) return;
		this.flash(this.s.historyCleared, this.s.historyRestore, () => {
			this.plugin.history.restore(old);
			this.search();
		});
		this.search();
	}

	/** A message bar, like the legend's: text and one red button that takes the step back. */
	private flash(text: string, button: string, undo: () => void): void {
		const bar = this.flashEl;
		bar.empty();
		bar.removeClass("is-hidden");
		bar.createSpan({ cls: "gistwise-flash-text", text });
		const b = bar.createEl("button", { cls: "gistwise-flash-button gistwise-flash-undo mod-warning", text: button });
		b.addEventListener("click", () => {
			this.hideFlash();
			undo();
			this.input.focus();
		});
		if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
		this.flashTimer = window.setTimeout(() => this.hideFlash(), FLASH_MS);
	}

	private hideFlash(): void {
		if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
		this.flashTimer = null;
		this.flashEl.empty();
		this.flashEl.addClass("is-hidden");
	}

	private onKey(e: KeyboardEvent): void {
		const digit = /^Digit([1-9])$/.exec(e.code);
		if (e.altKey && !e.ctrlKey && !e.metaKey && digit) {
			// Alt+1 is "All", Alt+2 the first own profile, and so on (e.code, so it works in any keyboard layout).
			const pr = this.plugin.profileList()[Number(digit[1]) - 1];
			e.preventDefault();
			e.stopPropagation();
			if (pr) this.plugin.setProfile(pr.id);
			return;
		}
		if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
			e.preventDefault();
			e.stopPropagation();
			if (this.plugin.settings.history) this.step(e.key === "ArrowLeft" ? -1 : 1);
		} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			if (this.rows.length === 0) return;
			const d = e.key === "ArrowDown" ? 1 : -1;
			this.select((this.selected + d + this.rows.length) % this.rows.length);
		} else if (e.key === "Enter") {
			e.preventDefault();
			this.rows[this.selected]?.choose(Keymap.isModEvent(e) !== false);
		} else if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			this.opts.onEscape();
		}
	}

	private select(i: number): void {
		this.rows[this.selected]?.el.removeClass("is-selected");
		this.selected = i;
		const row = this.rows[i];
		row?.el.addClass("is-selected");
		row?.el.scrollIntoView({ block: "nearest" });
		this.opts.onSelect?.(row?.result ?? null);
	}

	private addRow(el: HTMLElement, choose: (newTab: boolean) => void, result?: Result): void {
		const i = this.rows.length;
		this.rows.push({ el, choose, result });
		const first = this.opts.chooseFirst && result;
		// In the side panel the mouse does not change the preview: only a click does.
		if (!this.opts.chooseFirst) {
			el.addEventListener("mousemove", () => {
				if (this.selected !== i) this.select(i);
			});
		}
		el.addEventListener("click", (e) => {
			if (first && this.selected !== i && !Keymap.isModEvent(e)) {
				this.select(i);
				return;
			}
			choose(Keymap.isModEvent(e) !== false);
		});
		if (result) {
			// Ctrl+hover (or as set in Obsidian's page preview settings): Obsidian's own preview.
			el.addEventListener("mouseover", (e) => {
				this.plugin.app.workspace.trigger("hover-link", {
					event: e,
					source: HOVER_SOURCE,
					hoverParent: this,
					targetEl: el,
					linktext: result.path,
					sourcePath: "",
					state: { scroll: resultLine(result) },
				});
			});
		}
	}

	private search(): void {
		const s = this.s;
		const p = this.plugin;
		const query = this.input.value;
		this.stopKeep();
		// Until this query's results are on screen, there is nothing of it to keep.
		this.hasResults = false;
		const meaning = p.meaning.on && p.meaning.state === "ready";
		// The precise model reads the query in its worker: the results on screen stay until its vectors are here, then the search runs again.
		const queryVectors = meaning && query.trim() && p.progress.ready ? p.meaning.queryVectors(p.engine.meaningQueries(query)) : undefined;
		if (queryVectors === null) return;
		this.listEl.empty();
		this.rows = [];
		this.selected = 0;
		this.opts.onSelect?.(null);
		this.updateHistoryButtons();
		if (!query.trim()) {
			this.statusEl.setText(p.progress.ready ? (p.settings.history && p.history.size ? "" : s.empty) : s.indexing(p.progress.done, p.progress.all));
			this.renderRecent();
			return;
		}
		if (!p.progress.ready) {
			this.statusEl.setText(s.indexing(p.progress.done, p.progress.all));
			if (this.waitTimer === null) {
				this.waitTimer = window.setTimeout(() => {
					this.waitTimer = null;
					this.search();
				}, 300);
			}
			return;
		}
		const st = p.settings;
		const profile = p.profile;
		const res = p.engine.search(query, { ...searchOptions(profile, st), granularity: this.granularity, meaning, queryVectors });
		// In a profile: how many more the whole vault would give, so nothing is hidden by surprise.
		let more = 0;
		if (profile.id !== ALL) {
			const all = p.engine.search(query, { ...searchOptions(allProfile(st, ""), st), granularity: this.granularity, limit: 1, meaning, queryVectors });
			more = Math.max(0, all.total - res.total);
		}
		this.render(res, more);
		this.hasResults = res.results.length > 0;
		if (this.hasResults && st.history) this.keepTimer = window.setTimeout(() => this.keep(), KEEP_MS);
	}

	/** The query on screen goes into the history (folded, closed, or looked at for a while). */
	keep(): void {
		this.stopKeep();
		if (!this.hasResults || !this.plugin.settings.history || !this.input.value.trim()) return;
		this.plugin.history.remember(this.input.value);
		this.updateHistoryButtons();
	}

	private stopKeep(): void {
		if (this.keepTimer !== null) window.clearTimeout(this.keepTimer);
		this.keepTimer = null;
	}

	/** While the field is empty: the latest searches, a click runs one again. */
	private renderRecent(): void {
		const p = this.plugin;
		if (!p.settings.history || p.history.size === 0) return;
		const head = this.listEl.createDiv({ cls: "gistwise-section" });
		setIcon(head.createSpan({ cls: "gistwise-section-icon" }), "history");
		head.createSpan({ cls: "gistwise-section-title", text: this.s.recent });
		for (const q of p.history.list.slice(0, 10)) {
			const row = this.listEl.createDiv({ cls: "gistwise-item gistwise-recent" });
			setIcon(row.createSpan({ cls: "gistwise-recent-icon" }), "corner-down-right");
			row.createSpan({ cls: "gistwise-recent-text", text: q });
			this.addRow(row, () => {
				this.setQuery(q);
				this.input.focus();
			});
		}
		this.select(0);
	}

	private render(res: SearchResponse, more: number): void {
		const s = this.s;
		const profile = this.plugin.profile;
		const toAll = (): void => {
			this.plugin.setProfile(ALL);
			this.input.focus();
		};
		this.statusEl.empty();
		if (res.results.length === 0) {
			this.statusEl.setText(profile.id === ALL ? s.nothing : s.profileNothing(profile.name));
			this.meaningNote(res);
			if (more > 0) {
				const row = this.listEl.createDiv({ cls: "gistwise-item gistwise-more" });
				setIcon(row.createSpan({ cls: "gistwise-more-icon" }), "globe");
				row.createSpan({ cls: "gistwise-more-text", text: s.profileMore(more) });
				this.addRow(row, toAll);
				this.select(0);
			}
			return;
		}
		this.statusEl.createSpan({ cls: "gistwise-count", text: s.count(res.results.length, res.total) });
		if (more > 0) {
			this.statusEl.appendText(" · ");
			const link = this.statusEl.createEl("button", { cls: "gistwise-more-link", text: s.profileMore(more) });
			link.addEventListener("click", toAll);
		}
		if (res.layoutQuery) this.statusEl.createSpan({ cls: "gistwise-note", text: " · " + s.layoutUsed(res.layoutQuery) });
		if (res.partial) this.statusEl.createSpan({ cls: "gistwise-note", text: " · " + s.partial });
		this.meaningNote(res);

		for (const r of res.results) {
			const item = this.listEl.createDiv({ cls: "gistwise-item" });
			const head = item.createDiv({ cls: "gistwise-head" });
			head.createSpan({ cls: "gistwise-title", text: r.title });
			if (r.heading) head.createSpan({ cls: "gistwise-heading", text: "› " + r.heading });
			const folder = r.path.includes("/") ? r.path.slice(0, r.path.lastIndexOf("/")) : "";
			if (folder) head.createSpan({ cls: "gistwise-path", text: folder });
			if (r.meaning !== undefined) {
				const badge = head.createSpan({ cls: "gistwise-match", text: `${r.meaning}%` });
				setTooltip(badge, s.meaningMatch(r.meaning), { delay: 400 });
			}
			if (r.alsoIn?.length) {
				const also = head.createSpan({ cls: "gistwise-also", text: s.alsoIn(r.alsoIn.length) });
				setTooltip(also, r.alsoIn.map((p) => p.replace(/\.md$/, "")).join("\n"), { delay: 400 });
			}

			for (const sn of r.snippets) {
				const line = item.createDiv({ cls: "gistwise-snippet" });
				for (const part of sn.parts) {
					if (part.hit) line.createEl("mark", { text: part.text });
					else line.appendText(part.text);
				}
			}

			const why = item.createDiv({ cls: "gistwise-why" });
			const found = r.why
				.map((w) => {
					const forms = w.found.filter((f) => f.toLowerCase() !== w.term).slice(0, 2);
					const kind = w.kind === "exact" ? "" : ` (${s[KIND[w.kind]] as string}${forms.length ? ": " + forms.join(", ") : ""})`;
					const where = w.fields.map((f) => s.field[f] ?? f).join(", ");
					return `${w.term}${kind}${where ? " — " + where : ""}`;
				})
				.join("; ");
			if (found) why.createSpan({ text: s.whyFound + ": " + found });
			if (r.missing.length) why.createSpan({ cls: "gistwise-missing", text: (found ? " · " : "") + s.whyMissing + ": " + r.missing.join(", ") });
			why.createSpan({ cls: "gistwise-tokens", text: (found || r.missing.length ? " · " : "") + s.tokens(r.tokens) });

			this.addRow(item, (newTab) => void this.open(r, newTab), r);
		}
		this.select(0);
	}

	/** With search by meaning on: whether the model is still loading or reading notes, or that results stand closest first. */
	private meaningNote(res: SearchResponse): void {
		this.meaningSpan = null;
		if (!this.plugin.meaning.on) return;
		this.sorted = res.results.some((r) => r.meaning !== undefined);
		this.withWords = res.withWords === true;
		const text = this.meaningText();
		if (text) this.meaningSpan = this.statusEl.createSpan({ cls: "gistwise-note", text: " · " + text });
	}

	private meaningSpan: HTMLElement | null = null;
	private sorted = false;
	private withWords = false;

	private meaningText(): string {
		const s = this.s;
		const m = this.plugin.meaning;
		const { done, all } = this.plugin.engine.meaningProgress;
		return m.state === "loading" ? s.meaningLoading : done < all ? s.meaningReading(Math.floor((done / Math.max(1, all)) * 100), done, all) : !this.sorted ? "" : this.withWords ? s.meaningWithWords : s.meaningSorted;
	}

	/** While the model reads notes: the share read so far, in the status line, without searching again. */
	meaningProgress(): void {
		if (!this.meaningSpan) return;
		const text = this.meaningText();
		this.meaningSpan.setText(text ? " · " + text : "");
	}

	/** Opens a result at its first match, with the words marked in the note. */
	async open(r: Result, newTab: boolean): Promise<void> {
		const app = this.plugin.app;
		const file = app.vault.getAbstractFileByPath(r.path);
		if (!(file instanceof TFile)) return;
		if (this.plugin.settings.history) this.plugin.history.push(this.input.value);
		this.opts.onOpened();
		const line = resultLine(r);
		await this.plugin.highlighter?.show(r.path, r.keys, line);
		const leaf = app.workspace.getLeaf(newTab ? "tab" : false);
		await leaf.openFile(file, { active: true, eState: { line } });
	}
}
