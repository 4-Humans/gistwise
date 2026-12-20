import { Granularity, Result } from "../../src/engine/engine";
import { parseNote, RawSection } from "../../src/engine/markdown";
import { findProfile, searchOptions } from "../../src/profiles";
import { estimateTokens, fold } from "../../src/text/fold";
import { DiskVault } from "./vault";

/**
 * Answers for AI agents: plain compact text, never more than the token budget.
 * Line numbers are counted from 1, as in an editor.
 */

export const DEFAULT_BUDGET = 1200;
const SNIPPET_CHARS = 220;

class Writer {
	private parts: string[] = [];
	used = 0;
	full = false;
	constructor(readonly budget: number) {}
	/** Adds text if it fits; returns false once the budget is spent. */
	add(text: string): boolean {
		const cost = estimateTokens(text) + 1;
		if (this.used + cost > this.budget) {
			this.full = true;
			return false;
		}
		this.parts.push(text);
		this.used += cost;
		return true;
	}
	/** Adds as much of the text as fits, cut at a line end when possible. */
	addCut(text: string): { cut: boolean; lines: number } {
		if (this.add(text)) return { cut: false, lines: text.split("\n").length };
		const lines = text.split("\n");
		let keep = 0;
		let cost = 0;
		for (const l of lines) {
			const c = estimateTokens(l) + 1;
			if (this.used + cost + c > this.budget - 12) break;
			cost += c;
			keep++;
		}
		if (keep > 0) {
			this.parts.push(lines.slice(0, keep).join("\n"));
			this.used += cost;
		}
		this.full = true;
		return { cut: true, lines: keep };
	}
	/** Notes the budget allows past its end: a short tail is always kept. */
	tail(text: string): void {
		this.parts.push(text);
		this.used += estimateTokens(text) + 1;
	}
	toString(): string {
		return this.parts.join("\n");
	}
}

const span = (a: number, b: number): string => (a === b ? `L${a + 1}` : `L${a + 1}-${b + 1}`);

