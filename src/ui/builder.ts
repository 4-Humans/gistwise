import { App, FuzzyMatch, FuzzySuggestModal, getAllTags, TFile } from "obsidian";

/** One line in a choice list: what it says, a quiet note beside it, and what choosing it does. */
export interface Pick {
	text: string;
	note?: string;
	choose: () => void;
}

/** Obsidian's own fuzzy choice list, for folders, tags, properties and note names. */
export class PickModal extends FuzzySuggestModal<Pick> {
	private chosen = false;

	constructor(
		app: App,
		private items: Pick[],
		placeholder: string,
		empty: string,
		private onClose_: (chosen: boolean) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.emptyStateText = empty;
		this.limit = 200;
	}

	getItems(): Pick[] {
		return this.items;
	}

	getItemText(item: Pick): string {
		return item.text;
	}

	renderSuggestion(m: FuzzyMatch<Pick>, el: HTMLElement): void {
		super.renderSuggestion(m, el);
		el.addClass("gistwise-pick");
		if (m.item.note) el.createSpan({ cls: "gistwise-pick-note", text: m.item.note });
	}

	onChooseItem(item: Pick): void {
		this.chosen = true;
		item.choose();
	}

	onClose(): void {
		super.onClose();
		// The choice is made after the list closes; wait for it before telling the field.
		window.setTimeout(() => this.onClose_(this.chosen), 0);
	}
}

/** What the vault holds: tags and properties with how many notes have them, folders and note names. */
export interface VaultFacts {
	folders: string[];
	tags: Map<string, number>;
	props: Map<string, Map<string, number>>;
	propNotes: Map<string, number>;
	files: TFile[];
}

const bump = (m: Map<string, number>, k: string): void => {
	m.set(k, (m.get(k) ?? 0) + 1);
};

/** Read from Obsidian's own cache, at the moment the builder needs it, so it is never out of date. */
export function vaultFacts(app: App): VaultFacts {
	const tags = new Map<string, number>();
	const props = new Map<string, Map<string, number>>();
	const propNotes = new Map<string, number>();
	const files = app.vault.getMarkdownFiles();
	for (const f of files) {
		const cache = app.metadataCache.getFileCache(f);
		if (!cache) continue;
		for (const t of new Set(getAllTags(cache) ?? [])) bump(tags, t.replace(/^#/, ""));
		const fm = cache.frontmatter;
		if (!fm) continue;
		for (const [k, v] of Object.entries(fm)) {
			bump(propNotes, k);
			let values = props.get(k);
			if (!values) props.set(k, (values = new Map<string, number>()));
			const list: unknown[] = Array.isArray(v) ? v : [v];
			for (const x of list) {
				if (typeof x === "string" || typeof x === "number" || typeof x === "boolean") {
					const text = String(x).trim();
					if (text && text.length <= 80) bump(values, text);
				}
			}
		}
	}
	const folders = app.vault
		.getAllFolders(false)
		.map((f) => f.path)
		.sort((a, b) => a.localeCompare(b));
	return { folders, tags, props, propNotes, files };
}

/** Most used first, then by name. */
export function byCount(m: Map<string, number>): [string, number][] {
	return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
