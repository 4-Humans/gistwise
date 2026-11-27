import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { outlineAnswer, profilesAnswer, readAnswer, searchAnswer } from "./answer";
import { DiskVault } from "./vault";

/**
 * MCP server over stdio. Tool descriptions are kept short on purpose:
 * an agent pays for them in every request.
 */
export async function runMcp(vault: DiskVault, version: string): Promise<void> {
	const server = new McpServer({ name: "gistwise", version });
	const text = (t: string) => {
		vault.saveSoon();
		return { content: [{ type: "text" as const, text: t }] };
	};
	const ro = { readOnlyHint: true, openWorldHint: false };
	const budget = z.number().int().min(200).max(20000).optional().describe("Max tokens in the answer");

	server.registerTool(
		"search",
		{
			description:
				'Ranked search in the Obsidian vault. Any word form (English, Russian), typos ok. Syntax: words, "phrase", -word, path:folder, tag:x, link:note (backlinks), [prop:value]; -path:/-tag:/-link:/-[prop] leave out, path:"with spaces". Returns paths, line ranges, sizes and matching lines; text=true adds result text.',
			inputSchema: {
				query: z.string(),
				view: z.enum(["section", "note", "block"]).optional().describe("Result unit, default section"),
				text: z.boolean().optional(),
				offset: z.number().int().min(0).optional(),
				profile: z.string().optional().describe("Search profile name (see profiles)"),
				budget,
			},
			annotations: ro,
		},
		(a) => text(searchAnswer(vault, { query: a.query, granularity: a.view, text: a.text, offset: a.offset, budget: a.budget, profile: a.profile })),
	);
	server.registerTool(
		"profiles",
		{ description: "Search profiles saved in the vault's plugin settings: name, folders, tags.", inputSchema: {}, annotations: ro },
		() => text(profilesAnswer(vault)),
	);
	server.registerTool(
		"read",
		{
			description: "Read a note, one section by heading, or a line range (from 1). Prefer a heading over the whole note.",
			inputSchema: {
				path: z.string(),
				heading: z.string().optional(),
				from: z.number().int().min(1).optional(),
				to: z.number().int().min(1).optional(),
				budget,
			},
			annotations: ro,
		},
		(a) => text(readAnswer(vault, a)),
	);
	server.registerTool(
		"outline",
		{
			description: "Map of the vault: folders with note counts and token sizes, or a note's headings with line ranges and sizes.",
			inputSchema: { path: z.string().optional().describe("Folder or note; empty for the whole vault"), budget },
			annotations: ro,
		},
		(a) => text(outlineAnswer(vault, a)),
	);
	// Keep the latest index when the agent closes the connection.
	process.stdin.on("end", () => vault.save());
	process.on("SIGINT", () => {
		vault.save();
		process.exit(0);
	});
	await server.connect(new StdioServerTransport());
}
