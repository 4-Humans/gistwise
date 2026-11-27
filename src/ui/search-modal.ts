import { App, Modal, setIcon, setTooltip } from "obsidian";
import { t } from "../i18n";
import type GistWisePlugin from "../main";
import { SearchView } from "./search-view";

/** The search as a window: on phones, and on computers when the search panel is switched off. */
export class SearchModal extends Modal {
	private view: SearchView | null = null;

	constructor(
		app: App,
		private plugin: GistWisePlugin,
		private initial: string,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("gistwise-modal");
		this.titleEl.empty();
		this.contentEl.empty();
		this.view = new SearchView(this.plugin, this.contentEl, {
			onOpened: () => this.close(),
			onEscape: () => this.close(),
			barEnd: (bar) => {
				const label = t().toSide;
				const side = bar.createEl("button", { cls: "gistwise-icon-button gistwise-to-side clickable-icon", attr: { "aria-label": label } });
				setIcon(side, "panel-right");
				setTooltip(side, label);
				side.addEventListener("click", () => {
					const q = this.view?.query ?? "";
					this.close();
					void this.plugin.openSide(q);
				});
			},
		});
		if (this.initial) this.view.setQuery(this.initial);
		window.setTimeout(() => this.view?.focus(), 0);
	}

	onClose(): void {
		this.view?.destroy();
		this.view = null;
		this.contentEl.empty();
	}
}
