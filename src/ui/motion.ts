/**
 * Moves between the forms of the search panel (button, field, panel, panel with results) with one
 * time and one curve, as the theme's own sheets: opening 350 ms on a fast-start curve, closing 250 ms ease-in.
 * Themes set the times and curves with --gistwise-motion-in / --gistwise-motion-out and
 * --gistwise-ease-in / --gistwise-ease-out; 0ms (or the system's "reduce motion") turns movement off.
 *
 * Nothing is resized frame by frame: the panel stands at its final size at once and only what is seen of it
 * changes (a clip), its outer shadow goes on its own layer, and the button and the field only fade and shift.
 * While a move runs, the panel has the class is-opening or is-closing, so a theme can follow it.
 */

export interface Times {
	inMs: number;
	outMs: number;
	inEase: string;
	outEase: string;
}

const IN_MS = 350;
const OUT_MS = 250;
const IN_EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
const OUT_EASE = "cubic-bezier(0.42, 0, 1, 1)";

function ms(v: string, d: number): number {
	const x = parseFloat(v);
	if (!v.trim() || isNaN(x)) return d;
	return v.trim().endsWith("ms") ? x : v.trim().endsWith("s") ? x * 1000 : x;
}

/** The times of the theme (or the plugin's own), and none when the system asks for less motion. */
export function times(el: HTMLElement): Times {
	const cs = el.win.getComputedStyle(el);
	const reduce = el.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
	return {
		inMs: reduce ? 0 : ms(cs.getPropertyValue("--gistwise-motion-in"), IN_MS),
		outMs: reduce ? 0 : ms(cs.getPropertyValue("--gistwise-motion-out"), OUT_MS),
		inEase: cs.getPropertyValue("--gistwise-ease-in").trim() || IN_EASE,
		outEase: cs.getPropertyValue("--gistwise-ease-out").trim() || OUT_EASE,
	};
}

/** A cubic Bézier curve as a function of the share of time (0..1). */
export function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;
	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;
	const X = (t: number): number => ((ax * t + bx) * t + cx) * t;
	const Y = (t: number): number => ((ay * t + by) * t + cy) * t;
	const dX = (t: number): number => (3 * ax * t + 2 * bx) * t + cx;
	return (x: number): number => {
		let t = x;
		for (let i = 0; i < 8; i++) {
			const d = dX(t);
			if (Math.abs(d) < 1e-6) break;
			t -= (X(t) - x) / d;
		}
		return Y(Math.min(1, Math.max(0, t)));
	};
}

const KEYWORDS: Record<string, [number, number, number, number]> = {
	linear: [0, 0, 1, 1],
	ease: [0.25, 0.1, 0.25, 1],
	"ease-in": [0.42, 0, 1, 1],
	"ease-out": [0, 0, 0.58, 1],
	"ease-in-out": [0.42, 0, 0.58, 1],
};

/** A CSS timing curve (a keyword or cubic-bezier(…)) as a function; anything else gives the opening curve. */
export function curve(ease: string): (x: number) => number {
	const m = /cubic-bezier\(([^)]+)\)/.exec(ease);
	const nums = m ? m[1].split(",").map((v) => parseFloat(v)) : KEYWORDS[ease.trim()];
	if (nums && nums.length === 4 && nums.every((v) => Number.isFinite(v))) return bezier(nums[0], nums[1], nums[2], nums[3]);
	return bezier(0.33, 1, 0.68, 1);
}

/** What a move needs from a running animation: to be waited for and to be stopped. */
interface Running {
	finished: Promise<unknown>;
	cancel(): void;
}

/**
 * A clip set frame by frame from a script. Phones' WebView does not draw a clip animated with animate()
 * on a part that blurs what lies behind it (a glass theme); a style set each frame it draws.
 */
