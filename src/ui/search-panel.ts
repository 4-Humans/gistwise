import { ItemView, Notice, Platform, setIcon, setTooltip, View } from "obsidian";
import { t } from "../i18n";
import type GistWisePlugin from "../main";
import { fitRows, watchRows } from "./fit";
import { bezier, Mover, times } from "./motion";
import { Anchor, anchorOf, openBox, placeBox, readAnchor } from "./place";
import { SearchView } from "./search-view";

const KEY_PLACE = "gistwise-place";
/** On phones only the folded magnifier is moved, so its place is kept apart from the panel's place on computers. */
const KEY_PLACE_PHONE = "gistwise-place-phone";
const KEY_COLLAPSED = "gistwise-collapsed";
const KEY_SEEN = "gistwise-seen";
const KEY_KEYBOARD = "gistwise-keyboard";
/** On phones: the hint that the magnifier can be held and moved was shown once. */
const KEY_DRAG_HINT = "gistwise-drag-hint";

/** On phones the magnifier is as big as Obsidian's own round buttons in the top bar; this when none is found. */
const FAB_PHONE = 40;
const WIDTH_ACTIVE = 760;
const BAR_HEIGHT = 48;
/** Computers: below the tab bar and the note's own header line, when no header is found. */
const DEFAULT_TOP_OFFSET = 88;
const DRAG_THRESHOLD = 4;
/** Computers: the height the open panel wants under its field's top; at the window's bottom it is shown higher for it (1.6.2). */
const OPEN_ROOM = 360;
/** Computers: a press on the panel's empty places carries it; on these it does not (what a press on them does is as in 1.6.1). */
const OWN_PRESS = "button, input, textarea, select, a, .gistwise-grip, .gistwise-field, .gistwise-item, .gistwise-results, .gistwise-builder";
/** On phones: how long the magnifier is held before it can be moved (100 ms of nothing, then the ring fills). */
const HOLD_MS = 450;
/** The ring starts this late, so a short tap does not light it. */
const RING_DELAY = 100;
/** Phones: Android cancels a long press over text a little before HOLD_MS; a cancel after this counts as held. */
const HOLD_CANCEL_MS = 390;
/** Phones: a finger that moves more than this while held is a swipe, not a hold. */
const HOLD_SLOP = 8;
/** On phones: the gap between Obsidian's top bar and the panel. */
const PHONE_GAP = 8;
/** On phones: the gap between the folded magnifier and Obsidian's bottom bar. */
const PHONE_FAB_GAP = 16;
/** Phones: how high Obsidian's bottom bar usually stands, until it has been seen once. */
const NAV_GUESS = 72;
/** Phones: how often and how many times to look again for the bottom bar while it is hidden or moving in. */
const NAV_RETRY_MS = 200;
const NAV_RETRIES = 10;
/** The field slides this far when it appears or goes. */
const SLIDE = 10;
/** Phones: a hidden on-screen keyboard can still leave a few pixels of difference. */
const KEYBOARD_MIN = 80;
/** Phones: the keyboard's share of the screen before its first height is known, upright and on its side. */
const KEYBOARD_GUESS = { tall: 0.38, wide: 0.62 };
/** Phones: how long a keyboard that was asked for is waited for. */
const KEYBOARD_WAIT_MS = 900;

/** The four forms on phones: 1 the button, 2 the field, 3 the panel (with results, 4, it only grows). */
type Form = "button" | "field" | "panel" | "hidden";

/**
 * The search panel.
 * On computers it shows only while searching: a search button in the header of every tab (and the hotkey,
 * the command, the ribbon button) opens it below the header; it can be dragged, and it goes away on Escape,
 * a click outside it or when a result opens.
 * On phones it has four forms: a magnifier at the bottom (it can be held and moved), a search field
 * under Obsidian's top bar, the panel, and the panel with results. A tap on the magnifier gives the field
 * without the keyboard; a tap in the field gives the panel and the keyboard; a tap outside goes one step back.
 */
export class SearchPanel {
	readonly el: HTMLElement;
	readonly view: SearchView;
	private fab: HTMLElement;
	private anchor: Anchor | null;
	private collapsed: boolean;
	private active = false;
	private justMoved = false;
	/** Computers: the open panel is shown higher than its place, for room (1.6.2). */
	private openRaised = false;
	/** Computers: the open panel was carried up or down by hand: it stays where it was put until it closes (1.6.2). */
	private handPlaced = false;
	/** A move that was pressed and not let go yet: stops it without keeping the new place (1.6.2). */
	private cancelMove: (() => void) | null = null;
	private readonly phone = Platform.isMobile;
	private readonly placeKey = Platform.isMobile ? KEY_PLACE_PHONE : KEY_PLACE;
	private fabSize = FAB_PHONE;
	/** Phones: the height of Obsidian's (or the theme's) search field, 0 until measured. */
	private fieldH = 0;
	private listFit: MutationObserver | null = null;
	/** Phones: the height of the screen under the top of Obsidian's bottom bar, last time the bar was seen. */
	private navGap: number | null = null;
	private navTimer: number | null = null;
	private navTries = 0;
	private navViewH = 0;
	private readonly mover = new Mover();
	/** The form on screen, to know where a move starts. */
	private shown: Form;
	/** The panel's height last time it was placed, so a change of results can be moved too. */
	private lastHeight = 0;
	private resizeObs: ResizeObserver | null = null;
	/** The rest of a tap that only folded the panel over the graph: kept away from the graph. */
	private swallowUntil = 0;
	/** Computers: the search buttons put in the tabs' headers. */
	private headerButtons = new Map<View, HTMLElement>();
	/** Phones: the ring's fade after the finger lets go. */
	private ringTimer: number | null = null;

