import type { Plugin } from "obsidian";

/**
 * Keeps something on the body of every Obsidian window: the main one, popout windows already open
 * when the plugin starts and those opened later. `apply` runs for each window now, on `refresh()`
 * and when a window opens; `clear` runs for each window when the plugin is switched off.
 */
function trackBodies(plugin: Plugin, apply: (body: HTMLElement) => void, clear: (body: HTMLElement) => void): () => void {
	const app = plugin.app;
	const docs = new Set<Document>([activeDocument]);
	app.workspace.iterateAllLeaves((leaf) => {
		docs.add(leaf.view.containerEl.doc);
	});
	const refresh = (): void => {
		for (const doc of docs) apply(doc.body);
	};
	refresh();
	plugin.registerEvent(
		app.workspace.on("window-open", (win) => {
			docs.add(win.doc);
			apply(win.doc.body);
		}),
	);
	plugin.registerEvent(app.workspace.on("window-close", (win) => docs.delete(win.doc)));
	plugin.register(() => {
		for (const doc of docs) clear(doc.body);
		docs.clear();
	});
	return refresh;
}

/**
 * The 4 Humans look (bright blue selection, neon red and green arrows with a glow) belongs to
 * Obsidian's own theme only. With any community theme the plugin takes the theme's colors.
 *
 * The plugin marks the body of every Obsidian window with `cls` while the default theme is on;
 * styles.css keeps the neon colors under that class and uses the theme's colors everywhere else.
 */
export function trackStockTheme(plugin: Plugin, cls: string): void {
	const app = plugin.app;
	const isStock = (): boolean => {
		// The chosen theme's name, "" for Obsidian's own. Not in the typed API; if it is ever missing,
		// keep the plugin's own colors, as before.
		const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
		const theme = typeof vault.getConfig === "function" ? vault.getConfig("cssTheme") : "";
		return typeof theme !== "string" || theme === "";
	};
	const refresh = trackBodies(
		plugin,
		(body) => body.toggleClass(cls, isStock()),
		(body) => body.removeClass(cls),
	);
	plugin.registerEvent(app.workspace.on("css-change", refresh));
}

/**
 * The plugin's own text size instead of the theme's. While `size()` gives a number, the body of every
 * window gets `cls` and the size in `prop`; styles.css then sizes the plugin's panels from it.
 * Returns the function to call after the setting changes.
 */
export function trackOwnFont(plugin: Plugin, cls: string, prop: string, size: () => number | null): () => void {
	return trackBodies(
		plugin,
		(body) => {
			const px = size();
			body.toggleClass(cls, px !== null);
			if (px === null) body.style.removeProperty(prop);
			else body.style.setProperty(prop, `${px}px`);
		},
		(body) => {
			body.removeClass(cls);
			body.style.removeProperty(prop);
		},
	);
}

/** One look of the theme to copy: how to draw the sample, and the body properties for its colors. */
export interface ThemeLook {
	/** Draws the sample in `box`; returns the element whose background counts and the one whose text color counts. */
	draw: (box: HTMLElement) => { bg: HTMLElement; text: HTMLElement };
	bg: string;
	text: string;
}

/** A found word in Obsidian's own search results, as the theme draws it: the color of what was found. */
export function searchMatchLook(bg: string, text: string): ThemeLook {
	return {
		draw: (box) => {
			const match = box
				.createDiv({ cls: "search-result-container" })
				.createDiv({ cls: "search-results-children" })
				.createDiv({ cls: "search-result" })
				.createDiv({ cls: "search-result-file-matches" })
				.createDiv({ cls: "search-result-file-match" })
				.createSpan({ cls: "search-result-file-matched-text", text: "x" });
			return { bg: match, text: match };
		},
		bg,
		text,
	};
}

/**
 * Colors the theme gives to some of Obsidian's own parts, read from hidden samples in every window and
 * kept on the body. Some themes put dark text on a light highlight, or color the chosen note in the
 * file list only inside its own list; only the drawn sample tells, the theme's variables do not.
 * `probe` is a class that styles.css keeps out of sight.
 */
export function trackThemeLooks(plugin: Plugin, probe: string, looks: ThemeLook[]): void {
	const read = (body: HTMLElement): void => {
		for (const look of looks) {
			const box = body.createDiv({ cls: probe });
			const { bg, text } = look.draw(box);
			body.style.setProperty(look.bg, bg.win.getComputedStyle(bg).backgroundColor);
			body.style.setProperty(look.text, text.win.getComputedStyle(text).color);
			box.remove();
		}
	};
	const refresh = trackBodies(plugin, read, (body) => {
		for (const look of looks) {
			body.style.removeProperty(look.bg);
			body.style.removeProperty(look.text);
		}
	});
	// The theme's styles may settle a moment after the change is announced: read again then.
	plugin.registerEvent(
		plugin.app.workspace.on("css-change", () => {
			refresh();
			window.setTimeout(refresh, 200);
		}),
	);
}
