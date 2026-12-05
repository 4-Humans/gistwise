import assert from "node:assert/strict";
import { fold, tokenize, stem, stemKey, stemKeys, detectLang, switchLayout, estimateTokens } from "./engine.bundle.mjs";

// Folding: lower case, "ё" as "е", accents gone from Latin letters only.
assert.equal(fold("Ёлка"), "елка");
assert.equal(fold("Café Naïve"), "cafe naive");
assert.equal(fold("Йод"), "йод");

// Words with their places.
assert.deepEqual(tokenize("Ошейник-трекер, v2!").map((t) => [t.word, t.start, t.end]), [["ошейник", 0, 7], ["трекер", 8, 14], ["v2", 16, 18]]);
assert.deepEqual(tokenize("Häuser").map((t) => [t.word, t.lower]), [["hauser", "häuser"]]);

// Russian word forms meet in one stem.
for (const group of [
	["ошейник", "ошейника", "ошейниками", "ошейнику"],
	["поиск", "поиска", "поиском", "поиске"],
	["собака", "собаки", "собакой", "собак"],
	["красивая", "красивый", "красивыми"],
	["заметка", "заметки", "заметкам"],
]) {
	const stems = new Set(group.map((w) => stemKey(w, "ru")));
	assert.equal(stems.size, 1, group.join(", ") + " → " + [...stems].join(", "));
}
// English too.
assert.equal(stem("searching"), stem("search"));
assert.equal(stem("notes"), stem("note"));
// Short words and numbers stay.
assert.equal(stem("v2"), "v2");
assert.equal(stem("ии"), "ии");

// Wrong keyboard layout.
assert.equal(switchLayout("jitqybr"), "ошейник");
assert.equal(switchLayout("ыуфкср"), "search");
assert.equal(switchLayout("Ghbdtn"), "Привет");
assert.equal(switchLayout("мир hello"), null);

assert.equal(estimateTokens("abcdefgh"), 2);
assert.equal(estimateTokens("привет"), 2);

// Word forms meet in every language the search knows (Snowball rules), accents or not.
const FORMS = {
	en: [["searching", "searched", "search"], ["notes", "note"], ["running", "runs", "run"]],
	de: [["Haus", "Häuser", "Hauses", "Häusern"], ["Notiz", "Notizen"], ["suchen", "Suche"]],
	es: [["canción", "canciones"], ["nota", "notas"], ["buscar", "buscando", "buscamos"]],
	fr: [["étudiant", "étudiants", "étudiante"], ["note", "notes"], ["chercher", "cherché", "cherchée"]],
	it: [["libro", "libri"], ["nota", "note"], ["cercare", "cercando"]],
	pt: [["informação", "informações"], ["nota", "notas"], ["casa", "casas"]],
	nl: [["huis", "huizen"], ["notitie", "notities"]],
	sv: [["bok", "boken"], ["anteckning", "anteckningar"]],
	tr: [["kitap", "kitaplar", "kitapları", "kitaplarımız"], ["göz", "gözler"], ["not", "notlar"]],
	pl: [["książka", "książki", "książkami"], ["notatka", "notatki", "notatkami"]],
	cs: [["kniha", "knihy", "knihou"], ["poznámka", "poznámky"]],
	fi: [["talo", "talossa", "talot"]],
	ru: [["ошейник", "ошейника", "ошейниками"], ["ёлка", "елки", "ёлкой"], ["хранилище", "хранилища", "хранилищем"]],
};
for (const [lang, groups] of Object.entries(FORMS)) {
	for (const group of groups) {
		const keys = new Set(group.map((w) => stemKey(w.toLowerCase(), lang)));
		assert.equal(keys.size, 1, `${lang}: ${group.join(", ")} → ${[...keys].join(", ")}`);
		// Typed without accents, the query still reaches the word.
		for (const w of group) assert.ok(stemKeys(fold(w), [lang]).includes([...keys][0]) || stemKeys(w.toLowerCase(), [lang]).includes([...keys][0]), `${lang}: ${w}`);
	}
}
// Different words stay apart.
assert.notEqual(stemKey("haus", "de"), stemKey("hast", "de"));
assert.notEqual(stemKey("книга", "ru"), stemKey("кино", "ru"));
// Korean particles come off, again and again, while two syllables stay.
assert.equal(stemKey("보관소에서", null), "보관소");
assert.equal(stemKey("고양이가", null), stemKey("고양이", null));
assert.equal(stemKey("사과", null), "사과");
// Chinese and Japanese are split into words, so a word inside a sentence is found.
// The words of a query are split the same way, so they are among the sentence's words.
for (const [sentence, word] of [["保管庫を開く", "保管庫"], ["メモを検索します", "検索"], ["我在笔记里搜索", "笔记"], ["我在笔记里搜索", "搜索"]]) {
	const all = tokenize(sentence).map((t) => t.word);
	const part = tokenize(word).map((t) => t.word);
	assert.ok(all.length > 1 && part.every((w) => all.includes(w)), `${sentence}: ${all.join("|")} / ${part.join("|")}`);
}

// The language of a text, from its common words.
assert.equal(detectLang(tokenize("Der Hund und die Katze sind im Haus").map((t) => t.word)), "de");
assert.equal(detectLang(tokenize("The dog and the cat are in the house").map((t) => t.word)), "en");
assert.equal(detectLang(tokenize("Le chien et le chat sont dans la maison").map((t) => t.word)), "fr");
assert.equal(detectLang(tokenize("El perro y el gato están en la casa").map((t) => t.word)), "es");
assert.equal(detectLang(tokenize("Il cane e il gatto sono nella casa, non qui").map((t) => t.word)), "it");
assert.equal(detectLang(tokenize("O cão e o gato estão em casa, não aqui").map((t) => t.word)), "pt");
assert.equal(detectLang(tokenize("Köpek ve kedi bu evde, çok güzel bir gün").map((t) => t.word)), "tr");
assert.equal(detectLang(tokenize("Pies i kot nie są w domu, to jest").map((t) => t.word)), "pl");
assert.equal(detectLang(tokenize("Собака и кошка дома").map((t) => t.word)), "ru");
assert.equal(detectLang(tokenize("Häuser").map((t) => t.word)), null);
console.log("text: ok");
