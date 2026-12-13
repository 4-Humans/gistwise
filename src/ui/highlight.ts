import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, PluginValue, ViewPlugin, ViewUpdate } from "@codemirror/view";
import { editorInfoField, MarkdownPostProcessorContext, MarkdownView, setIcon, setTooltip, TFile } from "obsidian";
import { bodyStart, hitRanges } from "../engine/engine";
import { t } from "../i18n";
import type GistWisePlugin from "../main";

interface Hit {
	start: number;
	end: number;
	line: number;
}

interface Active {
	path: string;
	keys: Set<string>;
	hits: Hit[];
	/** The match the arrows stand on, -1 before the first step. */
	current: number;
	/** Where the text starts after the properties block: properties have their own view, so they are left alone. */
	bodyStart: number;
}


const refreshEffect = StateEffect.define<null>();

/**
 * The words found by a search stay marked in the opened note, in editing and in reading view,
 * until Escape, the cross on the bar, or a new search. A small bar counts the matches and steps
 * through them (F3 and Shift+F3).
 */
export class NoteHighlighter {
	private active: Active | null = null;
	private editors = new Set<HighlightPlugin>();
	private bars = new Map<MarkdownView, HTMLElement>();

	constructor(private plugin: GistWisePlugin) {
		plugin.registerEditorExtension(ViewPlugin.define((view) => new HighlightPlugin(view, this), { decorations: (v) => v.decorations }));
		plugin.registerMarkdownPostProcessor((el, ctx) => this.markReading(el, ctx));
		plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", () => this.updateBars()));
		plugin.registerEvent(plugin.app.workspace.on("layout-change", () => this.updateBars()));
		plugin.registerEvent(
			plugin.app.vault.on("modify", (file) => {
				if (this.active && file.path === this.active.path) void this.recount();
			}),
		);
		plugin.registerEvent(
			plugin.app.vault.on("rename", (file, oldPath) => {
				if (this.active && oldPath === this.active.path) this.active.path = file.path;
			}),
		);
		// Before the editor: a click in the text and then Escape still takes the marks off (the editor keeps Escape for itself).
		plugin.registerDomEvent(activeDocument, "keydown", (e) => this.onKey(e), { capture: true });
	}

	get isActive(): boolean {
		return this.active !== null;
	}

	/** Called before the note opens, so the editor and the reader mark it as it appears. */
	async show(path: string, keys: string[], line: number): Promise<void> {
		if (!this.plugin.settings.highlight || keys.length === 0) {
			this.clear();
			return;
		}
		this.active = { path, keys: new Set(keys), hits: [], current: -1, bodyStart: 0 };
		await this.recount();
		const a = this.active;
		if (!a) return;
		// Stand on the first match at or after the line the note was opened at.
		const i = a.hits.findIndex((h) => h.line >= line);
		a.current = i >= 0 ? i : a.hits.length ? 0 : -1;
		this.refreshAll(true);
	}

	clear(): void {
		if (!this.active) return;
		const path = this.active.path;
		this.active = null;
		this.refreshAll(true, path);
	}

	/** One step to the next (+1) or previous (-1) match, scrolling the note to it. */
	step(dir: 1 | -1): void {
		const a = this.active;
		if (!a || a.hits.length === 0) return;
		a.current = (a.current + dir + a.hits.length) % a.hits.length;
		this.refreshAll(false);
		this.reveal();
	}

	/** Ranges to mark in an editor showing `path`, and which one is the current match. */
	rangesFor(path: string | undefined, text: string, from: number): { start: number; end: number; current: boolean }[] {
		const a = this.active;
		if (!a || path !== a.path) return [];
		const cur = a.hits[a.current];
		return hitRanges(text, a.keys)
			.map((r) => {
				const start = r.start + from;
				const end = r.end + from;
				return { start, end, current: !!cur && cur.start === start };
			})
			.filter((r) => r.start >= a.bodyStart);
	}

	attach(p: HighlightPlugin): void {
		this.editors.add(p);
	}

	detach(p: HighlightPlugin): void {
		this.editors.delete(p);
	}

	private async recount(): Promise<void> {
		const a = this.active;
		if (!a) return;
		const file = this.plugin.app.vault.getAbstractFileByPath(a.path);
		if (!(file instanceof TFile)) return;
		const text = await this.plugin.app.vault.cachedRead(file);
		if (this.active !== a) return;
		const lineStarts = [0];
		for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
		let li = 0;
		a.bodyStart = bodyStart(text);
		a.hits = hitRanges(text, a.keys)
			.filter((r) => r.start >= a.bodyStart)
			.map((r) => {
			while (li + 1 < lineStarts.length && (lineStarts[li + 1] ?? Infinity) <= r.start) li++;
			return { ...r, line: li };
		});
		if (a.current >= a.hits.length) a.current = a.hits.length - 1;
		this.updateBars();
	}

