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

/** OR between alternatives, and the brackets that group them; a minus before "(" turns the group around. */
export type JoinKind = "or" | "open" | "close";

/** One piece of the query as typed, with its place, so the query builder can show it and take it out. */
export interface QueryPart {
	kind: PartKind | JoinKind;
	/** Written with a minus in front. */
	neg: boolean;
	/** As typed, without quotes, the operator name and the minus. For a property, its value (may be empty). */
	value: string;
	/** A property's name. */
	key?: string;
	start: number;
	end: number;
}

const PART = /(-?)\(|(-?)"([^"]*)"?|(-?)\[([^\]:]+)(?::([^\]]*))?\]?|(-?)(path|file|tag|link):"([^"]*)"?|(\S+)/giu;

/**
 * Splits a query into its pieces: words, "phrases", -words, path:, file:, tag:, link: (with "quoted values"), [property:value],
 * OR, and brackets. A bracket opens a group at the start of a piece; a closing one counts only while a group is open,
 * so file:Plan(1) stays a name.
 */
export function queryParts(input: string): QueryPart[] {
	const out: QueryPart[] = [];
	let depth = 0;
	for (const m of input.matchAll(PART)) {
		const start = m.index ?? 0;
		const end = start + m[0].length;
		if (m[1] !== undefined) {
			out.push({ kind: "open", neg: m[1] === "-", value: "", start, end });
			depth++;
		} else if (m[3] !== undefined) {
			out.push({ kind: "phrase", neg: m[2] === "-", value: m[3], start, end });
		} else if (m[5] !== undefined) {
			out.push({ kind: "prop", neg: m[4] === "-", key: m[5].trim(), value: (m[6] ?? "").trim(), start, end });
		} else if (m[8] !== undefined) {
			out.push({ kind: m[8].toLowerCase() as PartKind, neg: m[7] === "-", value: m[9] ?? "", start, end });
		} else {
			let token = m[10] ?? "";
			// Closing brackets at the end of the piece, as many as there are open groups.
			let closes = 0;
			while (depth - closes > 0 && token.endsWith(")")) {
				token = token.slice(0, -1);
				closes++;
			}
			const tokenEnd = start + token.length;
			if (token === "OR") out.push({ kind: "or", neg: false, value: "", start, end: tokenEnd });
			else if (token) {
				const op = /^(-?)(path|file|tag|link):(.*)$/iu.exec(token);
				if (op) out.push({ kind: (op[2] ?? "").toLowerCase() as PartKind, neg: op[1] === "-", value: op[3] ?? "", start, end: tokenEnd });
				else if (token.startsWith("-") && token.length > 1) out.push({ kind: "word", neg: true, value: token.slice(1), start, end: tokenEnd });
				else out.push({ kind: "word", neg: false, value: token, start, end: tokenEnd });
			}
			for (let i = 0; i < closes; i++) out.push({ kind: "close", neg: false, value: "", start: tokenEnd + i, end: tokenEnd + i + 1 });
			depth -= closes;
		}
	}
	return out;
}

/** True for a word, a phrase or a condition: a piece that is searched for, not OR or a bracket. */
export function isCondition(p: QueryPart): boolean {
	return p.kind !== "or" && p.kind !== "open" && p.kind !== "close";
}

/** True when the query has OR or brackets. */
export function hasJoins(input: string): boolean {
	return queryParts(input).some((p) => !isCondition(p));
}

/**
 * Reads a query in the familiar Obsidian syntax:
 * words, "exact phrases", -excluded, path:, file:, tag:, link:, [property] and [property:value];
 * a minus before an operator turns it around, quotes allow spaces in its value.
 */
export function parseQuery(input: string): ParsedQuery {
	const parts = queryParts(input);
	return buildQuery(parts.filter(isCondition), lastTyped(input, parts));
}

/** The plain word still being typed at the end of the query, if any. */
function lastTyped(input: string, parts: QueryPart[]): QueryPart | null {
	const last = parts[parts.length - 1];
	return last && last.kind === "word" && !last.neg && !/\s$/.test(input) && last.end === input.length ? last : null;
}

/** All these pieces together, as one query. */
function buildQuery(parts: QueryPart[], typing: QueryPart | null): ParsedQuery {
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
	let lastWasTyping = false;
	for (const p of parts) {
		lastWasTyping = false;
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
				lastWasTyping = p === typing;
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
	q.partialLast = lastWasTyping;
	return q;
}

/** At most this many alternatives are searched: (a OR b) (c OR d) is four, and they multiply. */
export const MAX_BRANCHES = 32;

type Node = { t: "part"; p: QueryPart } | { t: "and" | "or"; c: Node[] } | { t: "not"; c: Node };

/** Groups the pieces: OR between alternatives, side by side means all of them, brackets first. An unclosed bracket ends with the query. */
function tree(parts: QueryPart[]): Node {
	let i = 0;
	const any = (): Node => {
		const alts: Node[] = [];
		let all: Node[] = [];
		while (i < parts.length) {
			const p = parts[i];
			if (!p || p.kind === "close") break;
			i++;
			if (p.kind === "or") {
				if (all.length) alts.push({ t: "and", c: all });
				all = [];
			} else if (p.kind === "open") {
				const inner = any();
				if (parts[i]?.kind === "close") i++;
				all.push(p.neg ? { t: "not", c: inner } : inner);
			} else all.push({ t: "part", p });
		}
		if (all.length) alts.push({ t: "and", c: all });
		return { t: "or", c: alts };
	};
	// queryParts keeps a closing bracket with no group open inside its word, so any() reads to the end.
	return any();
}

/** The query as alternatives, each a list of pieces that must all hold (a minus before a group is carried down to its pieces). */
function alternatives(n: Node, neg: boolean): QueryPart[][] {
	if (n.t === "part") return [[neg ? { ...n.p, neg: !n.p.neg } : n.p]];
	if (n.t === "not") return alternatives(n.c, !neg);
	const lists = n.c.map((c) => alternatives(c, neg)).filter((l) => l.length > 0);
	// All of them, or (under a minus) any of them left out: every way to take one alternative from each.
	if ((n.t === "and") !== neg) {
		let out: QueryPart[][] = [[]];
		for (const l of lists) {
			const next: QueryPart[][] = [];
			for (const a of out) for (const b of l) if (next.length < MAX_BRANCHES) next.push([...a, ...b]);
			out = next;
		}
		return lists.length ? out : [];
	}
	return lists.flat().slice(0, MAX_BRANCHES);
}

/**
 * The query as alternatives to search one by one: "a b OR c" is [a b] and [c], "(a OR b) c" is [a c] and [b c],
 * "-(a b)" is [-a] and [-b]. A query without OR and brackets is one alternative, the same as parseQuery gives.
 */
export function parseAlternatives(input: string): ParsedQuery[] {
	const parts = queryParts(input);
	const typing = lastTyped(input, parts);
	if (parts.every(isCondition)) return [buildQuery(parts, typing)];
	return alternatives(tree(parts), false).map((list) => buildQuery([...list].sort((a, b) => a.start - b.start), typing));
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
	return /[\s()]/.test(clean) ? `"${clean}"` : clean;
}

/** Writes one piece back as query text. */
export function partText(p: Omit<QueryPart, "start" | "end">): string {
	const minus = p.neg ? "-" : "";
	switch (p.kind) {
		case "or":
			return "OR";
		case "open":
			return minus + "(";
		case "close":
			return ")";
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

/** Where the group opened by this bracket ends: its closing bracket, or the end of the query when it is not closed yet. */
export function groupEnd(parts: QueryPart[], open: QueryPart): number {
	let depth = 0;
	for (const p of parts) {
		if (p.start < open.start) continue;
		if (p.kind === "open") depth++;
		else if (p.kind === "close" && --depth === 0) return p.end;
	}
	return parts[parts.length - 1]?.end ?? open.end;
}

/** The query without this group, brackets and all. */
export function removeGroup(input: string, open: QueryPart): string {
	const end = groupEnd(queryParts(input), open);
	return removePart(input, { ...open, end });
}

/** The query with OR at the end, ready for the next alternative. */
export function addOr(input: string): string {
	const base = input.replace(/\s+$/, "");
	return base ? `${base} OR ` : "";
}
