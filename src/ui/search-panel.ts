import { Notice, Platform, setIcon, setTooltip } from "obsidian";
import { t } from "../i18n";
import type GistWisePlugin from "../main";
import { Anchor, anchorOf, placeBox, readAnchor } from "./place";
import { SearchView } from "./search-view";

const KEY_PLACE = "gistwise-place";
/** On phones only the folded magnifier is moved, so its place is kept apart from the panel's place on computers. */
const KEY_PLACE_PHONE = "gistwise-place-phone";
const KEY_COLLAPSED = "gistwise-collapsed";
const KEY_SEEN = "gistwise-seen";
/** On phones: the hint that the magnifier can be held and moved was shown once. */
const KEY_DRAG_HINT = "gistwise-drag-hint";

const WIDTH_COLLAPSED = 30;
/** On phones the magnifier is as big as Obsidian's own round buttons in the top bar; this when none is found. */
const FAB_PHONE = 40;
const WIDTH_IDLE = 360;
const WIDTH_ACTIVE = 760;
const BAR_HEIGHT = 48;
/** Below the tab bar and the note's own header line, so the panel does not cover tabs or the note's title bar. */
const DEFAULT_TOP_OFFSET = 88;
const DRAG_THRESHOLD = 4;
/** On phones: how long the magnifier is held before it can be moved. */
const HOLD_MS = 450;
/** On phones: the gap between Obsidian's top bar and the panel, and around the panel. */
const PHONE_GAP = 8;
/** On phones: the gap between the folded magnifier and Obsidian's bottom bar. */
const PHONE_FAB_GAP = 16;
/** Phones: how high Obsidian's bottom bar usually stands, until it has been seen once. */
const NAV_GUESS = 72;
/** Phones: how often and how many times to look again for the bottom bar while it is hidden or moving in. */
const NAV_RETRY_MS = 200;
const NAV_RETRIES = 10;

/**
 * The search panel: always on screen, at the top center by default.
 * Resting, it is a small field; typing opens the results below it; it can be dragged anywhere
 * and folded into a round button with a magnifier.
 * On phones it stands across the screen under Obsidian's top bar, and its results end above the
 * on-screen keyboard; folded, it is a magnifier at the bottom center, just above Obsidian's bottom bar,
 * that can be dragged anywhere.
 */
export class SearchPanel {
	readonly el: HTMLElement;
	readonly view: SearchView;
	private fab: HTMLElement;
	private anchor: Anchor | null;
	private collapsed: boolean;
	private active = false;
	private justMoved = false;
	private readonly phone = Platform.isMobile;
	private readonly placeKey = Platform.isMobile ? KEY_PLACE_PHONE : KEY_PLACE;
	private fabSize = FAB_PHONE;
	/** Phones: the height of the screen under the top of Obsidian's bottom bar, last time the bar was seen. */
	private navGap: number | null = null;
	private navTimer: number | null = null;
	private navTries = 0;
	private navViewH = 0;

	constructor(private plugin: GistWisePlugin) {
		const s = t();
		const host = plugin.app.workspace.containerEl;
		this.anchor = readAnchor(this.load(this.placeKey));
		this.collapsed = this.load(KEY_COLLAPSED) === true;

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
		this.view.input.addEventListener("focus", () => this.activate());
		// A click anywhere on the panel that is not a button puts the cursor in the field.
		this.el.addEventListener("mousedown", (e) => {
			const target = e.target;
			if (this.collapsed || !(target instanceof Element)) return;
			if (target.closest("button, input, .gistwise-grip, .gistwise-item, .gistwise-results")) return;
			e.preventDefault();
			this.view.focus();
		});

		// The folded panel: a small round button with a magnifier.
		// Named for screen readers by hidden text, not aria-label, so no tooltip shows: the pulse already says "click me".
		this.fab = this.el.createEl("button", { cls: "gistwise-fab", attr: { "aria-labelledby": "gistwise-fab-label" } });
		this.fab.createSpan({ cls: "gistwise-sr-only", text: s.panelExpand, attr: { id: "gistwise-fab-label" } });
		setIcon(this.fab.createSpan({ cls: "gistwise-fab-icon" }), "search");
		this.fab.addEventListener("pointerdown", (e) => this.armMove(e, this.fab));
		this.fab.addEventListener("click", () => {
			if (this.justMoved) return;
			this.open();
		});
		this.fab.addEventListener("animationend", () => this.fab.removeClass("is-pulsing"));

		plugin.registerDomEvent(activeDocument, "pointerdown", (e) => {
			if (!this.active || this.view.picking) return;
			const target = e.target;
			if (target instanceof Node && this.el.contains(target)) return;
			// The profile list opens as a menu outside the panel: choosing in it keeps the panel open.
			if (target instanceof Element && target.closest(".menu")) return;
			this.deactivate();
		});
		plugin.registerDomEvent(window, "resize", () => this.place());
		plugin.registerEvent(plugin.app.workspace.on("resize", () => this.place()));
		plugin.registerEvent(plugin.app.workspace.on("layout-change", () => this.place()));
		// Phones: the keyboard shrinks the visible part of the screen, and each view has its own top bar.
		const vv = window.visualViewport;
		if (vv) plugin.registerDomEvent(vv as unknown as Window, "resize", () => this.place());
		if (this.phone) plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", () => window.setTimeout(() => this.place(), 0)));
		// Phones: the bottom bar slides back in after the keyboard goes; the magnifier follows it.
		if (this.phone)
			plugin.registerDomEvent(activeDocument, "transitionend", (e) => {
				const t = e.target;
				if (t instanceof Node && t.instanceOf(Element) && t.closest(".mobile-navbar")) this.place();
			});

		this.render();
		// First start after the install, folded: a few beats show where the search is.
		if (this.load(KEY_SEEN) !== true) {
			this.save(KEY_SEEN, true);
			if (this.collapsed) this.pulse();
		}
	}

