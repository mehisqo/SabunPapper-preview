"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、左右ドック・カード列数・中央プレビューの表示操作を担当します。
 * 合成データそのものは変更せず、閲覧しやすい画面状態だけを調整しています。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeViewerChrome() {
		if (this.viewerChromeInitialized) return;
		this.initializeViewerPreviewDisplayModes();
		this.initializePreviewPartHit();
		document.getElementById("toggle-left-dock").addEventListener("click", () => this.toggleDock("left"));
		document.getElementById("toggle-right-dock").addEventListener("click", () => this.toggleDock("right"));
		this.initializeRightDockTabs();
		this.leftResizer.addEventListener("pointerdown", (event) => this.startDockResize(event, "left"));
		this.rightResizer.addEventListener("pointerdown", (event) => this.startDockResize(event, "right"));
		this.columnButtons.forEach((button) => button.addEventListener("click", () => {
			this.maximumColumns = Number(button.dataset.columns);
			this.updatePartColumns();
		}));
		document.getElementById("fit-zoom").addEventListener("click", () => this.fitPreview());
		document.getElementById("actual-size-zoom").addEventListener("click", () => this.setPreviewZoom(100));
		document.getElementById("zoom-out").addEventListener("click", () => this.changePreviewZoomByStage(-1));
		document.getElementById("zoom-in").addEventListener("click", () => this.changePreviewZoomByStage(1));
		const zoomRange = document.getElementById("zoom-range");
		const zoomInput = document.getElementById("zoom-input");
		zoomRange.max = zoomInput.max = String(window.CharacterPreviewZoom.MAX_PERCENT);
		const zoomTrialLabel = document.getElementById("zoom-trial-label");
		if (window.CharacterPreviewZoom.TRIAL_MAX_PERCENT !== null) {
			zoomTrialLabel.textContent = `倍率試験：上限${window.CharacterPreviewZoom.MAX_PERCENT}%`;
			zoomTrialLabel.hidden = false;
		}
		zoomRange.addEventListener("input", (event) => this.setPreviewZoom(Math.round(Number(event.target.value))));
		zoomInput.addEventListener("change", (event) => this.setPreviewZoom(Number(event.target.value)));
		document.getElementById("zoom-number-up").addEventListener("click", () => this.stepPreviewZoomInput(1));
		document.getElementById("zoom-number-down").addEventListener("click", () => this.stepPreviewZoomInput(-1));
		this.previewNumberWheelDelta = 0;
		zoomInput.addEventListener("keydown", event => {
			if (!["ArrowUp", "ArrowDown"].includes(event.key) || event.ctrlKey || event.altKey
				|| event.metaKey || event.shiftKey || event.isComposing) return;
			event.preventDefault();
			this.stepPreviewZoomInput(event.key === "ArrowUp" ? 1 : -1);
		});
		zoomInput.addEventListener("wheel", event => {
			if (document.activeElement !== zoomInput || !event.deltaY) return;
			event.preventDefault();
			const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? this.previewWorkspace.clientHeight : 1;
			const delta = event.deltaY * unit;
			if (this.previewNumberWheelDelta && Math.sign(this.previewNumberWheelDelta) !== Math.sign(delta)) this.previewNumberWheelDelta = 0;
			const consumed = window.CharacterPreviewZoom.consumeWheelSteps(this.previewNumberWheelDelta + delta);
			this.previewNumberWheelDelta = consumed.remainder;
			for (let index = 0; index < Math.abs(consumed.steps); index++) this.stepPreviewZoomInput(-Math.sign(consumed.steps));
		}, { passive: false });
		zoomInput.addEventListener("blur", () => { this.previewNumberWheelDelta = 0; });
		this.initializePreviewNavigation();

		const resizeObserver = new ResizeObserver(() => {
			this.updateDockLayout();
			this.updatePartColumns();
			this.updatePreviewZoom();
		});
		resizeObserver.observe(this.shell);
		// 内側のclientWidthはスクロールバーの出入りでも変わり、極小画像では再描画の循環を招きます。
		resizeObserver.observe(this.previewWorkspace.parentElement);
		resizeObserver.observe(this.menu);
		this.viewerChromeInitialized = true;
		this.updateDockLayout();
		this.updatePartColumns();
	},

	initializePreviewNavigation() {
		this.previewPanKeyActive = false;
		this.previewPanDrag = null;
		this.previewWheelDelta = 0;
		this.previewWheelFrame = null;

		this.previewWorkspace.addEventListener("pointerdown", event => {
			if (!event.target?.closest?.("input, button, select, textarea, [contenteditable='true']")) {
				this.previewWorkspace.focus({ preventScroll: true });
			}
		}, true);
		this.previewWorkspace.addEventListener("pointerdown", (event) => this.startPreviewPan(event), true);
		this.previewWorkspace.addEventListener("pointermove", (event) => this.movePreviewPan(event));
		this.previewWorkspace.addEventListener("pointerup", (event) => this.endPreviewPan(event));
		this.previewWorkspace.addEventListener("pointercancel", (event) => this.endPreviewPan(event));
		this.previewWorkspace.addEventListener("lostpointercapture", (event) => this.endPreviewPan(event));
		window.addEventListener("pointerup", (event) => this.endPreviewPan(event));
		window.addEventListener("pointercancel", (event) => this.endPreviewPan(event));
		for (const target of [this.previewWorkspace.closest(".preview-viewport"), this.rightDock.querySelector(".dock-body")]) {
			target.addEventListener("wheel", event => this.scrollGuidePageByWheel(event), { capture: true, passive: false });
		}
		this.previewWorkspace.addEventListener("wheel", (event) => this.zoomPreviewByWheel(event), { passive: false });
		this.previewDisplayHud.addEventListener("wheel", (event) => this.zoomPreviewByWheel(event), { passive: false });

		window.addEventListener("keydown", (event) => this.handlePreviewPanKeyDown(event));
		window.addEventListener("keydown", event => this.handlePreviewZoomKeyDown(event));
		window.addEventListener("keyup", (event) => this.handlePreviewPanKeyUp(event));
		window.addEventListener("blur", () => this.resetPreviewPan());
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "hidden") this.resetPreviewPan();
		});
	},

	isPointerOverPreviewWorkspace() {
		return this.previewWorkspace?.matches?.(":hover") === true;
	},

	handlePreviewPanKeyDown(event) {
		if (event.code !== "Space") return;
		// 押しっぱなしのリピートでもページ標準のスクロールへ戻らないようにします。
		if (this.previewPanKeyActive) { event.preventDefault(); return; }
		const allowFocusedControl = this.isPointerOverPreviewWorkspace();
		if (event.repeat || !this.canUsePreviewNavigation(event.target, { allowFocusedControl })) return;
		event.preventDefault();
		this.previewPanKeyActive = true;
		this.updatePreviewPanCursor();
	},

	handlePreviewPanKeyUp(event) {
		if (event.code !== "Space") return;
		const wasActive = this.previewPanKeyActive;
		this.previewPanKeyActive = false;
		if (this.previewPanDrag?.spacePan || this.previewPanPending?.spacePan) this.endPreviewPan();
		this.updatePreviewPanCursor();
		// Spaceをパンへ使った場合は、フォーカス中ボタンのclick生成も抑止します。
		if (wasActive) event.preventDefault();
	},

	handlePreviewZoomKeyDown(event) {
		const direction = window.CharacterPreviewZoom.pageZoomDirection(event);
		if (!direction || !this.pageZoomShortcutStore?.enabled || !this.canUsePreviewNavigation()) return;
		if (document.querySelector("#preview-display-settings-panel:not([hidden]), #more-menu-popover.is-open, #project-menu:not([hidden]), #settings-export-popover.is-open, #png-save-popover.is-open")) return;
		const control = event.target?.closest?.("input, textarea, select, [contenteditable='true'], [role='textbox'], [role='combobox'], [role='listbox'], [role='slider'], [role^='menuitem']");
		// 倍率スライダーだけはPageUp/Downを段階移動へ揃え、ほかの入力・スライダーは本来のキー操作を優先します。
		if (control && control.id !== "zoom-range" && !control.matches?.("input[type='checkbox'], input[type='radio']")) return;
		event.preventDefault();
		this.changePreviewZoomByStage(direction);
	},

	canUsePreviewNavigation(target = null, options = {}) {
		if (!this.originalSize || this.isInitializingCharacter || document.body.classList.contains("project-empty")) return false;
		if (document.querySelector("dialog[open], .viewer-help-overlay")) return false;
		const element = target instanceof Element ? target : null;
		const control = element?.closest("input, textarea, select, button, [contenteditable='true'], [role='textbox'], [role='menuitem']");
		if (!control) return true;
		if (!options.allowFocusedControl || control.matches("[role='menuitem']")) return false;
		// ポインターがプレビュー上にある時だけ、Spaceパンを通常ボタンと表示用チェックボックス・ズームスライダーより優先します。
		return control.matches("button, input[type='checkbox'], input[type='range']");
	},

	updatePreviewPanCursor() {
		this.previewWorkspace.classList.toggle("is-preview-pan-ready", (this.previewPanKeyActive || !this.cropEditing) && !this.previewPanDrag);
		this.previewWorkspace.classList.toggle("is-preview-panning", Boolean(this.previewPanDrag));
	},

	startPreviewPan(event) {
		if (event.target?.closest?.(".preview-display-hud")) return;
		if (event.button !== 0 || !this.canUsePreviewNavigation(event.target)) return;
		if (!this.previewPanKeyActive && this.cropEditing) {
			// 枠の外側に突き出すハンドルは、キャンバス外でも編集を優先する。
			if (event.target?.closest?.("[data-crop-action]")) return;
			const canvas = this.viewer.getBoundingClientRect();
			if (event.clientX >= canvas.left && event.clientX <= canvas.right
				&& event.clientY >= canvas.top && event.clientY <= canvas.bottom) return;
		}
		const bounds = this.previewWorkspace.getBoundingClientRect?.();
		// ネイティブのスクロールバーは通常操作へ残します。
		if (bounds && (event.clientX >= bounds.left + this.previewWorkspace.clientWidth
			|| event.clientY >= bounds.top + this.previewWorkspace.clientHeight)) return;
		this.endPreviewPan();
		const drag = {
			pointerId: event.pointerId,
			spacePan: Boolean(this.previewPanKeyActive),
			x: event.clientX,
			y: event.clientY,
			scrollLeft: this.previewWorkspace.scrollLeft,
			scrollTop: this.previewWorkspace.scrollTop
		};
		// 通常クリックは捕捉せず、4pxを超えた移動だけパンにすることで逆引きのダブルクリックを保ちます。
		if (!drag.spacePan) {
			this.previewPanPending = drag;
			event.preventDefault(); // 画像自体のブラウザー標準ドラッグを開始させない。
			if (this.cropEditing) event.stopPropagation(); // キャンバス外から範囲編集へ波及させない。
			return;
		}
		this.previewPanDrag = drag;
		this.previewWorkspace.setPointerCapture(event.pointerId);
		this.updatePreviewPanCursor();
		// 親要素のキャプチャ段階で消費し、下層のトリミング操作を開始させません。
		event.preventDefault();
		event.stopPropagation();
	},

	movePreviewPan(event) {
		const pending = this.previewPanPending;
		if (pending && event.pointerId === pending.pointerId) {
			if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) <= 4) return;
			this.previewPanPending = null;
			this.previewPanDrag = pending;
			this.previewWorkspace.setPointerCapture(event.pointerId);
			this.updatePreviewPanCursor();
			if (this.previewPartHit) this.previewPartHit.bridgeClicks = [];
		}
		const drag = this.previewPanDrag;
		if (!drag || event.pointerId !== drag.pointerId) return;
		this.previewWorkspace.scrollLeft = drag.scrollLeft - (event.clientX - drag.x);
		this.previewWorkspace.scrollTop = drag.scrollTop - (event.clientY - drag.y);
		event.preventDefault();
	},

	endPreviewPan(event = null) {
		if (this.previewPanPending && (event?.pointerId === undefined || event.pointerId === this.previewPanPending.pointerId)) {
			this.previewPanPending = null;
		}
		const drag = this.previewPanDrag;
		if (!drag || (event?.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
		this.previewPanDrag = null;
		if (this.previewWorkspace.hasPointerCapture(drag.pointerId)) this.previewWorkspace.releasePointerCapture(drag.pointerId);
		this.updatePreviewPanCursor();
	},

	resetPreviewPan() {
		this.previewPanKeyActive = false;
		this.endPreviewPan();
		this.updatePreviewPanCursor();
	},

	// ガイド中はプレビュー・パーツ一覧の内部ではなく、画面全体へホイールを渡す。
	scrollGuidePageByWheel(event) {
		if (!document.querySelector(".viewer-help-overlay") || event.ctrlKey || event.metaKey || (!event.deltaX && !event.deltaY)) return;
		const body = document.body, style = getComputedStyle(body), root = document.scrollingElement;
		const scrollX = /auto|scroll/.test(style.overflowX) && body.scrollWidth > body.clientWidth ? body : root;
		const scrollY = /auto|scroll/.test(style.overflowY) && body.scrollHeight > body.clientHeight ? body : root;
		let x = event.deltaX, y = event.deltaY;
		if (event.shiftKey && !x) { x = y; y = 0; }
		const unitX = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scrollX.clientWidth : 1;
		const unitY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scrollY.clientHeight : 1;
		event.preventDefault(); event.stopPropagation();
		if (x) scrollX.scrollBy({ left: x * unitX, behavior: "instant" });
		if (y) scrollY.scrollBy({ top: y * unitY, behavior: "instant" });
	},

	zoomPreviewByWheel(event) {
		if (!this.canUsePreviewNavigation() || this.previewPanDrag || event.deltaY === 0) return;
		event.preventDefault();
		const multiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE
			? 40
			: event.deltaMode === WheelEvent.DOM_DELTA_PAGE
				? this.previewWorkspace.clientHeight
				: 1;
		const delta = event.deltaY * multiplier;
		if (this.previewWheelDelta && Math.sign(this.previewWheelDelta) !== Math.sign(delta)) this.previewWheelDelta = 0;
		this.previewWheelDelta += delta;
		if (this.previewWheelFrame !== null) return;
		this.previewWheelFrame = requestAnimationFrame(() => {
			this.previewWheelFrame = null;
			const consumed = window.CharacterPreviewZoom.consumeWheelSteps(this.previewWheelDelta);
			this.previewWheelDelta = consumed.remainder;
			if (!consumed.steps) return;
			const direction = -Math.sign(consumed.steps);
			const maximum = this.updatePreviewZoomLimit();
			const useStages = this.previewWheelModeStore?.mode === "stages"
				&& this.previewZoomSteps?.filter(value => value <= maximum).length >= 2;
			let percent = Math.round(this.previewZoom * 10000) / 100;
			for (let count = 0; count < Math.abs(consumed.steps); count++) {
				percent = useStages
					? window.CharacterPreviewZoom.nextStagePercent(percent, direction, this.previewZoomSteps, maximum)
					: window.CharacterPreviewZoom.nextTenPointPercent(percent, direction, maximum);
			}
			this.setPreviewZoom(percent);
		});
	},

	initializeRightDockTabs() {
		this.rightDockTab = "parts";
		this.rightDockBody = document.getElementById("right-dock-body");
		this.rightDockScrollTop = { parts: 0, presets: 0 };
		this.rightDockTabs = {
			parts: document.getElementById("right-dock-parts-tab"),
			presets: document.getElementById("right-dock-presets-tab")
		};
		for (const [name, button] of Object.entries(this.rightDockTabs)) {
			button.addEventListener("click", () => this.setRightDockTab(name));
			button.addEventListener("keydown", (event) => {
				if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
				const key = event.key;
				if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
				let next = name === "parts" ? "presets" : "parts";
				if (key === "Home") next = "parts";
				if (key === "End") next = "presets";
				event.preventDefault();
				this.setRightDockTab(next);
				this.rightDockTabs[next].focus();
			});
		}
	},

	setRightDockTab(name) {
		if (this.rightDockTab === name) return;
		const open = !this.shell.classList.contains("right-dock-closed");
		if (open) this.rightDockScrollTop[this.rightDockTab] = this.rightDockBody.scrollTop;
		this.rightDockTab = name;
		for (const [tab, button] of Object.entries(this.rightDockTabs)) {
			const selected = tab === name;
			button.setAttribute("aria-selected", String(selected));
			button.tabIndex = selected ? 0 : -1;
			document.getElementById(button.getAttribute("aria-controls")).hidden = !selected;
		}
		document.getElementById("random-btn").hidden = name !== "parts";
		if (open) this.restoreRightDockScroll();
		this.updateDockLayout();
		this.updatePartColumns();
	},

	restoreRightDockScroll() {
		this.rightDockBody.scrollTop = this.rightDockScrollTop[this.rightDockTab];
		this.revealRightDockActivePreset();
	},

	updateDockLayout() {
		const leftClosed = this.shell.classList.contains("left-dock-closed");
		const rightClosed = this.shell.classList.contains("right-dock-closed");
		this.shell.style.setProperty("--left-dock-width", `${leftClosed ? 46 : this.leftDockWidth}px`);
		this.shell.style.setProperty("--right-dock-width", `${rightClosed ? 46 : this.rightDockWidth}px`);
		this.leftResizer.hidden = leftClosed;
		this.rightResizer.hidden = rightClosed;
		document.getElementById("toggle-left-dock").title = leftClosed ? "出力設定を開く" : "出力設定を閉じる";
		document.getElementById("toggle-right-dock").title = rightClosed ? "右パネルを開く" : "右パネルを閉じる";
		for (const [id, closed] of [["toggle-left-dock", leftClosed], ["toggle-right-dock", rightClosed]]) {
			const button = document.getElementById(id);
			button.setAttribute("aria-label", button.title);
			button.setAttribute("aria-expanded", String(!closed));
		}
		// Lucide Icons: panel-left-close / panel-left-open
		document.getElementById("toggle-left-dock-icon").setAttribute("href", leftClosed ? "#icon-panel-left-open" : "#icon-panel-left-close");
		// Lucide Icons: panel-right-close / panel-right-open
		document.getElementById("toggle-right-dock-icon").setAttribute("href", rightClosed ? "#icon-panel-right-open" : "#icon-panel-right-close");
	},

	toggleDock(side) {
		if (side === "right" && !this.shell.classList.contains("right-dock-closed")) {
			this.rightDockScrollTop[this.rightDockTab] = this.rightDockBody.scrollTop;
		}
		const closed = this.shell.classList.toggle(`${side}-dock-closed`);
		this.updateDockLayout();
		if (side === "right" && !closed) this.restoreRightDockScroll();
		requestAnimationFrame(() => {
			this.updatePartColumns();
			this.updatePreviewZoom();
		});
	},

	startDockResize(event, side) {
		if (event.button !== 0) return;
		this.endDockResize?.();
		event.preventDefault();
		const handle = event.currentTarget;
		handle?.classList.add("is-resizing");
		const originX = event.clientX;
		const originWidth = side === "left" ? this.leftDockWidth : this.rightDockWidth;
		const move = (pointerEvent) => {
			if (pointerEvent.pointerId !== event.pointerId) return;
			const delta = pointerEvent.clientX - originX;
			const width = side === "left" ? originWidth + delta : originWidth - delta;
			if (side === "left") this.leftDockWidth = this.clamp(width, 190, 480);
			else this.rightDockWidth = this.clamp(width, 260, 620);
			this.updateDockLayout();
			this.updatePartColumns();
			this.updatePreviewZoom();
		};
		const end = (endEvent) => {
			if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			window.removeEventListener("blur", end);
			this.endDockResize = null;
			handle?.classList.remove("is-resizing");
			// 中断時も現在の幅を維持し、追従だけを終了します。
			this.saveDockWidthPreference();
		};
		this.endDockResize = end;
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
		window.addEventListener("blur", end);
	},

	updatePartColumns() {
		if (!this.menu.clientWidth) return;
		const possible = Math.max(1, Math.floor(this.menu.clientWidth / 180));
		const columns = Math.min(this.maximumColumns, possible);
		this.menu.style.setProperty("--part-card-columns", columns);
		this.columnButtons.forEach((button) => button.classList.toggle("is-active", Number(button.dataset.columns) === this.maximumColumns));
	},

	getPreviewBaseSize() {
		if (!this.originalSize) return { width: 1, height: 1 };
		// 100%は元画像の1pxを画面の1 CSS pxで表示します。
		return this.originalSize;
	},

	updatePreviewZoomLimit() {
		const base = this.getPreviewBaseSize();
		const maximum = this.originalSize
			? window.CharacterPreviewZoom.maxPercent(base.width, base.height)
			: window.CharacterPreviewZoom.MAX_PERCENT;
		document.getElementById("zoom-range").max = String(maximum);
		document.getElementById("zoom-input").max = String(maximum);
		if (Number.isFinite(this.previewZoom)) {
			this.previewZoom = (this.originalSize
				? window.CharacterPreviewZoom.clampPercent(this.previewZoom * 100, base.width, base.height)
				: window.CharacterPreviewZoom.clampPercent(this.previewZoom * 100)) / 100;
		}
		return maximum;
	},

	getPreviewCenterRatio() {
		const workspace = this.previewWorkspace;
		const surface = this.previewZoomSurface;
		if (!surface.clientWidth || !surface.clientHeight) return { x: 0.5, y: 0.5 };
		return {
			x: this.clamp((workspace.scrollLeft + workspace.clientWidth / 2 - surface.offsetLeft) / surface.clientWidth, 0, 1),
			y: this.clamp((workspace.scrollTop + workspace.clientHeight / 2 - surface.offsetTop) / surface.clientHeight, 0, 1)
		};
	},

	setPreviewZoom(percent) {
		if (!Number.isFinite(percent)) return;
		const center = this.getPreviewCenterRatio();
		const base = this.getPreviewBaseSize();
		this.previewZoom = window.CharacterPreviewZoom.clampPercent(percent, base.width, base.height) / 100;
		this.updatePreviewZoom(center);
	},

	changePreviewZoom(amount) { this.setPreviewZoom(Math.round(this.previewZoom * 100) + amount); },

	stepPreviewZoomInput(direction) {
		if (!this.originalSize) return;
		const input = document.getElementById("zoom-input");
		const typed = input.value.trim() === "" ? NaN : Number(input.value);
		const current = Number.isFinite(typed) ? typed : this.previewZoom * 100;
		const maximum = this.updatePreviewZoomLimit();
		this.setPreviewZoom(window.CharacterPreviewZoom.nextIntegerPercent(current, direction, maximum));
	},

	changePreviewZoomByStage(direction) {
		if (!this.originalSize) return;
		const maximum = this.updatePreviewZoomLimit();
		const current = Math.round(this.previewZoom * 10000) / 100;
		this.setPreviewZoom(window.CharacterPreviewZoom.nextStagePercent(
			current, direction, this.previewZoomSteps, maximum
		));
	},

	updatePreviewZoom(center = null) {
		if (!this.originalSize) return;
		const preservedCenter = center || this.getPreviewCenterRatio();
		const base = this.getPreviewBaseSize();
		this.updatePreviewZoomLimit();
		const percent = Math.round(this.previewZoom * 10000) / 100;
		const { width, height } = window.CharacterPreviewZoom.scaledSize(base.width, base.height, this.previewZoom * 100);
		const workspaceWidth = this.previewWorkspace.clientWidth;
		const workspaceHeight = this.previewWorkspace.clientHeight;
		if (!workspaceWidth || !workspaceHeight) return;
		this.previewZoomSurface.style.width = `${width}px`;
		this.previewZoomSurface.style.height = `${height}px`;
		this.previewZoomSurface.classList.toggle(
			"is-sharp-zoom", percent >= window.CharacterPreviewZoom.SHARP_ZOOM_THRESHOLD_PERCENT
		);
		// 表示領域の半分を四方の仮想余白にし、キャンバスの各端を画面中央まで運べるようにします。
		this.previewPanArea.style.width = `${width + workspaceWidth}px`;
		this.previewPanArea.style.height = `${height + workspaceHeight}px`;
		this.previewZoomSurface.style.left = `${workspaceWidth / 2}px`;
		this.previewZoomSurface.style.top = `${workspaceHeight / 2}px`;
		this.previewZoomSurface.style.marginLeft = "0px";
		this.previewZoomSurface.style.marginTop = "0px";
		document.getElementById("zoom-range").value = String(Math.round(percent));
		document.getElementById("zoom-input").value = String(percent);
		// 倍率・余白・位置補正を同じ描画前に確定し、ズームや画面サイズ変更で表示位置を飛ばしません。
		const surface = this.previewZoomSurface;
		this.previewWorkspace.scrollLeft = Math.max(0, surface.offsetLeft + surface.clientWidth * preservedCenter.x - this.previewWorkspace.clientWidth / 2);
		this.previewWorkspace.scrollTop = Math.max(0, surface.offsetTop + surface.clientHeight * preservedCenter.y - this.previewWorkspace.clientHeight / 2);
		this.schedulePreviewPartHitPointer?.();
	},

	fitPreview() {
		if (!this.originalSize || !this.previewWorkspace.clientWidth || !this.previewWorkspace.clientHeight) return;
		const base = this.getPreviewBaseSize();
		const padding = 40;
		this.previewZoom = window.CharacterPreviewZoom.fitPercent(
			base.width, base.height, this.previewWorkspace.clientWidth, this.previewWorkspace.clientHeight, padding
		) / 100;
		this.updatePreviewZoom({ x: 0.5, y: 0.5 });
	}
});
