import Czech from "./snowball/czech-stemmer.js";
import Danish from "./snowball/danish-stemmer.js";
import Dutch from "./snowball/dutch-stemmer.js";
import English from "./snowball/english-stemmer.js";
import Finnish from "./snowball/finnish-stemmer.js";
import French from "./snowball/french-stemmer.js";
import German from "./snowball/german-stemmer.js";
import Italian from "./snowball/italian-stemmer.js";
import Norwegian from "./snowball/norwegian-stemmer.js";
import Polish from "./snowball/polish-stemmer.js";
import Portuguese from "./snowball/portuguese-stemmer.js";
import Russian from "./snowball/russian-stemmer.js";
import Spanish from "./snowball/spanish-stemmer.js";
import Swedish from "./snowball/swedish-stemmer.js";
import Turkish from "./snowball/turkish-stemmer.js";
import { fold } from "./fold";
import { Lang, LATIN_LANGS } from "./lang";

export type { Lang } from "./lang";

interface Stemmer {
	stemWord(word: string): string;
}

/** Snowball's stemmers (snowballstem.org), one per language, made when first needed. */
const MAKERS: Record<Lang, new () => Stemmer> = {
	en: English,
	de: German,
	es: Spanish,
	fr: French,
	it: Italian,
	pt: Portuguese,
	nl: Dutch,
	sv: Swedish,
	no: Norwegian,
	da: Danish,
	fi: Finnish,
	pl: Polish,
	cs: Czech,
	tr: Turkish,
	ru: Russian,
};
const made = new Map<Lang, Stemmer>();
function stemmer(lang: Lang): Stemmer {
	let s = made.get(lang);
	if (!s) {
		s = new MAKERS[lang]();
		made.set(lang, s);
	}
	return s;
}

const CYRILLIC = /^[Ѐ-ӿ]+$/;
const LATIN = /^\p{Script=Latin}+$/u;
const HANGUL = /^[\p{Script=Hangul}]+$/u;

/**
 * Korean particles and endings that stick to a word ("보관소에서" is "in the vault"), longest first.
 * They are cut while at least two syllables stay, again and again, so "고양이가" and "고양이" meet.
 */
const KO_ENDINGS = [
	"에서는", "에게서", "으로는", "으로서", "으로써", "이라고", "이라는", "까지는", "부터는",
	"에서", "에게", "한테", "으로", "로서", "로써", "까지", "부터", "보다", "처럼", "마다", "이나", "이랑", "하고", "에는", "로는", "와는", "과는", "라고", "라는", "입니다", "이다",
	"은", "는", "이", "가", "을", "를", "에", "의", "와", "과", "로", "도", "만", "께", "나", "랑", "요",
].sort((a, b) => b.length - a.length);

function stemKorean(word: string): string {
	let w = word;
	for (let changed = true; changed; ) {
		changed = false;
		for (const e of KO_ENDINGS) {
			if (w.length - e.length >= 2 && w.endsWith(e)) {
				w = w.slice(0, -e.length);
				changed = true;
				break;
			}
		}
	}
	return w;
}

/**
 * The common form of a word, folded (lower case, "ё" as "е", no accents on Latin letters), so its forms meet:
 * "Häuser" and "Haus", "ошейниками" and "ошейник", "kitapları" and "kitap".
 * `lower` is the word in lower case as written, accents kept: the rules of most languages need them.
 * Cyrillic words follow Russian rules, Latin words those of `lang` (English when it is not known),
 * Korean words lose their particles; numbers, very short words and other scripts stay as they are.
 */
export function stemKey(lower: string, lang: Lang | null): string {
	if (HANGUL.test(lower)) return stemKorean(lower);
	if (lower.length < 3) return fold(lower);
	if (CYRILLIC.test(lower)) return fold(stemmer("ru").stemWord(lower.replace(/ё/g, "е")));
	if (LATIN.test(lower)) return fold(stemmer(lang && lang !== "ru" ? lang : "en").stemWord(lower));
	return fold(lower);
}

/**
 * Every common form a word of the query may have in the vault: by the rules of each language its notes are in.
 * Without accents too, so "gozler" finds "gözler".
 */
export function stemKeys(word: string, langs: Iterable<Lang>): string[] {
	const out = new Set<string>();
	const plain = fold(word);
	if (CYRILLIC.test(word) || !LATIN.test(word)) {
		out.add(stemKey(word, "ru"));
		out.add(stemKey(plain, "ru"));
		return [...out];
	}
	let any = false;
	for (const l of langs) {
		if (l === "ru") continue;
		any = true;
		out.add(stemKey(word, l));
		out.add(stemKey(plain, l));
	}
	if (!any) {
		out.add(stemKey(word, "en"));
		out.add(stemKey(plain, "en"));
	}
	return [...out];
}

/** The common form of a folded word by English or Russian rules (what search did before it knew languages). */
export function stem(word: string): string {
	return stemKey(word, "en");
}

export { LATIN_LANGS };
