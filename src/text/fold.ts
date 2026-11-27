/**
 * Folding for comparison: lower case, "ё" as "е", accents removed from Latin letters.
 * Cyrillic letters keep their marks ("й" stays "й"), so Russian words are not merged by mistake.
 */
export function fold(s: string): string {
	return s
		.toLowerCase()
		.normalize("NFD")
		.replace(/([a-z])[̀-ͯ]+/g, "$1")
		.normalize("NFC")
		.replace(/ё/g, "е");
}

export interface Token {
	/** Folded word. */
	word: string;
	/** Position in the original text. */
	start: number;
	end: number;
}

const WORD = /[\p{L}\p{N}]+/gu;

/** Words of a text with their places in it. Hyphens, apostrophes and punctuation split words. */
export function tokenize(text: string): Token[] {
	const out: Token[] = [];
	for (const m of text.matchAll(WORD)) {
		const start = m.index ?? 0;
		out.push({ word: fold(m[0]), start, end: start + m[0].length });
	}
	return out;
}

/** Only the folded words, for indexing. */
export function words(text: string): string[] {
	return tokenize(text).map((t) => t.word);
}

/** Rough token count for language models. */
export function estimateTokens(text: string): number {
	// Rough rule for language model tokenizers: about 4 characters per token in English,
	// fewer for Cyrillic and other scripts.
	let ascii = 0;
	for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 128) ascii++;
	return Math.ceil(ascii / 4 + (text.length - ascii) / 3);
}
