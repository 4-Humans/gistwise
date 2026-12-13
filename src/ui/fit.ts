/**
 * A scrolling list ends on its last row that is seen whole: a row cut in half reads as a mistake.
 * What is left below goes to whatever follows the list (the preview in the side panel, nothing in the panel).
 * Rows have different heights, so the real rows are measured; CSS alone cannot do it.
 */
export function fitRows(list: HTMLElement): void {
	list.style.removeProperty("max-height");
	const avail = list.clientHeight;
	// Everything is seen: nothing to cap.
	if (avail <= 0 || list.scrollHeight <= avail + 0.5) return;
	const top = list.getBoundingClientRect().top - list.scrollTop;
	let best = 0;
	for (const row of Array.from(list.children)) {
		if (!row.instanceOf(HTMLElement) || row.offsetParent === null) continue;
		const bottom = row.getBoundingClientRect().bottom - top;
		if (bottom > avail + 0.5) break;
		best = bottom;
	}
	if (best > 0 && best < avail - 0.5) list.style.setProperty("max-height", `${Math.ceil(best)}px`);
}

/** Fits the list again whenever its rows change. Returns the observer, to be disconnected. */
export function watchRows(list: HTMLElement, fit: () => void): MutationObserver {
	const mo = new MutationObserver(() => fit());
	mo.observe(list, { childList: true });
	return mo;
}
