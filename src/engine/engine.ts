import type { Embedder } from "../meaning/model";
import { estimateTokens, fold, Token, tokenize, words } from "../text/fold";
import { switchLayout } from "../text/layout";
import { detectLang, Lang } from "../text/lang";
import { stemKey, stemKeys } from "../text/stem";
import { linkKey, linkTargets, parseNote, RawSection, saidAbout } from "./markdown";
import { isEmptyQuery, parseAlternatives, parseQuery, ParsedQuery, PropFilter, queryParts } from "./query";

export type Field = "title" | "alias" | "heading" | "tag" | "prop" | "path" | "body";
export const FIELDS: Field[] = ["title", "alias", "heading", "tag", "prop", "path", "body"];
const F = Object.fromEntries(FIELDS.map((f, i) => [f, i])) as Record<Field, number>;

export type Weights = Record<Field, number>;
export const DEFAULT_WEIGHTS: Weights = { title: 5, alias: 4, heading: 3, tag: 3, prop: 2, path: 1, body: 1 };

export type Granularity = "note" | "section" | "block";

/** What the plugin (or a command line tool) knows about a note. */
export interface NoteInput {
	path: string;
	title: string;
	aliases: string[];
	tags: string[];
	props: Record<string, string[]>;
	content: string;
}

interface NoteRec {
	path: string;
	title: string;
	foldedPath: string;
	foldedFile: string;
	tags: string[];
	props: Map<string, string[]>;
	/** Notes it links to (see linkKey). */
	links: string[];
	sections: RawSection[];
	blocks: Block[];
	lineCount: number;
	/** Title, aliases, tags and description: what the note is about, read with each of its parts in search by meaning. */
	about: string;
	/** The name other notes link to it by (see linkKey). */
	key: string;
	/** What this note says about notes it lists ("- [[Note]] — what it is"): their key and the words. */
	said: [string, string][];
	/** The language most of the note is written in, when its words tell. */
	lang: Lang | null;
}

interface Block {
	id: number;
	note: NoteRec;
	section: number;
	kind: "meta" | "heading" | "text" | "code";
	startLine: number;
	endLine: number;
	text: string;
	len: number;
	keys: string[];
	/** The language whose rules gave this block's words their common forms. */
	lang: Lang | null;
	/** For the note's own block: title, aliases and tags, and what other notes say it is, read for search by meaning. */
	about?: string;
}

export type MatchKind = "exact" | "form" | "typo" | "prefix";

export interface Why {
	/** The word as typed. */
	term: string;
	kind: MatchKind;
	/** Words found in the note, as written there (up to three). */
	found: string[];
	fields: Field[];
}

export interface SnippetPart {
	text: string;
	hit: boolean;
}

export interface Snippet {
	/** Line in the note, from 0. */
	line: number;
	ch: number;
	parts: SnippetPart[];
}

export interface Result {
	path: string;
	title: string;
	/** Heading of the section, for section and block results. */
	heading: string;
	headingLevel: number;
	startLine: number;
	endLine: number;
	score: number;
	snippets: Snippet[];
	why: Why[];
	/** Terms not found when no result had all of them. */
	missing: string[];
	/** Rough size of the result's text in language model tokens. */
	tokens: number;
	/** Word keys that matched, to mark the same words (in any form) inside the note. */
	keys: string[];
	/** In search by meaning: how close the result is to the query, 0 to 100. */
	meaning?: number;
	/** The same section found in other notes (an index and its continuations): shown once, with where else it is. */
	alsoIn?: string[];
}

export interface SearchOptions {
	granularity: Granularity;
	limit: number;
	fuzzy: boolean;
	layout: boolean;
	weights: Weights;
	/** Folders to leave out, folded, without trailing slash. */
	exclude: string[];
	/** When set, only notes in these folders (folded, without trailing slash). */
	include: string[];
	/** When set, only notes with at least one of these tags (folded, without #; nested tags count). */
	tags: string[];
	/** Search by meaning, when a model is set (see Engine.setMeaning). */
	meaning: boolean;
	/** Vectors of the query's texts (see Engine.meaningQueries), for a model that runs elsewhere and cannot read them here. */
	queryVectors?: Map<string, Float32Array>;
	/** How much the place by words counts next to the place by meaning: when every word is found, and when only some are. For measuring. */
	wordsWeight?: { all: number; some: number };
}

export const DEFAULT_OPTIONS: SearchOptions = {
	granularity: "note",
	limit: 50,
	fuzzy: true,
	layout: true,
	weights: DEFAULT_WEIGHTS,
	exclude: [],
	include: [],
	tags: [],
	meaning: false,
};

export interface SearchResponse {
	results: Result[];
	/** All units that matched, before the limit. */
	total: number;
	/** The query was read in the other keyboard layout. */
	layoutQuery: string | null;
	/** No result has every word: these are results with some of them. */
	partial: boolean;
	query: ParsedQuery;
	/** Search by meaning ranked with the place by words too, so results do not stand strictly by their percent. */
	withWords?: boolean;
}

/** One part of a note found by one alternative of the query, made into a result when it is shown. */
interface Entry {
	u: string;
	score: number;
	build: () => Result;
}

interface Variant {
	key: string;
	kind: MatchKind;
	weight: number;
}

const BLOCK_KINDS: Block["kind"][] = ["meta", "heading", "text", "code"];
const STATE_VERSION = 5;

type StateBlock = [id: number, section: number, kind: number, startLine: number, endLine: number, text: string, len: number, lang: Lang | null];

/** The index saved as plain data (see Engine.exportState). */
export interface EngineState {
	v: number;
	nextId: number;
	notes: {
		path: string;
		title: string;
		tags: string[];
		props: [string, string[]][];
		links: string[];
		sections: [string, number, number, number][];
		lineCount: number;
		blocks: StateBlock[];
		about?: string;
		said?: [string, string][];
	}[];
	/** For each word: block id followed by its count in every field, repeated. */
	postings: Record<string, number[]>;
}

const K1 = 1.2;
const B = 0.75;
const TITLE_BONUS = 1;
const SNIPPET_CONTEXT = 60;

/**
 * Closeness by meaning as a percentage, from the cosine of two vectors of the model.
 * Measured on Russian and English notes: a paragraph unrelated to the query mostly stays under 0.13,
 * and a note takes its closest paragraph, so a note on another subject can reach 0.25.
 */
const MEANING_SCALE: [number, number][] = [
	[0.1, 0],
	[0.25, 50],
	[0.45, 90],
	[0.6, 100],
];
/** Results less close than this are not shown. */
export const MEANING_MIN = 20;
/** Nor those much further than the closest one: less than this share of its closeness. */
const MEANING_FROM_TOP = 0.6;
const META_IN_PARTS = 0.9;
/** What other notes say a note is (index lines): at most so many, read with its title. */
const SAID_MAX = 3;

/** A unit-length vector as signed bytes, the way the index keeps it. */
export function quantize(v: Float32Array): Int8Array {
	const q = new Int8Array(v.length);
	for (let i = 0; i < v.length; i++) q[i] = Math.round((v[i] ?? 0) * 127);
	return q;
}

