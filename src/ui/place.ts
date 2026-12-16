/**
 * Where the search panel stands. Kept as shares of the window, so the panel stays in the same
 * spot when the window gets bigger or smaller. Pure math, no DOM.
 */
export interface Anchor {
	/** The middle of the panel, as a share of the window's width. */
	cx: number;
	/** The top of the panel, as a share of the window's height. */
	top: number;
}

export interface Box {
	left: number;
	top: number;
	/** Height left below the top, so long results never go past the window's edge. */
	room: number;
}

const MARGIN = 8;

/**
 * A computer's open panel: at its place when there is room below the field for the open panel,
 * otherwise shown higher, just as much as the open panel needs (never past the window's top).
 * The anchor, the place the panel is kept at, is not changed: closed and opened again, the panel
 * starts from its place. `openRoom` is the height the open panel wants; in a low window it gets
 * what the window has, but never less than the field's row.
 */
export function openBox(anchor: Anchor, width: number, barHeight: number, openRoom: number, view: { w: number; h: number }): Box & { raised: boolean } {
	const box = placeBox(anchor, width, barHeight, view);
	const h = Math.max(0, view.h);
	const want = Math.max(barHeight, Math.min(openRoom, h - 2 * MARGIN));
	if (box.room >= want) return { ...box, raised: false };
	const top = Math.max(0, Math.round(h - MARGIN - want));
	return { left: box.left, top, room: Math.max(barHeight, Math.round(h - top - MARGIN)), raised: top < box.top };
}

/** The panel's box for an anchor, kept inside the window with its field always in reach. */
export function placeBox(anchor: Anchor, width: number, barHeight: number, view: { w: number; h: number }): Box {
	const w = Math.max(0, view.w);
	const h = Math.max(0, view.h);
	const maxLeft = Math.max(MARGIN, w - width - MARGIN);
	const left = clamp(anchor.cx * w - width / 2, MARGIN, maxLeft);
	const maxTop = Math.max(0, h - barHeight - MARGIN);
	const top = clamp(anchor.top * h, 0, maxTop);
	return { left: Math.round(left), top: Math.round(top), room: Math.max(barHeight, Math.round(h - top - MARGIN)) };
}

/** The anchor for a panel whose left top corner was moved to (left, top). */
export function anchorOf(left: number, top: number, width: number, view: { w: number; h: number }): Anchor {
	return {
		cx: view.w > 0 ? clamp((left + width / 2) / view.w, 0, 1) : 0.5,
		top: view.h > 0 ? clamp(top / view.h, 0, 1) : 0,
	};
}

/** A saved anchor, or null when what was saved is not one. */
export function readAnchor(v: unknown): Anchor | null {
	if (typeof v !== "object" || v === null) return null;
	const { cx, top } = v as Record<string, unknown>;
	if (typeof cx !== "number" || typeof top !== "number" || !isFinite(cx) || !isFinite(top)) return null;
	return { cx: clamp(cx, 0, 1), top: clamp(top, 0, 1) };
}

function clamp(x: number, lo: number, hi: number): number {
	return Math.min(Math.max(x, lo), Math.max(lo, hi));
}
