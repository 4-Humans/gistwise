/**
 * Search history: the newest query first, no repeats, a set number of entries,
 * and a cursor for stepping back and forward like in a browser.
 * Pure logic: where the list is kept is up to the caller.
 */
export class QueryHistory {
	private items: string[];
	/** -1: the query being typed now; 0: the newest saved query; and so on. */
	private cursor = -1;
	private draft = "";
	/** The newest entry was kept by remember(), not by opening a result: typing on may still refine it. */
	private provisional = false;

	constructor(
		items: readonly string[],
		private max: number,
		private onChange: (items: string[]) => void = () => {},
	) {
		this.items = clean(items).slice(0, Math.max(0, max));
	}

	get list(): readonly string[] {
		return this.items;
	}

	get size(): number {
		return this.items.length;
	}

	/** Remembers a query: moved to the front if it is already there. */
	push(query: string): void {
		const q = query.trim();
		this.cursor = -1;
		this.draft = "";
		const refines = this.provisional && this.items.length > 0 && q.toLocaleLowerCase().startsWith(this.items[0].toLocaleLowerCase());
		this.provisional = false;
		if (!q || this.max <= 0) return;
		const rest = refines ? this.items.slice(1) : this.items;
		this.items = [q, ...rest.filter((x) => x !== q)].slice(0, this.max);
		this.onChange(this.items);
	}

	/**
	 * Keeps a query the person looked at without opening a result (they paused on it, or folded the search).
	 * Typing on refines it in place: "sleep" then "sleep and light" leave one entry, not two,
	 * and erasing back to a shorter piece keeps the longer query. Stepping through the history saves nothing.
	 */
	remember(query: string): void {
		const q = query.trim();
		if (!q || this.max <= 0 || this.cursor !== -1) return;
		const top = this.items[0];
		const lq = q.toLocaleLowerCase();
		const lt = top?.toLocaleLowerCase() ?? "";
		// Already the newest (an opened query stays opened).
		if (top !== undefined && lt === lq) return;
		if (top !== undefined && this.provisional && lt.startsWith(lq)) return;
		const rest = this.provisional && top !== undefined && lq.startsWith(lt) ? this.items.slice(1) : this.items;
		const next = [q, ...rest.filter((x) => x !== q)].slice(0, this.max);
		this.provisional = true;
		this.items = next;
		this.onChange(this.items);
	}

	/** The person typed: stepping starts again from what is in the field. */
	typed(): void {
		this.cursor = -1;
	}

	get canBack(): boolean {
		return this.cursor + 1 < this.items.length;
	}

	get canForward(): boolean {
		return this.cursor > -1;
	}

	/** One step to an older query; the text in the field is kept to come back to. */
	back(current: string): string | null {
		if (!this.canBack) return null;
		if (this.cursor === -1) this.draft = current;
		this.cursor++;
		return this.items[this.cursor] ?? null;
	}

	/** One step to a newer query, and at the end back to what was typed. */
	forward(): string | null {
		if (!this.canForward) return null;
		this.cursor--;
		return this.cursor === -1 ? this.draft : (this.items[this.cursor] ?? null);
	}

	setMax(max: number): void {
		this.max = max;
		if (this.items.length > max) {
			this.items = this.items.slice(0, Math.max(0, max));
			this.onChange(this.items);
		}
		this.cursor = Math.min(this.cursor, this.items.length - 1);
	}

	/** Empties the history and returns what was in it, so it can be restored. */
	clear(): string[] {
		const old = this.items;
		this.items = [];
		this.cursor = -1;
		this.provisional = false;
		this.onChange(this.items);
		return old;
	}

	restore(items: readonly string[]): void {
		this.items = clean([...items, ...this.items]).slice(0, this.max);
		this.cursor = -1;
		this.onChange(this.items);
	}
}

function clean(items: readonly unknown[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const x of items) {
		if (typeof x !== "string") continue;
		const q = x.trim();
		if (!q || seen.has(q)) continue;
		seen.add(q);
		out.push(q);
	}
	return out;
}