function frameClip(el: HTMLElement, from: number[], to: number[], d: number, ease: string, radius: string): Running {
	const win = el.win;
	const f = curve(ease);
	const t0 = win.performance.now();
	let raf = 0;
	let resolve: () => void = () => {};
	let reject: (e: unknown) => void = () => {};
	const finished = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	const set = (p: number): void => {
		const v = from.map((a, i) => a + (to[i] - a) * p);
		el.style.setProperty("clip-path", `inset(${v[0]}px ${v[1]}px ${v[2]}px ${v[3]}px round ${radius})`);
	};
	const step = (now: number): void => {
		const x = Math.min(1, (now - t0) / d);
		set(f(x));
		if (x < 1) raf = win.requestAnimationFrame(step);
		else resolve();
	};
	set(0);
	raf = win.requestAnimationFrame(step);
	return {
		finished,
		cancel(): void {
			win.cancelAnimationFrame(raf);
			el.style.removeProperty("clip-path");
			reject(new Error("cancelled"));
		},
	};
}

/** The parts of a box shadow, split at the commas between them. */
function shadowParts(bs: string): string[] {
	if (!bs || bs === "none") return [];
	const parts: string[] = [];
	let depth = 0;
	let cur = "";
	for (const ch of bs) {
		if (ch === "(") depth++;
		else if (ch === ")") depth--;
		if (ch === "," && depth === 0) {
			parts.push(cur.trim());
			cur = "";
		} else cur += ch;
	}
	parts.push(cur.trim());
	return parts.filter(Boolean);
}

/**
 * One move of the panel at a time. A new one stops the old where it is.
 */
export class Mover {
	private anims: Running[] = [];
	private after: (() => void)[] = [];
	private token = 0;

	get running(): boolean {
		return this.anims.length > 0;
	}

	/** Stops what runs and puts every temporary change back. */
	stop(): void {
		this.token++;
		const anims = this.anims;
		const after = this.after;
		this.anims = [];
		this.after = [];
		for (const a of anims) {
			try {
				a.cancel();
			} catch {
				// Already gone with its element.
			}
		}
		for (const f of after) f();
	}

	/** Something to put back when the move ends or is stopped (call right after starting it). */
	cleanup(f: () => void): void {
		if (this.anims.length === 0) f();
		else this.after.push(f);
	}

	/** Runs the animations; `done` follows once all have finished (not if they were stopped). */
	private run(list: (Running | null)[], done?: () => void): void {
		const mine = this.token;
		const real = list.filter((a): a is Running => a !== null);
		this.anims.push(...real);
		if (real.length === 0) {
			const after = this.after;
			this.after = [];
			for (const f of after) f();
			done?.();
			return;
		}
		void Promise.all(real.map((a) => a.finished))
			.then(() => {
				if (mine !== this.token) return;
				// Held at their end until now ("fill: both"); what they showed is put right by `done` in the same frame.
				for (const a of this.anims) {
					try {
						a.cancel();
					} catch {
						// Gone with its element.
					}
				}
				this.anims = [];
				const after = this.after;
				this.after = [];
				for (const f of after) f();
				done?.();
			})
			.catch(() => {
				// Cancelled: stop() has put things back.
			});
	}

	/** A class for the time of the move. */
	private mark(el: HTMLElement, cls: string): void {
		el.addClass(cls);
		this.after.push(() => el.removeClass(cls));
	}

