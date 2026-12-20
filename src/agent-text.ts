/**
 * What to tell an AI agent so it searches the vault with GistWise instead of reading whole notes.
 * Shared by the plugin (its settings put this text into CLAUDE.md or AGENTS.md) and the command line tool.
 */

/** The text between these marks belongs to GistWise and is replaced when it is written again. */
export const AGENT_START = "<!-- gistwise:start -->";
export const AGENT_END = "<!-- gistwise:end -->";

/** `run` starts the tool, for example `node "/path/gistwise.mjs"`; `vault` is added to each command when the tool can't find the vault itself. */
export function agentInstructions(run: string, lang: string, vault?: string): string {
	const v = vault ? ` --vault "${vault}"` : "";
	if (lang === "ru") {
		return `## Поиск по хранилищу (GistWise)
Порядок: если в хранилище есть карта или указатель (index.md и т. п.), сначала загляни туда; дальше ищи GistWise и читай только нужный раздел, а не заметку целиком; поиск по точным строкам (grep) — когда нужна точная строка или код.
- \`${run} search "слова"${v}\` — пути, строки, дата изменения, размер в токенах и строки с совпадениями; формы слов и опечатки учитываются; \`--text\` добавляет текст.
- \`${run} read "заметка" --heading "заголовок"${v}\` — один раздел; \`--from N --to N\` — строки.
- \`${run} outline "папка или заметка"${v}\` — карта папок или заголовков с размерами.
- \`${run} profiles${v}\` — профили поиска из плагина; \`search ... --profile "имя"\` ищет только в его папках и метках.
Запросы: "фраза", -слово, path:папка, tag:метка, link:заметка (ссылаются на неё), [свойство:значение]; минус перед условием исключает (-path:Архив), кавычки для пробелов (path:"Мои проекты"); OR и скобки дают варианты в одном поиске: (ошейник OR трекер) -path:Архив. Если нужное может быть сказано другими словами, \`--meaning\` ищет по смыслу и по словам сразу (процент = близость по смыслу), когда модель скачана в настройках плагина. Ответ не больше \`--budget\` токенов (по умолчанию 1200).`;
	}
	return `## Vault search (GistWise)
Order: if the vault has a map or index note (index.md or the like), look there first; then search with GistWise and read only the section you need, not the whole note; exact string search (grep) is for exact strings and code.
- \`${run} search "words"${v}\` — paths, line ranges, date changed, token sizes and matching lines; word forms and typos are handled; \`--text\` adds the text.
- \`${run} read "note" --heading "heading"${v}\` — one section; \`--from N --to N\` for lines.
- \`${run} outline "folder or note"${v}\` — map of folders or headings with sizes.
- \`${run} profiles${v}\` — search profiles made in the plugin; \`search ... --profile "name"\` looks only in its folders and tags.
Query syntax: "phrase", -word, path:folder, tag:x, link:note (notes linking to it), [property:value]; a minus before a condition leaves it out (-path:Archive), quotes allow spaces (path:"My projects"); OR and brackets give alternatives in one search: (collar OR tracker) -path:Archive. When the wording may differ, \`--meaning\` searches by meaning and words together (% = closeness in meaning), if the model was downloaded in the plugin's settings. Answers stay within \`--budget\` tokens (default 1200).`;
}

/** Puts the GistWise section into a file's text: replaces the old one, or adds it at the end. The rest of the text stays as it was. */
export function withAgentSection(text: string, section: string): string {
	const block = `${AGENT_START}\n${section}\n${AGENT_END}`;
	const start = text.indexOf(AGENT_START);
	const end = start >= 0 ? text.indexOf(AGENT_END, start) : -1;
	if (start >= 0 && end >= 0) return text.slice(0, start) + block + text.slice(end + AGENT_END.length);
	const body = text.replace(/\s+$/, "");
	return body ? `${body}\n\n${block}\n` : `${block}\n`;
}
