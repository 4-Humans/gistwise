import { stemmer } from "stemmer";
import { stemRu } from "./stem-ru";

const CYRILLIC = /^[Ѐ-ӿ]+$/;
const LATIN = /^[a-z]+$/;

/**
 * The common form of a folded word: Russian and English words are stemmed,
 * numbers and other scripts stay as they are. Very short words are not stemmed.
 */
export function stem(word: string): string {
	if (word.length < 3) return word;
	if (CYRILLIC.test(word)) return stemRu(word);
	if (LATIN.test(word)) return stemmer(word);
	return word;
}
