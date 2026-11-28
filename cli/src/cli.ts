import { agentInstructions } from "../../src/agent-text";
import { Granularity } from "../../src/engine/engine";
import { outlineAnswer, profilesAnswer, readAnswer, searchAnswer } from "./answer";
import { runMcp } from "./mcp";
import { fs, path } from "./node";
import { DiskVault } from "./vault";

declare const GISTWISE_VERSION: string;

const HELP = `GistWise ${GISTWISE_VERSION}: vault search for people and AI agents.

Usage:
  gistwise search <query> [--meaning] [--profile NAME] [--view section|note|block] [--text] [--offset N] [--budget N]
  gistwise read <note> [--heading H] [--from N] [--to N] [--budget N]
  gistwise outline [folder or note] [--budget N]
  gistwise profiles                  Search profiles made in the plugin
  gistwise instructions [--lang ru]  Text to paste into CLAUDE.md or AGENTS.md
  gistwise mcp                       Optional: MCP server over stdio

Vault: --vault <folder>, or GISTWISE_VAULT, or the vault the tool sits in (when the plugin put it there), or the current folder.\nThe index is kept in the user's cache folder (GISTWISE_CACHE to change, --no-cache to skip).
Budget is the most tokens an answer may take (default 1200, read 2400).
--meaning ranks by meaning (other words, same idea), with the model downloaded in the plugin's settings.`;

/** Answers go to standard output, notes about the run to standard error (the MCP channel stays clean). */
function print(text: string): void {
	process.stdout.write(text + "\n");
}

function printErr(text: string): void {
	process.stderr.write(text + "\n");
}

/**
 * The vault the tool sits in, when the plugin put it into its own folder:
 * <vault>/<config folder>/plugins/<plugin>/gistwise.mjs. Then no --vault is needed.
 */
function ownVault(): string | undefined {
	const script = process.argv[1];
	if (!script) return undefined;
	const plugins = path.dirname(path.dirname(path.resolve(script)));
	const config = path.dirname(plugins);
	return path.basename(plugins) === "plugins" && path.basename(config).startsWith(".") ? path.dirname(config) : undefined;
}

function parse(argv: string[]): { pos: string[]; opt: Map<string, string | true> } {
	const pos: string[] = [];
	const opt = new Map<string, string | true>();
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i] ?? "";
		if (a.startsWith("--")) {
			const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
			const flag = k === "text" || k === "help" || k === "no-cache" || k === "meaning";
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
	const own = ownVault();
	const root = path.resolve(String(opt.get("vault") ?? process.env.GISTWISE_VAULT ?? own ?? process.cwd()));
	if (!fs.existsSync(root)) throw new Error(`No such folder: ${root}`);
	const num = (k: string): number | undefined => (opt.has(k) ? Number(opt.get(k)) : undefined);
	const str = (k: string): string | undefined => (typeof opt.get(k) === "string" ? (opt.get(k) as string) : undefined);
	if (cmd === "instructions") {
		print(agentInstructions(`node "${path.resolve(process.argv[1] ?? "gistwise.mjs")}"`, str("lang") ?? "en", own === root ? undefined : root));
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
			print(searchAnswer(vault, { query: pos.join(" "), granularity: str("view") as Granularity | undefined, text: opt.has("text"), meaning: opt.has("meaning"), offset: num("offset"), budget: num("budget"), profile: str("profile") }));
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
