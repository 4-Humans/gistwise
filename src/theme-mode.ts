import type { Plugin } from "obsidian";

/**
 * The 4 Humans look (bright blue selection, neon red and green arrows with a glow) belongs to
 * Obsidian's own theme only. With any community theme the plugin takes the theme's colors.
 *
 * The plugin marks the body of every Obsidian window with `cls` while the default theme is on;
 * styles.css keeps the neon colors under that class and uses the theme's colors everywhere else.
 */
export function trackStockTheme(plugin: Plugin, cls: string): void {
	const app = plugin.app;
	const docs = new Set<Document>([activeDocument]);
	// Windows already open when the plugin is switched on.
	app.workspace.iterateAllLeaves((leaf) => {
		docs.add(leaf.view.containerEl.doc);
	});

	const isStock = (): boolean => {
		// The chosen theme's name, "" for Obsidian's own. Not in the typed API; if it is ever missing,
		// keep the plugin's own colors, as before.
		const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
		const theme = typeof vault.getConfig === "function" ? vault.getConfig("cssTheme") : "";
		return typeof theme !== "string" || theme === "";
	};
	const apply = (): void => {
		const stock = isStock();
		for (const doc of docs) doc.body.toggleClass(cls, stock);
	};

	apply();
	plugin.registerEvent(app.workspace.on("css-change", apply));
	plugin.registerEvent(
		app.workspace.on("window-open", (win) => {
			docs.add(win.doc);
			win.doc.body.toggleClass(cls, isStock());
		}),
	);
	plugin.registerEvent(app.workspace.on("window-close", (win) => docs.delete(win.doc)));
	plugin.register(() => {
		for (const doc of docs) doc.body.removeClass(cls);
		docs.clear();
	});
}
