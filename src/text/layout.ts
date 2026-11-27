/** Keys of the English QWERTY layout and the Russian ЙЦУКЕН layout, position by position. */
const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const RU = "ёйцукенгшщзхъфывапролджэячсмитьбю";

const toRu = new Map<string, string>();
const toEn = new Map<string, string>();
for (let i = 0; i < EN.length; i++) {
	toRu.set(EN[i], RU[i]);
	toEn.set(RU[i], EN[i]);
}

function convert(s: string, map: Map<string, string>): string {
	let out = "";
	for (const ch of s) {
		const lower = ch.toLowerCase();
		const mapped = map.get(lower);
		out += mapped === undefined ? ch : ch === lower ? mapped : mapped.toUpperCase();
	}
	return out;
}

/**
 * The same keystrokes in the other layout, or null when the text is not typed in one layout only.
 * "jitqybr" becomes "ошейник", "ыуфкср" becomes "search".
 */
export function switchLayout(text: string): string | null {
	const letters = text.toLowerCase().replace(/[^a-zа-яё`[\];',.]/g, "");
	if (letters.length === 0) return null;
	if (/^[a-z`[\];',.]+$/.test(letters)) return convert(text, toRu);
	if (/^[а-яё]+$/.test(letters)) return convert(text, toEn);
	return null;
}