	/**
	 * What is seen of `el` grows (open) or shrinks (close) between `from` and its whole box, top edge fixed.
	 * `from` is the height in pixels seen at the small end, `width` (optional) the width seen there, centered.
	 * For closing, `el` must still show what it showed; `done` changes it after.
	 */
	clip(el: HTMLElement, open: boolean, from: { h: number; w?: number }, t: Times, done?: () => void, fade = false): void {
		this.stop();
		const d = open ? t.inMs : t.outMs;
		const ease = open ? t.inEase : t.outEase;
		const r = el.getBoundingClientRect();
		if (d <= 0 || r.height <= 0) {
			done?.();
			return;
		}
		const cs = el.win.getComputedStyle(el);
		const R = cs.borderTopLeftRadius || "0px";
		const dy = Math.max(0, r.height - from.h);
		const dx = from.w !== undefined ? Math.max(0, (r.width - from.w) / 2) : 0;
		if (dy < 1 && dx < 1 && !fade) {
			done?.();
			return;
		}
		this.mark(el, open ? "is-opening" : "is-closing");
		const small = `inset(0px ${dx}px ${dy}px ${dx}px round ${R})`;
		const big = `inset(0px 0px 0px 0px round ${R})`;
		const frames = open ? [{ clipPath: small }, { clipPath: big }] : [{ clipPath: big }, { clipPath: small }];
		const opt: KeyframeAnimationOptions = { duration: d, easing: ease, fill: "both" };
		const glass = [cs.backdropFilter, cs.getPropertyValue("-webkit-backdrop-filter")].some((v) => !!v && v !== "none");
		const list: (Running | null)[] = [];
		if (glass) {
			const a = [0, dx, dy, dx];
			const b = [0, 0, 0, 0];
			list.push(frameClip(el, open ? a : b, open ? b : a, d, ease, R));
			this.after.push(() => el.style.removeProperty("clip-path"));
		} else {
			// The first frame from a style set now: some WebViews draw a frame before an animation made
			// during layout (a ResizeObserver) takes effect, and the panel flashed at its new size.
			el.style.setProperty("clip-path", open ? small : big);
			this.after.push(() => el.style.removeProperty("clip-path"));
			list.push(el.animate(frames, opt));
		}
		if (fade) list.push(el.animate(open ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], opt));
		// The outer shadow on a layer of its own: the clip would cut it off. Its top and sides stay, as the panel's edge does.
		const parts = shadowParts(cs.boxShadow);
		const shadow = parts.filter((p) => !/\binset\b/.test(p)).join(", ");
		const inner = parts.filter((p) => /\binset\b/.test(p)).join(", ") || "none";
		const host = el.parentElement;
		if (shadow && host) {
			// Made in the panel's own parent (its own window too), then set just before the panel.
			const shade = host.createDiv({ cls: "gistwise-shade" });
			host.insertBefore(shade, el);
			const reach = 64;
			shade.setCssProps({
				"--gistwise-shade-left": `${r.left}px`,
				"--gistwise-shade-top": `${r.top}px`,
				"--gistwise-shade-width": `${r.width}px`,
				"--gistwise-shade-height": `${r.height}px`,
				"--gistwise-shade-radius": cs.borderRadius,
				"--gistwise-shade-shadow": shadow,
				"--gistwise-shade-z": cs.zIndex,
			});
			const prev = el.style.getPropertyValue("box-shadow");
			const prevPrio = el.style.getPropertyPriority("box-shadow");
			el.style.setProperty("box-shadow", inner, "important");
			this.after.push(() => {
				shade.remove();
				if (prev) el.style.setProperty("box-shadow", prev, prevPrio);
				else el.style.removeProperty("box-shadow");
			});
			const sSmall = `inset(${-reach}px ${dx - reach}px ${dy}px ${dx - reach}px)`;
			const sBig = `inset(${-reach}px ${-reach}px ${-reach}px ${-reach}px)`;
			list.push(shade.animate(open ? [{ clipPath: sSmall }, { clipPath: sBig }] : [{ clipPath: sBig }, { clipPath: sSmall }], opt));
			if (fade) list.push(shade.animate(open ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], opt));
		}
		this.run(list, done);
	}

	/**
	 * A small part appears or goes: it fades and moves by `dy` pixels (and scales to `scale` on the far end).
	 * Opening: from the far end to its place. Closing: from its place to the far end, then `done`.
	 */
	fade(els: { el: HTMLElement; open: boolean; dy?: number; scale?: number }[], t: Times, open: boolean, done?: () => void): void {
		this.stop();
		const d = open ? t.inMs : t.outMs;
		const ease = open ? t.inEase : t.outEase;
		if (d <= 0) {
			done?.();
			return;
		}
		const list: Running[] = [];
		for (const x of els) {
			const far = { opacity: 0, transform: `translateY(${x.dy ?? 0}px) scale(${x.scale ?? 1})` };
			const near = { opacity: 1, transform: "translateY(0px) scale(1)" };
			this.mark(x.el, x.open ? "is-opening" : "is-closing");
			list.push(x.el.animate(x.open ? [far, near] : [near, far], { duration: d, easing: ease, fill: "both" }));
		}
		this.run(list, done);
	}
}
