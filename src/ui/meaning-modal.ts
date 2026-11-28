import { App, ButtonComponent, Modal } from "obsidian";
import { t } from "../i18n";
import { DOWNLOAD_MB, MeaningLink } from "../meaning/link";

/** Opened by the "By meaning" button while the model is not on this device: what search by meaning is, what it needs, and a download button. */
export class MeaningModal extends Modal {
	private actionEl!: HTMLElement;

	constructor(
		app: App,
		private link: MeaningLink,
	) {
		super(app);
	}

	onOpen(): void {
		const s = t();
		this.modalEl.addClass("gistwise-meaning-modal");
		this.setTitle(s.meaning);
		const c = this.contentEl;
		c.empty();
		c.createEl("p", { text: s.meaningAbout });
		c.createEl("p", { text: s.meaningNeeds });
		const list = c.createEl("ul", { cls: "gistwise-meaning-facts" });
		for (const line of s.meaningFacts(DOWNLOAD_MB)) list.createEl("li", { text: line });
		this.actionEl = c.createDiv({ cls: "modal-button-container" });
		this.draw();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private draw(error?: string): void {
		const s = t();
		const el = this.actionEl;
		el.empty();
		if (this.link.downloading) {
			el.createSpan({ cls: "gistwise-meaning-wait", text: s.meaningDownloading });
			return;
		}
		if (error) el.createSpan({ cls: "gistwise-meaning-error", text: s.meaningFailed(error) });
		new ButtonComponent(el)
			.setButtonText(s.meaningDownload)
			.setCta()
			.onClick(() => {
				const done = this.link.download();
				this.draw();
				void done.then((err) => {
					if (err === null) this.close();
					else this.draw(err);
				});
			});
	}
}
