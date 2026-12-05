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
	/** The word in lower case as written, accents kept (for the rules of its language). */
	lower: string;
	/** Position in the original text. */
	start: number;
	end: number;
}

const WORD = /[\p{L}\p{N}]+/gu;
/** Chinese characters and Japanese kana: written without spaces, so a run of them is split into words. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** One Chinese or Japanese sign, or a run of other letters, for when there is no word splitter. */
const CJK_PARTS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

interface Segment {
	segment: string;
	index: number;
	isWordLike?: boolean;
}
type Segmenter = { segment(text: string): Iterable<Segment> };
type SegmenterMaker = new (locale: string, options: { granularity: "word" }) => Segmenter;
const segmenters = new Map<string, Segmenter | null>();

/** The browser's own word splitter for Chinese or Japanese (Intl.Segmenter), or null where there is none. */
function segmenter(locale: string): Segmenter | null {
	let s = segmenters.get(locale);
	if (s === undefined) {
		const Maker = (Intl as unknown as { Segmenter?: SegmenterMaker }).Segmenter;
		try {
			s = Maker ? new Maker(locale, { granularity: "word" }) : null;
		} catch {
			s = null;
		}
		segmenters.set(locale, s);
	}
	return s;
}

/**
 * Words of a text with their places in it. Hyphens, apostrophes and punctuation split words.
 * Chinese and Japanese, written without spaces, are split into words by the system's dictionary.
 */
export function tokenize(text: string): Token[] {
	const out: Token[] = [];
	for (const m of text.matchAll(WORD)) {
		const start = m.index ?? 0;
		const raw = m[0];
		const seg = CJK.test(raw) ? segmenter(KANA.test(raw) ? "ja" : "zh") : null;
		if (seg) {
			for (const s of seg.segment(raw)) {
				if (s.isWordLike === false) continue;
				const lower = s.segment.toLowerCase();
				out.push({ word: fold(lower), lower, start: start + s.index, end: start + s.index + s.segment.length });
			}
			continue;
		}
		if (CJK.test(raw)) {
			// No word splitter here (an old system): each Chinese or Japanese sign is a word of its own,
			// so a word inside a sentence is still found by its signs.
			for (const p of raw.matchAll(CJK_PARTS)) {
				const lower = p[0].toLowerCase();
				const at = start + (p.index ?? 0);
				out.push({ word: fold(lower), lower, start: at, end: at + p[0].length });
			}
			continue;
		}
		const lower = raw.toLowerCase();
		out.push({ word: fold(lower), lower, start, end: start + raw.length });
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