function oneLine(text: string, max = SNIPPET_CHARS): string {
	const t = text.replace(/\s+/g, " ").trim();
	return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function noteLines(vault: DiskVault, path: string): string[] {
	return vault.content(path).split(/\r?\n/);
}

/** When the note was last changed, as a date: an agent weighs an old note against a newer one. */
function changedOn(vault: DiskVault, path: string): string {
	const t = vault.notes.get(path)?.mtime;
	if (!t) return "";
	const d = new Date(t);
	const p = (x: number): string => String(x).padStart(2, "0");
	return ` ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function where(r: Result): string {
	return r.heading && r.heading !== r.title ? `${r.path} › ${r.heading}` : r.path;
}

export interface SearchArgs {
	query: string;
	granularity?: Granularity;
	budget?: number;
	limit?: number;
	offset?: number;
	/** Include the text of each result, not just the matching lines. */
	text?: boolean;
	/** A search profile made in the plugin, by name: its folders, tags, typos and weights apply. */
	profile?: string;
	/** Search by meaning, with the model downloaded in the plugin's settings. */
	meaning?: boolean;
	/** The query's vectors from the precise model (see searchAnswerAsync). */
	queryVectors?: Map<string, Float32Array>;
}

/** Search; with the precise model and meaning on, the notes not read yet and the query are read by it first, so the answer comes later. */
export function searchWithModel(vault: DiskVault, a: SearchArgs, progress?: (done: number, all: number) => void): string | Promise<string> {
	if (a.meaning !== true || vault.model?.kind !== "precise") return searchAnswer(vault, a);
	vault.refresh();
	return vault.prepareMeaning(a.query, progress).then((queryVectors) => searchAnswer(vault, { ...a, queryVectors }));
}

export const NO_MODEL = "Search by meaning needs its model: the person downloads it once in Obsidian, GistWise settings → Search by meaning. Searched by words instead.";

export function searchAnswer(vault: DiskVault, a: SearchArgs): string {
	vault.refresh();
	const g = a.granularity ?? "section";
	const offset = Math.max(0, a.offset ?? 0);
	const limit = Math.max(1, Math.min(a.limit ?? 20, 100));
	let opts = vault.options;
	if (a.profile) {
		const p = findProfile(vault.profiles, a.profile);
		if (!p) return `No profile "${a.profile}". ${profilesAnswer(vault)}`;
		opts = searchOptions(p, vault.base);
	}
	const meaning = a.meaning === true && vault.meaning();
	const res = vault.engine.search(a.query, { ...opts, granularity: g, limit: offset + limit, meaning, queryVectors: a.queryVectors });
	const w = new Writer(Math.max(200, a.budget ?? DEFAULT_BUDGET));
	const page = res.results.slice(offset);
	const noModel = a.meaning === true && !meaning;
	if (res.total === 0) return `Nothing found for: ${a.query}${noModel ? `\n${NO_MODEL}` : ""}`;

	const head: string[] = [`${res.total} found (${g}s${res.results.some((r) => r.meaning !== undefined) ? ", by meaning, % = closeness" : ""}).`];
	if (noModel) head.push(NO_MODEL);
	if (res.layoutQuery) head.push(`Read as other keyboard layout: ${res.layoutQuery}.`);
	if (res.partial) head.push("No result has every word; closest shown.");
	// The index is checked against the disk before each search: say so, and how much was read again just now.
	head.push(`Index: ${vault.notes.size} notes, up to date${vault.lastChanged ? ` (${vault.lastChanged} re-read now)` : ""}.`);
	w.add(head.join(" "));

	let shown = 0;
	for (const r of page) {
		const n = offset + shown + 1;
		const also = r.alsoIn?.length ? ` (same in: ${r.alsoIn.join(", ")})` : "";
		const line = `${n}. ${where(r)} ${span(r.startLine, r.endLine)}${changedOn(vault, r.path)} ~${r.tokens}t${r.meaning !== undefined ? ` ${r.meaning}%` : ""}${r.missing.length ? ` (no: ${r.missing.join(", ")})` : ""}${also}`;
		if (a.text) {
			const body = noteLines(vault, r.path).slice(r.startLine, r.endLine + 1).join("\n").trim();
			if (!w.add(line)) break;
			const cut = w.addCut(body);
			shown++;
			if (cut.cut) {
				w.tail(`…cut; read ${r.path} from L${r.startLine + cut.lines + 1}`);
				break;
			}
		} else {
			const snips = r.snippets.slice(0, 2).map((s) => `   L${s.line + 1}: ${oneLine(s.parts.map((p) => p.text).join(""))}`);
			if (!w.add([line, ...snips].join("\n"))) break;
			shown++;
		}
	}
	const next = offset + shown;
	if (next < res.total) w.tail(`More: offset=${next} (${res.total - next} left).`);
	return w.toString();
}

export interface ReadArgs {
	path: string;
	/** Heading text, or part of it. */
	heading?: string;
	/** First and last line, from 1. */
	from?: number;
	to?: number;
	budget?: number;
}

/** A section with everything under it, up to the next heading of the same or a higher level. */
function sectionRange(sections: RawSection[], i: number): [number, number] {
	const s = sections[i];
	if (!s) return [0, 0];
	let end = s.endLine;
	for (let j = i + 1; j < sections.length; j++) {
		const t = sections[j];
		if (!t) break;
		if (s.level > 0 && t.level <= s.level) break;
		end = t.endLine;
	}
	return [s.startLine, end];
}

export function readAnswer(vault: DiskVault, a: ReadArgs): string {
	vault.refresh();
	const note = vault.resolve(a.path);
	if (!note) return `No such note: ${a.path}. Use outline or search to find the path.`;
	const { path, title } = note;
	const content = vault.content(path);
	const lines = content.split(/\r?\n/);
	const { sections } = parseNote(content, title);
	let from = (sections[0]?.startLine ?? 0);
	let to = lines.length - 1;
	if (a.heading) {
		const want = fold(a.heading.replace(/^#+\s*/, ""));
		let i = sections.findIndex((s, k) => k > 0 && fold(s.heading) === want);
		if (i < 0) i = sections.findIndex((s, k) => k > 0 && fold(s.heading).includes(want));
		if (i < 0) {
			const list = sections.slice(1, 30).map((s) => `${"#".repeat(s.level)} ${s.heading}`).join("\n");
			return `No heading "${a.heading}" in ${path}. Headings:\n${list}`;
		}
		[from, to] = sectionRange(sections, i);
	}
	if (a.from) from = Math.max(0, a.from - 1);
	if (a.to) to = Math.min(lines.length - 1, a.to - 1);
	const w = new Writer(Math.max(200, a.budget ?? DEFAULT_BUDGET * 2));
	w.add(`${path} ${span(from, to)}`);
	const body = lines.slice(from, to + 1).join("\n");
	const cut = w.addCut(body);
	if (cut.cut) w.tail(`…cut at L${from + cut.lines}; continue with from=${from + cut.lines + 1}`);
	return w.toString();
}

export interface OutlineArgs {
	/** A folder or a note; empty for the whole vault. */
	path?: string;
	budget?: number;
}

export function outlineAnswer(vault: DiskVault, a: OutlineArgs): string {
	vault.refresh();
	const w = new Writer(Math.max(200, a.budget ?? DEFAULT_BUDGET));
	const raw = (a.path ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	const note = raw ? vault.resolve(raw) : null;
	const isFolder = !raw || [...vault.notes.keys()].some((p) => p.startsWith(raw + "/"));

	if (note && !isFolder) {
		const { path, title, tags, aliases } = note;
		const content = vault.content(path);
		const lines = content.split(/\r?\n/);
		const { sections } = parseNote(content, title);
		w.add(`${path} ${span(0, lines.length - 1)} ~${estimateTokens(content)}t`);
		if (aliases.length) w.add(`aliases: ${aliases.join(", ")}`);
		if (tags.length) w.add(`tags: ${tags.map((t) => "#" + t).join(" ")}`);
		for (let i = 1; i < sections.length; i++) {
			const s = sections[i];
			if (!s) continue;
			const [f, t] = sectionRange(sections, i);
			const size = estimateTokens(lines.slice(f, t + 1).join("\n"));
			if (!w.add(`${"  ".repeat(Math.max(0, s.level - 1))}${"#".repeat(s.level)} ${s.heading} ${span(f, t)} ~${size}t`)) {
				w.tail(`…${sections.length - i} more headings`);
				break;
			}
		}
		return w.toString();
	}
	if (raw && !isFolder) return `No such note or folder: ${raw}`;

	// A folder: subfolders with note counts and sizes, then the notes in it.
	const prefix = raw ? raw + "/" : "";
	const folders = new Map<string, { notes: number; tokens: number }>();
	const here: { name: string; tokens: number }[] = [];
	let total = 0;
	for (const [p, n] of vault.notes) {
		if (!p.startsWith(prefix)) continue;
		const rest = p.slice(prefix.length);
		const tokens = n.tokens;
		total += tokens;
		const slash = rest.indexOf("/");
		if (slash < 0) here.push({ name: rest, tokens });
		else {
			const f = folders.get(rest.slice(0, slash)) ?? { notes: 0, tokens: 0 };
			f.notes++;
			f.tokens += tokens;
			folders.set(rest.slice(0, slash), f);
		}
	}
	const count = [...folders.values()].reduce((s, f) => s + f.notes, 0) + here.length;
	w.add(`${raw || "Vault"}: ${count} notes ~${total}t`);
	const sortedFolders = [...folders].sort((x, y) => x[0].localeCompare(y[0]));
	for (const [name, f] of sortedFolders) {
		if (!w.add(`${name}/ ${f.notes} notes ~${f.tokens}t`)) {
			w.tail("…more folders; pass a smaller path");
			return w.toString();
		}
	}
	const sortedNotes = here.sort((x, y) => x.name.localeCompare(y.name));
	for (let i = 0; i < sortedNotes.length; i++) {
		const n = sortedNotes[i];
		if (!n) continue;
		if (!w.add(`${n.name} ~${n.tokens}t`)) {
			w.tail(`…${sortedNotes.length - i} more notes`);
			break;
		}
	}
	return w.toString();
}

/** The search profiles made in the plugin, one line each: what an agent needs to pick one. */
export function profilesAnswer(vault: DiskVault): string {
	if (vault.profiles.length === 0) return "No search profiles in this vault: every search covers the whole vault.";
	const lines = vault.profiles.map((p) => {
		const where = p.scope === "only" ? `only ${p.folders.join(", ")}` : p.scope === "except" ? `all but ${p.folders.join(", ")}` : "whole vault";
		const tags = p.tags.length ? ` · tags ${p.tags.map((x) => "#" + x).join(" ")}` : "";
		return `- ${p.name}: ${where}${tags}`;
	});
	return `Profiles (use --profile "name"):\n${lines.join("\n")}`;
}