	/**
	 * Redraws the marks in editors and, when asked, in reading views of the note. The reader is not drawn
	 * again: its drawn parts get their marks put on or taken off where they stand, so the place in a long
	 * note does not jump. Parts drawn later get them from the post processor.
	 */
	private refreshAll(reading: boolean, path = this.active?.path): void {
		for (const p of this.editors) p.refresh();
		if (reading && path) {
			const a = this.active;
			for (const view of this.markdownViews()) {
				if (view.file?.path !== path) continue;
				for (const el of readingParts(view)) {
					unmarkWords(el);
					if (a && a.path === path) markWords(el, a.keys);
				}
			}
		}
		this.updateBars();
	}

	private markdownViews(): MarkdownView[] {
		const out: MarkdownView[] = [];
		this.plugin.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView) out.push(leaf.view);
		});
		return out;
	}

	/** Scrolls the note to the current match: the cursor goes on it while editing, the reader scrolls to its line. */
	private reveal(): void {
		const a = this.active;
		const hit = a?.hits[a.current];
		if (!a || !hit) return;
		const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
		const target = view?.file?.path === a.path ? view : this.markdownViews().find((v) => v.file?.path === a.path);
		if (!target) return;
		// Scroll by line (works in both modes, also below a tall properties block),
		// then a third of the screen back, so the match stands clear of the search panel at the top.
		target.currentMode.applyScroll(hit.line);
		const scroller = target.contentEl.querySelector<HTMLElement>(target.getMode() === "source" ? ".cm-scroller" : ".markdown-preview-view");
		window.requestAnimationFrame(() => {
			if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop - scroller.clientHeight / 3);
		});
		if (target.getMode() === "source") {
			const ed = target.editor;
			ed.setSelection(ed.offsetToPos(hit.start), ed.offsetToPos(hit.end));
		}
	}

	/** Marks the words in a piece of the note as the reader draws it. */
	private markReading(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
		const a = this.active;
		if (!a || ctx.sourcePath !== a.path) return;
		markWords(el, a.keys);
	}

	/** The bar at the top of a note with marks: "3 of 12", the arrows and the cross. */
	private updateBars(): void {
		const s = t();
		const a = this.active;
		const seen = new Set<MarkdownView>();
		for (const view of this.markdownViews()) {
			if (!a || view.file?.path !== a.path) continue;
			seen.add(view);
			let bar = this.bars.get(view);
			const fresh = !bar || !bar.isConnected;
			if (!bar || fresh) {
				view.contentEl.removeClass("gistwise-bar-gone");
				bar = view.contentEl.createDiv({ cls: "gistwise-hl-bar" });
				this.bars.set(view, bar);
			}
			bar.empty();
			const barEl = bar;
			setIcon(bar.createSpan({ cls: "gistwise-hl-bar-icon" }), "search");
			const n = a.hits.length;
			const count = n === 0 ? s.hlNone : a.current >= 0 ? s.hlCount(a.current + 1, n) : s.hlTotal(n);
			// Cut short in a narrow window: the whole text on hover.
			bar.createSpan({ cls: "gistwise-hl-count", text: count, attr: { title: count } });
			const btn = (cls: string, icon: string, label: string, onClick: () => void, off = false): void => {
				const b = barEl.createEl("button", { cls: `gistwise-icon-button ${cls} clickable-icon`, attr: { "aria-label": label } });
				setIcon(b, icon);
				setTooltip(b, label);
				b.toggleClass("is-disabled", off);
				b.addEventListener("click", () => {
					if (!off) onClick();
				});
			};
			btn("gistwise-back", "arrow-up", s.hlPrev, () => this.step(-1), n === 0);
			btn("gistwise-forward", "arrow-down", s.hlNext, () => this.step(1), n === 0);
			btn("gistwise-hl-close", "x", s.hlClear, () => this.clear());
			// The text moves down by the bar's own height, so the bar never covers it.
			if (fresh) {
				view.contentEl.style.setProperty("--gistwise-hl-bar-h", `${barEl.offsetHeight}px`);
				view.contentEl.addClass("gistwise-has-bar");
			}
		}
		for (const [view, bar] of this.bars) {
			if (seen.has(view)) continue;
			const content = view.contentEl;
			content.removeClass("gistwise-has-bar");
			// The text moves back up with the closing time.
			content.addClass("gistwise-bar-gone");
			window.setTimeout(() => {
				if (!content.hasClass("gistwise-has-bar")) {
					content.removeClass("gistwise-bar-gone");
					content.style.removeProperty("--gistwise-hl-bar-h");
				}
			}, 600);
			bar.remove();
			this.bars.delete(view);
		}
	}

	/** F3 and Shift+F3 step through the matches of the note in front; Escape takes the marks off. */
	private onKey(e: KeyboardEvent): void {
		const a = this.active;
		if (!a) return;
		const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
		if (view?.file?.path !== a.path) return;
		if (e.key === "F3") {
			e.preventDefault();
			this.step(e.shiftKey ? -1 : 1);
		} else if (e.key === "Escape" && !e.defaultPrevented && !activeDocument.querySelector(".modal-container, .menu, .suggestion-container")) {
			this.clear();
		}
	}
}

