import { DEFAULT_WEIGHTS, FIELDS, Granularity, SearchOptions, Weights } from "./engine/engine";
import { fold } from "./text/fold";

/** Where a profile looks: everywhere, only in its folders, or everywhere but its folders. */
export type Scope = "all" | "only" | "except";
/** What counts most: a ready choice of weights, or the person's own. */
export type Emphasis = "balanced" | "titles" | "text" | "custom";

/** A saved way of searching, under a name: "Projects" looks only in the projects folder, and so on. */
export interface Profile {
	id: string;
	name: string;
	scope: Scope;
	folders: string[];
	/** Notes with at least one of these tags; empty means any note. */
	tags: string[];
	granularity: Granularity;
	fuzzy: boolean;
	emphasis: Emphasis;
	/** Used when the emphasis is "custom". */
	weights: Weights;
	limit: number;
}

/** The settings every search starts from; the profile "All" is exactly these. */
export interface BaseSearch {
	granularity: Granularity;
	limit: number;
	fuzzy: boolean;
	layout: boolean;
	exclude: string[];
	weights: Weights;
}

/** The id of the profile that is always there and searches the whole vault. */
export const ALL = "all";

export const EMPHASIS: Record<Exclude<Emphasis, "custom">, Weights> = {
	balanced: { ...DEFAULT_WEIGHTS },
	titles: { title: 8, alias: 6, heading: 5, tag: 3, prop: 2, path: 1, body: 0.5 },
	text: { title: 2, alias: 2, heading: 1.5, tag: 1, prop: 1, path: 0.5, body: 2 },
};

const SCOPES: Scope[] = ["all", "only", "except"];
const EMPHASES: Emphasis[] = ["balanced", "titles", "text", "custom"];
const VIEWS: Granularity[] = ["note", "section", "block"];

export function allProfile(base: BaseSearch, name: string): Profile {
	return {
		id: ALL,
		name,
		scope: "all",
		folders: [],
		tags: [],
		granularity: base.granularity,
		fuzzy: base.fuzzy,
		emphasis: "custom",
		weights: { ...base.weights },
		limit: base.limit,
	};
}

export function profileWeights(p: Profile): Weights {
	return p.emphasis === "custom" ? { ...DEFAULT_WEIGHTS, ...p.weights } : { ...EMPHASIS[p.emphasis] };
}

const folderKey = (x: string): string => fold(x.trim().replace(/^\/+|\/+$/g, ""));
const tagKey = (x: string): string => fold(x.trim().replace(/^#/, ""));

/** What the engine needs for a search in this profile. Folders left out in the settings stay out in every profile. */
export function searchOptions(p: Profile, base: BaseSearch): SearchOptions {
	const exclude = [...base.exclude, ...(p.scope === "except" ? p.folders : [])].map(folderKey).filter(Boolean);
	return {
		granularity: p.granularity,
		limit: p.limit,
		fuzzy: p.fuzzy,
		layout: base.layout,
		weights: profileWeights(p),
		exclude,
		include: p.scope === "only" ? p.folders.map(folderKey).filter(Boolean) : [],
		tags: p.tags.map(tagKey).filter(Boolean),
		meaning: false,
	};
}

/** Folders typed one per line. */
export function parseFolders(v: string): string[] {
	return v
		.split("\n")
		.map((x) => x.trim().replace(/^\/+|\/+$/g, ""))
		.filter(Boolean);
}

/** Tags typed with or without #, separated by spaces or commas. */
export function parseTags(v: string): string[] {
	return [...new Set(v.split(/[\s,]+/).map((x) => x.trim().replace(/^#/, "")).filter(Boolean))];
}

export function newProfileId(): string {
	return "p" + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
}

/** "New profile", then "New profile 2", and so on, so two profiles never share a name. */
export function uniqueName(list: readonly Profile[], base: string, allName: string): string {
	const taken = new Set([fold(allName), ...list.map((p) => fold(p.name))]);
	if (!taken.has(fold(base))) return base;
	for (let i = 2; ; i++) if (!taken.has(fold(`${base} ${i}`))) return `${base} ${i}`;
}

/** A new profile starts as a copy of the given one (by default, of "All"). */
export function makeProfile(list: readonly Profile[], from: Profile, name: string, allName: string): Profile {
	return { ...from, folders: [...from.folders], tags: [...from.tags], weights: { ...from.weights }, id: newProfileId(), name: uniqueName(list, name, allName) };
}

/** Finds a profile by id, or by name in any case. */
export function findProfile(list: readonly Profile[], idOrName: string): Profile | undefined {
	const k = fold(idOrName.trim());
	return list.find((p) => p.id === idOrName) ?? list.find((p) => fold(p.name) === k);
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** Profiles as saved in the plugin's settings; anything broken is set to a sensible value, not dropped. */
export function readProfiles(raw: unknown, base: BaseSearch): Profile[] {
	if (!Array.isArray(raw)) return [];
	const out: Profile[] = [];
	const ids = new Set<string>([ALL]);
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const r = item as Record<string, unknown>;
		const name = typeof r.name === "string" ? r.name.trim() : "";
		if (!name) continue;
		let id = typeof r.id === "string" && r.id ? r.id : newProfileId();
		while (ids.has(id)) id = newProfileId();
		ids.add(id);
		const w = r.weights && typeof r.weights === "object" ? (r.weights as Record<string, unknown>) : {};
		const weights = { ...DEFAULT_WEIGHTS };
		for (const f of FIELDS) if (typeof w[f] === "number" && Number.isFinite(w[f])) weights[f] = w[f];
		out.push({
			id,
			name,
			scope: SCOPES.includes(r.scope as Scope) ? (r.scope as Scope) : "all",
			folders: strings(r.folders),
			tags: strings(r.tags).map((x) => x.replace(/^#/, "")),
			granularity: VIEWS.includes(r.granularity as Granularity) ? (r.granularity as Granularity) : base.granularity,
			fuzzy: typeof r.fuzzy === "boolean" ? r.fuzzy : base.fuzzy,
			emphasis: EMPHASES.includes(r.emphasis as Emphasis) ? (r.emphasis as Emphasis) : "balanced",
			weights,
			limit: typeof r.limit === "number" && r.limit > 0 ? Math.min(500, Math.round(r.limit)) : base.limit,
		});
	}
	return out;
}
