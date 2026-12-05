/**
 * The language of a piece of text, told by its most common short words ("the", "der", "le", "el"…).
 * It decides which language's rules bring a word's forms together. Cyrillic text is Russian;
 * Chinese, Japanese and Korean need no language here (see fold.ts and stem.ts).
 */

export type Lang = "en" | "de" | "es" | "fr" | "it" | "pt" | "nl" | "sv" | "no" | "da" | "fi" | "pl" | "cs" | "tr" | "ru";

/** Languages written in Latin letters, in the order a tie is settled. */
export const LATIN_LANGS: readonly Lang[] = ["en", "de", "es", "fr", "it", "pt", "nl", "sv", "no", "da", "fi", "pl", "cs", "tr"];

// The most frequent words of each language, folded (lower case, accents removed) as the text is.
const COMMON: Record<Exclude<Lang, "ru">, string> = {
	en: "the and of to is in that it for with was on are this be have you not but they from by at or which we",
	de: "der die das und ist nicht ich sie mit sich auf fur den dem des ein eine auch zu von wir es im aber wenn",
	es: "el la los las que y en es por con para una un del se no lo como mas pero su al este esta",
	fr: "le la les et des est une un du que qui dans pour pas sur avec ce il elle au sont mais nous vous aux",
	it: "il di che e la per una sono non con del della gli le si un nel alla anche come piu ma questo",
	pt: "o a os as de que e do da em um uma para com nao se no na por mais dos como mas ao ele",
	nl: "de het een en van is dat niet op te zijn met voor die ik je ook aan maar naar wordt bij",
	sv: "och att det som en ar pa for med av den inte jag till har om var ett de kan",
	no: "og det er som en pa for med av ikke jeg til har om var et de kan ble",
	da: "og det er at en pa for med af ikke jeg til har om var et de kan blev",
	fi: "ja on ei se etta oli mutta kun ovat tama myos han joka niin mita ole",
	pl: "i w nie sie na ze to z do jest jak co ale o po tak juz od jego czy",
	cs: "a je se na ze v to s z do jako ale neni byl jsou by tak pro",
	tr: "ve bir bu da de icin ile cok gibi ne ama olarak daha var en o",
};

const BY_WORD = new Map<string, Lang[]>();
for (const [lang, list] of Object.entries(COMMON) as [Lang, string][]) {
	for (const w of list.split(" ")) {
		const langs = BY_WORD.get(w);
		if (langs) langs.push(lang);
		else BY_WORD.set(w, [lang]);
	}
}

const CYRILLIC = /[Ѐ-ӿ]/;
const LATIN = /\p{Script=Latin}/u;

/**
 * The language of these folded words, or null when the text says too little.
 * Mostly Cyrillic words: Russian. Latin words: the language whose common words come up most,
 * at least twice and more often than in any other language.
 */
export function detectLang(words: readonly string[]): Lang | null {
	let cyr = 0;
	let lat = 0;
	const score = new Map<Lang, number>();
	for (const w of words) {
		if (CYRILLIC.test(w)) {
			cyr++;
			continue;
		}
		if (!LATIN.test(w)) continue;
		lat++;
		const langs = BY_WORD.get(w);
		if (!langs) continue;
		// A word shared by several languages counts less for each.
		const share = 1 / langs.length;
		for (const l of langs) score.set(l, (score.get(l) ?? 0) + share);
	}
	if (cyr > 0 && cyr >= lat) return "ru";
	let best: Lang | null = null;
	let top = 0;
	let second = 0;
	for (const l of LATIN_LANGS) {
		const s = score.get(l) ?? 0;
		if (s > top) {
			second = top;
			top = s;
			best = l;
		} else if (s > second) second = s;
	}
	return best && top >= 2 && top > second ? best : null;
}
