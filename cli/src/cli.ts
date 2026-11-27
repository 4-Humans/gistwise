import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Granularity } from "../../src/engine/engine";
import { outlineAnswer, profilesAnswer, readAnswer, searchAnswer } from "./answer";
import { runMcp } from "./mcp";
import { DiskVault } from "./vault";

declare const GISTWISE_VERSION: string;

const HELP = `GistWise ${GISTWISE_VERSION}: vault search for people and AI agents.

Usage:
  gistwise search <query> [--profile NAME] [--view section|note|block] [--text] [--offset N] [--budget N]
  gistwise read <note> [--heading H] [--from N] [--to N] [--budget N]
  gistwise outline [folder or note] [--budget N]
  gistwise profiles                  Search profiles made in the plugin
  gistwise instructions [--lang ru]  Text to paste into CLAUDE.md or AGENTS.md
  gistwise mcp                       Optional: MCP server over stdio

Vault: --vault <folder>, or GISTWISE_VAULT, or the current folder.\nThe index is kept in the user's cache folder (GISTWISE_CACHE to change, --no-cache to skip).
Budget is the most tokens an answer may take (default 1200, read 2400).`;

/** Answers go to standard output, notes about the run to standard error (the MCP channel stays clean). */
function print(text: string): void {
	process.stdout.write(text + "\n");
}

function printErr(text: string): void {
	process.stderr.write(text + "\n");
}

/** What to tell an agent so it searches with GistWise instead of reading whole notes. */
function instructions(root: string, lang: string): string {
	const run = `node "${process.argv[1] ?? "gistwise.mjs"}"`;
	const v = `--vault "${root}"`;
	if (lang === "ru") {
		return `## Поиск по хранилищу (GistWise)
Не читай заметки целиком и не ищи grep. Сначала ищи, потом читай только нужный раздел:
- \`${run} search "слова" ${v}\` — пути, строки, размер в токенах и строки с совпадениями; формы слов и опечатки учитываются; \`--text\` добавляет текст.
- \`${run} read "заметка" --heading "заголовок" ${v}\` — один раздел; \`--from N --to N\` — строки.
- \`${run} outline "папка или заметка" ${v}\` — карта папок или заголовков с размерами.
- \`${run} profiles ${v}\` — профили поиска из плагина; \`search ... --profile "имя"\` ищет только в его папках и метках.
Запросы: "фраза", -слово, path:папка, tag:метка, link:заметка (ссылаются на неё), [свойство:значение]; минус перед условием исключает (-path:Архив), кавычки для пробелов (path:"Мои проекты"). Ответ не больше \`--budget\` токенов (по умолчанию 1200).`;
	}
	return `## Vault search (GistWise)
Do not read whole notes or grep. Search first, then read only the section you need:
- \`${run} search "words" ${v}\` — paths, line ranges, token sizes and matching lines; word forms and typos are handled; \`--text\` adds the text.
- \`${run} read "note" --heading "heading" ${v}\` — one section; \`--from N --to N\` for lines.
- \`${run} outline "folder or note" ${v}\` — map of folders or headings with sizes.
- \`${run} profiles ${v}\` — search profiles made in the plugin; \`search ... --profile "name"\` looks only in its folders and tags.
Query syntax: "phrase", -word, path:folder, tag:x, link:note (notes linking to it), [property:value]; a minus before a condition leaves it out (-path:Archive), quotes allow spaces (path:"My projects"). Answers stay within \`--budget\` tokens (default 1200).`;
}

function parse(argv: string[]): { pos: string[]; opt: Map<string, string | true> } {
	const pos: string[] = [];
	const opt = new Map<string, string | true>();
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i] ?? "";
		if (a.startsWith("--")) {
			const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
			const flag = k === "text" || k === "help" || k === "no-cache";
			if (v !== undefined) opt.set(k, v);
			else if (flag) opt.set(k, true);
			else opt.set(k, argv[++i] ?? "");
		} else pos.push(a);
	}
	return { pos, opt };
}

async function main(): Promise<void> {
	const { pos, opt } = parse(process.argv.slice(2));
	const cmd = pos.shift();
	if (!cmd || opt.has("help") || cmd === "help") {
		print(HELP);
		return;
	}
	const root = resolve(String(opt.get("vault") ?? process.env.GISTWISE_VAULT ?? process.cwd()));
	if (!existsSync(root)) throw new Error(`No such folder: ${root}`);
	const num = (k: string): number | undefined => (opt.has(k) ? Number(opt.get(k)) : undefined);
	const str = (k: string): string | undefined => (typeof opt.get(k) === "string" ? (opt.get(k) as string) : undefined);
	if (cmd === "instructions") {
		print(instructions(root, str("lang") ?? "en"));
		return;
	}
	const vault = new DiskVault(root, 2000, opt.has("no-cache") ? null : undefined);
	if (cmd === "profiles") {
		print(profilesAnswer(vault));
		return;
	}
	vault.load();
	vault.refresh(true);
	vault.save();

	switch (cmd) {
		case "search":
			print(searchAnswer(vault, { query: pos.join(" "), granularity: str("view") as Granularity | undefined, text: opt.has("text"), offset: num("offset"), budget: num("budget"), profile: str("profile") }));
			break;
		case "read":
			print(readAnswer(vault, { path: pos.join(" "), heading: str("heading"), from: num("from"), to: num("to"), budget: num("budget") }));
			break;
		case "outline":
			print(outlineAnswer(vault, { path: pos.join(" "), budget: num("budget") }));
			break;
		case "mcp":
			printErr(`GistWise MCP: ${vault.notes.size} notes in ${root}${vault.fromCache ? " (saved index)" : ""}`);
			await runMcp(vault, GISTWISE_VERSION);
			break;
		default:
			print(HELP);
			process.exitCode = 1;
	}
}

main().catch((e: unknown) => {
	printErr(e instanceof Error ? e.message : String(e));
	process.exit(1);
});
