import { App, ButtonComponent, Modal } from "obsidian";
import { t } from "../i18n";
import { DISK_MB, DOWNLOAD_MB, meaningKinds, MeaningKind, MeaningLink } from "../meaning/link";

/** Opened by the "By meaning" button while the chosen model is not on this device: what search by meaning is, the two models, and a download button for each. */
export class MeaningModal extends Modal {
	private actions = new Map<MeaningKind, HTMLElement>();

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
		const one = meaningKinds().length === 1;
		c.createEl("p", { text: one ? s.meaningNeedsOne : s.meaningNeeds });
		for (const kind of meaningKinds()) {
			const box = c.createDiv({ cls: "gistwise-meaning-kind" });
			box.createEl("h4", { text: s.meaningKindName(kind) });
			const list = box.createEl("ul", { cls: "gistwise-meaning-facts" });
			for (const line of s.meaningFacts(kind, DOWNLOAD_MB[kind], DISK_MB[kind])) list.createEl("li", { text: line });
			this.actions.set(kind, box.createDiv({ cls: "modal-button-container" }));
		}
		c.createEl("p", { cls: "gistwise-meaning-private", text: one ? s.meaningPrivateOne : s.meaningPrivate });
		this.draw();
	}

	onClose(): void {
		this.contentEl.empty();
		this.actions.clear();
	}

	private draw(error?: { kind: MeaningKind; why: string }): void {
		const s = t();
		for (const [kind, el] of this.actions) {
			el.empty();
			if (this.link.downloading) {
				if (this.link.kind === kind) el.createSpan({ cls: "gistwise-meaning-wait", text: s.meaningDownloading });
				continue;
			}
			if (error?.kind === kind) el.createSpan({ cls: "gistwise-meaning-error", text: s.meaningFailed(error.why) });
			new ButtonComponent(el)
				.setButtonText(this.link.has(kind) ? s.meaningUse : s.meaningDownload)
				.setCta()
				.onClick(() => {
					void (async () => {
						await this.link.choose(kind);
						if (this.link.installed) {
							await this.link.setOn(true);
							this.close();
							return;
						}
						const done = this.link.download();
						this.draw();
						const err = await done;
						if (err === null) this.close();
						else this.draw({ kind, why: err });
					})();
				});
		}
	}
}
