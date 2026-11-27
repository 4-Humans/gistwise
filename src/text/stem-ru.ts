/**
 * Russian stemmer: the Snowball algorithm (snowballstem.org/algorithms/russian).
 * Takes a folded word (lower case, "ё" already "е") and returns its stem,
 * so "ошейник", "ошейника" and "ошейниками" all become "ошейник".
 */

const VOWELS = "аеиоуыэюя";
const isVowel = (c: string | undefined): boolean => c !== undefined && VOWELS.includes(c);

const byLength = (a: string[]): string[] => [...a].sort((x, y) => y.length - x.length);

const PERFECTIVE_1 = ["в", "вши", "вшись"];
const PERFECTIVE_2 = ["ив", "ивши", "ившись", "ыв", "ывши", "ывшись"];
const REFLEXIVE = ["ся", "сь"];
const ADJECTIVE = ["ее", "ие", "ые", "ое", "ими", "ыми", "ей", "ий", "ый", "ой", "ем", "им", "ым", "ом", "его", "ого", "ему", "ому", "их", "ых", "ую", "юю", "ая", "яя", "ою", "ею"];
const PARTICIPLE_1 = ["ем", "нн", "вш", "ющ", "щ"];
const PARTICIPLE_2 = ["ивш", "ывш", "ующ"];
const VERB_1 = ["ла", "на", "ете", "йте", "ли", "й", "л", "ем", "н", "ло", "но", "ет", "ют", "ны", "ть", "ешь", "нно"];
const VERB_2 = ["ила", "ыла", "ена", "ейте", "уйте", "ите", "или", "ыли", "ей", "уй", "ил", "ыл", "им", "ым", "ен", "ило", "ыло", "ено", "ят", "ует", "уют", "ит", "ыт", "ены", "ить", "ыть", "ишь", "ую", "ю"];
const NOUN = ["а", "ев", "ов", "ие", "ье", "е", "иями", "ями", "ами", "еи", "ии", "и", "ией", "ей", "ой", "ий", "й", "иям", "ям", "ием", "ем", "ам", "ом", "о", "у", "ах", "иях", "ях", "ы", "ь", "ию", "ью", "ю", "ия", "ья", "я"];
const SUPERLATIVE = ["ейше", "ейш"];
const DERIVATIONAL = ["ость", "ост"];

interface Group {
	endings: string[];
	/** Group 1 endings count only after "а" or "я", which stays. */
	afterAYa: Set<string>;
}

function group(first: string[], second: string[] = []): Group {
	return { endings: byLength([...first, ...second]), afterAYa: new Set(first) };
}

const G_PERFECTIVE = group(PERFECTIVE_1, PERFECTIVE_2);
const G_REFLEXIVE = group([], REFLEXIVE);
const G_ADJECTIVE = group([], ADJECTIVE);
const G_PARTICIPLE = group(PARTICIPLE_1, PARTICIPLE_2);
const G_VERB = group(VERB_1, VERB_2);
const G_NOUN = group([], NOUN);
const G_SUPERLATIVE = group([], SUPERLATIVE);

/** Removes the longest ending of the group from rv; null when none fits. */
function cut(rv: string, g: Group): string | null {
	for (const e of g.endings) {
		if (!rv.endsWith(e)) continue;
		if (g.afterAYa.has(e)) {
			const before = rv[rv.length - e.length - 1];
			if (before !== "а" && before !== "я") return null;
		}
		return rv.slice(0, rv.length - e.length);
	}
	return null;
}

/** Start of the region after the first non-vowel that follows a vowel, searching from `from`. */
function region(w: string, from: number): number {
	for (let i = Math.max(from, 1); i < w.length; i++) {
		if (!isVowel(w[i]) && isVowel(w[i - 1])) return i + 1;
	}
	return w.length;
}

export function stemRu(word: string): string {
	const w = word.replace(/ё/g, "е");
	let rvStart = -1;
	for (let i = 0; i < w.length; i++) {
		if (isVowel(w[i])) {
			rvStart = i + 1;
			break;
		}
	}
	if (rvStart < 0) return w;
	const r1 = region(w, 0);
	const r2 = region(w, r1 + 1);
	const pre = w.slice(0, rvStart);
	let rv = w.slice(rvStart);

	// Step 1.
	const perfective = cut(rv, G_PERFECTIVE);
	if (perfective !== null) {
		rv = perfective;
	} else {
		const reflexive = cut(rv, G_REFLEXIVE);
		if (reflexive !== null) rv = reflexive;
		const adjective = cut(rv, G_ADJECTIVE);
		if (adjective !== null) {
			rv = adjective;
			const participle = cut(rv, G_PARTICIPLE);
			if (participle !== null) rv = participle;
		} else {
			const verb = cut(rv, G_VERB);
			if (verb !== null) {
				rv = verb;
			} else {
				const noun = cut(rv, G_NOUN);
				if (noun !== null) rv = noun;
			}
		}
	}

	// Step 2.
	if (rv.endsWith("и")) rv = rv.slice(0, -1);

	// Step 3: derivational ending, only inside R2.
	for (const e of DERIVATIONAL) {
		if (rv.endsWith(e) && pre.length + rv.length - e.length >= r2) {
			rv = rv.slice(0, -e.length);
			break;
		}
	}

	// Step 4.
	if (rv.endsWith("нн")) {
		rv = rv.slice(0, -1);
	} else {
		const superlative = cut(rv, G_SUPERLATIVE);
		if (superlative !== null) {
			rv = superlative;
			if (rv.endsWith("нн")) rv = rv.slice(0, -1);
		} else if (rv.endsWith("ь")) {
			rv = rv.slice(0, -1);
		}
	}
	return pre + rv;
}
