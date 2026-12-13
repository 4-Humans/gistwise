import { Component, ItemView, Keymap, MarkdownRenderer, TFile, ViewStateResult, WorkspaceLeaf } from "obsidian";
import { bodyStart, Result } from "../engine/engine";
import { t } from "../i18n";
import type GistWisePlugin from "../main";
import { fitRows, watchRows } from "./fit";
import { markWords } from "./highlight";
import { resultLine, SearchView } from "./search-view";

export const VIEW_SIDE = "gistwise-side";
/** A long note or section is previewed around its first match, this many lines at most. */
const PREVIEW_LINES = 160;
const BEFORE_HIT = 20;

interface SideState extends Record<string, unknown> {
	query?: string;
}

/**
 * The search in the right side panel: the same field, profiles and history as the panel at the top,
 * but the results stay while notes open, and the chosen one is shown below the list, as in reading view.
 */
export class SideView extends ItemView {
	search: SearchView | null = null;
	private previewEl!: HTMLElement;
	private headEl!: HTMLElement;
	private bodyEl!: HTMLElement;
	private footEl!: HTMLElement;
	private shown: Component | null = null;
	/** Bumped on every new preview, so a slow one that finishes late is dropped. */
	private turn = 0;
	private pendingQuery: string | null = null;
	private listEl: HTMLElement | null = null;
	private fitObs: MutationObserver | null = null;
	private fitFrame = 0;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: GistWisePlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_SIDE;
	}

	getDisplayText(): string {
		return t().sideTitle;
	}

	getIcon(): string {
		return "search";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("gistwise-side");
		// The preview is made first, as the field already chooses (no result) while it is built; it is moved below the list after.
		this.previewEl = root.createDiv({ cls: "gistwise-preview" });
		this.headEl = this.previewEl.createDiv({ cls: "gistwise-preview-head" });
		this.bodyEl = this.previewEl.createDiv({ cls: "gistwise-preview-body markdown-rendered" });
		this.footEl = this.previewEl.createDiv({ cls: "gistwise-preview-foot" });
		this.search = new SearchView(this.plugin, root, {
			onOpened: () => {
				// The list stays: the next result is one click away.
			},
			onEscape: () => this.search?.input.blur(),
			chooseFirst: true,
			onSelect: (r) => void this.preview(r),
		});
		root.appendChild(this.previewEl);
		// The list ends on a whole row; on phones it takes all the room but the preview's head and one line of text.
		this.listEl = root.querySelector<HTMLElement>(".gistwise-results");
		if (this.listEl) this.fitObs = watchRows(this.listEl, () => this.fit());
		const ro = new ResizeObserver(() => this.fitLater());
		ro.observe(root);
		this.register(() => ro.disconnect());
		this.registerEvent(this.app.workspace.on("css-change", () => this.fitLater()));
		// Links in the preview open like links in a note.
		this.registerDomEvent(this.bodyEl, "click", (e) => {
			const target = e.target as Node | null;
			const a = target?.instanceOf(Element) ? target.closest("a.internal-link") : null;
			const href = a?.getAttribute("data-href") ?? a?.getAttribute("href");
			if (!a || !href) return;
			e.preventDefault();
			void this.app.workspace.openLinkText(href, this.current?.path ?? "", Keymap.isModEvent(e));
		});
		if (this.pendingQuery !== null) this.search.setQuery(this.pendingQuery);
		else this.search.refresh();
		this.pendingQuery = null;
		await this.preview(null);
	}

	async onClose(): Promise<void> {
		this.fitObs?.disconnect();
		this.fitObs = null;
		if (this.fitFrame) window.cancelAnimationFrame(this.fitFrame);
		this.dropPreview();
		this.search?.destroy();
		this.search = null;
		await Promise.resolve();
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), query: this.search?.query ?? "" };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const q = (state as SideState | null)?.query;
		if (typeof q === "string" && q) this.setQuery(q);
		await super.setState(state, result);
	}

	setQuery(q: string): void {
		if (this.search) this.search.setQuery(q);
		else this.pendingQuery = q;
	}

	focus(): void {
		this.search?.focus();
	}

	private current: Result | null = null;

	private fitLater(): void {
		if (this.fitFrame) return;
		this.fitFrame = window.requestAnimationFrame(() => {
			this.fitFrame = 0;
			this.fit();
		});
	}

	/**
	 * Phones: the preview keeps its head (title and Open) and one line of text, measured as they are drawn now
	 * (font, theme, zoom), and the list takes the rest; computers: the list takes up to half.
	 * Either way the list ends on its last whole row, and the preview takes what is left.
	 */
	private fit(): void {
		if (!this.listEl || !this.previewEl || !this.contentEl.isConnected) return;
		const pv = getComputedStyle(this.previewEl);
		const body = getComputedStyle(this.bodyEl);
		let line = parseFloat(body.lineHeight);
		if (!Number.isFinite(line)) line = parseFloat(body.fontSize) * 1.5;
		const hint = this.bodyEl.querySelector<HTMLElement>(".gistwise-preview-hint");
		const min =
			parseFloat(pv.paddingTop) +
			parseFloat(pv.paddingBottom) +
			parseFloat(pv.borderTopWidth) +
			(this.headEl.childElementCount ? this.headEl.offsetHeight : 0) +
			Math.max(line, hint?.offsetHeight ?? 0);
		this.contentEl.style.setProperty("--gistwise-preview-min", `${Math.ceil(min)}px`);
		fitRows(this.listEl);
	}

	private dropPreview(): void {
		if (this.shown) this.removeChild(this.shown);
		this.shown = null;
	}

	/** Shows the chosen result below the list: its part of the note, drawn as in reading view, words marked. */
	private async preview(r: Result | null): Promise<void> {
		const s = t();
		const turn = ++this.turn;
		this.current = r;
		this.dropPreview();
		this.headEl.empty();
		this.bodyEl.empty();
		this.footEl.empty();
		this.previewEl.toggleClass("is-empty", !r);
		if (!r) {
			this.bodyEl.createDiv({ cls: "gistwise-preview-hint", text: s.previewEmpty });
			this.fitLater();
			return;
		}
		const file = this.app.vault.getAbstractFileByPath(r.path);
		if (!(file instanceof TFile)) return;

		const title = this.headEl.createDiv({ cls: "gistwise-preview-title" });
		title.createSpan({ text: r.title });
		if (r.heading) title.createSpan({ cls: "gistwise-heading", text: " › " + r.heading });
		const open = this.headEl.createEl("button", { cls: "gistwise-preview-open mod-cta", text: s.previewOpen });
		open.addEventListener("click", (e) => void this.search?.open(r, Keymap.isModEvent(e) !== false));
		this.fitLater();

		const text = await this.app.vault.cachedRead(file);
		if (turn !== this.turn) return;
		const lines = text.split("\n");
		// Properties have their own view in Obsidian; the preview starts after them.
		const propLines = text.slice(0, bodyStart(text)).split("\n").length - 1;
		let from = Math.max(r.startLine, propLines);
		let to = Math.min(r.endLine, lines.length - 1);
		let cut = false;
		if (to - from + 1 > PREVIEW_LINES) {
			from = Math.max(from, resultLine(r) - BEFORE_HIT);
			to = Math.min(to, from + PREVIEW_LINES - 1);
			cut = true;
		}
		let md = lines.slice(from, to + 1).join("\n");
		// A piece cut out of a code block would turn the rest into code: close it.
		if ((md.match(/^\s*(```|~~~)/gm) ?? []).length % 2 === 1) md += "\n```";

		const comp = new Component();
		this.shown = this.addChild(comp);
		await MarkdownRenderer.render(this.app, md, this.bodyEl, r.path, comp);
		if (turn !== this.turn) return;
		const marks = markWords(this.bodyEl, new Set(r.keys));
		const first = marks[0];
		if (first) {
			first.addClass("is-current");
			// The first match a third of the way down, like F3 in the note.
			const top = first.getBoundingClientRect().top - this.bodyEl.getBoundingClientRect().top + this.bodyEl.scrollTop;
			this.bodyEl.scrollTop = Math.max(0, top - this.bodyEl.clientHeight / 3);
		} else {
			this.bodyEl.scrollTop = 0;
		}
		if (cut) this.footEl.setText(s.previewCut);
	}
}
