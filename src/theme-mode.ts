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

/**
 * The colors the theme gives to highlighted text (==text== in a note): background and text color, read
 * from a hidden sample in every window and kept on the body in `bg` and `text`. Some themes put dark
 * text on a light highlight; only the drawn sample tells, the theme's variables do not.
 * `probe` is a class that styles.css keeps out of sight.
 */
export function trackThemeMark(plugin: Plugin, probe: string, bg: string, text: string): void {
	const read = (body: HTMLElement): void => {
		const box = body.createDiv({ cls: `markdown-rendered ${probe}` });
		const mark = box.createEl("mark", { text: "x" });
		const style = mark.win.getComputedStyle(mark);
		body.style.setProperty(bg, style.backgroundColor);
		body.style.setProperty(text, style.color);
		box.remove();
	};
	const refresh = trackBodies(plugin, read, (body) => {
		body.style.removeProperty(bg);
		body.style.removeProperty(text);
	});
	// The theme's styles may settle a moment after the change is announced: read again then.
	plugin.registerEvent(
		plugin.app.workspace.on("css-change", () => {
			refresh();
			window.setTimeout(refresh, 200);
		}),
	);
}