	/** The hotkey, the command and the ribbon button: unfold if needed and put the cursor in the field. */
	open(): void {
		if (this.collapsed) {
			this.collapsed = false;
			this.save(KEY_COLLAPSED, false);
		}
		this.activate();
		this.render();
		// At once too, inside the tap itself: iPhones open the keyboard only then.
		this.view.focus();
		window.setTimeout(() => {
			this.view.focus();
			this.view.input.select();
		}, 0);
	}

	collapse(): void {
		this.view.keep();
		this.collapsed = true;
		this.save(KEY_COLLAPSED, true);
		this.deactivate();
		this.render();
		// The button pulses where the panel went (hint 3: where it came from and where it went).
		this.pulse();
		// Phones: once, the first time it folds where it was never moved, say that it can be moved.
		if (this.phone && !this.anchor && this.load(KEY_DRAG_HINT) !== true) {
			this.save(KEY_DRAG_HINT, true);
			new Notice(t().dragHint, 5000);
		}
	}

	resetPlace(): void {
		this.anchor = null;
		this.save(this.placeKey, null);
		this.place();
	}

	refresh(): void {
		if (this.active) this.view.refresh();
	}

	destroy(): void {
		if (this.navTimer !== null) window.clearTimeout(this.navTimer);
		this.view.destroy();
		this.el.remove();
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
		this.fab.removeClass("is-pulsing");
		// Restart the animation even if it ran a moment ago.
		void this.fab.offsetWidth;
		this.fab.addClass("is-pulsing");
	}

	private render(): void {
		this.view.setShortPlaceholder(!this.active);
		this.el.toggleClass("is-collapsed", this.collapsed);
		this.el.toggleClass("is-active", this.active && !this.collapsed);
		this.place();
	}

	private width(): number {
		if (this.collapsed) return this.phone ? this.fabSize : WIDTH_COLLAPSED;
		if (this.phone) return Math.min(WIDTH_ACTIVE, window.innerWidth - 2 * PHONE_GAP);
		if (this.active) return Math.min(WIDTH_ACTIVE, window.innerWidth - 16);
		return Math.min(WIDTH_IDLE, window.innerWidth - 16);
	}

	/** By default: the top center of the notes area, just below the tabs. */
	private defaultAnchor(): Anchor {
		const ws = this.plugin.app.workspace.containerEl;
		const root = ws.querySelector(".mod-root") ?? ws;
		const r = root.getBoundingClientRect();
		const view = { w: window.innerWidth, h: window.innerHeight };
		const width = this.width();
		return anchorOf(r.left + r.width / 2 - width / 2, r.top + DEFAULT_TOP_OFFSET, width, view);
	}

	/** Phones: the bottom of the top bar of the view in front (title, menu), or of the notes area's top. */
	private phoneTop(): number {
		const ws = this.plugin.app.workspace.containerEl;
		const bars = Array.from(ws.querySelectorAll(".workspace-leaf.mod-active .view-header, .mod-root .view-header"));
		for (const bar of bars) {
			const r = bar.getBoundingClientRect();
			if (r.height > 0 && r.bottom > 0) return Math.round(r.bottom + PHONE_GAP);
		}
		const root = ws.querySelector(".mod-root") ?? ws;
		return Math.round(root.getBoundingClientRect().top + PHONE_GAP);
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
		this.el.setCssProps({ "--gistwise-fab-size": `${this.fabSize}px` });
	}

