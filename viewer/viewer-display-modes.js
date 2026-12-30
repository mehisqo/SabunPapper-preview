"use strict";

/*
 * sabunPepper Viewer
 * 合成プレビューの表示モードUI、透明境界の生成、設定パネルとHUDを担当します。
 * PNG保存や素材画像には変更を加えず、共通境界基盤の結果を専用Canvasへ描画します。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeViewerPreviewDisplayModes() {
		if (this.viewerPreviewDisplayModesInitialized) return;
		const modes = window.CharacterPreviewDisplayModes;
		const boundary = window.CharacterTransparencyBoundary;
		if (!modes || !boundary) throw new Error("プレビュー表示モードの共通基盤を読み込めません。");

		this.previewDisplayModesApi = modes;
		this.transparencyBoundaryApi = boundary;
		this.previewDisplayModeSelect = document.getElementById("preview-display-mode-select");
		this.previewDisplayEnabledInput = document.getElementById("preview-display-enabled");
		this.previewDisplaySettingsButton = document.getElementById("preview-display-settings-button");
		this.previewDisplaySettingsPanel = document.getElementById("preview-display-settings-panel");
		this.previewDisplaySettingsStatus = document.getElementById("preview-display-settings-status");
		this.previewDisplayDiagnostic = document.getElementById("preview-display-diagnostic");
		this.previewDisplayDiagnosticButton = document.getElementById("preview-display-diagnostic-button");
		this.previewDisplayOverlay = document.getElementById("preview-display-overlay");
		this.previewDisplayHud = document.getElementById("preview-display-hud");
		this.previewBoundaryThresholdRange = document.getElementById("preview-boundary-threshold-range");
		this.previewBoundaryThresholdInput = document.getElementById("preview-boundary-threshold");
		this.previewBoundaryThicknessRange = document.getElementById("preview-boundary-thickness-range");
		this.previewBoundaryThicknessInput = document.getElementById("preview-boundary-thickness");
		this.previewDisplaySettingsStore = new modes.TransparencyBoundarySettingsStore();
		this.previewDisplaySettingsUnsubscribe = this.previewDisplaySettingsStore.subscribe(change => {
			if (change.source === "storage") this.applyStoredPreviewDisplaySettings(change.settings);
		});
		const restoredDisplaySettings = this.previewDisplaySettingsStore.restore();
		this.previewDisplaySettings = restoredDisplaySettings.settings;
		if (restoredDisplaySettings.error) {
			console.warn("透明境界の表示設定を復元できませんでした。既定値を使用します。", restoredDisplaySettings.error);
		}
		this.previewDisplayBoundaryData = null;
		this.previewDisplayBoundarySignature = "";
		this.previewDisplayAlphaPlane = null;
		this.previewDisplayAlphaPlaneSignature = "";
		this.previewDisplayImageBitmapCache = new Map();
		this.previewDisplayImageBitmapDisabled = typeof window.createImageBitmap !== "function";
		this.previewDisplayBoundaryWorkspace = null;
		this.previewDisplayCompositeCanvas = null;
		this.previewDisplayGenerationToken = 0;
		this.previewDisplaySourceFrame = 0;
		this.previewDisplaySourceRefreshKind = null;
		this.previewDisplayViewportFrame = 0;
		this.previewDisplayViewportRenderKind = null;
		this.previewDisplayBusy = false;
		this.previewDisplayPendingLayerSources = new Map();
		this.previewDisplayLastDebugMeasurement = null;
		this.previewDisplayDiagnosticRunning = false;
		this.previewDisplayHudSelection = null;
		this.previewDisplayHudLastPointerWasDrag = false;

		this.previewDisplayModeSelect.replaceChildren(...modes.PREVIEW_DISPLAY_MODES.map(definition => {
			const option = document.createElement("option");
			option.value = definition.id;
			option.textContent = definition.label;
			return option;
		}));
		this.previewDisplayModeSelect.value = modes.DEFAULT_SELECTED_MODE_ID;
		this.createPreviewBoundaryColorOptions();
		this.syncPreviewDisplaySettingsControls();

		const controller = {
			activate: () => this.generateTransparencyBoundary(),
			updateSource: context => this.generateTransparencyBoundary(context),
			renderViewport: () => this.renderTransparencyBoundary(),
			deactivate: () => this.deactivateTransparencyBoundary(),
			dispose: () => this.disposeTransparencyBoundary()
		};
		this.layerMonochrome = new window.CharacterLayerMonochromeDisplay.Controller({
			snapshot: () => ({
				...this.originalSize,
				scope: JSON.stringify([this.projectStorageScope, this.characterFolder]),
				ids: this.config.layers.map(layer => layer.id), prune: false,
				entries: this.config.layers.flatMap(layer => {
					const image = this.imageCache.get(layer.files[this.selected[layer.id]]);
					return image ? [{layer, image}] : [];
				})
			}),
			targets: () => [{container:this.viewer, base:this.viewer, interaction:this.previewWorkspace,
				blocked: () => Boolean(this.isInitializingCharacter || this.previewDisplayBusy || this.previewPanDrag || this.previewPanPending || this.previewPanKeyActive || this.cropDrag ||
					document.querySelector("dialog[open], .help-overlay, #preview-display-settings-panel:not([hidden])"))}],
			busy: busy => this.setPreviewDisplayBusy(busy),
			status: (message, failed) => this.setStatus(message, failed ? "error" : ""),
			ready: () => this.commitPreviewLayerSources(),
			deactivate: () => this.commitPreviewLayerSources(),
			error: () => { void this.setPreviewDisplayEnabled(false); }
		});
		this.compositeOpacity = new window.CharacterCompositeOpacityDisplay.Controller({
			...this.layerMonochrome.options
		});
		this.previewDisplayModeHost = new modes.PreviewDisplayModeControllerHost({
			selectedModeId: modes.DEFAULT_SELECTED_MODE_ID,
			enabled: false,
			controllers: { [modes.DEFAULT_SELECTED_MODE_ID]: controller, layerMonochrome: this.layerMonochrome, compositeOpacity:this.compositeOpacity }
		});

		this.previewDisplayEnabledInput.addEventListener("change", event => {
			void this.setPreviewDisplayEnabled(event.currentTarget.checked);
		});
		this.previewDisplayModeSelect.addEventListener("change", event => {
			this.closePreviewDisplaySettingsPanel(false);
			void this.setPreviewDisplayMode(event.currentTarget.value);
		});
		this.previewDisplaySettingsButton.addEventListener("click", () => {
			if (this.previewDisplaySettingsPanel.hidden) this.openPreviewDisplaySettingsPanel();
			else this.closePreviewDisplaySettingsPanel();
		});
		document.getElementById("preview-display-settings-close").addEventListener("click", () => {
			this.closePreviewDisplaySettingsPanel();
		});
		this.previewDisplayDiagnosticButton.addEventListener("click", () => {
			void this.runTransparencyBoundaryBenchmark();
		});
		this.bindPreviewDisplaySettingInputs();
		this.bindPreviewDisplayHudSelection();
		window.addEventListener("keydown", event => this.handlePreviewDisplaySettingsKeydown(event), true);

		this.viewerPreviewDisplayModesInitialized = true;
		this.updatePreviewDisplayDebugState(this.isDebugModeEnabled?.() === true);
		this.updatePreviewDisplayModeAvailability();
	},

	bindPreviewDisplayHudSelection() {
		this.previewDisplayHud.addEventListener("pointerdown", event => {
			this.startPreviewDisplayHudSelection(event);
		});
		window.addEventListener("pointermove", event => {
			this.trackPreviewDisplayHudSelection(event);
		});
		window.addEventListener("pointerup", event => {
			this.endPreviewDisplayHudSelection(event);
		});
		window.addEventListener("pointercancel", event => {
			this.endPreviewDisplayHudSelection(event, true);
		});
		window.addEventListener("blur", () => {
			this.endPreviewDisplayHudSelection(null, true);
		});
		this.previewDisplayHud.addEventListener("click", () => {
			if (this.previewDisplayHudLastPointerWasDrag) {
				this.previewDisplayHudLastPointerWasDrag = false;
				return;
			}
			this.selectPreviewDisplayHudText();
		});
	},

	startPreviewDisplayHudSelection(event) {
		if (event.button !== 0) return;
		this.endPreviewDisplayHudSelection(null, true);
		this.previewDisplayHudSelection = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			dragged: false
		};
		this.previewDisplayHudLastPointerWasDrag = false;
	},

	trackPreviewDisplayHudSelection(event) {
		const selection = this.previewDisplayHudSelection;
		if (!selection || event.pointerId !== selection.pointerId) return;
		if (Math.hypot(event.clientX - selection.startX, event.clientY - selection.startY) > 3) {
			selection.dragged = true;
		}
	},

	endPreviewDisplayHudSelection(event = null, cancelled = false) {
		const selection = this.previewDisplayHudSelection;
		if (!selection || (event?.pointerId !== undefined && event.pointerId !== selection.pointerId)) return;
		this.previewDisplayHudSelection = null;
		this.previewDisplayHudLastPointerWasDrag = !cancelled && selection.dragged;
	},

	selectPreviewDisplayHudText() {
		if (!this.previewDisplayHud?.textContent) return false;
		const range = document.createRange();
		range.selectNodeContents(this.previewDisplayHud);
		const selection = window.getSelection?.();
		if (!selection) return false;
		selection.removeAllRanges();
		selection.addRange(range);
		return true;
	},

	createPreviewBoundaryColorOptions() {
		const container = document.getElementById("preview-boundary-color-options");
		const darkCheckIds = new Set(["yellow", "cyan", "green", "white"]);
		container.replaceChildren(...this.previewDisplayModesApi.HIGHLIGHT_COLOR_PRESETS.map(color => {
			const label = document.createElement("label");
			label.className = "preview-boundary-color-option";
			label.title = color.label;
			const input = document.createElement("input");
			input.type = "radio";
			input.name = "preview-boundary-color";
			input.value = color.id;
			input.setAttribute("aria-label", color.label);
			const swatch = document.createElement("span");
			swatch.className = "preview-boundary-color-swatch";
			swatch.innerHTML = '<svg aria-hidden="true"><use href="#icon-check"></use></svg>';
			swatch.style.setProperty("--boundary-swatch", `var(${color.cssVariable})`);
			swatch.style.setProperty("--boundary-check", darkCheckIds.has(color.id) ? "#20252a" : "#fff");
			label.append(input, swatch);
			return label;
		}));
	},

	bindPreviewDisplaySettingInputs() {
		this.previewBoundaryThresholdRange.addEventListener("input", event => {
			this.previewBoundaryThresholdInput.value = event.currentTarget.value;
		});
		this.previewBoundaryThresholdRange.addEventListener("change", event => {
			this.commitPreviewBoundaryThreshold(event.currentTarget.value);
		});
		this.previewBoundaryThresholdInput.addEventListener("change", event => {
			this.commitPreviewBoundaryThreshold(event.currentTarget.value);
		});
		this.previewBoundaryThicknessRange.addEventListener("input", event => {
			this.commitPreviewBoundaryThickness(event.currentTarget.value);
		});
		this.previewBoundaryThicknessInput.addEventListener("change", event => {
			this.commitPreviewBoundaryThickness(event.currentTarget.value);
		});
		document.querySelectorAll("input[name='preview-boundary-placement']").forEach(input => {
			input.addEventListener("change", event => {
				if (!event.currentTarget.checked) return;
				this.updatePreviewDisplaySettings({ boundaryPlacement: event.currentTarget.value }, false);
			});
		});
		document.querySelectorAll("input[name='preview-boundary-color']").forEach(input => {
			input.addEventListener("change", event => {
				if (!event.currentTarget.checked) return;
				this.updatePreviewDisplaySettings({ highlightColorId: event.currentTarget.value }, false);
			});
		});
	},

	commitPreviewBoundaryThreshold(value) {
		const number = Number(value);
		if (!Number.isInteger(number) || number < 0 || number > 255) {
			this.syncPreviewDisplaySettingsControls();
			this.previewDisplaySettingsStatus.textContent = "アルファしきい値は0から255の整数で指定してください。";
			return false;
		}
		this.updatePreviewDisplaySettings({ alphaThreshold: number }, true);
		return true;
	},

	commitPreviewBoundaryThickness(value) {
		const number = Number(value);
		if (!Number.isInteger(number) || number < 1 || number > 30) {
			this.syncPreviewDisplaySettingsControls();
			this.previewDisplaySettingsStatus.textContent = "境界の太さは1から30の整数で指定してください。";
			return false;
		}
		this.updatePreviewDisplaySettings({ boundaryThickness: number }, false);
		return true;
	},

	updatePreviewDisplaySettings(changes, regenerateBoundary) {
		const previousSettings = this.previewDisplaySettings;
		const nextSettings = this.previewDisplayModesApi.normalizeTransparencyBoundarySettings({
			...previousSettings,
			...changes
		});
		const changedKeys = Object.keys(changes).filter(key => previousSettings[key] !== nextSettings[key]);
		this.previewDisplaySettings = nextSettings;
		this.syncPreviewDisplaySettingsControls();
		const saved = this.previewDisplaySettingsStore?.setSettings(nextSettings);
		if (saved?.error) {
			console.warn("透明境界の表示設定を保存できませんでした。", saved.error);
			this.previewDisplaySettingsStatus.textContent = "設定を反映しました。この画面だけで有効です。";
		} else {
			this.previewDisplaySettingsStatus.textContent = "設定をプレビューへ反映しました。";
		}
		if (!this.previewDisplayModeHost?.enabled || changedKeys.length === 0) return;
		if (regenerateBoundary) {
			const refreshKind = changedKeys.length === 1 && changedKeys[0] === "alphaThreshold"
				? "alphaThreshold"
				: "source";
			this.schedulePreviewDisplaySourceRefresh(refreshKind);
		}
		else if (changedKeys.length === 1 && changedKeys[0] === "highlightColorId") {
			this.schedulePreviewDisplayViewportRender("color");
		} else {
			this.schedulePreviewDisplayViewportRender("full");
		}
	},

	applyStoredPreviewDisplaySettings(settings) {
		const previousSettings = this.previewDisplaySettings;
		const nextSettings = this.previewDisplayModesApi.normalizeTransparencyBoundarySettings(settings);
		const changedKeys = Object.keys(nextSettings).filter(key => previousSettings[key] !== nextSettings[key]);
		if (changedKeys.length === 0) return false;
		this.previewDisplaySettings = nextSettings;
		this.syncPreviewDisplaySettingsControls();
		this.previewDisplaySettingsStatus.textContent = "別画面で変更された表示設定を反映しました。";
		this.setStatus?.("別画面で変更された透明境界の表示設定を反映しました。");
		if (!this.previewDisplayModeHost?.enabled) return true;
		if (changedKeys.includes("alphaThreshold")) {
			this.schedulePreviewDisplaySourceRefresh("alphaThreshold");
		} else if (changedKeys.length === 1 && changedKeys[0] === "highlightColorId") {
			this.schedulePreviewDisplayViewportRender("color");
		} else {
			this.schedulePreviewDisplayViewportRender("full");
		}
		return true;
	},

	syncPreviewDisplaySettingsControls() {
		const settings = this.previewDisplaySettings;
		this.previewBoundaryThresholdRange.value = String(settings.alphaThreshold);
		this.previewBoundaryThresholdInput.value = String(settings.alphaThreshold);
		this.previewBoundaryThicknessRange.value = String(settings.boundaryThickness);
		this.previewBoundaryThicknessInput.value = String(settings.boundaryThickness);
		document.querySelectorAll("input[name='preview-boundary-placement']").forEach(input => {
			input.checked = input.value === settings.boundaryPlacement;
		});
		document.querySelectorAll("input[name='preview-boundary-color']").forEach(input => {
			input.checked = input.value === settings.highlightColorId;
		});
	},

	openPreviewDisplaySettingsPanel() {
		if (this.previewDisplaySettingsButton.disabled) return;
		this.previewDisplaySettingsPanel.hidden = false;
		this.previewDisplaySettingsButton.setAttribute("aria-expanded", "true");
		this.previewBoundaryThresholdRange.focus();
	},

	closePreviewDisplaySettingsPanel(returnFocus = true) {
		if (!this.previewDisplaySettingsPanel || this.previewDisplaySettingsPanel.hidden) return;
		if (this.previewDisplaySettingsPanel.querySelector(".viewer-help-overlay")) window.CharacterViewerHelp?.closeGuide();
		this.previewDisplaySettingsPanel.hidden = true;
		this.previewDisplaySettingsButton.setAttribute("aria-expanded", "false");
		if (returnFocus && document.contains(this.previewDisplaySettingsButton)) this.previewDisplaySettingsButton.focus();
	},

	handlePreviewDisplaySettingsKeydown(event) {
		if (event.key !== "Escape" || this.previewDisplaySettingsPanel?.hidden) return;
		if (this.previewDisplaySettingsPanel.querySelector(".viewer-help-overlay")) return;
		event.preventDefault();
		event.stopPropagation();
		this.closePreviewDisplaySettingsPanel();
	},

	async setPreviewDisplayMode(modeId) {
		this.previewDisplayModeSelect.value = modeId;
		try {
			await this.previewDisplayModeHost.setSelectedMode(modeId);
		} catch (error) {
			this.previewDisplayModeSelect.value = this.previewDisplayModeHost.selectedModeId;
			this.setStatus(`表示モードを変更できませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
		this.updatePreviewDisplayDiagnosticAvailability();
		this.updatePreviewDisplayModeAvailability();
	},

	async setPreviewDisplayEnabled(enabled) {
		this.previewDisplayEnabledInput.checked = Boolean(enabled);
		try {
			await this.previewDisplayModeHost.setEnabled(enabled);
		} catch (error) {
			this.previewDisplayEnabledInput.checked = false;
			this.setStatus(`表示モードを切り替えられませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			await this.previewDisplayModeHost.setEnabled(false);
		}
		this.updatePreviewDisplayDiagnosticAvailability();
	},

	setPreviewDisplayBusy(busy) {
		this.previewDisplayBusy = Boolean(busy);
		const controlsBusy = this.previewDisplayBusy || this.previewDisplayDiagnosticRunning;
		this.previewDisplayModeSelect.disabled = controlsBusy || !this.originalSize;
		this.previewDisplaySettingsButton.disabled = controlsBusy || !this.originalSize || !this.previewDisplayModesApi.getPreviewDisplayModeDefinition(this.previewDisplayModeHost?.selectedModeId)?.hasSettings;
		this.previewDisplaySettingsPanel.querySelectorAll("input").forEach(element => {
			element.disabled = controlsBusy;
		});
		this.updatePreviewDisplayDiagnosticAvailability();
	},

	updatePreviewDisplayModeAvailability() {
		if (!this.viewerPreviewDisplayModesInitialized) return;
		const available = Boolean(this.originalSize && this.config && !document.body.classList.contains("project-empty"));
		this.previewDisplayEnabledInput.disabled = !available;
		this.previewDisplayModeSelect.disabled = !available || this.previewDisplayBusy;
		this.previewDisplaySettingsButton.disabled = !available || this.previewDisplayBusy || !this.previewDisplayModesApi.getPreviewDisplayModeDefinition(this.previewDisplayModeHost?.selectedModeId)?.hasSettings;
		this.updatePreviewDisplayDiagnosticAvailability();
		if (!available || this.previewDisplaySettingsButton.disabled) this.closePreviewDisplaySettingsPanel(false);
	},

	schedulePreviewDisplaySourceRefresh(refreshKind = "source") {
		if (!this.viewerPreviewDisplayModesInitialized || this.isInitializingCharacter) return;
		const normalizedKind = refreshKind === "alphaThreshold" ? "alphaThreshold" : "source";
		if (this.previewDisplaySourceRefreshKind !== "source") {
			this.previewDisplaySourceRefreshKind = normalizedKind;
		}
		if (this.previewDisplaySourceFrame) return;
		this.previewDisplaySourceFrame = requestAnimationFrame(() => {
			this.previewDisplaySourceFrame = 0;
			const pendingKind = this.previewDisplaySourceRefreshKind || "source";
			this.previewDisplaySourceRefreshKind = null;
			if (this.previewDisplayModeHost?.enabled) {
				void this.previewDisplayModeHost.updateSource({
					reuseAlphaPlane: pendingKind === "alphaThreshold",
					debugTrigger: pendingKind === "alphaThreshold" ? "alphaThreshold" : "source"
				});
			}
		});
	},

	schedulePreviewDisplayViewportRender(renderKind = "full") {
		if (!this.viewerPreviewDisplayModesInitialized) return;
		if (renderKind === "full" || !this.previewDisplayViewportRenderKind) {
			this.previewDisplayViewportRenderKind = renderKind;
		}
		if (this.previewDisplayViewportFrame) return;
		this.previewDisplayViewportFrame = requestAnimationFrame(() => {
			this.previewDisplayViewportFrame = 0;
			const pendingKind = this.previewDisplayViewportRenderKind || "full";
			this.previewDisplayViewportRenderKind = null;
			if (!this.previewDisplayModeHost?.enabled) return;
			if (pendingKind === "color" && this.recolorTransparencyBoundary()) return;
			void this.previewDisplayModeHost.renderViewport();
		});
	},

	stagePreviewLayerSource(layerId, source, original) {
		const canStage = !this.isInitializingCharacter
			&& this.previewDisplayModeHost?.enabled
			&& ((this.previewDisplayBoundaryData && !this.previewDisplayOverlay?.hidden)
				|| (this.layerMonochrome?.active && this.layerMonochrome.ready)
				|| (this.compositeOpacity?.active && this.compositeOpacity.ready));
		if (!canStage) return false;
		this.previewDisplayPendingLayerSources.set(layerId, { source, original });
		return true;
	},

	commitPreviewLayerSources() {
		if (!this.previewDisplayPendingLayerSources?.size) return;
		this.previewDisplayPendingLayerSources.forEach(({ source, original }, layerId) => {
			this.applyPreviewLayerSource(layerId, source, original);
		});
		this.previewDisplayPendingLayerSources.clear();
	},

	invalidatePreviewDisplaySource() {
		if (!this.viewerPreviewDisplayModesInitialized) return;
		this.layerMonochrome?.invalidate();
		this.compositeOpacity?.invalidate();
		this.previewDisplayGenerationToken += 1;
		this.previewDisplayBoundaryData = null;
		this.previewDisplayBoundarySignature = "";
		this.previewDisplayAlphaPlane = null;
		this.previewDisplayAlphaPlaneSignature = "";
		this.previewDisplayBoundaryWorkspace = null;
		this.releasePreviewDisplayCompositeCanvas();
		this.releasePreviewDisplayImageBitmapCache();
		this.previewDisplayPendingLayerSources.clear();
		this.hidePreviewDisplayOverlay();
	},

	getPreviewDisplayDebugNow() {
		return performance.now();
	},

	releasePreviewDisplayCompositeCanvas() {
		if (!this.previewDisplayCompositeCanvas) return;
		this.releaseCompositeCanvas(this.previewDisplayCompositeCanvas);
		this.previewDisplayCompositeCanvas = null;
	},

	releasePreviewDisplayImageBitmapCache() {
		if (!(this.previewDisplayImageBitmapCache instanceof Map)) {
			this.previewDisplayImageBitmapCache = new Map();
			return;
		}
		this.previewDisplayImageBitmapCache.forEach(bitmap => bitmap?.close?.());
		this.previewDisplayImageBitmapCache.clear();
	},

	async preparePreviewDisplayImageBitmapSnapshot(snapshot, shouldAbort = () => false) {
		if (this.previewDisplayImageBitmapDisabled || typeof window.createImageBitmap !== "function") return null;
		const currentCache = this.previewDisplayImageBitmapCache instanceof Map
			? this.previewDisplayImageBitmapCache
			: new Map();
		const nextCache = new Map();
		const createdBitmaps = [];
		const sourceImages = [];
		let reusedCount = 0;

		try {
			for (const image of snapshot.sourceImages) {
				if (shouldAbort()) throw this.transparencyBoundaryApi.createAbortError();
				let bitmap = nextCache.get(image);
				if (!bitmap) {
					bitmap = currentCache.get(image);
					if (bitmap) reusedCount += 1;
				}
				if (!bitmap) {
					bitmap = await window.createImageBitmap(image);
					createdBitmaps.push(bitmap);
				}
				if (shouldAbort()) throw this.transparencyBoundaryApi.createAbortError();
				nextCache.set(image, bitmap);
				sourceImages.push(bitmap);
			}
			return {
				snapshot: { ...snapshot, sourceImages },
				nextCache,
				createdBitmaps,
				createdCount: createdBitmaps.length,
				reusedCount
			};
		} catch (error) {
			createdBitmaps.forEach(bitmap => bitmap?.close?.());
			throw error;
		}
	},

	commitPreviewDisplayImageBitmapSnapshot(prepared) {
		if (!prepared?.nextCache) return;
		const previousCache = this.previewDisplayImageBitmapCache instanceof Map
			? this.previewDisplayImageBitmapCache
			: new Map();
		previousCache.forEach((bitmap, image) => {
			if (prepared.nextCache.get(image) !== bitmap) bitmap?.close?.();
		});
		this.previewDisplayImageBitmapCache = prepared.nextCache;
		prepared.createdBitmaps = [];
	},

	discardPreviewDisplayImageBitmapSnapshot(prepared) {
		prepared?.createdBitmaps?.forEach(bitmap => bitmap?.close?.());
		if (prepared) prepared.createdBitmaps = [];
	},

	createPreviewBoundaryDebugMeasurement(trigger, options = {}) {
		if (!this.isDebugModeEnabled?.()) return null;
		return {
			trigger,
			cacheHit: options.cacheHit === true || trigger === "displaySettings",
			publish: options.publish !== false,
			log: options.log !== false,
			onFinish: typeof options.onFinish === "function" ? options.onFinish : null,
			startedAt: this.getPreviewDisplayDebugNow(),
			width: this.originalSize?.width || 0,
			height: this.originalSize?.height || 0,
			metrics: {}
		};
	},

	finishPreviewBoundaryDebugMeasurement(measurement, outcome, publish = true) {
		if (!measurement) return null;
		const debugApi = window.CharacterToolsDebugMode;
		const metrics = measurement.metrics;
		const normalized = debugApi.normalizeDebugMeasurement({
			featureId: "transparencyBoundary",
			trigger: measurement.trigger,
			outcome,
			width: measurement.width,
			height: measurement.height,
			pixelCount: measurement.width * measurement.height,
			totalMs: this.getPreviewDisplayDebugNow() - measurement.startedAt,
			phases: {
				compositeMs: metrics.compositeMs,
				imageBitmapPrepareMs: metrics.imageBitmapPrepareMs,
				pixelReadMs: metrics.pixelReadMs,
				alphaClassifyMs: metrics.alphaClassifyMs,
				boundaryDetectMs: metrics.boundaryDetectMs,
				maskRenderMs: metrics.maskRenderMs,
				maskHorizontalMs: metrics.maskHorizontalMs,
				maskVerticalAndPlacementMs: metrics.maskVerticalAndPlacementMs,
				maskScaleMs: metrics.maskScaleMs,
				canvasTransferMs: metrics.canvasTransferMs
			},
			yieldCount: metrics.yieldCount,
			yieldWaitMs: metrics.yieldWaitMs,
			cacheHit: measurement.cacheHit
		});
		if (measurement.log) {
			if (normalized.outcome === "success") {
				console.debug(
					"[Debug][transparencyBoundary]",
					this.getPreviewBoundaryHudText(normalized),
					normalized
				);
			} else {
				console.debug("[Debug][transparencyBoundary]", normalized);
			}
		}
		if (publish && measurement.publish && this.isDebugModeEnabled?.()) {
			this.previewDisplayLastDebugMeasurement = normalized;
			this.updatePreviewBoundaryHud();
		}
		if (measurement.onFinish) {
			try {
				measurement.onFinish(normalized);
			} catch (error) {
				console.warn("デバッグ計測結果を受け渡せませんでした。", error);
			}
		}
		return normalized;
	},

	getPreviewBoundaryDebugStatusSuffix(measurement) {
		if (!measurement || !this.isDebugModeEnabled?.()) return "";
		return `（${window.CharacterToolsDebugMode.formatDebugMilliseconds(measurement.totalMs)}）`;
	},

	getPreviewBoundaryHudText(measurement = null) {
		const placementLabels = { outside: "外側", center: "中央", inside: "内側" };
		const lines = [
			`境界強調：${placementLabels[this.previewDisplaySettings.boundaryPlacement]} ${this.previewDisplaySettings.boundaryThickness}px`
		];
		if (measurement?.outcome === "success") {
			const format = window.CharacterToolsDebugMode.formatDebugMilliseconds;
			const phases = measurement.phases;
			const readAndClassify = (phases.pixelReadMs || 0) + (phases.alphaClassifyMs || 0);
			const draw = (phases.maskRenderMs || 0) + (phases.canvasTransferMs || 0);
			const preparation = phases.imageBitmapPrepareMs > 0
				? `｜準備 ${format(phases.imageBitmapPrepareMs)}`
				: "";
			lines.push(
				`合計 ${format(measurement.totalMs)}${preparation}｜合成 ${format(phases.compositeMs)}｜読取・分類 ${format(readAndClassify)}｜判定 ${format(phases.boundaryDetectMs)}｜描画 ${format(draw)}`
			);
		}
		return lines.join("\n");
	},

	updatePreviewBoundaryHud() {
		if (!this.previewDisplayHud || !this.previewDisplayBoundaryData || this.previewDisplayOverlay?.hidden) return;
		const measurement = this.isDebugModeEnabled?.() ? this.previewDisplayLastDebugMeasurement : null;
		this.previewDisplayHud.textContent = this.getPreviewBoundaryHudText(measurement);
		this.previewDisplayHud.hidden = false;
	},

	updatePreviewDisplayDebugState(enabled) {
		if (!enabled) this.previewDisplayLastDebugMeasurement = null;
		if (this.previewDisplayDiagnostic) this.previewDisplayDiagnostic.hidden = !enabled;
		this.updatePreviewDisplayDiagnosticAvailability();
		this.updatePreviewBoundaryHud();
	},

	updatePreviewDisplayDiagnosticAvailability() {
		if (!this.previewDisplayDiagnosticButton) return;
		this.previewDisplayDiagnosticButton.disabled = !this.isDebugModeEnabled?.()
			|| !this.previewDisplayModeHost?.enabled
			|| this.previewDisplayModeHost?.activeModeId !== "transparencyBoundary"
			|| !this.originalSize
			|| !this.config
			|| this.previewDisplayBusy
			|| this.previewDisplayDiagnosticRunning;
	},

	waitForPreviewDisplayPaint(frames = 2) {
		return new Promise(resolve => {
			const wait = remaining => {
				if (remaining <= 0) {
					resolve();
					return;
				}
				requestAnimationFrame(() => wait(remaining - 1));
			};
			wait(frames);
		});
	},

	async generateTransparencyBoundary(options = {}) {
		if (!this.originalSize || !this.config) return false;
		const token = ++this.previewDisplayGenerationToken;
		const settings = { ...this.previewDisplaySettings };
		const debugMeasurement = this.createPreviewBoundaryDebugMeasurement(options.debugTrigger || "source", {
			publish: options.debugPublish,
			log: options.debugLog,
			onFinish: options.onDebugMeasurement,
			cacheHit: false
		});
		const hasPreviousDisplay = Boolean(this.previewDisplayBoundaryData && !this.previewDisplayOverlay.hidden);
		if (!hasPreviousDisplay) {
			this.previewDisplayHud.textContent = "境界強調：生成中…";
			this.previewDisplayHud.hidden = false;
		}
		this.previewDisplaySettingsStatus.textContent = "境界表示を更新しています…";
		this.setPreviewDisplayBusy(true);
		let compositeCanvas = null;
		let preparedBitmapSnapshot = null;
		let bitmapSnapshotCommitted = false;
		try {
			const snapshot = options.sourceSnapshot || this.createCompositeSourceSnapshot();
			const canReuseAlphaPlane = options.reuseAlphaPlane === true
				&& this.previewDisplayAlphaPlane instanceof Uint8Array
				&& this.previewDisplayAlphaPlaneSignature === snapshot.signature
				&& this.previewDisplayAlphaPlane.length === snapshot.originalSize.width * snapshot.originalSize.height;
			let boundaryData;
			let nextAlphaPlane = null;
			if (canReuseAlphaPlane) {
				if (debugMeasurement) {
					debugMeasurement.cacheHit = true;
					debugMeasurement.width = snapshot.originalSize.width;
					debugMeasurement.height = snapshot.originalSize.height;
				}
				boundaryData = await this.transparencyBoundaryApi.createBoundaryDataFromAlphaPlane(
					this.previewDisplayAlphaPlane,
					snapshot.originalSize.width,
					snapshot.originalSize.height,
					settings.alphaThreshold,
					{
						shouldAbort: () => token !== this.previewDisplayGenerationToken,
						metrics: debugMeasurement?.metrics
					}
				);
			} else {
				let compositeSnapshot = snapshot;
				if (!options.sourceSnapshot && !this.previewDisplayImageBitmapDisabled) {
					const preparationStartedAt = debugMeasurement ? this.getPreviewDisplayDebugNow() : 0;
					try {
						preparedBitmapSnapshot = await this.preparePreviewDisplayImageBitmapSnapshot(
							snapshot,
							() => token !== this.previewDisplayGenerationToken
						);
						if (preparedBitmapSnapshot) compositeSnapshot = preparedBitmapSnapshot.snapshot;
					} catch (error) {
						if (error?.name === "AbortError") throw error;
						this.previewDisplayImageBitmapDisabled = true;
						this.releasePreviewDisplayImageBitmapCache();
						console.warn("透明境界の処理用ImageBitmapを準備できないため、従来の画像処理へ戻します。", error);
					} finally {
						if (debugMeasurement) {
							debugMeasurement.metrics.imageBitmapPrepareMs = this.getPreviewDisplayDebugNow() - preparationStartedAt;
						}
					}
				}
				const compositeStartedAt = debugMeasurement ? this.getPreviewDisplayDebugNow() : 0;
				compositeCanvas = this.createCompositeCanvas(compositeSnapshot, {
					willReadFrequently: true,
					canvas: this.previewDisplayCompositeCanvas
				});
				this.previewDisplayCompositeCanvas = compositeCanvas;
				if (debugMeasurement) {
					debugMeasurement.metrics.compositeMs = this.getPreviewDisplayDebugNow() - compositeStartedAt;
					debugMeasurement.width = compositeCanvas.width;
					debugMeasurement.height = compositeCanvas.height;
				}
				const scanned = await this.transparencyBoundaryApi.scanCanvas(
					compositeCanvas,
					settings.alphaThreshold,
					{
						shouldAbort: () => token !== this.previewDisplayGenerationToken,
						metrics: debugMeasurement?.metrics
					}
				);
				nextAlphaPlane = scanned.alphaPlane;
				const { alphaPlane: _alphaPlane, ...scannedBoundaryData } = scanned;
				boundaryData = scannedBoundaryData;
			}
			if (token !== this.previewDisplayGenerationToken) {
				this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "aborted", false);
				return false;
			}
			const currentSignature = this.createCompositeSourceSnapshot().signature;
			if (currentSignature !== snapshot.signature) {
				this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "aborted", false);
				return false;
			}
			if (preparedBitmapSnapshot) {
				this.commitPreviewDisplayImageBitmapSnapshot(preparedBitmapSnapshot);
				bitmapSnapshotCommitted = true;
			}
			if (nextAlphaPlane instanceof Uint8Array
				&& nextAlphaPlane.length === boundaryData.width * boundaryData.height) {
				this.previewDisplayAlphaPlane = nextAlphaPlane;
				this.previewDisplayAlphaPlaneSignature = snapshot.signature;
			}
			this.previewDisplayBoundaryData = boundaryData;
			this.previewDisplayBoundarySignature = snapshot.signature;
			if (boundaryData.opaqueBoundaryCount === 0) {
				this.previewDisplayBoundaryWorkspace = null;
				this.commitPreviewLayerSources();
				this.hidePreviewDisplayOverlay();
				const measurement = this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "noBoundary", false);
				this.setStatus(`指定したしきい値では、合成画像内に透明・不透明の境界がありません。${this.getPreviewBoundaryDebugStatusSuffix(measurement)}`);
				this.previewDisplaySettingsStatus.textContent = "指定したしきい値では境界がありません。";
				return true;
			}
			const rendered = this.renderTransparencyBoundary(debugMeasurement);
			// Canvasとimgの変更を同じJavaScript処理内で行い、途中状態を画面へ描画させません。
			this.commitPreviewLayerSources();
			if (!rendered) return false;
			const measurement = this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "success");
			this.setStatus(`透明境界を強調表示しました。${this.getPreviewBoundaryDebugStatusSuffix(measurement)}`);
			this.previewDisplaySettingsStatus.textContent = "境界表示を更新しました。";
			return true;
		} catch (error) {
			if (error?.name === "AbortError" || token !== this.previewDisplayGenerationToken) {
				this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "aborted", false);
				return false;
			}
			this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "error", false);
			this.releasePreviewDisplayCompositeCanvas();
			this.commitPreviewLayerSources();
			const message = error?.name === "SecurityError"
				? "画像の画素を読み取れませんでした。起動方法と画像の参照元を確認してください。"
				: `透明境界を表示できませんでした: ${window.CharacterProjectAccess.describeError(error)}`;
			this.setStatus(message, "error");
			setTimeout(() => {
				if (token === this.previewDisplayGenerationToken) void this.setPreviewDisplayEnabled(false);
			}, 0);
			return false;
		} finally {
			if (preparedBitmapSnapshot && !bitmapSnapshotCommitted) {
				this.discardPreviewDisplayImageBitmapSnapshot(preparedBitmapSnapshot);
			}
			if (token === this.previewDisplayGenerationToken) this.setPreviewDisplayBusy(false);
		}
	},

	getPreviewBoundaryColor() {
		const preset = this.previewDisplayModesApi.getHighlightColorPreset(this.previewDisplaySettings.highlightColorId);
		if (!preset) return "#ff00ff";
		return getComputedStyle(document.documentElement).getPropertyValue(preset.cssVariable).trim() || preset.fallback;
	},

	recolorTransparencyBoundary() {
		if (!this.previewDisplayModeHost?.enabled || !this.previewDisplayBoundaryData
			|| !this.previewDisplayOverlay || this.previewDisplayOverlay.hidden
			|| this.previewDisplayOverlay.width !== this.previewDisplayBoundaryData.width
			|| this.previewDisplayOverlay.height !== this.previewDisplayBoundaryData.height) {
			return false;
		}
		const debugMeasurement = this.createPreviewBoundaryDebugMeasurement("displaySettings");
		try {
			this.transparencyBoundaryApi.recolorOverlayCanvas(
				this.previewDisplayOverlay,
				this.getPreviewBoundaryColor(),
				{ metrics: debugMeasurement?.metrics }
			);
			this.finishPreviewBoundaryDebugMeasurement(debugMeasurement, "success");
			this.updatePreviewBoundaryHud();
			return true;
		} catch (_error) {
			// 高速経路を利用できない環境では、呼び出し側が従来の全再描画へ戻します。
			return false;
		}
	},

	renderTransparencyBoundary(debugMeasurement) {
		if (!this.previewDisplayModeHost?.enabled || !this.previewDisplayBoundaryData) return false;
		const ownsDebugMeasurement = arguments.length === 0;
		const activeDebugMeasurement = ownsDebugMeasurement
			? this.createPreviewBoundaryDebugMeasurement("displaySettings")
			: debugMeasurement;
		// 太さは元画像の画素数を基準とします。ズーム時はCanvas自体をCSS拡縮し、再描画しません。
		const width = this.previewDisplayBoundaryData.width;
		const height = this.previewDisplayBoundaryData.height;
		if (width < 1 || height < 1) return false;
		try {
			this.transparencyBoundaryApi.renderBoundaryOverlay(
				this.previewDisplayOverlay,
				this.previewDisplayBoundaryData,
				{
					boundaryPlacement: this.previewDisplaySettings.boundaryPlacement,
					boundaryThickness: this.previewDisplaySettings.boundaryThickness,
					color: this.getPreviewBoundaryColor()
				},
				{
					width,
					height,
					workspace: this.previewDisplayBoundaryWorkspace || (this.previewDisplayBoundaryWorkspace = {}),
					metrics: activeDebugMeasurement?.metrics
				}
			);
			this.previewDisplayOverlay.hidden = false;
			if (ownsDebugMeasurement) {
				this.finishPreviewBoundaryDebugMeasurement(activeDebugMeasurement, "success");
			}
			this.updatePreviewBoundaryHud();
			return true;
		} catch (error) {
			this.finishPreviewBoundaryDebugMeasurement(activeDebugMeasurement, "error", false);
			this.hidePreviewDisplayOverlay();
			this.setStatus(`境界表示を更新できませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			setTimeout(() => {
				if (this.previewDisplayModeHost?.enabled) void this.setPreviewDisplayEnabled(false);
			}, 0);
			return false;
		}
	},

	hidePreviewDisplayOverlay() {
		if (!this.previewDisplayOverlay) return;
		this.previewDisplayOverlay.hidden = true;
		this.previewDisplayHud.hidden = true;
		this.previewDisplayHud.textContent = "";
		this.transparencyBoundaryApi.clearOverlayCanvas(this.previewDisplayOverlay);
	},

	deactivateTransparencyBoundary() {
		this.previewDisplayGenerationToken += 1;
		this.commitPreviewLayerSources();
		this.previewDisplayBoundaryData = null;
		this.previewDisplayBoundarySignature = "";
		this.previewDisplayAlphaPlane = null;
		this.previewDisplayAlphaPlaneSignature = "";
		this.previewDisplayBoundaryWorkspace = null;
		this.releasePreviewDisplayCompositeCanvas();
		this.releasePreviewDisplayImageBitmapCache();
		this.setPreviewDisplayBusy(false);
		this.hidePreviewDisplayOverlay();
	},

	disposeTransparencyBoundary() {
		this.deactivateTransparencyBoundary();
		this.closePreviewDisplaySettingsPanel(false);
		this.previewDisplaySettingsUnsubscribe?.();
		this.previewDisplaySettingsUnsubscribe = null;
		this.previewDisplaySettingsStore?.dispose?.();
		if (this.previewDisplaySourceFrame) cancelAnimationFrame(this.previewDisplaySourceFrame);
		if (this.previewDisplayViewportFrame) cancelAnimationFrame(this.previewDisplayViewportFrame);
		this.previewDisplaySourceFrame = 0;
		this.previewDisplaySourceRefreshKind = null;
		this.previewDisplayViewportFrame = 0;
		this.previewDisplayViewportRenderKind = null;
	},

	resetPreviewDisplayModeForProjectClose() {
		if (!this.viewerPreviewDisplayModesInitialized) return;
		this.invalidatePreviewDisplaySource();
		this.closePreviewDisplaySettingsPanel(false);
		this.previewDisplayEnabledInput.checked = false;
		void this.previewDisplayModeHost.setEnabled(false);
		this.updatePreviewDisplayModeAvailability();
	}
});
