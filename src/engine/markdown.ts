import { fold } from "../text/fold";
/** A piece of a note that search can return: a paragraph, a list item, a heading, a code block. */
export interface RawBlock {
	kind: "heading" | "text" | "code";
	/** Index of the section the block belongs to; 0 is the part before the first heading. */
	section: number;
	/** Lines in the note, from 0, end inclusive. */
	startLine: number;
	endLine: number;
	text: string;
}

export interface RawSection {
	heading: string;
	level: number;
	startLine: number;
	endLine: number;
}

export interface ParsedNote {
	sections: RawSection[];
	blocks: RawBlock[];
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
const LIST_ITEM = /^\s{0,3}([-*+]|\d+[.)])\s+/;
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

/** Number of lines taken by the YAML properties block at the top, if any. */
export function frontmatterLines(content: string): number {
	const m = FRONTMATTER.exec(content);
	if (!m) return 0;
	return m[0].split("\n").length - (m[0].endsWith("\n") ? 1 : 0);
}

/**
 * Splits a note into sections (by headings) and blocks (paragraphs, list items, code blocks).
 * Properties at the top are skipped: they are indexed separately.
 */
export function parseNote(content: string, title: string): ParsedNote {
	const lines = content.split(/\r?\n/);
	const skip = frontmatterLines(content);
	const sections: RawSection[] = [{ heading: title, level: 0, startLine: skip, endLine: Math.max(skip, lines.length - 1) }];
	const blocks: RawBlock[] = [];
	let current: RawBlock | null = null;
	let inFence = false;

	const close = (end: number): void => {
		if (current) {
			current.endLine = end;
			if (current.text.trim().length > 0) blocks.push(current);
			current = null;
		}
	};

	for (let i = skip; i < lines.length; i++) {
		const line = lines[i] ?? "";
		const section = sections.length - 1;
		if (inFence) {
			if (current) current.text += "\n" + line;
			if (FENCE.test(line)) {
				inFence = false;
				close(i);
			}
			continue;
		}
		if (FENCE.test(line)) {
			close(i - 1);
			current = { kind: "code", section, startLine: i, endLine: i, text: line };
			inFence = true;
			continue;
		}
		const h = HEADING.exec(line);
		if (h) {
			close(i - 1);
			const last = sections[sections.length - 1];
			if (last) last.endLine = i - 1;
			sections.push({ heading: h[2] ?? "", level: (h[1] ?? "#").length, startLine: i, endLine: lines.length - 1 });
			blocks.push({ kind: "heading", section: sections.length - 1, startLine: i, endLine: i, text: h[2] ?? "" });
			continue;
		}
		if (line.trim() === "") {
			close(i - 1);
			continue;
		}
		if (current && LIST_ITEM.test(line)) close(i - 1);
		if (!current) current = { kind: "text", section, startLine: i, endLine: i, text: line };
		else current.text += "\n" + line;
	}
	close(lines.length - 1);
	return { sections, blocks };
}

const WIKILINK = /!?\[\[([^\]|#^\n]+)/g;
const MDLINK = /\]\(([^)\s]+?\.md)(?:#[^)]*)?\)/gi;

/** The name a link points to, for comparing: folded, without folders and ".md". */
export function linkKey(target: string): string {
	let t = target.trim();
	try {
		t = decodeURIComponent(t);
	} catch {
		// Not encoded: keep as written.
	}
	return fold(t.replace(/\.md$/i, "").split("/").pop() ?? "").trim();
}

/** Notes this one links to, in the text and in its properties: [[wiki links]] and [markdown](links.md). */
export function linkTargets(content: string): string[] {
	const out = new Set<string>();
	for (const m of content.matchAll(WIKILINK)) {
		const k = linkKey(m[1] ?? "");
		if (k) out.add(k);
	}
	for (const m of content.matchAll(MDLINK)) {
		const k = linkKey(m[1] ?? "");
		if (k) out.add(k);
	}
	return [...out];
}

/** A list line that opens with a link and says what the linked note is: "- [[Note]] — what it is". */
const SAID_LINE = /^\s*(?:[-*+]|\d+[.)])\s+(?:\*\*|__)?\[\[([^\]|#^\n]+)(?:[#^|][^\]\n]*)?\]\](?:\*\*|__)?\s*(?:[—–:]|-{1,2})\s*(.+)$/;
/** How much of such a line is kept: what a note is, is said in its first words. */
const SAID_CHARS = 200;
const SAID_MIN_WORDS = 3;

/** Markdown marks taken out of a line: links keep their text. */
function plainLine(s: string): string {
	return s
		.replace(/!?\[\[([^\]|\n]+)\|([^\]\n]+)\]\]/g, "$2")
		.replace(/!?\[\[([^\]#^\n]+)(?:[#^][^\]\n]*)?\]\]/g, (_m, t: string) => t.split("/").pop() ?? t)
		.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
		.replace(/[*_`~]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * What this note says about the notes it lists: for each line "- [[Note]] — what it is" (an index, a map of contents),
 * the linked note's key and the words after the link. Search by meaning reads them with that note's title.
 */
export function saidAbout(content: string): [key: string, text: string][] {
	const out: [string, string][] = [];
	let inCode = false;
	for (const line of content.split("\n")) {
		if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
		if (inCode) continue;
		const m = SAID_LINE.exec(line);
		if (!m) continue;
		const k = linkKey(m[1] ?? "");
		let text = plainLine(m[2] ?? "");
		if (!k || text.split(" ").length < SAID_MIN_WORDS) continue;
		if (text.length > SAID_CHARS) {
			const cut = text.lastIndexOf(" ", SAID_CHARS);
			text = text.slice(0, cut > SAID_CHARS / 2 ? cut : SAID_CHARS);
		}
		out.push([k, text]);
	}
	return out;
}