export function meaningPercent(cos: number, scale: [number, number][] = MEANING_SCALE): number {
	let prev: [number, number] = [0, 0];
	for (const point of scale) {
		if (cos <= point[0]) {
			const [x0, y0] = prev;
			return Math.max(0, Math.round(y0 + ((cos - x0) / (point[0] - x0)) * (point[1] - y0)));
		}
		prev = point;
	}
	return 100;
}

/** Properties that describe a note in a sentence: read with its title in search by meaning. */
const DESCRIPTION_KEYS = ["description", "summary", "описание", "кратко"];

function aboutOf(title: string, aliases: string[], tags: string[], props: Record<string, string[]>): string {
	const out = [title, ...aliases, ...tags.map((t) => t.replace(/^#/, "").replace(/[/_-]/g, " "))];
	for (const [k, v] of Object.entries(props)) if (DESCRIPTION_KEYS.includes(k.toLowerCase())) out.push(...v);
	return out.filter(Boolean).join(". ");
}

/** A part of only a few words (a bare heading, a one-word line) looks as close as the query itself; it counts for less. */
const SHORT_WORDS = 12;
function shortFactor(len: number): number {
	return len >= SHORT_WORDS ? 1 : 0.7 + (0.3 * len) / SHORT_WORDS;
}

/** Search by meaning and by words put together: each list gives a result 1 / (RRF_K + its place). */
const RRF_K = 60;
/** With words found only in part, so many of the best results by words take part. */
const PARTIAL_WORDS = 10;
/** How much the place by words counts next to the place by meaning. */
const WORDS_WEIGHT = { all: 1, some: 1 };
/** A section read whole is cut to this many letters: its meaning is in its beginning. */
const SECTION_CHARS = 1200;

/** "Plan 2", "Plan — index" and "Plan" are one note in parts: an index and its continuations. */
function noteFamily(title: string): string {
	return fold(title)
		.replace(/\s*[—–-]\s*(указатель|index|продолжение|continued)$/u, "")
		.replace(/\s+\d+$/u, "")
		.trim();
}

/**
 * An index and its continuations ("Plan", "Plan 2", "Plan — index") hold the same headings: in section and block view
 * such a section is shown once, the best of them, with the other notes listed in alsoIn.
 */
export function mergeRepeats(results: Result[], g: Granularity): Result[] {
	if (g === "note") return results;
	const seen = new Map<string, Result>();
	const out: Result[] = [];
	for (const r of results) {
		// Only continuations in the same folder: "Work/Plan" and "Home/Plan" are different notes.
		const folder = r.path.slice(0, Math.max(0, r.path.lastIndexOf("/")));
		const k = `${folder}\u0000${noteFamily(r.title)}\u0000${fold(r.heading)}`;
		const first = seen.get(k);
		if (first && first.path !== r.path) {
			(first.alsoIn ??= []).push(r.path);
			continue;
		}
		seen.set(k, r);
		out.push(r);
	}
	return out;
}

const stemCache = new Map<string, string>();
/** The common form of a word as written in a text of this language (see stemKey). */
function key(lower: string, lang: Lang | null): string {
	const c = (lang ?? "") + "\u0000" + lower;
	let k = stemCache.get(c);
	if (k === undefined) {
		k = stemKey(lower, lang);
		if (stemCache.size > 200000) stemCache.clear();
		stemCache.set(c, k);
	}
	return k;
}

/** A word of a text matches when its common form, with or without its accents, is one of these keys. */
function tokenHits(t: Token, lang: Lang | null, keys: ReadonlySet<string>): boolean {
	return keys.has(key(t.lower, lang)) || (t.lower !== t.word && keys.has(key(t.word, lang)));
}

/** Where the words with these keys stand in a text: the same forms, typos and starts the search matched. */
export function hitRanges(text: string, keys: ReadonlySet<string>): { start: number; end: number }[] {
	if (keys.size === 0) return [];
	const toks = tokenize(text);
	const lang = detectLang(toks.map((t) => t.word));
	return toks
		.filter((t) => tokenHits(t, lang, keys))
		.map((t) => ({ start: t.start, end: t.end }));
}

/** The offset right after a properties (front matter) block at the top of a note, or 0. */
export function bodyStart(text: string): number {
	if (!text.startsWith("---")) return 0;
	const m = /\n---[ \t]*(\r?\n|$)/.exec(text.slice(3));
	return m ? 3 + m.index + m[0].length : 0;
}

/** Edit distance up to `max`; returns max + 1 when larger. */
export function editDistance(a: string, b: string, max: number): number {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		let rowMin = i;
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			const v = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
			cur.push(v);
			if (v < rowMin) rowMin = v;
		}
		if (rowMin > max) return max + 1;
		prev = cur;
	}
	return prev[b.length] ?? max + 1;
}

/**
 * The search index of a vault: notes split into blocks, words reduced to their common form,
 * ranked with BM25 over weighted fields. Works without Obsidian, so a command line tool can use it too.
 */
/** The note has the property (with a value that contains the given one, if any). */
function hasProp(n: { props: Map<string, string[]> }, p: PropFilter): boolean {
	const values = n.props.get(p.key);
	if (!values) return false;
	return p.value === undefined || values.some((v) => v.includes(p.value as string));
}

export class Engine {
	private notes = new Map<string, NoteRec>();
	private blocks = new Map<number, Block>();
	private postings = new Map<string, Map<number, number[]>>();
	private nextId = 1;
	private totalLen = 0;
	private sectionCount = 0;
	/** The model for search by meaning, the vectors of blocks (unit length × 127), and blocks still to be read by it. */
	private model: Embedder | null = null;
	private vecs = new Map<number, Int8Array>();
	private pending = new Set<number>();
	/** For each linked name: the notes that say what it is, and what they say. */
	private saidTo = new Map<string, Map<string, string[]>>();
	/** Notes by the name links use for them. */
	private byKey = new Map<string, Set<string>>();
	/** How many blocks are in each language: a query's words are put in their common form by the rules of each. */
	private langs = new Map<Lang, number>();
	/** The words of the query being searched, in lower case as typed (accents kept), by their folded form. */
	private typed = new Map<string, string>();

	get noteCount(): number {
		return this.notes.size;
	}

	get blockCount(): number {
		return this.blocks.size;
	}

	get wordCount(): number {
		return this.postings.size;
	}

	has(path: string): boolean {
		return this.notes.has(path);
	}

	addNote(input: NoteInput): void {
		const old = this.drop(input.path);
		const parsed = parseNote(input.content, input.title);
		const foldedPath = fold(input.path);
		const note: NoteRec = {
			path: input.path,
			title: input.title,
			foldedPath,
			foldedFile: fold(input.path.split("/").pop() ?? input.path).replace(/\.md$/, ""),
			tags: input.tags.map((t) => fold(t.replace(/^#/, ""))),
			props: new Map(Object.entries(input.props).map(([k, v]) => [fold(k), v.map(fold)])),
			links: linkTargets(input.content),
			sections: parsed.sections,
			blocks: [],
			lineCount: input.content.split("\n").length,
			about: input.title,
			key: linkKey(input.path),
			said: saidAbout(input.content),
			lang: null,
		};
		this.notes.set(input.path, note);
		this.register(note);
		this.sectionCount += parsed.sections.length;

		// The note's own block: title, aliases, tags, properties, folders.
		const meta: [Field, string][] = [["title", input.title]];
		for (const a of input.aliases) meta.push(["alias", a]);
		for (const t of input.tags) meta.push(["tag", t.replace(/^#/, "").replace(/[/_-]/g, " ")]);
		for (const [k, vs] of Object.entries(input.props)) {
			meta.push(["prop", k]);
			for (const v of vs) meta.push(["prop", v]);
		}
		const folders = input.path.split("/").slice(0, -1).join(" ");
		if (folders) meta.push(["path", folders]);
		const about = aboutOf(input.title, input.aliases, input.tags, input.props);
		note.about = about;
		note.lang = detectLang(words(parsed.blocks.map((b) => b.text).join("\n")));
		this.addBlock(note, "meta", 0, parsed.sections[0]?.startLine ?? 0, parsed.sections[0]?.startLine ?? 0, input.title, meta, this.metaAbout(note));

		for (const b of parsed.blocks) {
			const field: Field = b.kind === "heading" ? "heading" : "body";
			this.addBlock(note, b.kind, b.section, b.startLine, b.endLine, b.text, [[field, b.text]]);
		}
		this.queueMeaning(note);
		this.refreshSaid([...(old?.said ?? []), ...note.said].map(([k]) => k), note.path);
	}

	/** Puts a note in the lists of names and of what notes say about others. */
	private register(note: NoteRec): void {
		let paths = this.byKey.get(note.key);
		if (!paths) this.byKey.set(note.key, (paths = new Set()));
		paths.add(note.path);
		for (const [k, text] of note.said) {
			let from = this.saidTo.get(k);
			if (!from) this.saidTo.set(k, (from = new Map()));
			const list = from.get(note.path);
			if (list) list.push(text);
			else from.set(note.path, [text]);
		}
	}

	private unregister(note: NoteRec): void {
		const paths = this.byKey.get(note.key);
		paths?.delete(note.path);
		if (paths?.size === 0) this.byKey.delete(note.key);
		for (const [k] of note.said) {
			const from = this.saidTo.get(k);
			from?.delete(note.path);
			if (from?.size === 0) this.saidTo.delete(k);
		}
	}

	/** What a note's own block is read as: what it is about, then what other notes say it is. */
	private metaAbout(note: NoteRec): string {
		const from = this.saidTo.get(note.key);
		if (!from) return note.about;
		const texts: string[] = [];
		for (const path of [...from.keys()].sort()) {
			if (path === note.path) continue;
			for (const t of from.get(path) ?? []) if (!texts.includes(t)) texts.push(t);
		}
		if (texts.length === 0) return note.about;
		return `${note.about}. ${texts.slice(0, SAID_MAX).join(". ")}`;
	}

	/** After a note that says what others are was added or removed: their own blocks are read again if what is said changed. */
	private refreshSaid(keys: string[], except: string): void {
		for (const k of new Set(keys)) {
			for (const path of this.byKey.get(k) ?? []) {
				if (path === except) continue;
				const note = this.notes.get(path);
				const meta = note?.blocks.find((b) => b.kind === "meta");
				if (!note || !meta) continue;
				const about = this.metaAbout(note);
				if (about === meta.about) continue;
				meta.about = about;
				this.vecs.delete(meta.id);
				this.pending.delete(meta.id);
				if (this.model && (!this.model.bySection || about !== note.about)) this.pending.add(meta.id);
			}
		}
	}

	private addBlock(note: NoteRec, kind: Block["kind"], section: number, startLine: number, endLine: number, text: string, parts: [Field, string][], about?: string): void {
		const id = this.nextId++;
		const tf = new Map<string, number[]>();
		let len = 0;
		// A block in a language of its own (a quote, a translation) follows that language; otherwise the note's.
		const toks = parts.map(([field, s]) => [field, tokenize(s)] as const);
		const lang = (kind === "meta" ? null : detectLang(toks.flatMap(([, ts]) => ts.map((t) => t.word)))) ?? note.lang;
		const count = (k: string, field: Field): void => {
			let arr = tf.get(k);
			if (!arr) {
				arr = new Array<number>(FIELDS.length).fill(0);
				tf.set(k, arr);
			}
			arr[F[field]] = (arr[F[field]] ?? 0) + 1;
		};
		for (const [field, ts] of toks) {
			for (const t of ts) {
				const k = key(t.lower, lang);
				count(k, field);
				// Without accents too, so a query typed without them finds the word.
				if (t.lower !== t.word) {
					const plain = key(t.word, lang);
					if (plain !== k) count(plain, field);
				}
				len++;
			}
		}
		const block: Block = { id, note, section, kind, startLine, endLine, text, len, keys: [...tf.keys()], lang };
		if (lang) this.langs.set(lang, (this.langs.get(lang) ?? 0) + 1);
		if (about !== undefined) block.about = about;
		for (const [k, arr] of tf) {
			let p = this.postings.get(k);
			if (!p) {
				p = new Map();
				this.postings.set(k, p);
			}
			p.set(id, arr);
		}
		this.blocks.set(id, block);
		note.blocks.push(block);
		this.totalLen += len;
	}

	removeNote(path: string): void {
		const note = this.drop(path);
		if (note) this.refreshSaid(note.said.map(([k]) => k), path);
	}

	/** Takes a note out of the index; what it said about others stays to be refreshed by the caller. */
	private drop(path: string): NoteRec | undefined {
		const note = this.notes.get(path);
		if (!note) return undefined;
		for (const b of note.blocks) {
			for (const k of b.keys) {
				const p = this.postings.get(k);
				if (!p) continue;
				p.delete(b.id);
				if (p.size === 0) this.postings.delete(k);
			}
			this.blocks.delete(b.id);
			this.vecs.delete(b.id);
			this.pending.delete(b.id);
			this.totalLen -= b.len;
			if (b.lang) {
				const n = (this.langs.get(b.lang) ?? 1) - 1;
				if (n > 0) this.langs.set(b.lang, n);
				else this.langs.delete(b.lang);
			}
		}
		this.sectionCount -= note.sections.length;
		this.notes.delete(path);
		this.unregister(note);
		return note;
	}

	renameNote(oldPath: string, input: NoteInput): void {
		this.removeNote(oldPath);
		this.addNote(input);
	}

	clear(): void {
		this.notes.clear();
		this.blocks.clear();
		this.postings.clear();
		this.vecs.clear();
		this.pending.clear();
		this.saidTo.clear();
		this.byKey.clear();
		this.langs.clear();
		this.totalLen = 0;
		this.sectionCount = 0;
	}

	/**
	 * The whole index as plain data, to keep on disk and load without reading the notes again.
	 * Word lists of blocks are rebuilt from the postings on load.
	 */
	exportState(): EngineState {
		const kinds = BLOCK_KINDS;
		return {
			v: STATE_VERSION,
			nextId: this.nextId,
			notes: [...this.notes.values()].map((n) => ({
				path: n.path,
				title: n.title,
				tags: n.tags,
				props: [...n.props],
				links: n.links,
				sections: n.sections.map((s) => [s.heading, s.level, s.startLine, s.endLine] as [string, number, number, number]),
				lineCount: n.lineCount,
				about: n.about,
				said: n.said,
				blocks: n.blocks.map((b) => [b.id, b.section, kinds.indexOf(b.kind), b.startLine, b.endLine, b.text, b.len, b.lang] as StateBlock),
			})),
			postings: Object.fromEntries([...this.postings].map(([k, m]) => [k, [...m].flatMap(([id, arr]) => [id, ...arr])])),
		};
	}

	/** Replaces the index with one saved by exportState. Returns false if the format is unknown. */
	importState(state: EngineState): boolean {
		if (!state || state.v !== STATE_VERSION) return false;
		this.clear();
		this.nextId = state.nextId;
		for (const n of state.notes) {
			const note: NoteRec = {
				path: n.path,
				title: n.title,
				foldedPath: fold(n.path),
				foldedFile: fold(n.path.split("/").pop() ?? n.path).replace(/\.md$/, ""),
				tags: n.tags,
				props: new Map(n.props),
				links: Array.isArray(n.links) ? n.links : [],
				sections: n.sections.map(([heading, level, startLine, endLine]) => ({ heading, level, startLine, endLine })),
				blocks: [],
				lineCount: n.lineCount,
				about: n.about ?? [n.title, ...n.tags.map((t) => t.replace(/[/_-]/g, " "))].join(". "),
				key: linkKey(n.path),
				said: Array.isArray(n.said) ? n.said : [],
				lang: null,
			};
			this.notes.set(n.path, note);
			this.register(note);
			this.sectionCount += note.sections.length;
			for (const [id, section, kind, startLine, endLine, text, len, lang] of n.blocks) {
				const block: Block = { id, note, section, kind: BLOCK_KINDS[kind] ?? "text", startLine, endLine, text, len, keys: [], lang: lang ?? null };
				if (block.kind === "meta") block.about = note.about;
				note.blocks.push(block);
				this.blocks.set(id, block);
				this.totalLen += len;
				if (block.lang) this.langs.set(block.lang, (this.langs.get(block.lang) ?? 0) + 1);
			}
		}
		// What notes say about each other is known once all are in.
		for (const note of this.notes.values()) {
			const meta = note.blocks.find((b) => b.kind === "meta");
			if (meta) meta.about = this.metaAbout(note);
			this.queueMeaning(note);
		}
		const width = FIELDS.length + 1;
		for (const [k, flat] of Object.entries(state.postings)) {
			const m = new Map<number, number[]>();
			for (let i = 0; i + width <= flat.length; i += width) {
				const id = flat[i] ?? 0;
				m.set(id, flat.slice(i + 1, i + width));
				this.blocks.get(id)?.keys.push(k);
			}
			this.postings.set(k, m);
		}
		return true;
	}

	search(input: string, options: Partial<SearchOptions> = {}): SearchResponse {
		const opts = { ...DEFAULT_OPTIONS, ...options, weights: { ...DEFAULT_WEIGHTS, ...(options.weights ?? {}) } };
		const query = parseQuery(input);
		this.typed = new Map(tokenize(input).map((t) => [t.word, t.lower]));
		if (opts.meaning && this.model) return { ...this.runMeaning(input, opts), layoutQuery: null, query };
		const first = this.runAll(input, opts);
		if (opts.layout && (first.results.length === 0 || first.partial)) {
			const alt = switchLayout(input);
			if (alt) {
				const altQuery = parseQuery(alt);
				const second = this.runAll(alt, opts);
				if (second.results.length > 0 && (!second.partial || first.results.length === 0)) {
					return { ...second, layoutQuery: alt, query: altQuery };
				}
			}
			// One word in the wrong layout among right ones: "ошейник ПЗЫ" means "ошейник GPS".
			const mixed = this.switchUnknownWords(input);
			if (mixed && mixed !== alt) {
				const mixedQuery = parseQuery(mixed);
				const third = this.runAll(mixed, opts);
				if (third.results.length > 0 && (!third.partial || first.results.length === 0)) {
					return { ...third, layoutQuery: mixed, query: mixedQuery };
				}
			}
		}
		return { ...first, layoutQuery: null, query };
	}

	/** Sets the model for search by meaning (null removes it); every block is then read by it again, see embedPending. */
	setMeaning(model: Embedder | null): void {
		this.model = model;
		this.vecs.clear();
		this.pending.clear();
		for (const n of this.notes.values()) this.queueMeaning(n);
	}

	/** The blocks of a note the model reads: every paragraph, or for a model that reads sections whole, the first block of each section. */
	private queueMeaning(note: NoteRec): void {
		if (!this.model) return;
		if (!this.model.bySection) {
			for (const b of note.blocks) if (b.kind !== "code") this.pending.add(b.id);
			return;
		}
		const seen = new Set<number>();
		for (const b of note.blocks) {
			// A model that reads sections whole reads the note's own block only when other notes say what it is.
			if (b.kind === "meta" && b.about !== undefined && b.about !== note.about) this.pending.add(b.id);
			if ((b.kind !== "text" && b.kind !== "heading") || seen.has(b.section)) continue;
			seen.add(b.section);
			this.pending.add(b.id);
		}
	}

	/** A section as a model that reads sections whole sees it: what the note is about and the headings above, then its text. */
	private sectionText(b: Block): { head: string; body: string } {
		const n = b.note;
		const heads: string[] = [];
		let level = Infinity;
		for (let i = b.section; i >= 0; i--) {
			const s = n.sections[i];
			if (!s?.heading || s.level === 0 || s.level >= level) continue;
			heads.unshift(s.heading);
			level = s.level;
		}
		const body = n.blocks
			.filter((x) => x.section === b.section && x.kind === "text")
			.map((x) => x.text)
			.join("\n")
			.slice(0, SECTION_CHARS);
		return { head: heads.length ? `${n.about} — ${heads.join(" › ")}` : n.about, body };
	}

	/** The text a block is read as by the model. */
	private meaningText(b: Block, model: Embedder): string {
		if (b.about !== undefined) return b.about;
		if (model.bySection) {
			const t = this.sectionText(b);
			return model.partText ? model.partText(t.head, t.body) : `${t.head}\n${t.body}`;
		}
		return model.partText ? model.partText(b.note.about, b.text) : b.text;
	}

	/** Words in a block's section. */
	private sectionLen(b: Block): number {
		let len = 0;
		for (const x of b.note.blocks) if (x.section === b.section && x.kind !== "meta") len += x.len;
		return len;
	}

	get hasMeaning(): boolean {
		return this.model !== null;
	}

	/** How many blocks the model has read, of how many. */
	get meaningProgress(): { done: number; all: number } {
		return { done: this.vecs.size, all: this.vecs.size + this.pending.size };
	}

	/** Reads blocks with the model for up to `ms` milliseconds. Returns true while some are left. A model that runs elsewhere is fed with pendingTexts and putVectors instead. */
	embedPending(ms = Infinity): boolean {
		const model = this.model;
		if (!model?.embed) return false;
		const until = Date.now() + ms;
		let n = 0;
		for (const id of this.pending) {
			this.pending.delete(id);
			const b = this.blocks.get(id);
			const v = !b ? null : b.about !== undefined || model.bySection ? model.embed(this.meaningText(b, model)) : model.embedPart ? model.embedPart(b.note.about, b.text) : model.embed(b.text);
			if (v) this.vecs.set(id, quantize(v));
			if (++n % 16 === 0 && Date.now() >= until) break;
		}
		return this.pending.size > 0;
	}

	/** Up to `n` blocks still to be read by the model, with the text each is read as. */
	pendingTexts(n: number): { id: number; text: string }[] {
		const model = this.model;
		const out: { id: number; text: string }[] = [];
		if (!model) return out;
		for (const id of this.pending) {
			if (out.length >= n) break;
			const b = this.blocks.get(id);
			if (!b) {
				this.pending.delete(id);
				continue;
			}
			const text = this.meaningText(b, model);
			if (!text.trim()) {
				this.pending.delete(id);
				continue;
			}
			out.push({ id, text });
		}
		return out;
	}

	/** Vectors read elsewhere for blocks given by pendingTexts (unit length × 127); blocks changed since then are left as they are. */
	putVectors(items: [number, Int8Array | null][]): void {
		for (const [id, v] of items) {
			if (!this.pending.delete(id) || !this.blocks.has(id)) continue;
			if (v) this.vecs.set(id, v);
		}
	}

	/** The texts search by meaning reads for a query: one for each alternative (OR). */
	meaningQueries(input: string): string[] {
		return parseAlternatives(input)
			.filter((q) => q.terms.length + q.phrases.length > 0)
			.map((q) => [...q.terms, ...q.phrases].join(" "));
	}

	/**
	 * Search by meaning: every part of a note is ranked by how close its meaning is to the query, whatever words it uses.
	 * Conditions (path:, tag:, [property], -word) work as in the search by words. A part that holds every word of the query
	 * stands at least fairly close, so the search by words is not lost. Alternatives (OR) keep the closest of their scores.
	 */
	private runMeaning(input: string, opts: SearchOptions): Omit<SearchResponse, "layoutQuery" | "query"> {
		const model = this.model;
		const alts = parseAlternatives(input).filter((q) => q.terms.length + q.phrases.length > 0);
		if (!model || alts.length === 0) return this.runAll(input, opts);
		const g = opts.granularity;
		const scale = model.scale ?? MEANING_SCALE;
		type Unit = { cos: number; fused: number; blocks: Map<number, number>; lexical?: Entry };
		const units = new Map<string, Unit>();
		const highlight = new Set<string>();
		let read = false;
		let withWords = false;
		for (const q of alts) {
			const text = [...q.terms, ...q.phrases].join(" ");
			const qv = opts.queryVectors?.get(text) ?? (model.embedQuery ? model.embedQuery(text) : model.embed ? model.embed(text) : null);
			if (!qv) continue;
			read = true;
			// The query's words are marked where they stand, except the most common ones ("the", "и"), which would mark everything.
			const common = Math.max(3, this.blocks.size * 0.08);
			for (const t of [...q.terms, ...q.phrases.flatMap((p) => p.split(" "))]) {
				for (const k of this.queryKeys(t)) {
					const df = this.postings.get(k)?.size ?? 0;
					if (df > 0 && df <= common) highlight.add(k);
				}
			}
			const lexical = this.collect(q, opts);
			const byWords = lexical.partial ? lexical.entries.slice(0, PARTIAL_WORDS) : lexical.entries;
			const ww = opts.wordsWeight ?? model.wordsWeight ?? WORDS_WEIGHT;
			const wordsWeight = lexical.partial ? ww.some : ww.all;
			if (wordsWeight > 0 && byWords.length > 0) withWords = true;
			const out = this.excludedUnits(q, g);
			const passes = new Map<NoteRec, boolean>();
			const ok = (n: NoteRec): boolean => {
				let p = passes.get(n);
				if (p === undefined) {
					p = this.notePasses(n, q, opts) && !out.notes.has(n.path);
					passes.set(n, p);
				}
				return p;
			};
			const local = new Map<string, { cos: number; blocks: Map<number, number> }>();
			const put = (u: string, id: number, s: number): void => {
				if (out.units.has(u)) return;
				const m = local.get(u);
				if (!m) local.set(u, { cos: s, blocks: new Map([[id, s]]) });
				else {
					if (s > m.cos) m.cos = s;
					m.blocks.set(id, s);
				}
			};
			for (const [id, vec] of this.vecs) {
				const b = this.blocks.get(id);
				if (!b || !ok(b.note)) continue;
				let s = 0;
				for (let i = 0; i < vec.length; i++) s += (vec[i] ?? 0) * (qv[i] ?? 0);
				s /= 127;
				// In section and block view the title lends to the first part, but weighs less than the part's own text.
				if (b.kind === "meta") {
					if (g !== "note") s *= META_IN_PARTS * shortFactor(words(b.about ?? "").length);
					put(this.filterUnit(b.note, g), id, s);
				} else if (model.bySection) {
					// A section read whole: in block view each of its blocks stands as close as the section.
					s *= shortFactor(this.sectionLen(b));
					if (g === "block") {
						for (const x of b.note.blocks) if (x.section === b.section && x.kind !== "meta" && x.kind !== "code") put(this.unitOf(x, g), x.id, s);
					} else put(this.unitOf(b, g), id, s);
				} else put(this.unitOf(b, g), id, s * shortFactor(b.len));
			}
			if (wordsWeight > 0) for (const e of byWords) if (!local.has(e.u)) local.set(e.u, { cos: 0, blocks: new Map() });
			// Places in the two lists, by meaning and by words; a result takes both into account.
			const byMeaning = [...local.entries()].filter(([u]) => !q.phrases.length || this.hasPhrases(u, g, q.phrases)).sort((a, b) => b[1].cos - a[1].cos);
			const top = byMeaning[0]?.[1].cos ?? 0;
			const wordPlace = new Map(wordsWeight > 0 ? byWords.map((e, i) => [e.u, i] as [string, number]) : []);
			const lexicalOf = new Map(byWords.map((e) => [e.u, e] as [string, Entry]));
			byMeaning.forEach(([u, m], place) => {
				const w = wordPlace.get(u);
				const close = meaningPercent(m.cos, scale) >= MEANING_MIN && m.cos >= top * MEANING_FROM_TOP;
				if (!close && w === undefined) return;
				const fused = (close ? 1 / (RRF_K + place + 1) : 0) + (w === undefined ? 0 : wordsWeight / (RRF_K + w + 1));
				const have = units.get(u);
				if (!have || fused > have.fused) units.set(u, { cos: m.cos, fused, blocks: m.blocks, lexical: lexicalOf.get(u) });
			});
		}
		// Nothing in the query the model knows (a code, a name): the search by words answers.
		if (!read) return this.runAll(input, opts);
		const ranked = [...units.entries()].sort((a, b) => b[1].fused - a[1].fused || b[1].cos - a[1].cos);
		const results: Result[] = [];
		for (const [u, m] of ranked) {
			if (results.length >= opts.limit * 2) break;
			const pct = m.cos > 0 ? meaningPercent(m.cos, scale) : undefined;
			if (m.lexical) {
				const r = m.lexical.build();
				for (const k of highlight) if (!r.keys.includes(k)) r.keys.push(k);
				const res: Result = { ...r, score: m.fused };
				if (pct !== undefined) res.meaning = pct;
				results.push(res);
				continue;
			}
			const note = this.noteOfUnit(u, g);
			if (!note) continue;
			const best = [...m.blocks.entries()]
				.sort((a, b) => b[1] - a[1])
				.slice(0, 2)
				.map(([id]) => this.blocks.get(id))
				.filter((b): b is Block => b !== undefined);
			const r = this.makeResult(note, best, g, m.fused, [], [], highlight, this.unitBlocks(u, g));
			if (pct !== undefined) r.meaning = pct;
			results.push(r);
		}
		const merged = mergeRepeats(results, g).slice(0, opts.limit);
		return { results: merged, total: ranked.length, partial: false, withWords };
	}

	/** Units, and whole notes, that hold a word the query leaves out. */
	private excludedUnits(q: ParsedQuery, g: Granularity): { units: Set<string>; notes: Set<string> } {
		const units = new Set<string>();
		const notes = new Set<string>();
		for (const w of q.excludes) {
			for (const id of new Set(this.queryKeys(w).flatMap((k) => [...(this.postings.get(k)?.keys() ?? [])]))) {
				const b = this.blocks.get(id);
				if (!b) continue;
				if (b.kind === "meta" || g === "note") notes.add(b.note.path);
				else units.add(this.unitOf(b, g));
			}
		}
		return { units, notes };
	}

	private hasPhrases(u: string, g: Granularity, phrases: string[]): boolean {
		const blocks = this.unitBlocks(u, g);
		return phrases.every((ph) => blocks.some((b) => (" " + words(b.text).join(" ") + " ").includes(" " + ph + " ")));
	}

	private unitBlocks(u: string, g: Granularity): Block[] {
		if (g === "note") return this.notes.get(u)?.blocks ?? [];
		if (g === "block") {
			const b = this.blocks.get(Number(u));
			return b ? [b] : [];
		}
		const cut = u.lastIndexOf("\u0000");
		const section = Number(u.slice(cut + 1));
		return (this.notes.get(u.slice(0, cut))?.blocks ?? []).filter((b) => b.section === section && b.kind !== "meta");
	}

	private noteOfUnit(u: string, g: Granularity): NoteRec | undefined {
		if (g === "note") return this.notes.get(u);
		if (g === "block") return this.blocks.get(Number(u))?.note;
		return this.notes.get(u.slice(0, u.lastIndexOf("\u0000")));
	}

	/**
	 * Searches every alternative of the query (OR, brackets) and puts the results together.
	 * A part of a note found by several alternatives is one result: its scores add up, so the more it holds, the higher it stands.
	 * Results with only some of the words count only when no alternative found all of its words.
	 */
	private runAll(input: string, opts: SearchOptions): Omit<SearchResponse, "layoutQuery" | "query"> {
		const alts = parseAlternatives(input);
		if (alts.length === 1 && alts[0]) {
			const one = this.collect(alts[0], opts);
			const built = mergeRepeats(one.entries.slice(0, opts.limit * 2).map((e) => e.build()), opts.granularity).slice(0, opts.limit);
			return { results: built, total: one.entries.length, partial: one.partial };
		}
		let found = alts.map((q) => this.collect(q, opts)).filter((r) => r.entries.length > 0);
		if (found.some((r) => !r.partial)) found = found.filter((r) => !r.partial);
		const byUnit = new Map<string, { score: number; order: number; entries: Entry[] }>();
		let order = 0;
		for (const r of found) {
			for (const e of r.entries) {
				const m = byUnit.get(e.u);
				if (m) {
					m.score += e.score;
					m.entries.push(e);
				} else byUnit.set(e.u, { score: e.score, order: order++, entries: [e] });
			}
		}
		const merged = [...byUnit.values()].sort((a, b) => b.score - a.score || a.order - b.order);
		const results: Result[] = [];
		const seen = new Set<string>();
		for (const m of merged) {
			if (results.length >= opts.limit) break;
			const built = m.entries.map((e) => ({ e, r: e.build() })).sort((a, b) => b.e.score - a.e.score);
			const best = built[0]?.r;
			if (!best) continue;
			// A note found by its tag in one alternative and by its words in another may give the same lines twice.
			const place = `${best.path}\u0000${best.startLine}\u0000${best.endLine}`;
			if (seen.has(place)) continue;
			seen.add(place);
			const keys = new Set(best.keys);
			const why = [...best.why];
			for (const { r } of built.slice(1)) {
				for (const k of r.keys) keys.add(k);
				for (const w of r.why) if (!why.some((x) => x.term === w.term)) why.push(w);
			}
			const missing = best.missing.filter((t) => built.every(({ r }) => r.missing.includes(t)));
			results.push({ ...best, score: m.score, keys: [...keys], why, missing });
		}
		return { results: mergeRepeats(results, opts.granularity), total: byUnit.size, partial: found.length > 0 && found.every((r) => r.partial) };
	}

	/** The common forms a folded word of the query may have in the index: by each language of the vault, as typed and without accents. */
	private queryKeys(word: string): string[] {
		const langs: Lang[] = ["en", ...this.langs.keys()];
		const typed = this.typed.get(word);
		const keys = stemKeys(typed ?? word, langs);
		return typed && typed !== word ? [...new Set([...keys, ...stemKeys(word, langs)])] : keys;
	}

	/** True when the index holds the word in some form. */
	private knows(word: string): boolean {
		const w = words(word);
		return w.length > 0 && w.every((x) => this.queryKeys(x).some((k) => this.postings.has(k)));
	}

	/**
	 * Switches the layout of each plain word the index does not know, when the switched word is known.
	 * Operators (path:, tag:, -word, "phrases", [props]) are left as typed. Null when nothing changes.
	 */
	private switchUnknownWords(input: string): string | null {
		let out = "";
		let at = 0;
		for (const p of queryParts(input)) {
			if (p.kind !== "word" || p.neg) continue;
			const word = input.slice(p.start, p.end);
			if (this.knows(word)) continue;
			const alt = switchLayout(word);
			if (!alt || !this.knows(alt)) continue;
			out += input.slice(at, p.start) + alt;
			at = p.end;
		}
		return at === 0 ? null : out + input.slice(at);
	}

	private variants(term: string, partial: boolean, fuzzy: boolean): Variant[] {
		const out: Variant[] = [];
		const forms = this.queryKeys(term);
		const k = forms[0] ?? term;
		for (const f of forms) if (this.postings.has(f)) out.push({ key: f, kind: "form", weight: 1 });
		if (partial && term.length >= 2) {
			const pref: Variant[] = [];
			for (const [dk, p] of this.postings) {
				if (!forms.includes(dk) && dk.startsWith(term)) pref.push({ key: dk, kind: "prefix", weight: 0.8 * Math.min(1, 3 / p.size + 0.5) });
			}
			pref.sort((a, b) => (this.postings.get(b.key)?.size ?? 0) - (this.postings.get(a.key)?.size ?? 0));
			out.push(...pref.slice(0, 30));
		}
		if (fuzzy && out.length === 0 && term.length >= 4) {
			const max = term.length >= 8 ? 2 : 1;
			for (const dk of this.postings.keys()) {
				if (Math.abs(dk.length - k.length) > max) continue;
				if (editDistance(k, dk, max) <= max) out.push({ key: dk, kind: "typo", weight: 0.6 });
			}
		}
		return out;
	}

	private unitOf(b: Block, g: Granularity): string {
		if (g === "note") return b.note.path;
		if (g === "section") return b.note.path + "\u0000" + b.section;
		return String(b.id);
	}

	private unitCount(g: Granularity): number {
		return g === "note" ? this.notes.size : g === "section" ? this.sectionCount : this.blocks.size;
	}

	private notePasses(n: NoteRec, q: ParsedQuery, opts: SearchOptions): boolean {
		const inFolder = (f: string): boolean => n.foldedPath === f || n.foldedPath.startsWith(f + "/");
		for (const ex of opts.exclude) if (ex && inFolder(ex)) return false;
		if (opts.include.length && !opts.include.some((f) => f && inFolder(f))) return false;
		if (opts.tags.length && !n.tags.some((x) => opts.tags.some((t) => x === t || x.startsWith(t + "/")))) return false;
		for (const p of q.paths) if (!n.foldedPath.includes(p)) return false;
		for (const f of q.files) if (!n.foldedFile.includes(f)) return false;
		for (const t of q.tags) if (!n.tags.some((x) => x === t || x.startsWith(t + "/"))) return false;
		for (const p of q.props) if (!hasProp(n, p)) return false;
		for (const p of q.notPaths) if (n.foldedPath.includes(p)) return false;
		for (const f of q.notFiles) if (n.foldedFile.includes(f)) return false;
		for (const t of q.notTags) if (n.tags.some((x) => x === t || x.startsWith(t + "/"))) return false;
		for (const p of q.notProps) if (hasProp(n, p)) return false;
		for (const l of q.links) if (!n.links.includes(l)) return false;
		for (const l of q.notLinks) if (n.links.includes(l)) return false;
		return true;
	}

	/** Every part of a note that matches one alternative, best first, each made into a result only when it is shown. */
	private collect(q: ParsedQuery, opts: SearchOptions): { entries: Entry[]; partial: boolean } {
		const empty = { entries: [], partial: false };
		if (isEmptyQuery(q)) return empty;
		const g = opts.granularity;
		const w = opts.weights;
		const fieldWeights = FIELDS.map((f) => w[f]);

		const terms = [...q.terms];
		for (const ph of q.phrases) for (const t of ph.split(" ")) if (!terms.includes(t)) terms.push(t);

		// Filters only: every note that passes them and has none of the words left out.
		if (terms.length === 0) {
			const out = new Set(q.excludes.flatMap((x) => this.queryKeys(x)));
			const notes = [...this.notes.values()]
				.filter((n) => this.notePasses(n, q, opts) && !(out.size && n.blocks.some((b) => b.keys.some((k) => out.has(k)))))
				.sort((a, b) => a.title.localeCompare(b.title));
			const entries = notes.map((n) => ({
				u: this.filterUnit(n, g),
				score: 1,
				build: () => this.makeResult(n, n.blocks.filter((b) => b.kind === "meta"), g, 1, [], [], new Set()),
			}));
			return { entries, partial: false };
		}

		const excluded = new Set(q.excludes.flatMap((x) => this.queryKeys(x)));
		const termVariants = terms.map((t, i) => this.variants(t, q.partialLast && i === q.terms.length - 1 && i === terms.length - 1, opts.fuzzy));

		// Units holding each term, with the blocks where it was found.
		// The note's own block (title, tags, properties) is a unit only in note view;
		// in section and block view it lends its matches to every unit of the note.
		type Hit = { blocks: Map<number, Variant[]> };
		const metaView = g !== "note";
		const metaHits: Map<string, Hit>[] = [];
		const perTerm: Map<string, Hit>[] = termVariants.map((vs) => {
			const m = new Map<string, Hit>();
			const meta = new Map<string, Hit>();
			metaHits.push(meta);
			for (const v of vs) {
				const p = this.postings.get(v.key);
				if (!p) continue;
				for (const id of p.keys()) {
					const b = this.blocks.get(id);
					if (!b) continue;
					const target = metaView && b.kind === "meta" ? meta : m;
					const u = metaView && b.kind === "meta" ? b.note.path : this.unitOf(b, g);
					let h = target.get(u);
					if (!h) {
						h = { blocks: new Map() };
						target.set(u, h);
					}
					const list = h.blocks.get(id) ?? [];
					list.push(v);
					h.blocks.set(id, list);
				}
			}
			return m;
		});

		const unitBlocks = (u: string): Block[] => this.unitBlocks(u, g);
		const noteOfUnit = (u: string): NoteRec | undefined => this.noteOfUnit(u, g);
		/** The hit of term i in unit u, counting the note's own block in section and block view. */
		const hitOf = (i: number, u: string): Hit | undefined => {
			const own = perTerm[i]?.get(u);
			if (!metaView) return own;
			const note = noteOfUnit(u);
			const meta = note ? metaHits[i]?.get(note.path) : undefined;
			if (!meta) return own;
			if (!own) return meta;
			return { blocks: new Map([...own.blocks, ...meta.blocks]) };
		};
		const hasTerm = (i: number, u: string): boolean => hitOf(i, u) !== undefined;

		const passes = (u: string): boolean => {
			const blocks = unitBlocks(u);
			const note = noteOfUnit(u);
			if (!note || blocks.length === 0 || !this.notePasses(note, q, opts)) return false;
			if (excluded.size && blocks.some((b) => b.keys.some((k) => excluded.has(k)))) return false;
			for (const ph of q.phrases) {
				if (!blocks.some((b) => (" " + words(b.text).join(" ") + " ").includes(" " + ph + " "))) return false;
			}
			return true;
		};

		// Units that may hold the words: their own blocks, plus, in section and block view,
		// the first unit of every note whose title, tags or properties hold them.
		const pool = new Set<string>();
		for (const m of perTerm) for (const u of m.keys()) pool.add(u);
		if (metaView) {
			for (const meta of metaHits) {
				for (const path of meta.keys()) {
					const first = this.notes.get(path)?.blocks.find((b) => b.kind !== "meta");
					if (first) pool.add(this.unitOf(first, g));
				}
			}
		}

		let candidates: string[] = [];
		let partial = false;
		for (const u of pool) if (terms.every((_, i) => hasTerm(i, u)) && passes(u)) candidates.push(u);
		if (candidates.length === 0 && terms.length > 1 && q.phrases.length === 0) {
			candidates = [...pool].filter((u) => terms.some((_, i) => hasTerm(i, u)) && passes(u));
			partial = candidates.length > 0;
		}
		if (candidates.length === 0) return empty;

		const n = Math.max(1, this.unitCount(g));
		const avgLen = Math.max(1, this.totalLen / n);
		const idf = perTerm.map((m, i) => {
			const df = Math.min(n, m.size + (metaHits[i]?.size ?? 0));
			return Math.log(1 + (n - df + 0.5) / (df + 0.5));
		});

		const scored = candidates.map((u) => {
			const blocks = unitBlocks(u);
			const len = blocks.reduce((s, b) => s + b.len, 0);
			let score = 0;
			let present = 0;
			perTerm.forEach((_, i) => {
				const h = hitOf(i, u);
				if (!h) return;
				present++;
				let tf = 0;
				let named = false;
				for (const [id, vs] of h.blocks) {
					for (const v of vs) {
						const arr = this.postings.get(v.key)?.get(id);
						if (!arr) continue;
						let x = 0;
						for (let f = 0; f < arr.length; f++) x += (arr[f] ?? 0) * (fieldWeights[f] ?? 0);
						tf += x * v.weight;
						if (((arr[F.title] ?? 0) > 0 && (fieldWeights[F.title] ?? 0) > 0) || ((arr[F.alias] ?? 0) > 0 && (fieldWeights[F.alias] ?? 0) > 0)) named = true;
					}
				}
				score += (idf[i] ?? 0) * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * len) / avgLen)));
				// A word in the title or alias is outside tf saturation: the note is named after it.
				if (named) score += (idf[i] ?? 0) * TITLE_BONUS;
			});
			// All words in one block weigh more than words scattered over a long note.
			if (terms.length > 1 && g !== "block") {
				const together = blocks.some((b) => perTerm.every((_, i) => hitOf(i, u)?.blocks.has(b.id)));
				if (together) score *= 1.15;
			}
			if (partial) score *= present / terms.length;
			return { u, score, blocks };
		});
		scored.sort((a, b) => b.score - a.score);

		const build = (u: string, score: number, blocks: Block[]): Result => {
			const note = blocks[0]?.note;
			const matchedKeys = new Set<string>();
			const why: Why[] = [];
			const missing: string[] = [];
			const hitBlocks = new Map<number, number>();
			perTerm.forEach((_, i) => {
				const term = terms[i];
				const h = hitOf(i, u);
				if (!h) {
					missing.push(term);
					return;
				}
				const fields = new Set<Field>();
				const found = new Set<string>();
				let kind: MatchKind = "typo";
				const rank: Record<MatchKind, number> = { exact: 0, form: 1, prefix: 2, typo: 3 };
				for (const [id, vs] of h.blocks) {
					hitBlocks.set(id, (hitBlocks.get(id) ?? 0) + 1);
					const b = this.blocks.get(id);
					for (const v of vs) {
						matchedKeys.add(v.key);
						const arr = this.postings.get(v.key)?.get(id) ?? [];
						arr.forEach((c, f) => {
							if (c > 0) fields.add(FIELDS[f]);
						});
						if (b && found.size < 3) {
							for (const t of tokenize(b.text)) {
								if (!tokenHits(t, b.lang, new Set([v.key]))) continue;
								const shown = b.text.slice(t.start, t.end);
								const k: MatchKind = v.kind === "form" ? (t.word === term ? "exact" : "form") : v.kind;
								if (rank[k] < rank[kind]) kind = k;
								if (found.size < 3) found.add(shown);
							}
						}
						if (v.kind !== "form" && rank[v.kind] < rank[kind]) kind = v.kind;
						if (v.kind === "form" && found.size === 0 && rank.form < rank[kind]) kind = "form";
					}
				}
				why.push({ term, kind, found: [...found], fields: FIELDS.filter((f) => fields.has(f)) });
			});
			const best = [...blocks].filter((b) => hitBlocks.has(b.id) || (b.kind !== "meta" && blocks.length === 1)).sort((a, b) => (hitBlocks.get(b.id) ?? 0) - (hitBlocks.get(a.id) ?? 0) || a.startLine - b.startLine);
			return this.makeResult(note, best, g, score, why, missing, matchedKeys, blocks);
		};
		return { entries: scored.map(({ u, score, blocks }) => ({ u, score, build: () => build(u, score, blocks) })), partial };
	}

	/** The unit a note found by its conditions alone stands for: the same one its first part has when found by words. */
	private filterUnit(n: NoteRec, g: Granularity): string {
		if (g === "note") return n.path;
		const first = n.blocks.find((b) => b.kind !== "meta");
		return first ? this.unitOf(first, g) : n.path;
	}

	private makeResult(note: NoteRec, best: Block[], g: Granularity, score: number, why: Why[], missing: string[], matchedKeys: Set<string>, unit?: Block[]): Result {
		const blocks = unit ?? note.blocks;
		const first = best[0] ?? blocks[0];
		let sectionIndex = g === "note" ? 0 : (first?.section ?? 0);
		// The note's own block (title, tags, properties) sits in the text before the first heading.
		// Where a note opens with a heading, that text is empty, and the first section stands for the note.
		const opening = note.sections[0];
		if (g !== "note" && first?.kind === "meta" && opening && opening.endLine < opening.startLine) {
			sectionIndex = note.blocks.find((b) => b.kind !== "meta")?.section ?? 0;
		}
		const section = note.sections[sectionIndex];
		let startLine: number;
		let endLine: number;
		if (g === "note") {
			startLine = 0;
			endLine = note.lineCount - 1;
		} else if (g === "section") {
			startLine = section?.startLine ?? 0;
			endLine = section?.endLine ?? note.lineCount - 1;
		} else {
			startLine = first?.startLine ?? 0;
			endLine = first?.endLine ?? startLine;
		}
		const snippets: Snippet[] = [];
		for (const b of best) {
			if (snippets.length >= 2) break;
			if (b.kind === "meta" && best.length > 1) continue;
			const s = this.snippet(b, matchedKeys);
			if (s) snippets.push(s);
		}
		const text = blocks.map((b) => b.text).join("\n");
		return {
			path: note.path,
			title: note.title,
			heading: g === "note" ? "" : sectionIndex === 0 ? "" : (section?.heading ?? ""),
			headingLevel: g === "note" ? 0 : (section?.level ?? 0),
			startLine,
			endLine,
			score,
			snippets,
			why,
			missing,
			tokens: estimateTokens(text),
			keys: [...matchedKeys],
		};
	}

	private snippet(b: Block, matchedKeys: Set<string>): Snippet | null {
		const toks = tokenize(b.text);
		const hits = toks.filter((t) => tokenHits(t, b.lang, matchedKeys));
		const firstHit = hits[0];
		const text = b.text;
		let from = 0;
		let to = Math.min(text.length, SNIPPET_CONTEXT * 2);
		if (firstHit) {
			from = Math.max(0, firstHit.start - SNIPPET_CONTEXT);
			to = Math.min(text.length, firstHit.end + SNIPPET_CONTEXT * 2);
		}
		const parts: SnippetPart[] = [];
		let pos = from;
		const clean = (s: string): string => s.replace(/\s+/g, " ");
		if (from > 0) parts.push({ text: "…", hit: false });
		for (const h of hits) {
			if (h.start < from || h.end > to) continue;
			if (h.start > pos) parts.push({ text: clean(text.slice(pos, h.start)), hit: false });
			parts.push({ text: text.slice(h.start, h.end), hit: true });
			pos = h.end;
		}
		if (pos < to) parts.push({ text: clean(text.slice(pos, to)), hit: false });
		if (to < text.length) parts.push({ text: "…", hit: false });
		if (parts.every((p) => !p.text.trim())) return null;
		const at = firstHit?.start ?? 0;
		const before = text.slice(0, at);
		const lineOffset = (before.match(/\n/g) ?? []).length;
		const ch = at - (before.lastIndexOf("\n") + 1);
		return { line: b.startLine + lineOffset, ch, parts };
	}
}