/** The drawn parts of a note's reading view, also those scrolled out of the page; the whole view if they cannot be told. */
function readingParts(view: MarkdownView): HTMLElement[] {
	const renderer = (view.previewMode as unknown as { renderer?: { sections?: { el?: unknown }[] } }).renderer;
	const els: HTMLElement[] = [];
	for (const sec of renderer?.sections ?? []) {
		const el = sec.el;
		if (el && typeof el === "object" && "querySelectorAll" in el) els.push(el as HTMLElement);
	}
	return els.length > 0 ? els : [view.previewMode.containerEl];
}

/** Takes the marks of markWords off again, leaving the text as it was. */
export function unmarkWords(el: HTMLElement): void {
	const marks = Array.from(el.querySelectorAll("mark.gistwise-hl"));
	const parents = new Set<Node>();
	for (const m of marks) {
		const parent = m.parentNode;
		if (!parent) continue;
		parent.replaceChild(el.doc.createTextNode(m.textContent ?? ""), m);
		parents.add(parent);
	}
	for (const p of parents) p.normalize();
}

/**
 * Wraps the words with these keys (in any form) in <mark class="gistwise-hl"> inside drawn text:
 * the reader, and the preview in the side panel. Code and properties are left alone.
 */
export function markWords(el: HTMLElement, keys: ReadonlySet<string>): HTMLElement[] {
	const marks: HTMLElement[] = [];
	if (keys.size === 0) return marks;
	const walker = el.doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (n.instanceOf(Text) && n.parentElement && !n.parentElement.closest("code, pre, .gistwise-hl, .metadata-container, .frontmatter")) nodes.push(n);
	}
	for (const node of nodes) {
		const ranges = hitRanges(node.data, keys);
		const here: HTMLElement[] = [];
		// From the end, so earlier places stay valid while the node is split.
		for (let i = ranges.length - 1; i >= 0; i--) {
			const r = ranges[i];
			if (!r) continue;
			const tail = node.splitText(r.start);
			tail.splitText(r.end - r.start);
			const mark = createEl("mark", { cls: "gistwise-hl", text: tail.data });
			tail.parentNode?.replaceChild(mark, tail);
			here.unshift(mark);
		}
		marks.push(...here);
	}
	return marks;
}

/** The editor side: marks the words in the visible part of the note. */
class HighlightPlugin implements PluginValue {
	decorations: DecorationSet = Decoration.none;

	constructor(
		private view: EditorView,
		private hl: NoteHighlighter,
	) {
		hl.attach(this);
		this.decorations = this.build();
	}

	update(u: ViewUpdate): void {
		const asked = u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshEffect)));
		if (u.docChanged || u.viewportChanged || asked) this.decorations = this.build();
	}

	destroy(): void {
		this.hl.detach(this);
	}

	refresh(): void {
		this.view.dispatch({ effects: refreshEffect.of(null) });
	}

	get path(): string | undefined {
		return this.view.state.field(editorInfoField, false)?.file?.path;
	}


	private build(): DecorationSet {
		const path = this.path;
		const b = new RangeSetBuilder<Decoration>();
		if (!this.hl.isActive) return b.finish();
		for (const { from, to } of this.view.visibleRanges) {
			const text = this.view.state.doc.sliceString(from, to);
			for (const r of this.hl.rangesFor(path, text, from)) {
				b.add(r.start, r.end, r.current ? CURRENT : MARK);
			}
		}
		return b.finish();
	}
}

const MARK = Decoration.mark({ class: "gistwise-hl" });
const CURRENT = Decoration.mark({ class: "gistwise-hl is-current" });
