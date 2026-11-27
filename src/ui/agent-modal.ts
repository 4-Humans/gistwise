import { App, Modal } from "obsidian";
import { t } from "../i18n";

/** The texts an agent needs, shown so that they can be selected and copied: the instructions and the MCP connection. */
export class AgentTextModal extends Modal {
	constructor(
		app: App,
		private instructions: string,
		private mcp: string,
	) {
		super(app);
	}

	onOpen(): void {
		const s = t();
		this.modalEl.addClass("gistwise-agent-modal");
		this.setTitle(s.agentShowTitle);
		this.contentEl.empty();
		this.block(s.agentInstr, s.agentInstrHint, this.instructions);
		this.block(s.agentMcpLabel, s.agentMcpHint, this.mcp);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	/** A heading, a line on where the text goes, and the text itself, read-only and selected at a click. */
	private block(heading: string, hint: string, text: string): void {
		const box = this.contentEl.createDiv({ cls: "gistwise-agent-block" });
		box.createEl("h4", { text: heading });
		box.createEl("p", { cls: "setting-item-description", text: hint });
		const area = box.createEl("textarea", { cls: "gistwise-agent-text", attr: { readonly: "", spellcheck: "false", rows: String(Math.min(14, text.split("\n").length + 1)) } });
		area.value = text;
		area.addEventListener("focus", () => area.select());
	}
}
