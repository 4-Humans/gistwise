/**
 * The word-piece tokenizer of the model (BERT, lower case, accents removed), written out so that nothing else is needed.
 * It gives the same pieces as the model's own tokenizer.json.
 */

const CJK: [number, number][] = [
	[0x4e00, 0x9fff],
	[0x3400, 0x4dbf],
	[0x20000, 0x2a6df],
	[0x2a700, 0x2b73f],
	[0x2b740, 0x2b81f],
	[0x2b820, 0x2ceaf],
	[0xf900, 0xfaff],
	[0x2f800, 0x2fa1f],
];
const PUNCT = /[\p{P}\p{S}]/u;
const CONTROL = /\p{Cc}/u;
const SPACE = /\s/;
const MARK = /\p{Mn}/gu;
const MAX_CHARS = 100;

function isCjk(cp: number): boolean {
	return CJK.some(([a, b]) => cp >= a && cp <= b);
}

function isPunct(ch: string): boolean {
	const c = ch.charCodeAt(0);
	return PUNCT.test(ch) || (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126);
}

export class WordPiece {
	private ids = new Map<string, number>();
	private cache = new Map<string, number[]>();
	/** Pieces that carry no meaning: [UNK], [CLS] and the like. */
	private special = new Set<number>();

	constructor(vocab: string[]) {
		vocab.forEach((p, i) => {
			this.ids.set(p, i);
			if (/^\[[A-Z]+\]$/.test(p)) this.special.add(i);
		});
	}

	/** Ids of the word pieces of a text, without the special ones. */
	encode(text: string): number[] {
		let t = "";
		for (const ch of text) {
			const cp = ch.codePointAt(0) ?? 0;
			if (cp === 0 || cp === 0xfffd || (CONTROL.test(ch) && ch !== "\t" && ch !== "\n" && ch !== "\r")) continue;
			t += SPACE.test(ch) ? " " : isCjk(cp) ? ` ${ch} ` : ch;
		}
		t = t.toLowerCase().normalize("NFD").replace(MARK, "");
		const out: number[] = [];
		const add = (word: string): void => {
			for (const id of this.word(word)) if (!this.special.has(id)) out.push(id);
		};
		for (const w of t.split(" ")) {
			if (!w) continue;
			let buf = "";
			for (const ch of w) {
				if (isPunct(ch)) {
					if (buf) add(buf);
					buf = "";
					add(ch);
				} else buf += ch;
			}
			if (buf) add(buf);
		}
		return out;
	}

	private word(word: string): number[] {
		const hit = this.cache.get(word);
		if (hit) return hit;
		const chars = [...word];
		let out: number[] = [];
		if (chars.length <= MAX_CHARS) {
			let start = 0;
			while (start < chars.length) {
				let end = chars.length;
				let cur: number | undefined;
				while (start < end) {
					const sub = (start > 0 ? "##" : "") + chars.slice(start, end).join("");
					cur = this.ids.get(sub);
					if (cur !== undefined) break;
					end--;
				}
				// A word with a piece the model does not know counts as unknown, as in the model's own tokenizer.
				if (cur === undefined) {
					out = [];
					break;
				}
				out.push(cur);
				start = end;
			}
		}
		if (this.cache.size > 50000) this.cache.clear();
		this.cache.set(word, out);
		return out;
	}
}
