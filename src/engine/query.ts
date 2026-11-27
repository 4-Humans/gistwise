import { fold, words } from "../text/fold";
import { linkKey } from "./markdown";

export interface PropFilter {
	key: string;
	/** Missing value: the property only has to be present. */
	value?: string;
}

export interface ParsedQuery {
	/** Words that must all be found (in any form). */
	terms: string[];
	/** Exact phrases, folded. */
	phrases: string[];
	/** Words that must not be in the result. */
	excludes: string[];
	paths: string[];
	files: string[];
	tags: string[];
	props: PropFilter[];
	/** Notes that must link to these (link:), by linkKey. */
	links: string[];
	/** The same filters with a minus: the note must not match them. */
	notPaths: string[];
	notFiles: string[];
	notTags: string[];
	notProps: PropFilter[];
	notLinks: string[];
	/** The last word is still being typed: it may be the start of a longer word. */
	partialLast: boolean;
}

export type PartKind = "word" | "phrase" | "path" | "file" | "tag" | "link" | "prop";

/** One piece of the query as typed, with its place, so the query builder can show it and take it out. */
export interface QueryPart {
	kind: PartKind;
	/** Written with a minus in front. */
	neg: boolean;
	/** As typed, without quotes, the operator name and the minus. For a property, its value (may be empty). */
	value: string;
	/** A property's name. */
	key?: string;
	start: number;
	end: number;
}

const PART = /(-?)"([^"]*)"?|(-?)\[([^\]:]+)(?::([^\]]*))?\]?|(-?)(path|file|tag|link):"([^"]*)"?|(\S+)/giu;

/** Splits a query into its pieces: words, "phrases", -words, path:, file:, tag:, link: (with "quoted values"), [property:value]. */
export function queryParts(input: string): QueryPart[] {
	const out: QueryPart[] = [];
	for (const m of input.matchAll(PART)) {
		const start = m.index ?? 0;
		const end = start + m[0].length;
		if (m[2] !== undefined) {
			out.push({ kind: "phrase", neg: m[1] === "-", value: m[2], start, end });
		} else if (m[4] !== undefined) {
			out.push({ kind: "prop", neg: m[3] === "-", key: m[4].trim(), value: (m[5] ?? "").trim(), start, end });
		} else if (m[7] !== undefined) {
			out.push({ kind: m[7].toLowerCase() as PartKind, neg: m[6] === "-", value: m[8] ?? "", start, end });
		} else {
			const token = m[9] ?? "";
			const op = /^(-?)(path|file|tag|link):(.*)$/iu.exec(token);
			if (op) out.push({ kind: (op[2] ?? "").toLowerCase() as PartKind, neg: op[1] === "-", value: op[3] ?? "", start, end });
			else if (token.startsWith("-") && token.length > 1) out.push({ kind: "word", neg: true, value: token.slice(1), start, end });
			else out.push({ kind: "word", neg: false, value: token, start, end });
		}
	}
	return out;
}

/**
 * Reads a query in the familiar Obsidian syntax:
 * words, "exact phrases", -excluded, path:, file:, tag:, link:, [property] and [property:value];
 * a minus before an operator turns it around, quotes allow spaces in its value.
 */
export function parseQuery(input: string): ParsedQuery {
	const q: ParsedQuery = {
		terms: [],
		phrases: [],
		excludes: [],
		paths: [],
		files: [],
		tags: [],
		props: [],
		links: [],
		notPaths: [],
		notFiles: [],
		notTags: [],
		notProps: [],
		notLinks: [],
		partialLast: false,
	};
	let lastWasWord = false;
	for (const p of queryParts(input)) {
		lastWasWord = false;
		if (p.kind === "phrase") {
			const phrase = words(p.value).join(" ");
			if (!phrase) continue;
			if (p.neg) q.excludes.push(...words(p.value));
			else q.phrases.push(phrase);
		} else if (p.kind === "prop") {
			const key = fold(p.key ?? "");
			if (!key) continue;
			const f: PropFilter = p.value ? { key, value: fold(p.value) } : { key };
			(p.neg ? q.notProps : q.props).push(f);
		} else if (p.kind === "word") {
			const ws = words(p.value);
			if (p.neg) q.excludes.push(...ws);
			else if (ws.length) {
				q.terms.push(...ws);
				lastWasWord = true;
			}
		} else {
			const value = fold(p.value.trim()).replace(/^"|"$/g, "");
			if (p.kind === "link") {
				const link = linkKey(p.value.replace(/^\[\[|\]\]$/g, ""));
				if (link) (p.neg ? q.notLinks : q.links).push(link);
			} else if (p.kind === "tag") {
				const tag = value.replace(/^#/, "");
				if (tag) (p.neg ? q.notTags : q.tags).push(tag);
			} else if (value) {
				if (p.kind === "path") (p.neg ? q.notPaths : q.paths).push(value);
				else (p.neg ? q.notFiles : q.files).push(value);
			}
		}
	}
	q.partialLast = lastWasWord && !/\s$/.test(input);
	return q;
}

/** True when the query has nothing to search for. Words with a minus alone are not a search: they would list the whole vault. */
export function isEmptyQuery(q: ParsedQuery): boolean {
	return (
		q.terms.length +
			q.phrases.length +
			q.paths.length +
			q.files.length +
			q.tags.length +
			q.props.length +
			q.links.length +
			q.notPaths.length +
			q.notFiles.length +
			q.notTags.length +
			q.notProps.length +
			q.notLinks.length ===
		0
	);
}

/** A value for path:, file: or tag:, in quotes when it has spaces or quotes would otherwise break it. */
export function operatorValue(v: string): string {
	const clean = v.replace(/"/g, "").trim();
	return /\s/.test(clean) ? `"${clean}"` : clean;
}

/** Writes one piece back as query text. */
export function partText(p: Omit<QueryPart, "start" | "end">): string {
	const minus = p.neg ? "-" : "";
	switch (p.kind) {
		case "word":
			return minus + p.value;
		case "phrase":
			return `${minus}"${p.value.replace(/"/g, "")}"`;
		case "prop":
			return `${minus}[${(p.key ?? "").replace(/[\]:]/g, "")}${p.value ? ":" + p.value.replace(/]/g, "") : ""}]`;
		case "tag":
			return `${minus}tag:${operatorValue("#" + p.value.replace(/^#/, ""))}`;
		default:
			return `${minus}${p.kind}:${operatorValue(p.value)}`;
	}
}

/** The query with one more piece at the end. */
export function addPart(input: string, p: Omit<QueryPart, "start" | "end">): string {
	const text = partText(p);
	const base = input.replace(/\s+$/, "");
	return base ? `${base} ${text} ` : `${text} `;
}

/** The query without the piece at this place (spaces around it are tidied). */
export function removePart(input: string, p: QueryPart): string {
	const before = input.slice(0, p.start).replace(/\s+$/, "");
	const after = input.slice(p.end).replace(/^\s+/, "");
	return before && after ? `${before} ${after}` : before + after;
}

/** The same piece with or without a minus. */
export function togglePart(input: string, p: QueryPart): string {
	const text = partText({ ...p, neg: !p.neg });
	return input.slice(0, p.start) + text + input.slice(p.end);
}
