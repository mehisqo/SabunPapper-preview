"use strict";

/* 拡大プレビューだけの表示倍率と手のひらパン。合成Canvasの画素や設定JSONは変更しません。 */
Object.assign(window.ConfigEditor.prototype, {
	initializeEditorPreviewNavigation() {
		this.editorPreviewWorkspace = document.getElementById("preview-dialog-canvas-wrap");
		this.editorPreviewPanArea = document.getElementById("editor-preview-pan-area");
		this.editorPreviewZoomSurface = document.getElementById("editor-preview-zoom-surface");
		this.editorPreviewWorkspace.parentElement.addEventListener("wheel", event => this.scrollEditorGuidePreviewByWheel(event), { capture: true, passive: false });
		this.editorPreviewZoomRange = document.getElementById("editor-preview-zoom-range");
		this.editorPreviewZoomInput = document.getElementById("editor-preview-zoom-input");
		this.editorPreviewZoomRange.max = this.editorPreviewZoomInput.max = String(window.CharacterPreviewZoom.MAX_PERCENT);
		this.editorPreviewZoomSteps = [];
		this.initializeEditorZoomWheelPreference();
		this.initializeEditorPageZoomShortcutPreference();
		const zoomTrialLabel = document.getElementById("editor-preview-zoom-trial-label");
		if (window.CharacterPreviewZoom.TRIAL_MAX_PERCENT !== null) {
			zoomTrialLabel.textContent = `倍率試験：上限${window.CharacterPreviewZoom.MAX_PERCENT}%`;
			zoomTrialLabel.hidden = false;
		}
		this.editorPreviewZoom = 1;
		this.editorPreviewPanKeyActive = false;
		this.editorPreviewPanDrag = null;
		this.editorPreviewWheelDelta = 0;
		this.editorPreviewWheelFrame = null;

		document.getElementById("editor-preview-fit").addEventListener("click", () => this.fitEditorPreview());
		document.getElementById("editor-preview-actual-size").addEventListener("click", () => this.setEditorPreviewZoom(100));
		document.getElementById("editor-preview-zoom-out").addEventListener("click", () => this.changeEditorPreviewZoomByStage(-1));
		document.getElementById("editor-preview-zoom-in").addEventListener("click", () => this.changeEditorPreviewZoomByStage(1));
		this.editorPreviewZoomRange.addEventListener("input", event => this.setEditorPreviewZoom(Math.round(Number(event.target.value))));
		this.editorPreviewZoomInput.addEventListener("change", event => this.setEditorPreviewZoom(Number(event.target.value)));
		document.getElementById("editor-preview-zoom-number-up").addEventListener("click", () => this.stepEditorPreviewZoomInput(1));
		document.getElementById("editor-preview-zoom-number-down").addEventListener("click", () => this.stepEditorPreviewZoomInput(-1));
		this.editorPreviewNumberWheelDelta = 0;
		this.editorPreviewZoomInput.addEventListener("keydown", event => {
			if (!["ArrowUp", "ArrowDown"].includes(event.key) || event.ctrlKey || event.altKey
				|| event.metaKey || event.shiftKey || event.isComposing) return;
			event.preventDefault();
			this.stepEditorPreviewZoomInput(event.key === "ArrowUp" ? 1 : -1);
		});
		this.editorPreviewZoomInput.addEventListener("wheel", event => {
			if (document.activeElement !== this.editorPreviewZoomInput || !event.deltaY) return;
			event.preventDefault();
			const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? this.editorPreviewWorkspace.clientHeight : 1;
			const delta = event.deltaY * unit;
			if (this.editorPreviewNumberWheelDelta && Math.sign(this.editorPreviewNumberWheelDelta) !== Math.sign(delta)) this.editorPreviewNumberWheelDelta = 0;
			const consumed = window.CharacterPreviewZoom.consumeWheelSteps(this.editorPreviewNumberWheelDelta + delta);
			this.editorPreviewNumberWheelDelta = consumed.remainder;
			for (let index = 0; index < Math.abs(consumed.steps); index++) this.stepEditorPreviewZoomInput(-Math.sign(consumed.steps));
		}, { passive: false });
		this.editorPreviewZoomInput.addEventListener("blur", () => { this.editorPreviewNumberWheelDelta = 0; });
		this.editorPreviewWorkspace.addEventListener("pointerdown", event => this.startEditorPreviewPan(event), true);
		this.editorPreviewWorkspace.addEventListener("pointermove", event => this.moveEditorPreviewPan(event));
		for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
			this.editorPreviewWorkspace.addEventListener(name, event => this.endEditorPreviewPan(event));
		}
		window.addEventListener("pointerup", event => this.endEditorPreviewPan(event));
		window.addEventListener("pointercancel", event => this.endEditorPreviewPan(event));
		this.editorPreviewWorkspace.addEventListener("wheel", event => this.zoomEditorPreviewByWheel(event), { passive: false });
		// デバッグHUDはホイールの伝播を止めるため、同じ要素でもズームを受け取ります。
		this.editorPreviewDisplayHud.addEventListener("wheel", event => this.zoomEditorPreviewByWheel(event), { passive: false });
		window.addEventListener("keydown", event => this.handleEditorPreviewPanKeyDown(event));
		window.addEventListener("keydown", event => this.handleEditorPreviewZoomKeyDown(event));
		window.addEventListener("keyup", event => this.handleEditorPreviewPanKeyUp(event));
		window.addEventListener("blur", () => this.resetEditorPreviewPan());
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "hidden") this.resetEditorPreviewPan();
		});
		this.previewDialog.addEventListener("close", () => {
			if (this.previewDialog.open) return;
			this.resetEditorPreviewPan();
			// 合成元は別Canvasに保持し、閉じた拡大画面の元解像度バッファだけ解放します。
			this.previewDialogCanvas.width = 1;
			this.previewDialogCanvas.height = 1;
		});
	},

	initializeEditorZoomWheelPreference() {
		this.previewWheelModeStore = new window.CharacterPreviewZoom.WheelModeStore();
		const error = this.previewWheelModeStore.restore();
		if (error) console.warn("ホイール操作の設定を復元できませんでした。", error);
		this.previewWheelModeStore.subscribe(() => {
			this.editorPreviewWheelDelta = 0;
			this.syncEditorZoomWheelMenu();
		});
		this.syncEditorZoomWheelMenu();
		document.querySelectorAll("#app-more-menu-popover [data-preview-wheel-mode]").forEach(button => {
			button.addEventListener("click", () => {
				const saveError = this.previewWheelModeStore.setMode(button.dataset.previewWheelMode);
				this.closeMoreMenu();
				this.showMessage(saveError
					? "ホイール操作を変更しましたが、ブラウザへ記憶できませんでした。"
					: `ホイール操作：${button.dataset.previewWheelMode === "stages" ? "テキストの段階" : "10%刻み"}`,
					saveError ? "error" : "");
			});
		});
	},

	syncEditorZoomWheelMenu() {
		document.querySelectorAll("#app-more-menu-popover [data-preview-wheel-mode]").forEach(button => {
			button.setAttribute("aria-checked", String(button.dataset.previewWheelMode === this.previewWheelModeStore?.mode));
		});
	},

	initializeEditorPageZoomShortcutPreference() {
		this.pageZoomShortcutMenuItem = document.getElementById("editor-page-zoom-shortcut");
		this.pageZoomShortcutStore = new window.CharacterPreviewZoom.PageZoomShortcutStore();
		const error = this.pageZoomShortcutStore.restore();
		if (error) console.warn("倍率ショートカットの設定を復元できませんでした。", error);
		this.pageZoomShortcutStore.subscribe(() => this.syncEditorPageZoomShortcutMenu());
		this.syncEditorPageZoomShortcutMenu();
		this.pageZoomShortcutMenuItem.addEventListener("click", () => {
			const saveError = this.pageZoomShortcutStore.setEnabled(!this.pageZoomShortcutStore.enabled);
			this.closeMoreMenu();
			this.showMessage(saveError
				? "倍率ショートカットを変更しましたが、ブラウザへ記憶できませんでした。"
				: `PageUp/PageDownで拡大・縮小：${this.pageZoomShortcutStore.enabled ? "オン" : "オフ"}`,
				saveError ? "error" : "");
		});
	},

	syncEditorPageZoomShortcutMenu() {
		this.pageZoomShortcutMenuItem?.setAttribute("aria-checked", String(this.pageZoomShortcutStore?.enabled === true));
	},

	// ガイド中の画像操作は止め、必要なら親ダイアログをスクロールする。
	scrollEditorGuidePreviewByWheel(event) {
		if (!this.previewDialog.querySelector(":scope > .editor-help-overlay.is-staged") || event.ctrlKey || event.metaKey || (!event.deltaX && !event.deltaY)) return;
		let x = event.deltaX, y = event.deltaY;
		if (event.shiftKey && !x) { x = y; y = 0; }
		const unitX = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.previewDialog.clientWidth : 1;
		const unitY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.previewDialog.clientHeight : 1;
		event.preventDefault(); event.stopPropagation();
		this.previewDialog.scrollBy({ left: x * unitX, top: y * unitY, behavior: "instant" });
	},

	canNavigateEditorPreview() {
		return this.previewDialog.open && this.editorPreviewHasCanvas
			&& !document.querySelector("dialog[open]:not(#preview-dialog), .editor-help-overlay");
	},

	handleEditorPreviewPanKeyDown(event) {
		if (event.code !== "Space" || !this.canNavigateEditorPreview()) return;
		if (this.editorPreviewPanKeyActive) { event.preventDefault(); return; }
		const control = event.target instanceof Element
			? event.target.closest("input, textarea, select, button, [contenteditable='true'], [role='textbox'], [role='menuitem']")
			: null;
		if (control && (!this.editorPreviewWorkspace.matches(":hover")
			|| !control.matches("button, input[type='checkbox'], input[type='range']"))) return;
		if (event.repeat) return;
		event.preventDefault();
		this.editorPreviewPanKeyActive = true;
		this.updateEditorPreviewPanCursor();
	},

	handleEditorPreviewPanKeyUp(event) {
		if (event.code !== "Space") return;
		const wasActive = this.editorPreviewPanKeyActive;
		this.editorPreviewPanKeyActive = false;
		if (this.editorPreviewPanDrag?.spacePan) this.endEditorPreviewPan();
		this.updateEditorPreviewPanCursor();
		if (wasActive) event.preventDefault();
	},

	handleEditorPreviewZoomKeyDown(event) {
		const direction = window.CharacterPreviewZoom.pageZoomDirection(event);
		if (!direction || !this.pageZoomShortcutStore?.enabled || !this.canNavigateEditorPreview()
			|| document.querySelector("dialog[open]:not(#preview-dialog), .editor-help-overlay, #editor-preview-display-settings-panel:not([hidden]), #app-more-menu-popover.is-open, #editor-project-menu:not([hidden]), #config-save-menu:not([hidden])")) return;
		const control = event.target?.closest?.("input, textarea, select, [contenteditable='true'], [role='textbox'], [role='combobox'], [role='listbox'], [role='slider'], [role^='menuitem']");
		if (control && control.id !== "editor-preview-zoom-range" && !control.matches?.("input[type='checkbox'], input[type='radio']")) return;
		event.preventDefault();
		this.changeEditorPreviewZoomByStage(direction);
	},

	updateEditorPreviewPanCursor() {
		this.editorPreviewWorkspace.classList.toggle("is-preview-pan-ready", !this.editorPreviewPanDrag);
		this.editorPreviewWorkspace.classList.toggle("is-preview-panning", Boolean(this.editorPreviewPanDrag));
	},

	startEditorPreviewPan(event) {
		if (event.target?.closest?.(".editor-preview-display-hud,button,input,select,textarea,[contenteditable='true']")) return;
		if (event.button !== 0 || !this.canNavigateEditorPreview()
			|| document.querySelector("dialog[open]:not(#preview-dialog), .editor-help-overlay")) return;
		const bounds = this.editorPreviewWorkspace.getBoundingClientRect?.();
		if (bounds && (event.clientX >= bounds.left + this.editorPreviewWorkspace.clientWidth
			|| event.clientY >= bounds.top + this.editorPreviewWorkspace.clientHeight)) return;
		this.endEditorPreviewPan();
		const drag = {
			spacePan: Boolean(this.editorPreviewPanKeyActive),
			pointerId: event.pointerId, x: event.clientX, y: event.clientY,
			scrollLeft: this.editorPreviewWorkspace.scrollLeft, scrollTop: this.editorPreviewWorkspace.scrollTop
		};
		if (!drag.spacePan) {
			this.editorPreviewPanPending = drag;
			event.preventDefault();
			return;
		}
		this.editorPreviewPanDrag = drag;
		this.editorPreviewWorkspace.setPointerCapture(event.pointerId);
		this.updateEditorPreviewPanCursor();
		event.preventDefault();
		event.stopPropagation();
	},

	moveEditorPreviewPan(event) {
		const pending = this.editorPreviewPanPending;
		if (pending && pending.pointerId === event.pointerId) {
			if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) <= 4) return;
			this.editorPreviewPanPending = null;
			this.editorPreviewPanDrag = pending;
			this.editorPreviewWorkspace.setPointerCapture(event.pointerId);
			this.updateEditorPreviewPanCursor();
			if (this.previewPartHit) {
				this.previewPartHit.bridgeClicks = [];
				if (this.previewPartHit.bridgeDown) this.previewPartHit.bridgeDown.valid = false;
			}
		}
		const drag = this.editorPreviewPanDrag;
		if (!drag || event.pointerId !== drag.pointerId) return;
		this.editorPreviewWorkspace.scrollLeft = drag.scrollLeft - (event.clientX - drag.x);
		this.editorPreviewWorkspace.scrollTop = drag.scrollTop - (event.clientY - drag.y);
		event.preventDefault();
	},

	endEditorPreviewPan(event = null) {
		if (this.editorPreviewPanPending && (event?.pointerId === undefined || event.pointerId === this.editorPreviewPanPending.pointerId)) this.editorPreviewPanPending = null;
		const drag = this.editorPreviewPanDrag;
		if (!drag || (event?.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
		this.editorPreviewPanDrag = null;
		if (this.editorPreviewWorkspace.hasPointerCapture(drag.pointerId)) {
			this.editorPreviewWorkspace.releasePointerCapture(drag.pointerId);
		}
		this.updateEditorPreviewPanCursor();
	},

	resetEditorPreviewPan() {
		this.editorPreviewPanKeyActive = false;
		this.endEditorPreviewPan();
		this.editorPreviewWheelDelta = 0;
		if (this.editorPreviewWheelFrame !== null) cancelAnimationFrame(this.editorPreviewWheelFrame);
		this.editorPreviewWheelFrame = null;
		this.updateEditorPreviewPanCursor();
	},

	zoomEditorPreviewByWheel(event) {
		if (!this.canNavigateEditorPreview() || this.editorPreviewPanDrag || event.deltaY === 0) return;
		event.preventDefault();
		const multiplier = event.deltaMode === 1 ? 40
			: event.deltaMode === 2 ? this.editorPreviewWorkspace.clientHeight : 1;
		const delta = event.deltaY * multiplier;
		if (this.editorPreviewWheelDelta && Math.sign(this.editorPreviewWheelDelta) !== Math.sign(delta)) this.editorPreviewWheelDelta = 0;
		this.editorPreviewWheelDelta += delta;
		if (this.editorPreviewWheelFrame !== null) return;
		this.editorPreviewWheelFrame = requestAnimationFrame(() => {
			this.editorPreviewWheelFrame = null;
			const consumed = window.CharacterPreviewZoom.consumeWheelSteps(this.editorPreviewWheelDelta);
			this.editorPreviewWheelDelta = consumed.remainder;
			if (!consumed.steps || !this.canNavigateEditorPreview()) return;
			const direction = -Math.sign(consumed.steps);
			const maximum = this.updateEditorPreviewZoomLimit();
			const useStages = this.previewWheelModeStore?.mode === "stages"
				&& this.editorPreviewZoomSteps?.filter(value => value <= maximum).length >= 2;
			let percent = Math.round(this.editorPreviewZoom * 10000) / 100;
			for (let count = 0; count < Math.abs(consumed.steps); count++) {
				percent = useStages
					? window.CharacterPreviewZoom.nextStagePercent(percent, direction, this.editorPreviewZoomSteps, maximum)
					: window.CharacterPreviewZoom.nextTenPointPercent(percent, direction, maximum);
			}
			this.setEditorPreviewZoom(percent);
		});
	},

	getEditorPreviewCenterRatio() {
		const workspace = this.editorPreviewWorkspace;
		const surface = this.editorPreviewZoomSurface;
		if (!surface.clientWidth || !surface.clientHeight) return { x: 0.5, y: 0.5 };
		return {
			x: Math.max(0, Math.min(1, (workspace.scrollLeft + workspace.clientWidth / 2 - surface.offsetLeft) / surface.clientWidth)),
			y: Math.max(0, Math.min(1, (workspace.scrollTop + workspace.clientHeight / 2 - surface.offsetTop) / surface.clientHeight))
		};
	},

	updateEditorPreviewZoomLimit() {
		const width = this.previewDialogCanvas.width;
		const height = this.previewDialogCanvas.height;
		const maximum = this.canNavigateEditorPreview()
			? window.CharacterPreviewZoom.maxPercent(width, height)
			: window.CharacterPreviewZoom.MAX_PERCENT;
		this.editorPreviewZoomRange.max = this.editorPreviewZoomInput.max = String(maximum);
		this.editorPreviewZoom = this.canNavigateEditorPreview()
			? window.CharacterPreviewZoom.clampPercent(this.editorPreviewZoom * 100, width, height) / 100
			: window.CharacterPreviewZoom.clampPercent(this.editorPreviewZoom * 100) / 100;
		return maximum;
	},

	setEditorPreviewZoom(percent) {
		if (!Number.isFinite(percent) || !this.canNavigateEditorPreview()) return;
		const center = this.getEditorPreviewCenterRatio();
		this.editorPreviewZoom = window.CharacterPreviewZoom.clampPercent(
			percent, this.previewDialogCanvas.width, this.previewDialogCanvas.height
		) / 100;
		this.updateEditorPreviewZoomLayout(center);
	},

	changeEditorPreviewZoom(amount) {
		this.setEditorPreviewZoom(Math.round(this.editorPreviewZoom * 100) + amount);
	},

	stepEditorPreviewZoomInput(direction) {
		if (!this.canNavigateEditorPreview()) return;
		const input = this.editorPreviewZoomInput;
		const typed = input.value.trim() === "" ? NaN : Number(input.value);
		const current = Number.isFinite(typed) ? typed : this.editorPreviewZoom * 100;
		const maximum = this.updateEditorPreviewZoomLimit();
		this.setEditorPreviewZoom(window.CharacterPreviewZoom.nextIntegerPercent(current, direction, maximum));
	},

	changeEditorPreviewZoomByStage(direction) {
		if (!this.canNavigateEditorPreview()) return;
		const maximum = this.updateEditorPreviewZoomLimit();
		const current = Math.round(this.editorPreviewZoom * 10000) / 100;
		this.setEditorPreviewZoom(window.CharacterPreviewZoom.nextStagePercent(
			current, direction, this.editorPreviewZoomSteps, maximum
		));
	},

	updateEditorPreviewZoomLayout(center = null) {
		if (!this.previewDialog.open) return;
		const workspace = this.editorPreviewWorkspace;
		const preservedCenter = center || this.getEditorPreviewCenterRatio();
		this.updateEditorPreviewZoomLimit();
		const viewportWidth = workspace.clientWidth;
		const viewportHeight = workspace.clientHeight;
		if (!viewportWidth || !viewportHeight) return;
		const { width, height } = window.CharacterPreviewZoom.scaledSize(
			this.previewDialogCanvas.width, this.previewDialogCanvas.height, this.editorPreviewZoom * 100
		);
		this.editorPreviewZoomSurface.style.width = `${width}px`;
		this.editorPreviewZoomSurface.style.height = `${height}px`;
		const percent = Math.round(this.editorPreviewZoom * 10000) / 100;
		this.editorPreviewZoomSurface.classList.toggle(
			"is-sharp-zoom", percent >= window.CharacterPreviewZoom.SHARP_ZOOM_THRESHOLD_PERCENT
		);
		// ビューアーと同じく、画像端を表示領域の中央まで運べる余白を確保します。
		this.editorPreviewPanArea.style.width = `${width + viewportWidth}px`;
		this.editorPreviewPanArea.style.height = `${height + viewportHeight}px`;
		this.editorPreviewZoomSurface.style.left = `${viewportWidth / 2}px`;
		this.editorPreviewZoomSurface.style.top = `${viewportHeight / 2}px`;
		this.editorPreviewZoomRange.value = String(Math.round(percent));
		this.editorPreviewZoomInput.value = String(percent);
		workspace.scrollLeft = Math.max(0, this.editorPreviewZoomSurface.offsetLeft
			+ this.editorPreviewZoomSurface.clientWidth * preservedCenter.x - viewportWidth / 2);
		workspace.scrollTop = Math.max(0, this.editorPreviewZoomSurface.offsetTop
			+ this.editorPreviewZoomSurface.clientHeight * preservedCenter.y - viewportHeight / 2);
	},

	fitEditorPreview() {
		if (!this.canNavigateEditorPreview()) return;
		this.updateEditorPreviewZoomLimit();
		const workspace = this.editorPreviewWorkspace;
		this.editorPreviewZoom = window.CharacterPreviewZoom.fitPercent(
			this.previewDialogCanvas.width, this.previewDialogCanvas.height,
			workspace.clientWidth, workspace.clientHeight, 32
		) / 100;
		this.updateEditorPreviewZoomLayout({ x: 0.5, y: 0.5 });
	}
});