	private place(): void {
		if (this.phone) this.measureFab();
		const width = this.width();
		// The visible part of the window: on phones, without the on-screen keyboard.
		const vv = window.visualViewport;
		const view = { w: window.innerWidth, h: vv ? Math.min(window.innerHeight, vv.height + vv.offsetTop) : window.innerHeight };
		if (this.phone && this.collapsed && this.anchor) {
			const box = placeBox(this.anchor, width, width, view);
			this.el.setCssProps({ "--gistwise-left": `${box.left}px`, "--gistwise-top": `${box.top}px`, "--gistwise-width": `${width}px`, "--gistwise-room": `${box.room}px` });
			return;
		}
		if (this.phone && this.collapsed) {
			// Folded and never moved: a magnifier at the bottom center, above Obsidian's bottom bar.
			const left = Math.max(PHONE_GAP, Math.round((view.w - width) / 2));
			const top = Math.max(PHONE_GAP, this.phoneBottom(view.h) - PHONE_FAB_GAP - width);
			this.el.setCssProps({ "--gistwise-left": `${left}px`, "--gistwise-top": `${top}px`, "--gistwise-width": `${width}px`, "--gistwise-room": `${width}px` });
			return;
		}
		if (this.phone) {
			const top = this.phoneTop();
			const left = Math.round((view.w - width) / 2);
			this.el.setCssProps({
				"--gistwise-left": `${Math.max(PHONE_GAP, left)}px`,
				"--gistwise-top": `${top}px`,
				"--gistwise-width": `${width}px`,
				"--gistwise-room": `${Math.max(BAR_HEIGHT, view.h - top - PHONE_GAP)}px`,
			});
			return;
		}
		const box = placeBox(this.anchor ?? this.defaultAnchor(), width, this.collapsed ? WIDTH_COLLAPSED : BAR_HEIGHT, view);
		this.el.setCssProps({
			"--gistwise-left": `${box.left}px`,
			"--gistwise-top": `${box.top}px`,
			"--gistwise-width": `${width}px`,
			"--gistwise-room": `${box.room}px`,
		});
	}

	/**
	 * Moving starts only after the pointer travels a few pixels, so a plain click still works.
	 * On phones the magnifier is first held for a moment: a tap opens the search, a quick swipe stays
	 * Obsidian's own gesture, and only a press that rests picks the magnifier up.
	 */
	private armMove(e: PointerEvent, handle: HTMLElement): void {
		if (e.button !== 0) return;
		const win = handle.win;
		const startX = e.clientX;
		const startY = e.clientY;
		const rect = this.el.getBoundingClientRect();
		const width = this.width();
		const hold = this.phone;
		let held = !hold;
		let moving = false;
		let left = rect.left;
		let top = rect.top;
		// While the finger rests, a ring fills around the magnifier; when it is full, the magnifier is picked up and grows.
		const pickUp = (): void => {
			held = true;
			this.justMoved = true;
			this.el.addClass("is-moving");
			handle.removeClass("is-holding");
			handle.addClass("is-lifted");
			navigator.vibrate?.(10);
		};
		if (hold) handle.addClass("is-holding");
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
				this.el.addClass("is-moving");
			}
			ev.preventDefault();
			const view = { w: window.innerWidth, h: window.innerHeight };
			left = Math.min(Math.max(0, rect.left + ev.clientX - startX), Math.max(0, view.w - width));
			top = Math.min(Math.max(0, rect.top + ev.clientY - startY), Math.max(0, view.h - rect.height));
			this.el.setCssProps({ "--gistwise-left": `${left}px`, "--gistwise-top": `${top}px` });
		};
		const stop = (): void => {
			if (timer !== null) window.clearTimeout(timer);
			// Put down: it settles back to its size with a small spring.
			handle.removeClass("is-holding");
			handle.removeClass("is-lifted");
			win.removeEventListener("pointermove", move);
			win.removeEventListener("pointerup", end);
			win.removeEventListener("pointercancel", end);
			win.removeEventListener("touchmove", keep, true);
		};
		const end = (ev: PointerEvent): void => {
			if (ev.pointerId !== e.pointerId) return;
			stop();
			if (!held) return;
			this.el.removeClass("is-moving");
			if (!moving) {
				// Held but not moved: the tap that follows does not open the search.
				window.setTimeout(() => (this.justMoved = false), 300);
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
			this.anchor = anchorOf(left, top, width, { w: window.innerWidth, h: window.innerHeight });
			this.save(this.placeKey, this.anchor);
			// Found it without the hint: no need to show it.
			if (this.phone) this.save(KEY_DRAG_HINT, true);
			this.place();
		};
		win.addEventListener("pointermove", move);
		win.addEventListener("pointerup", end);
		win.addEventListener("pointercancel", end);
		if (hold) win.addEventListener("touchmove", keep, { capture: true, passive: false });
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
