import { Granularity } from "../../src/engine/engine";
import { outlineAnswer, profilesAnswer, readAnswer, searchWithModel } from "./answer";
import { DiskVault } from "./vault";

/**
 * MCP server over stdio, written out by hand: JSON-RPC messages, one per line, and four tools.
 * No SDK, so the tool stays one small file that the plugin can carry.
 * Tool descriptions are kept short on purpose: an agent pays for them in every request.
 */

type Args = Record<string, unknown>;
type Schema = { type: "object"; properties: Record<string, unknown>; required?: string[] };
interface Tool {
	name: string;
	description: string;
	inputSchema: Schema;
	run: (a: Args) => string | Promise<string>;
}

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const budget = { type: "integer", minimum: 200, maximum: 20000, description: "Max tokens in the answer" };
const ro = { readOnlyHint: true, openWorldHint: false };

function str(a: Args, k: string): string | undefined {
	const v = a[k];
	return typeof v === "string" ? v : undefined;
}
function num(a: Args, k: string): number | undefined {
	const v = a[k];
	return typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : undefined;
}
function bool(a: Args, k: string): boolean | undefined {
	const v = a[k];
	return typeof v === "boolean" ? v : undefined;
}
const VIEWS = new Set(["section", "note", "block"]);

export function mcpTools(vault: DiskVault): Tool[] {
	return [
		{
			name: "search",
			description:
				'Ranked search in the Obsidian vault. Any word form (English, Russian), typos ok. Syntax: words, "phrase", -word, path:folder, tag:x, link:note (backlinks), [prop:value]; -path:/-tag:/-link:/-[prop] leave out, path:"with spaces", OR and (brackets) for alternatives in one call. meaning=true ranks by meaning (other words, same idea; % = closeness), if the person downloaded the model. Returns paths, line ranges, sizes and matching lines; text=true adds result text.',
			inputSchema: {
				type: "object",
				properties: {
					query: { type: "string" },
					view: { type: "string", enum: ["section", "note", "block"], description: "Result unit, default section" },
					text: { type: "boolean" },
					meaning: { type: "boolean" },
					offset: { type: "integer", minimum: 0 },
					profile: { type: "string", description: "Search profile name (see profiles)" },
					budget,
				},
				required: ["query"],
			},
			run: (a) => {
				const view = str(a, "view");
				return searchWithModel(vault, {
					query: str(a, "query") ?? "",
					granularity: view && VIEWS.has(view) ? (view as Granularity) : undefined,
					text: bool(a, "text"),
					offset: num(a, "offset"),
					budget: num(a, "budget"),
					profile: str(a, "profile"),
					meaning: bool(a, "meaning"),
				});
			},
		},
		{
			name: "profiles",
			description: "Search profiles saved in the vault's plugin settings: name, folders, tags.",
			inputSchema: { type: "object", properties: {} },
			run: () => profilesAnswer(vault),
		},
		{
			name: "read",
			description: "Read a note, one section by heading, or a line range (from 1). Prefer a heading over the whole note.",
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string" },
					heading: { type: "string" },
					from: { type: "integer", minimum: 1 },
					to: { type: "integer", minimum: 1 },
					budget,
				},
				required: ["path"],
			},
			run: (a) => readAnswer(vault, { path: str(a, "path") ?? "", heading: str(a, "heading"), from: num(a, "from"), to: num(a, "to"), budget: num(a, "budget") }),
		},
		{
			name: "outline",
			description: "Map of the vault: folders with note counts and token sizes, or a note's headings with line ranges and sizes.",
			inputSchema: { type: "object", properties: { path: { type: "string", description: "Folder or note; empty for the whole vault" }, budget } },
			run: (a) => outlineAnswer(vault, { path: str(a, "path"), budget: num(a, "budget") }),
		},
	];
}

interface Message {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Args;
}

/** Answers one message; returns null for notifications, which get no reply. A search by meaning with the precise model answers later. */
export function handle(vault: DiskVault, version: string, list: Tool[], m: Message): object | null | Promise<object> {
	const reply = (result: object) => ({ jsonrpc: "2.0", id: m.id ?? null, result });
	const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id ?? null, error: { code, message } });
	if (m.id === undefined || m.id === null) return null;
	switch (m.method) {
		case "initialize": {
			const asked = str(m.params ?? {}, "protocolVersion");
			const protocolVersion = asked && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0];
			return reply({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "gistwise", version } });
		}
		case "ping":
			return reply({});
		case "tools/list":
			return reply({ tools: list.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: ro })) });
		case "tools/call": {
			const p = m.params ?? {};
			const tool = list.find((t) => t.name === str(p, "name"));
			if (!tool) return fail(-32602, `Unknown tool: ${String(p.name)}`);
			const args = p.arguments && typeof p.arguments === "object" ? (p.arguments as Args) : {};
			for (const k of tool.inputSchema.required ?? []) if (typeof args[k] !== "string") return fail(-32602, `Missing argument: ${k}`);
			const failed = (e: unknown) => reply({ content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
			const done = (text: string) => {
				vault.saveSoon();
				return reply({ content: [{ type: "text", text }] });
			};
			try {
				const text = tool.run(args);
				return typeof text === "string" ? done(text) : text.then(done, failed);
			} catch (e) {
				return failed(e);
			}
		}
		default:
			return fail(-32601, `Method not found: ${String(m.method)}`);
	}
}

export async function runMcp(vault: DiskVault, version: string): Promise<void> {
	const list = mcpTools(vault);
	const send = (o: object): void => {
		process.stdout.write(JSON.stringify(o) + "\n");
	};
	let buf = "";
	let queue: Promise<void> = Promise.resolve();
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", (chunk: string) => {
		buf += chunk;
		let i: number;
		while ((i = buf.indexOf("\n")) >= 0) {
			const line = buf.slice(0, i).trim();
			buf = buf.slice(i + 1);
			if (!line) continue;
			let m: Message;
			try {
				m = JSON.parse(line) as Message;
			} catch {
				queue = queue.then(() => send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
				continue;
			}
			// One message at a time, in order: a search by meaning may need the model to read notes first.
			queue = queue.then(async () => {
				const out = await handle(vault, version, list, m);
				if (out) send(out);
			});
		}
	});
	await new Promise<void>((done) => {
		// Keep the latest index when the agent closes the connection.
		process.stdin.on("end", () => {
			void queue.then(() => {
				vault.save();
				done();
			});
		});
		process.on("SIGINT", () => {
			vault.save();
			process.exit(0);
		});
	});
}