	constructor(private plugin: GistWisePlugin) {
		const s = t();
		const host = plugin.app.workspace.containerEl;
		this.anchor = readAnchor(this.load(this.placeKey));
		this.collapsed = this.phone && this.load(KEY_COLLAPSED) === true;
		this.kbHeights = readKeyboard(this.load(KEY_KEYBOARD));

		this.el = host.createDiv({ cls: this.phone ? "gistwise-panel is-phone" : "gistwise-panel" });
		if (!this.phone) {
			const grip = this.el.createDiv({ cls: "gistwise-grip", attr: { "aria-hidden": "true" } });
			setTooltip(grip, s.panelMove, { delay: 600 });
			grip.addEventListener("pointerdown", (e) => this.armMove(e, grip));
			grip.addEventListener("dblclick", () => this.resetPlace());
		}

		this.view = new SearchView(plugin, this.el, {
			onOpened: () => this.deactivate(),
			onEscape: () => this.deactivate(),
			barEnd: (bar) => {
				const side = bar.createEl("button", { cls: "gistwise-icon-button gistwise-to-side clickable-icon", attr: { "aria-label": s.toSide } });
				setIcon(side, "panel-right");
				setTooltip(side, s.toSide);
				side.addEventListener("click", () => {
					const q = this.view.query;
					this.deactivate();
					void plugin.openSide(q);
				});
				const b = bar.createEl("button", { cls: "gistwise-icon-button gistwise-collapse clickable-icon", attr: { "aria-label": s.panelCollapse } });
				setIcon(b, "minimize");
				setTooltip(b, s.panelCollapse);
				b.addEventListener("click", () => this.collapse());
			},
		});
		this.view.input.addEventListener("focus", () => {
			// Phones: the keyboard is on its way. Its height comes a third of a second later, while the panel
			// is still opening; the panel is sized for the keyboard from the start (its height last time), so it does not jump.
			if (this.phone && this.realKeyboardHeight() === 0) this.expectKeyboard(true);
			this.activate();
		});
		this.view.input.addEventListener("blur", () => this.expectKeyboard(false));
		// A click anywhere on the panel that is not a button puts the cursor in the field.
		this.el.addEventListener("mousedown", (e) => {
			const target = e.target;
			if (!(target instanceof Element)) return;
			if (target.closest("button, input, .gistwise-grip, .gistwise-item, .gistwise-results")) return;
			e.preventDefault();
			// Computers: a press on an empty place may carry the panel; the cursor goes to the field when it is let go unmoved (armMove).
			if (!this.phone && !target.closest(OWN_PRESS)) return;
			this.view.focus();
		});
		// Computers: the panel is carried by its grip and by its empty places too, with the left button (1.6.2).
		if (!this.phone) {
			this.el.addEventListener("pointerdown", (e) => {
				const target = e.target;
				if (e.button !== 0 || !(target instanceof Element) || target.closest(OWN_PRESS)) return;
				this.armMove(e, this.el, () => this.view.focus());
			});
		}

		// Phones: the folded panel, a round button with a magnifier. It is a layer of its own, so the field
		// and the button can cross-fade. Named for screen readers by hidden text, not aria-label, so no tooltip
		// shows: the pulse already says "tap me".
		this.fab = host.createEl("button", { cls: "gistwise-fab is-phone", attr: { "aria-labelledby": "gistwise-fab-label" } });
		this.fab.createSpan({ cls: "gistwise-sr-only", text: s.panelExpand, attr: { id: "gistwise-fab-label" } });
		setIcon(this.fab.createSpan({ cls: "gistwise-fab-icon" }), "search");
		if (this.phone) {
			this.fab.addEventListener("pointerdown", (e) => this.armMove(e, this.fab));
			this.fab.addEventListener("click", () => {
				if (this.justMoved) return;
				this.expand();
			});
			this.fab.addEventListener("animationend", (e) => {
				if (e.animationName.startsWith("gistwise-pulse")) this.fab.removeClass("is-pulsing");
			});
		} else this.fab.hide();

		const doc = activeDocument;
		plugin.registerDomEvent(doc, "pointerdown", (e) => this.onOutside(e), { capture: true });
		if (this.phone) {
			// The rest of a tap that only folded the panel over the graph does not reach the graph.
			const rest: (keyof DocumentEventMap)[] = ["pointerup", "pointercancel", "pointermove", "mousedown", "mouseup", "click", "touchstart", "touchmove", "touchend", "contextmenu", "dblclick"];
			for (const type of rest) plugin.registerDomEvent(doc, type, (e: Event) => this.swallow(e), { capture: true });
			// While the magnifier is held, the system does not start selecting the text under the finger.
			const select: (keyof DocumentEventMap)[] = ["selectstart", "contextmenu"];
			for (const type of select)
				plugin.registerDomEvent(
					doc,
					type,
					(e: Event) => {
						if (this.fab.hasClass("is-holding") || this.coverHold) e.preventDefault();
					},
					{ capture: true },
				);
		}
		plugin.registerDomEvent(window, "resize", () => this.place());
		plugin.registerEvent(plugin.app.workspace.on("resize", () => this.place()));
		plugin.registerEvent(plugin.app.workspace.on("layout-change", () => {
			this.place();
			this.addHeaderButtons();
		}));
		plugin.registerEvent(
			plugin.app.workspace.on("css-change", () => {
				this.fieldH = 0;
				this.place();
			}),
		);
		// Phones: the keyboard shrinks the visible part of the screen, and each view has its own top bar.
		const vv = window.visualViewport;
		if (vv) plugin.registerDomEvent(vv as unknown as Window, "resize", () => this.place());
		// Android: the window keeps its height and Obsidian only sets --keyboard-height on the body as the keyboard comes and goes.
		if (this.phone) {
			let lastKh = this.keyboardHeight();
			const kbObs = new MutationObserver(() => {
				const kh = this.keyboardHeight();
				if (Math.abs(kh - lastKh) < 1) return;
				lastKh = kh;
				this.place();
			});
			// Obsidian writes it on <html>; the body is watched too, for themes and older versions.
			kbObs.observe(activeDocument.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
			kbObs.observe(activeDocument.body, { attributes: true, attributeFilter: ["style", "class"] });
			plugin.register(() => kbObs.disconnect());
		}
		if (this.phone) plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", () => window.setTimeout(() => this.place(), 0)));
		// Phones: the bottom bar slides back in after the keyboard goes; the magnifier follows it.
		if (this.phone)
			plugin.registerDomEvent(doc, "transitionend", (e) => {
				const target = e.target;
				if (target instanceof Node && target.instanceOf(Element) && target.closest(".mobile-navbar")) this.place();
			});
		// The panel's height follows its results: the change is moved, not jumped.
		this.resizeObs = new ResizeObserver(() => this.onResize());
		this.resizeObs.observe(this.el);

		this.shown = this.form();
		this.render();
		this.addHeaderButtons();
		// First start after the install, folded: a few beats show where the search is.
		if (this.load(KEY_SEEN) !== true) {
			this.save(KEY_SEEN, true);
			if (this.collapsed) this.pulse();
		}
	}

	/** The hotkey, the command, the ribbon button and the search button in a tab's header: the panel, with the cursor in the field. */
	open(): void {
		if (this.collapsed) {
			this.collapsed = false;
			this.save(KEY_COLLAPSED, false);
		}
		this.activate();
		// At once too, inside the tap itself: iPhones open the keyboard only then.
		this.view.focus();
		window.setTimeout(() => {
			this.view.focus();
			this.view.input.select();
		}, 0);
	}

	/** Phones: the magnifier opens the field, without the keyboard; a tap in the field opens the rest. */
	expand(): void {
		if (!this.collapsed) return;
		this.collapsed = false;
		this.save(KEY_COLLAPSED, false);
		this.render();
	}

	/** Phones: back to the magnifier. Computers: the panel goes away. The text in the field is kept. */
	collapse(): void {
		this.view.keep();
		if (!this.phone) {
			this.deactivate();
			return;
		}
		this.collapsed = true;
		this.save(KEY_COLLAPSED, true);
		this.active = false;
		this.view.input.blur();
		this.render();
		// Once, the first time it folds where it was never moved, say that it can be moved.
		if (!this.anchor && this.load(KEY_DRAG_HINT) !== true) {
			this.save(KEY_DRAG_HINT, true);
			new Notice(t().dragHint, 5000);
		}
	}

	resetPlace(): void {
		this.anchor = null;
		this.handPlaced = false;
		this.save(this.placeKey, null);
		this.place();
	}

	refresh(): void {
		if (this.active) this.view.refresh();
	}

	destroy(): void {
		// A press still held is dropped first: dropping it may start the ring's fade timer, cleared just below.
		this.mover.stop();
		this.cancelMove?.();
		if (this.navTimer !== null) window.clearTimeout(this.navTimer);
		if (this.ringTimer !== null) window.clearTimeout(this.ringTimer);
		if (this.kbTimer !== null) window.clearTimeout(this.kbTimer);
		this.resizeObs?.disconnect();
		this.listFit?.disconnect();
		for (const b of this.headerButtons.values()) b.remove();
		this.headerButtons.clear();
		activeDocument.body.style.removeProperty("--gistwise-bar-bottom");
		this.view.destroy();
		this.el.remove();
		this.fab.remove();
	}

	private activate(): void {
		if (this.active || this.collapsed) return;
		this.active = true;
		this.view.refresh();
		this.render();
	}

	private deactivate(): void {
		if (!this.active) return;
		this.view.keep();
		this.active = false;
		this.view.input.blur();
		this.render();
	}

	private pulse(): void {
		if (!this.phone) return;
		this.fab.removeClass("is-pulsing");
		// Restart the animation even if it ran a moment ago.
		void this.fab.offsetWidth;
		this.fab.addClass("is-pulsing");
	}

	private form(): Form {
		if (this.phone) return this.collapsed ? "button" : this.active ? "panel" : "field";
		return this.active ? "panel" : "hidden";
	}

	/** Puts the classes for the form now asked for, and moves from the form on screen to it. */
	private render(): void {
		const to = this.form();
		if (to !== "panel") {
			// Computers: closed, the open panel's own place counts again; a move still pressed is dropped (1.6.2).
			this.handPlaced = false;
			if (!this.phone) this.cancelMove?.();
		}
		const from = this.shown;
		this.view.setShortPlaceholder(this.phone || !this.active);
		if (from === to) {
			this.apply(to);
			this.place();
			return;
		}
		const tm = times(this.el);
		// The form on screen before the change, to close it with what it showed.
		const was = this.el.getBoundingClientRect();
		const barH = this.barHeight();
		this.shown = to;
		if (from === "panel" && (to === "field" || to === "button" || to === "hidden")) {
			// The panel closes over what it showed; the classes change after.
			const fade = to !== "field";
			if (to === "button") {
				this.apply("button", true);
				this.place();
				this.mover.clip(this.el, false, { h: barH }, tm, () => this.finish(to), true);
				this.fabIn(tm);
				return;
			}
			this.mover.clip(this.el, false, { h: to === "hidden" ? 0 : barH }, tm, () => this.finish(to), fade);
			return;
		}
		this.apply(to, false, from === "button");
		this.place();
		if (to === "panel") {
			// Opens from the field (phones) or from nothing (computers): what is seen grows from the field's height.
			const fromHidden = from === "hidden" || from === "button";
			this.mover.clip(this.el, true, { h: fromHidden ? Math.min(barH, was.height || barH) : barH }, tm, undefined, fromHidden);
			if (from === "button") this.fabOut(tm);
			this.lastHeight = this.el.getBoundingClientRect().height;
			return;
		}
		if (to === "field" && from === "button") {
			this.mover.fade([{ el: this.el, open: true, dy: -SLIDE }], tm, true);
			this.fabOut(tm);
			return;
		}
		if (to === "button" && from === "field") {
			// The field stays drawn while it slides up and fades; the magnifier comes in at the same time.
			this.apply("field");
			this.mover.fade([{ el: this.el, open: false, dy: -SLIDE }], tm, false, () => this.finish("button"));
			this.fabIn(tm);
			return;
		}
	}

	/** The end of a closing move: the classes of the new form. */
	private finish(to: Form): void {
		this.apply(to);
		this.place();
		if (to === "button") this.pulse();
	}

	/** The magnifier appears where the panel went (it is a layer of its own). */
	private fabIn(tm: ReturnType<typeof times>): void {
		this.fab.removeClass("is-gone");
		if (tm.outMs > 0) this.fab.animate([{ opacity: 0 }, { opacity: 1 }], { duration: tm.outMs, easing: tm.outEase });
	}

	/** The magnifier fades and shrinks a little as the field comes. */
	private fabOut(tm: ReturnType<typeof times>): void {
		if (tm.inMs <= 0) {
			this.fab.addClass("is-gone");
			return;
		}
		const a = this.fab.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(0.85)" }], { duration: tm.inMs, easing: tm.inEase });
		void a.finished.then(() => {
			if (!this.collapsed) this.fab.addClass("is-gone");
		}).catch(() => undefined);
	}

	/** The classes of a form. `keepPanel`: the panel stays drawn while it closes; `keepFab`: the magnifier is still fading out. */
	private apply(f: Form, keepPanel = false, keepFab = false): void {
		const panel = f === "panel" || keepPanel;
		this.el.toggleClass("is-collapsed", f === "button" && !keepPanel);
		this.el.toggleClass("is-hidden", f === "hidden");
		this.el.toggleClass("is-active", panel);
		this.el.toggleClass("is-field", f === "field");
		if (f === "button") this.fab.removeClass("is-gone");
		else if (!keepFab) this.fab.addClass("is-gone");
	}

	/** The results came, changed or went, or the keyboard moved: the panel's new height is moved to, not jumped to. */
	private onResize(): void {
		const h = this.el.getBoundingClientRect().height;
		const last = this.lastHeight;
		this.lastHeight = h;
		if (this.shown !== "panel" || this.mover.running || last <= 0 || Math.abs(h - last) < 1) return;
		const tm = times(this.el);
		if (h > last) {
			this.mover.clip(this.el, true, { h: last }, tm);
			return;
		}
		// Fewer results or less room: the panel keeps its old height while what is seen shrinks to the new one
		// (its room is held too, or the new, lower room would cut it at once).
		this.el.style.setProperty("height", `${last}px`);
		this.el.style.setProperty("max-height", `${last}px`);
		this.mover.clip(this.el, false, { h }, tm, () => {
			this.lastHeight = this.el.getBoundingClientRect().height;
		});
		this.mover.cleanup(() => {
			this.el.style.removeProperty("height");
			this.el.style.removeProperty("max-height");
			// The room may have changed meanwhile (the keyboard came): the list is fitted to it now.
			this.fitList();
		});
	}

	/** The height of the field's row, with the panel's padding above and below it. */
	private barHeight(): number {
		const bar = this.el.querySelector(".gistwise-bar");
		const r = this.el.getBoundingClientRect();
		if (!bar || r.height <= 0) return BAR_HEIGHT;
		const b = bar.getBoundingClientRect();
		return Math.max(24, Math.round(b.bottom - r.top + (b.top - r.top)));
	}

	// ── Taps outside ────────────────────────────────────────────────────

	/**
	 * A tap outside goes one step back: panel → field → magnifier on phones, panel → nothing on computers.
	 * Over the graph the tap only folds: the graph does not take it as a tap on a note.
	 */
	private onOutside(e: PointerEvent): void {
		if (this.phone && this.coverDown(e)) return;
		const target = e.target;
		if (!(target instanceof Node)) return;
		if (this.el.contains(target) || this.fab.contains(target)) return;
		const el = target.instanceOf(Element) ? target : null;
		if (this.fab.hasClass("is-raised") && el) this.fab.removeClass("is-raised");
		if (this.view.picking) return;
		// Menus, windows and lists opened from the panel close by themselves.
		if (el?.closest(".menu, .modal-container, .suggestion-container, .prompt, .gistwise-side, .gistwise-header-button")) return;
		const f = this.shown;
		if (f === "panel") this.deactivate();
		else if (this.phone && f === "field") this.collapse();
		else return;
		if (this.phone && el?.closest(".workspace-leaf-content[data-type='graph'], .workspace-leaf-content[data-type='localgraph']") && el.tagName === "CANVAS") {
			this.swallowUntil = Date.now() + 5000;
			e.stopImmediatePropagation();
			if (e.cancelable) e.preventDefault();
		}
	}

	private swallow(e: Event): void {
		if (Date.now() > this.swallowUntil) return;
		e.stopImmediatePropagation();
		if (e.cancelable) e.preventDefault();
		// The tap is over: what comes next is a new one.
		if (e.type === "click" || e.type === "pointercancel") this.swallowUntil = 0;
		else if (e.type === "pointerup" || e.type === "touchend") this.swallowUntil = Date.now() + 350;
	}

	// ── Phones: a magnifier something else covers ───────────────────────

	/** A hold on the place of a magnifier that a theme put under the note. */
	private coverHold = false;

	/**
	 * A theme may put the folded magnifier under the note's sheet. Holding on its place raises it
	 * (class is-raised, for the theme to bring it up); a tap outside puts it back. The first hold only raises.
	 */
	private coverDown(e: PointerEvent): boolean {
		if (this.shown !== "button" || this.fab.hasClass("is-raised") || e.button !== 0) return false;
		const target = e.target;
		if (!(target instanceof Node) || this.fab.contains(target) || this.el.contains(target)) return false;
		const r = this.fab.getBoundingClientRect();
		if (r.width <= 0 || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return false;
		const win = this.fab.win;
		const start = Date.now();
		const x0 = e.clientX;
		const y0 = e.clientY;
		this.coverHold = true;
		const timer = window.setTimeout(() => raise(), HOLD_MS);
		const raise = (): void => {
			stop();
			this.fab.addClass("is-raised");
			navigator.vibrate?.(10);
			win.getSelection()?.removeAllRanges();
			// The rest of the press does not reach the note.
			this.swallowUntil = Date.now() + 2000;
		};
		const move = (ev: PointerEvent): void => {
			if (ev.pointerId !== e.pointerId) return;
			if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > HOLD_SLOP) stop();
		};
		const end = (ev: PointerEvent): void => {
			if (ev.pointerId !== e.pointerId) return;
			// Android takes a long press over text away a little before the hold is full: that is a hold too.
			if (ev.type === "pointercancel" && Date.now() - start >= HOLD_CANCEL_MS) {
				window.clearTimeout(timer);
				raise();
				return;
			}
			stop();
		};
		const stop = (): void => {
			window.clearTimeout(timer);
			this.coverHold = false;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", end, true);
			win.removeEventListener("pointercancel", end, true);
		};
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", end, true);
		win.addEventListener("pointercancel", end, true);
		return true;
	}

	// ── Computers: a search button in each tab's header ─────────────────

	private addHeaderButtons(): void {
		if (this.phone) return;
		const s = t();
		const seen = new Set<View>();
		this.plugin.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (!(view instanceof ItemView) || view.getViewType() === "gistwise-side") return;
			seen.add(view);
			const old = this.headerButtons.get(view);
			if (old?.isConnected) return;
			const b = view.addAction("search", s.panelExpand, () => this.open());
			b.addClass("gistwise-header-button");
			this.headerButtons.set(view, b);
		});
		for (const [view, b] of this.headerButtons) {
			if (seen.has(view)) continue;
			b.remove();
			this.headerButtons.delete(view);
		}
	}

	// ── Where it stands ────────────────────────────────────────────────

	private width(): number {
		if (this.phone) return Math.max(0, window.innerWidth - 2 * this.edge());
		return Math.min(WIDTH_ACTIVE, window.innerWidth - 16);
	}

	/** Phones: the gap to the screen's edges, as Obsidian's own buttons and bars keep it. */
	private edge(): number {
		const v = parseFloat(activeDocument.body.win.getComputedStyle(activeDocument.body).getPropertyValue("--size-4-3"));
		return isFinite(v) && v > 0 ? v : 12;
	}

	/** Computers: the top center of the tab in front, just below its header. */
	private defaultAnchor(): Anchor {
		const ws = this.plugin.app.workspace.containerEl;
		const root = ws.querySelector(".mod-root") ?? ws;
		const r = root.getBoundingClientRect();
		const view = { w: window.innerWidth, h: window.innerHeight };
		const width = this.width();
		const header = ws.querySelector(".mod-root .workspace-leaf.mod-active .view-header");
		const hr = header?.getBoundingClientRect();
		const top = hr && hr.height > 0 ? hr.bottom + PHONE_GAP : r.top + DEFAULT_TOP_OFFSET;
		return anchorOf(r.left + r.width / 2 - width / 2, top, width, view);
	}

	/** Phones: the bottom of the top bar of the view in front (title, menu), or of the notes area's top. */
	private phoneTop(): number {
		const ws = this.plugin.app.workspace.containerEl;
		const root = ws.querySelector(".mod-root") ?? ws;
		const rootTop = root.getBoundingClientRect().top;
		const w = window.innerWidth;
		// The top bar of the note in front: the one in the notes area first, a closed drawer's bars aside
		// (they lie off the screen to the side), and never above the top of the notes area itself.
		const bars = Array.from(ws.querySelectorAll<HTMLElement>(".mod-root .workspace-leaf.mod-active .view-header, .mod-root .view-header, .workspace-leaf.mod-active .view-header"));
		for (const bar of bars) {
			const r = bar.getBoundingClientRect();
			if (r.height <= 0 || r.right <= 0 || r.left >= w) continue;
			// A scrolled note slides the bar up out of sight and back on a tap: the field goes where the bar
			// ends when it is in place (its place in the layout), not after it, so it does not jump with it.
			return Math.round(Math.max(r.bottom, layoutBottom(bar), rootTop) + PHONE_GAP);
		}
		return Math.round(rootTop + PHONE_GAP);
	}

	/** Phones: the on-screen keyboard is up. */
	private keyboard(): boolean {
		return this.keyboardTop() < window.innerHeight - KEYBOARD_MIN;
	}

	/** The keyboard's height as Obsidian gives it (--keyboard-height), 0 when there is none. */
	private keyboardHeight(): number {
		const kh = this.realKeyboardHeight();
		const key = window.innerWidth > window.innerHeight ? "wide" : "tall";
		if (kh > 0) {
			this.expectKeyboard(false);
			if (Math.abs((this.kbHeights[key] ?? 0) - kh) >= 1) {
				this.kbHeights[key] = kh;
				this.save(KEY_KEYBOARD, this.kbHeights);
			}
			return kh;
		}
		// On its way: as tall as it was last time in this position of the phone, or a usual share of the screen.
		return this.kbExpected ? (this.kbHeights[key] ?? Math.round(window.innerHeight * KEYBOARD_GUESS[key])) : 0;
	}

	private realKeyboardHeight(): number {
		const body = activeDocument.body;
		const kh = parseFloat(body.win.getComputedStyle(body).getPropertyValue("--keyboard-height"));
		return isFinite(kh) && kh > KEYBOARD_MIN ? kh : 0;
	}

	/** The keyboard's height last seen, upright and on its side; kept on this device. */
	private kbHeights: Partial<Record<"tall" | "wide", number>> = {};
	private kbExpected = false;
	private kbTimer: number | null = null;

	/** A keyboard is (or is no longer) on its way. One that does not come (a keyboard plugged in) is not waited for long. */
	private expectKeyboard(on: boolean): void {
		if (this.kbTimer !== null) window.clearTimeout(this.kbTimer);
		this.kbTimer = null;
		if (this.kbExpected === on) return;
		this.kbExpected = on;
		if (!on) return;
		this.kbTimer = window.setTimeout(() => {
			this.kbTimer = null;
			if (!this.kbExpected) return;
			this.kbExpected = false;
			this.place();
		}, KEYBOARD_WAIT_MS);
	}

	/**
	 * Phones: where the on-screen keyboard begins, from the top of the window (the window's height without one).
	 * iPhones shrink the visible part of the window; Android keeps the window's height and Obsidian only gives
	 * the keyboard's height, so it is taken off here.
	 */
	private keyboardTop(): number {
		const h = window.innerHeight;
		const vv = window.visualViewport;
		const seen = vv ? Math.min(h, vv.height + vv.offsetTop) : h;
		const kh = this.keyboardHeight();
		return Math.min(seen, kh > 0 ? h - kh : h);
	}

	/**
	 * Phones: the top of Obsidian's bottom bar (back, forward, new note, tabs, menu).
	 * While the bar is hidden (the keyboard is open) or still sliding in, its last known height is kept,
	 * and the bar is looked for again a few times, so the magnifier never lands on it.
	 */
	private phoneBottom(viewH: number): number {
		const bar = this.plugin.app.workspace.containerEl.doc.querySelector(".mobile-navbar");
		// The keyboard came or went: look for the bar afresh.
		if (viewH !== this.navViewH) {
			this.navViewH = viewH;
			this.navTries = 0;
		}
		if (bar) {
			const r = bar.getBoundingClientRect();
			if (r.height > 0 && r.top > viewH / 2 && r.bottom <= viewH + 1) {
				this.navGap = Math.max(0, viewH - Math.round(r.top));
				this.navTries = 0;
				return Math.round(r.top);
			}
			this.lookForNavbar();
		}
		return viewH - (this.navGap ?? (bar ? NAV_GUESS : 0));
	}

	private lookForNavbar(): void {
		if (this.navTimer !== null || this.navTries >= NAV_RETRIES) return;
		this.navTries++;
		this.navTimer = window.setTimeout(() => {
			this.navTimer = null;
			this.place();
		}, NAV_RETRY_MS);
	}

	/** Phones: the size of Obsidian's own buttons in the top bar (menu, sidebar), so the magnifier matches them. */
	private measureFab(): void {
		const ws = this.plugin.app.workspace.containerEl;
		let size = 0;
		for (const b of Array.from(ws.querySelectorAll(".workspace-leaf.mod-active .view-header .clickable-icon, .mod-root .view-header .clickable-icon"))) {
			const r = b.getBoundingClientRect();
			if (r.width > 0 && r.height > 0) size = Math.max(size, Math.round(Math.min(r.width, r.height)));
		}
		this.fabSize = size >= 28 && size <= 64 ? size : FAB_PHONE;
		this.fab.setCssProps({ "--gistwise-fab-size": `${this.fabSize}px` });
	}

	/**
	 * Phones: the field is as tall as a search field drawn by Obsidian and the theme (its own number, not ours),
	 * measured on a hidden one. Measured again when the theme or the font changes.
	 */
	private measureField(): void {
		const box = this.plugin.app.workspace.containerEl.createDiv({ cls: "search-input-container gistwise-probe-field" });
		const input = box.createEl("input", { type: "search" });
		const h = Math.round(input.getBoundingClientRect().height);
		box.remove();
		this.fieldH = h >= 24 && h <= 72 ? h : 40;
		this.el.setCssProps({ "--gistwise-field-h": `${this.fieldH}px` });
	}

	/** The results end on their last whole row; what is left below is not drawn. */
	private fitList(): void {
		const list = this.el.querySelector<HTMLElement>(".gistwise-results");
		if (!list) return;
		if (!this.listFit) this.listFit = watchRows(list, () => this.fitList());
		if (this.shown !== "panel") {
			list.style.removeProperty("max-height");
			return;
		}
		// The panel holds its old height while it shrinks: fitted once that is over (see onResize).
		if (this.el.style.getPropertyValue("max-height")) return;
		const room = this.phoneRoom;
		if (room) this.el.setCssProps({ "--gistwise-room": `${room.usual}px` });
		if (fitRows(list) || !room || room.most <= room.usual) return;
		// A low screen (a phone on its side): not even one result fits above Obsidian's bottom bar.
		// The panel may then lie over that bar, down to the screen's edge, so one result at least is seen whole.
		this.el.setCssProps({ "--gistwise-room": `${room.most}px` });
		fitRows(list);
	}

	/** Phones: the room under the field, as usual (above the bottom bar) and at most (over it, to the screen's edge). */
	private phoneRoom: { usual: number; most: number } | null = null;

	private place(): void {
		// The visible part of the window: on phones, without the on-screen keyboard.
		const vv = window.visualViewport;
		const view = { w: window.innerWidth, h: vv ? Math.min(window.innerHeight, vv.height + vv.offsetTop) : window.innerHeight };
		if (this.phone) {
			// Above the keyboard, whichever way the phone tells of it.
			view.h = Math.min(view.h, this.keyboardTop());
			this.measureFab();
			if (!this.fieldH) this.measureField();
			this.placeFab(view);
			const edge = this.edge();
			const top = this.phoneTop();
			const width = this.width();
			// The panel ends 12 px above Obsidian's bottom bar; with the keyboard up, above the keyboard.
			const keyboard = this.keyboard();
			const bottom = keyboard ? view.h - edge : this.phoneBottom(view.h) - edge;
			const usual = Math.max(BAR_HEIGHT, bottom - top);
			this.phoneRoom = { usual, most: keyboard ? usual : Math.max(usual, view.h - edge - top) };
			this.el.setCssProps({
				"--gistwise-left": `${edge}px`,
				"--gistwise-top": `${top}px`,
				"--gistwise-width": `${width}px`,
				"--gistwise-room": `${usual}px`,
			});
			// Themes and other plugins put their own things under the field: where its row ends.
			const body = activeDocument.body;
			if (this.shown === "field" || this.shown === "panel") body.style.setProperty("--gistwise-bar-bottom", `${top + this.barHeight()}px`);
			else body.style.removeProperty("--gistwise-bar-bottom");
			this.fitList();
			return;
		}
		const width = this.width();
		const anchor = this.anchor ?? this.defaultAnchor();
		if (this.shown !== "panel") this.handPlaced = false;
		// Open at the window's bottom, the panel is shown higher, so that its list has room; its place stays (1.6.2).
		const open = this.shown === "panel" && !this.handPlaced;
		const box = open ? openBox(anchor, width, BAR_HEIGHT, OPEN_ROOM, view) : placeBox(anchor, width, BAR_HEIGHT, view);
		this.openRaised = open && "raised" in box && box.raised === true;
		this.el.setCssProps({
			"--gistwise-left": `${box.left}px`,
			"--gistwise-top": `${box.top}px`,
			"--gistwise-width": `${width}px`,
			"--gistwise-room": `${box.room}px`,
		});
		this.fitList();
	}

	/** Phones: the magnifier, where it was put, or at the bottom center above Obsidian's bottom bar. */
	private placeFab(view: { w: number; h: number }): void {
		const size = this.fabSize;
		if (this.anchor) {
			const box = placeBox(this.anchor, size, size, view);
			this.fab.setCssProps({ "--gistwise-fab-left": `${box.left}px`, "--gistwise-fab-top": `${box.top}px` });
			return;
		}
		const left = Math.max(PHONE_GAP, Math.round((view.w - size) / 2));
		const top = Math.max(PHONE_GAP, this.phoneBottom(view.h) - PHONE_FAB_GAP - size);
		this.fab.setCssProps({ "--gistwise-fab-left": `${left}px`, "--gistwise-fab-top": `${top}px` });
	}

	/**
	 * Moving starts only after the pointer travels a few pixels, so a plain click still works.
	 * On phones the magnifier is first held for a moment: a tap opens the field, a quick swipe stays
	 * Obsidian's own gesture, and only a press that rests picks the magnifier up. The ring around it
	 * starts after 100 ms and fills by the time it is picked up; let go earlier, it fades where it stood.
	 * `onTap`: what a press let go without moving does (computers: the panel's empty places put the cursor in the field).
	 */
	private armMove(e: PointerEvent, handle: HTMLElement, onTap?: () => void): void {
		if (e.button !== 0) return;
		// A second finger while the first one holds the magnifier: the first gesture goes on, untouched.
		if (this.phone && !e.isPrimary) return;
		// An unfinished earlier press is dropped before this one sets its own marks.
		this.cancelMove?.();
		const win = handle.win;
		const startX = e.clientX;
		const startY = e.clientY;
		const target = this.phone ? this.fab : this.el;
		const rect = target.getBoundingClientRect();
		const width = rect.width;
		const hold = this.phone;
		const pressed = Date.now();
		let held = !hold;
		let moving = false;
		let left = rect.left;
		let top = rect.top;
		// While the finger rests, a ring fills around the magnifier; when it is full, the magnifier is picked up and grows.
		const pickUp = (): void => {
			held = true;
			this.justMoved = true;
			handle.addClass("is-moving");
			this.ringOff(handle, true);
			handle.addClass("is-lifted");
			navigator.vibrate?.(10);
		};
		if (hold) {
			if (this.ringTimer !== null) window.clearTimeout(this.ringTimer);
			handle.removeClass("is-ring-fading");
			handle.addClass("is-holding");
		}
		const timer = hold ? window.setTimeout(pickUp, HOLD_MS) : null;
		// While the magnifier is carried, the finger's moves are not Obsidian's swipes.
		const keep = (ev: TouchEvent): void => {
			if (held) {
				ev.stopPropagation();
				if (ev.cancelable) ev.preventDefault();
			}
		};
		const move = (ev: PointerEvent): void => {
			if (ev.pointerId !== e.pointerId) return;
			const far = Math.hypot(ev.clientX - startX, ev.clientY - startY) >= DRAG_THRESHOLD * (hold ? 2 : 1);
			if (!held) {
				// Moved before the press rested: not a pick-up.
				if (far) stop();
				return;
			}
			if (!moving) {
				if (!far && !hold) return;
				moving = true;
				target.addClass("is-moving");
			}
			ev.preventDefault();
			const view = { w: window.innerWidth, h: window.innerHeight };
			left = Math.min(Math.max(0, rect.left + ev.clientX - startX), Math.max(0, view.w - width));
			top = Math.min(Math.max(0, rect.top + ev.clientY - startY), Math.max(0, view.h - rect.height));
			if (this.phone) this.fab.setCssProps({ "--gistwise-fab-left": `${left}px`, "--gistwise-fab-top": `${top}px` });
			else this.el.setCssProps({ "--gistwise-left": `${left}px`, "--gistwise-top": `${top}px` });
		};
		const stop = (): void => {
			if (timer !== null) window.clearTimeout(timer);
			// Put down: it settles back to its size with a small spring; the ring fades where it stood.
			if (hold && !held) this.ringOff(handle, false, Date.now() - pressed);
			handle.removeClass("is-holding");
			handle.removeClass("is-lifted");
			win.removeEventListener("pointermove", move);
			win.removeEventListener("pointerup", end);
			win.removeEventListener("pointercancel", end);
			win.removeEventListener("touchmove", keep, true);
			if (this.cancelMove === cancel) this.cancelMove = null;
		};
		// Dropped before it is let go (the panel closes, the plugin is turned off): no new place, no tap.
		const cancel = (): void => {
			stop();
			target.removeClass("is-moving");
			this.justMoved = false;
		};
		const end = (ev: PointerEvent): void => {
			if (ev.pointerId !== e.pointerId) return;
			// Android takes a long press away a little before the hold is full: that is a hold too.
			if (hold && !held && ev.type === "pointercancel" && Date.now() - pressed >= HOLD_CANCEL_MS) {
				pickUp();
				this.justMoved = true;
			}
			stop();
			if (!held) return;
			target.removeClass("is-moving");
			if (!moving) {
				// Held but not moved: the tap that follows does not open the search.
				window.setTimeout(() => (this.justMoved = false), 300);
				if (ev.type === "pointerup") onTap?.();
				return;
			}
			// Cut off by the system (a call, a system gesture): it goes back where it was.
			if (ev.type === "pointercancel") {
				window.setTimeout(() => (this.justMoved = false), 300);
				this.place();
				return;
			}
			this.justMoved = true;
			// The click, if any, comes right after pointerup.
			window.setTimeout(() => (this.justMoved = false), 300);
			const anchor = anchorOf(left, top, width, { w: window.innerWidth, h: window.innerHeight });
			if (!this.phone && this.shown === "panel") {
				// The open panel shown higher than its place: carried only sideways, its place keeps its height (1.6.2).
				// Carried up or down: it stays where it was put until it closes.
				if (Math.abs(top - rect.top) >= DRAG_THRESHOLD) this.handPlaced = true;
				else if (this.openRaised) anchor.top = (this.anchor ?? this.defaultAnchor()).top;
			}
			this.anchor = anchor;
			this.save(this.placeKey, this.anchor);
			// Found it without the hint: no need to show it.
			if (this.phone) this.save(KEY_DRAG_HINT, true);
			this.place();
		};
		win.addEventListener("pointermove", move);
		win.addEventListener("pointerup", end);
		win.addEventListener("pointercancel", end);
		if (hold) win.addEventListener("touchmove", keep, { capture: true, passive: false });
		this.cancelMove = cancel;
	}

	/**
	 * The ring lets go: it stays at the angle it had reached and fades (250 ms ease-in).
	 * `full`: it had closed (the magnifier was picked up). `heldMs`: how long the finger rested.
	 */
	private ringOff(handle: HTMLElement, full: boolean, heldMs = 0): void {
		const tm = times(this.el);
		let angle = 360;
		if (!full) {
			const x = tm.inMs > 0 ? (heldMs - RING_DELAY) / tm.inMs : 1;
			angle = x <= 0 ? 0 : Math.round(360 * easeOutish(Math.min(1, x)));
		}
		handle.removeClass("is-holding");
		if (angle <= 0 || tm.outMs <= 0) return;
		handle.setCssProps({ "--gistwise-ring-at": `${angle}deg` });
		handle.addClass("is-ring-fading");
		if (this.ringTimer !== null) window.clearTimeout(this.ringTimer);
		this.ringTimer = window.setTimeout(() => {
			this.ringTimer = null;
			handle.removeClass("is-ring-fading");
		}, tm.outMs + 40);
	}

	/** Kept on this device for this vault, not in the vault's files. */
	private load(key: string): unknown {
		try {
			return this.plugin.app.loadLocalStorage(key) as unknown;
		} catch {
			return null;
		}
	}

	private save(key: string, value: unknown): void {
		try {
			this.plugin.app.saveLocalStorage(key, value);
		} catch {
			// Storage can be unavailable; the panel then simply forgets its place.
		}
	}
}

/** The ring's curve, cubic-bezier(0.33, 1, 0.68, 1): where the arc stood after a share `x` of the time. */
const easeOutish = bezier(0.33, 1, 0.68, 1);

/** Where an element ends in the layout, without the shifts (transforms) it or its parents have now. */
function layoutBottom(el: HTMLElement): number {
	let y = el.offsetTop + el.offsetHeight;
	for (let p = el.offsetParent; p && p.instanceOf(HTMLElement); p = p.offsetParent) y += p.offsetTop + p.clientTop - p.scrollTop;
	return y;
}

/** Keyboard heights kept from an earlier session; anything odd is dropped. */
function readKeyboard(v: unknown): Partial<Record<"tall" | "wide", number>> {
	const out: Partial<Record<"tall" | "wide", number>> = {};
	if (!v || typeof v !== "object") return out;
	for (const k of ["tall", "wide"] as const) {
		const n = (v as Record<string, unknown>)[k];
		if (typeof n === "number" && isFinite(n) && n > KEYBOARD_MIN && n < 4000) out[k] = n;
	}
	return out;
}
