import { requireApiVersion, SettingPage } from "obsidian";
import type { Profile } from "../profiles";

type DrawFields = (el: HTMLElement, redraw: () => void, renamed: (name: string) => void, leave: () => void) => void;

/**
 * One search profile on its own settings page. Drawn by hand, not declared: the page can redraw
 * itself when the folders or the sliders appear, and the list shows a new name once the page is left.
 * The class is made inside the function, so older Obsidian, which has no SettingPage, never meets it.
 */
export function makeProfilePage(p: Profile, draw: DrawFields, redrawList: () => void): SettingPage | undefined {
	if (!requireApiVersion("1.13.0")) return undefined;
	class ProfilePage extends SettingPage {
		private renamed = false;

		display(): void {
			this.title = p.name;
			this.containerEl.empty();
			draw(
				this.containerEl,
				() => this.display(),
				(name) => {
					this.renamed = true;
					this.title = name;
					this.titlebarEl.querySelector(".setting-page-title")?.setText(name);
				},
				// Back to the list, as the arrow in the title bar does.
				() => this.titlebarEl.querySelector<HTMLElement>(".setting-page-back-button")?.click(),
			);
		}

		hide(): void {
			super.hide();
			if (this.renamed) window.setTimeout(redrawList, 0);
		}
	}
	const page = new ProfilePage();
	page.title = p.name;
	return page;
}
