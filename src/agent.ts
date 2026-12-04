import { FileSystemAdapter, normalizePath, Platform } from "obsidian";
import { AGENT_START, agentInstructions, withAgentSection } from "./agent-text";
import type GistWisePlugin from "./main";

/** The command line tool for AI agents, built with the plugin and carried inside it as text. */
declare const GISTWISE_CLI: string;
/** Taken once, so the build carries one copy of the tool. */
const CLI_CODE: string = GISTWISE_CLI;

export const CLI_FILE = "gistwise.mjs";
/** On Windows, a starter next to the tool: plain ASCII, it finds its own folder, so a path with Cyrillic letters does no harm. */
export const CMD_FILE = "gistwise.cmd";
const CMD_CODE = '@echo off\r\nnode "%~dp0gistwise.mjs" %*\r\n';
export type AgentFile = "CLAUDE.md" | "AGENTS.md";

/**
 * Lets an AI agent (Claude Code, Codex and others) search this vault the way the plugin does.
 * The tool is written next to the plugin, inside the vault, from the copy the plugin carries:
 * nothing is downloaded, and the tool changes only when the plugin itself is updated.
 */
export class AgentLink {
	/** Whether the tool is in the plugin's folder now. */
	ready = false;
	/** Which of the agent files already have the GistWise section. */
	readonly written = new Set<AgentFile>();

	constructor(private plugin: GistWisePlugin) {}

	/** Agents run on a computer, next to the files: only the desktop app with a vault on disk. */
	get available(): boolean {
		return Platform.isDesktopApp && this.plugin.app.vault.adapter instanceof FileSystemAdapter;
	}

	private get file(): string {
		const p = this.plugin;
		return normalizePath(`${p.manifest.dir ?? `${p.app.vault.configDir}/plugins/${p.manifest.id}`}/${CLI_FILE}`);
	}

	/** Where the tool is on this computer. */
	get fullPath(): string {
		const a = this.plugin.app.vault.adapter;
		return a instanceof FileSystemAdapter ? a.getFullPath(this.file) : this.file;
	}

	/** On start: notes what is set up, and brings the tool to the plugin's version if it was put here before. */
	async check(): Promise<void> {
		if (!this.available) return;
		const a = this.plugin.app.vault.adapter;
		this.ready = await a.exists(this.file);
		if (this.ready && (await a.read(this.file)) !== CLI_CODE) await a.write(this.file, CLI_CODE);
		if (this.ready) await this.writeStarter();
		for (const name of ["CLAUDE.md", "AGENTS.md"] as const) {
			const f = this.plugin.app.vault.getFileByPath(name);
			if (f && (await this.plugin.app.vault.cachedRead(f)).includes(AGENT_START)) this.written.add(name);
		}
	}

	/** Puts the tool into the plugin's folder. */
	async install(): Promise<void> {
		await this.plugin.app.vault.adapter.write(this.file, CLI_CODE);
		await this.writeStarter();
		this.ready = true;
	}

	/** gistwise.cmd on Windows, so the tool runs by name from its folder or from PATH. */
	private async writeStarter(): Promise<void> {
		if (!Platform.isWin) return;
		const a = this.plugin.app.vault.adapter;
		const cmd = this.file.replace(/[^/]+$/, CMD_FILE);
		if (!(await a.exists(cmd)) || (await a.read(cmd)) !== CMD_CODE) await a.write(cmd, CMD_CODE);
	}

	/** The text that tells an agent how to search here, in the language of the app when it is Russian. */
	instructions(lang: string): string {
		return agentInstructions(`node "${this.fullPath}"`, lang === "ru" ? "ru" : "en");
	}

	/** Connection for apps that take tools over MCP (Claude Desktop, Cursor and others). */
	mcpConfig(): string {
		return JSON.stringify({ mcpServers: { gistwise: { command: "node", args: [this.fullPath, "mcp"] } } }, null, 2);
	}

	/** Writes the GistWise section into CLAUDE.md or AGENTS.md at the top of the vault; the rest of the file stays. */
	async addTo(name: AgentFile, lang: string): Promise<void> {
		const vault = this.plugin.app.vault;
		const section = this.instructions(lang);
		const f = vault.getFileByPath(name);
		if (f) await vault.process(f, (text) => withAgentSection(text, section));
		else await vault.create(name, withAgentSection("", section));
		this.written.add(name);
	}
}
