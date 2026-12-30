"use strict";

/*
 * sabunPepper Editor
 * 常設・拡大合成プレビューで共有する表示モードUIと透明境界表示を担当します。
 * 設定パネルと境界解析結果は1件だけ保持し、各プレビューには表示用Canvasだけを分けます。
 */

Object.assign(window.ConfigEditor.prototype, {
	initializeEditorPreviewDisplayModes() {
		if (this.editorPreviewDisplayModesInitialized) return;
		const modes = window.CharacterPreviewDisplayModes;
		const boundary = window.CharacterTransparencyBoundary;
		if (!modes || !boundary) throw new Error("プレビュー表示モードの共通基盤を読み込めません。");

		this.editorPreviewDisplayModesApi = modes;
		this.editorTransparencyBoundaryApi = boundary;
		this.editorPreviewConstantControls = document.getElementById("editor-preview-display-controls-constant");
		this.editorPreviewDialogControls = document.getElementById("editor-preview-display-controls-dialog");
		this.editorPreviewDisplayEnabledInputs = [
			document.getElementById("editor-preview-display-enabled-constant"),
			document.getElementById("editor-preview-display-enabled-dialog")
		];
		this.editorPreviewDisplayModeSelects = [
			document.getElementById("editor-preview-display-mode-constant"),
			document.getElementById("editor-preview-display-mode-dialog")
		];
		this.editorPreviewDisplaySettingsButtons = [
			document.getElementById("editor-preview-display-settings-constant"),
			document.getElementById("editor-preview-display-settings-dialog")
		];
		this.editorPreviewDisplaySettingsPanel = document.getElementById("editor-preview-display-settings-panel");
		this.editorPreviewDisplaySettingsStatus = document.getElementById("editor-preview-display-settings-status");
		this.editorPreviewBoundaryThresholdRange = document.getElementById("editor-preview-boundary-threshold-range");
		this.editorPreviewBoundaryThresholdInput = document.getElementById("editor-preview-boundary-threshold");
		this.editorPreviewBoundaryThicknessRange = document.getElementById("editor-preview-boundary-thickness-range");
		this.editorPreviewBoundaryThicknessInput = document.getElementById("editor-preview-boundary-thickness");
		this.editorPreviewBoundaryColorOptions = document.getElementById("editor-preview-boundary-color-options");
		this.editorPreviewBoundaryOverlays = {
			constant: document.getElementById("editor-preview-boundary-overlay-constant"),
			dialog: document.getElementById("editor-preview-boundary-overlay-dialog")
		};
		this.editorPreviewDisplayHud = document.getElementById("editor-preview-display-hud");
		this.editorPreviewDisplaySettingsStore = new modes.TransparencyBoundarySettingsStore();
		this.editorPreviewDisplaySettingsUnsubscribe = this.editorPreviewDisplaySettingsStore.subscribe(change => {
			if (change.source === "storage") this.applyStoredEditorPreviewDisplaySettings(change.settings);
		});
		const restoredDisplaySettings = this.editorPreviewDisplaySettingsStore.restore();
		this.editorPreviewDisplaySettings = restoredDisplaySettings.settings;
		if (restoredDisplaySettings.error) {
			console.warn("透明境界の表示設定を復元できませんでした。既定値を使用します。", restoredDisplaySettings.error);
		}
		this.editorPreviewBoundaryData = null;
		this.editorPreviewAlphaPlane = null;
		this.editorPreviewAlphaPlaneSignature = "";
		this.editorPreviewBoundarySignature = "";
		this.editorPreviewBoundaryWorkspaces = { constant: {}, dialog: {} };
		this.editorPreviewDisplayGenerationToken = 0;
		this.editorPreviewDisplayBusy = false;
		this.editorPreviewDisplayActiveSettingsButton = null;
		this.editorPreviewDisplayRenderFrame = 0;
		this.editorPreviewDisplayLastDebugMeasurement = null;
		this.editorPreviewDisplayHudPointer = null;
		this.editorPreviewDisplayHudLastPointerWasDrag = false;

		const options = modes.PREVIEW_DISPLAY_MODES.map(definition => {
			const option = document.createElement("option");
			option.value = definition.id;
			option.textContent = definition.label;
			return option;
		});
		this.editorPreviewDisplayModeSelects.forEach(select => {
			select.replaceChildren(...options.map(option => option.cloneNode(true)));
			select.value = modes.DEFAULT_SELECTED_MODE_ID;
		});
		this.createEditorPreviewBoundaryColorOptions();
		this.syncEditorPreviewDisplaySettingsControls();

		const controller = {
			activate: () => this.generateEditorTransparencyBoundary(),
			updateSource: context => this.generateEditorTransparencyBoundary(context),
			renderViewport: () => this.renderEditorTransparencyBoundary(),
			deactivate: () => this.deactivateEditorTransparencyBoundary(),
			dispose: () => this.disposeEditorTransparencyBoundary()
		};
		const monochromeDisplay = window.CharacterLayerMonochromeDisplay;
		if (!monochromeDisplay?.Controller) throw new Error("モノクロ表示の共通基盤を読み込めません。");
		this.editorPreviewMonochromeController = new monochromeDisplay.Controller({
			snapshot: () => {
				this.pruneEditorPreviewSavedMonochromeIds();
				return {
					width: this.initialPreviewSourceCanvas.width,
					height: this.initialPreviewSourceCanvas.height,
					scope: JSON.stringify([this.projectStorageScope, this.currentFolder]),
					ids: this.config.layers.map(layer => layer.id),
					prune: false,
					entries: (this.editorPreviewPartHitSources || []).map(({ layer, image }) => ({ layer, image }))
				};
			},
			targets: () => [
				{
					container: this.compositionPreviewCanvas.parentElement,
					base: this.compositionPreviewCanvas,
					sharp: () => this.compositionPreviewCanvas.classList.contains("is-sharp-preview"),
					interaction: document.getElementById("composition-preview-open"),
					hover: true,
					blocked: () => Boolean(this.previewDialog.open || this.isLoadingCharacterFolder || this.editorPreviewDisplaySourceUpdatePending),
					visible: () => true
				},
				{
					container: this.editorPreviewZoomSurface,
					base: this.previewDialogCanvas,
					interaction: this.editorPreviewZoomSurface,
					hover: true,
					blocked: () => Boolean(this.editorPreviewPanDrag || this.editorPreviewPanPending
						|| this.editorPreviewPanKeyActive || this.editorPreviewDisplaySourceUpdatePending
						|| this.isLoadingCharacterFolder
						|| document.querySelector("dialog[open]:not(#preview-dialog), .editor-help-overlay, #editor-preview-display-settings-panel:not([hidden]), #app-more-menu-popover.is-open, #editor-project-menu:not([hidden]), #config-save-menu:not([hidden])")),
					visible: () => this.previewDialog.open
				}
			],
			busy: busy => this.setEditorPreviewDisplayBusy(busy),
			status: (message, isError) => this.showMessage(message, isError ? "error" : ""),
			ready: () => {
				if (this.editorPreviewDisplaySourceUpdatePending) {
					this.editorPreviewDisplaySourceUpdatePending = false;
					this.renderPreviewCanvases(false);
				}
			},
			deactivate: () => {
				if (this.editorPreviewDisplaySourceUpdatePending) {
					this.editorPreviewDisplaySourceUpdatePending = false;
					this.renderPreviewCanvases(false);
				}
			},
			error: error => {
				if (this.editorPreviewDisplaySourceUpdatePending) {
					this.editorPreviewDisplaySourceUpdatePending = false;
					this.renderPreviewCanvases(false);
				}
				this.showMessage(`モノクロ表示を更新できませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
				this.setEditorPreviewDisplayBusy(false);
				setTimeout(() => {
					if (this.editorPreviewDisplayModeHost?.activeModeId === "layerMonochrome") {
						void this.setEditorPreviewDisplayEnabled(false);
					}
				}, 0);
			}
		});
		this.layerMonochrome = this.editorPreviewMonochromeController;
		this.compositeOpacity = new window.CharacterCompositeOpacityDisplay.Controller({
			...this.layerMonochrome.options,
			snapshot: () => ({
				width:this.initialPreviewSourceCanvas.width, height:this.initialPreviewSourceCanvas.height,
				scope:JSON.stringify([this.projectStorageScope,this.currentFolder]),
				canvas:this.initialPreviewSourceCanvas,
				revision:`${this.initialPreviewToken}|${this.initialPreviewSignature}`
			}),
			error: error => {
				this.showMessage(`不透明化を更新できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
				setTimeout(() => {
					if(this.editorPreviewDisplayModeHost?.activeModeId === "compositeOpacity")void this.setEditorPreviewDisplayEnabled(false);
				},0);
			}
		});
		this.editorPreviewDisplayModeHost = new modes.PreviewDisplayModeControllerHost({
			selectedModeId: modes.DEFAULT_SELECTED_MODE_ID,
			enabled: false,
			controllers: {
				[modes.DEFAULT_SELECTED_MODE_ID]: controller,
				layerMonochrome: this.editorPreviewMonochromeController,
				compositeOpacity:this.compositeOpacity
			}
		});

		this.editorPreviewDisplayEnabledInputs.forEach(input => {
			input.addEventListener("change", event => {
				void this.setEditorPreviewDisplayEnabled(event.currentTarget.checked);
			});
		});
		this.editorPreviewDisplayModeSelects.forEach(select => {
			select.addEventListener("change", event => {
				void this.setEditorPreviewDisplayMode(event.currentTarget.value);
			});
		});
		this.editorPreviewDisplaySettingsButtons.forEach(button => {
			button.addEventListener("click", () => {
				if (!this.editorPreviewDisplaySettingsPanel.hidden
					&& this.editorPreviewDisplayActiveSettingsButton === button) {
					this.closeEditorPreviewDisplaySettingsPanel();
					return;
				}
				const parent = button === this.editorPreviewDisplaySettingsButtons[1]
					? this.editorPreviewDialogControls
					: this.editorPreviewConstantControls;
				this.openEditorPreviewDisplaySettingsPanel(button, parent);
			});
		});
		document.getElementById("editor-preview-display-settings-close").addEventListener("click", () => {
			this.closeEditorPreviewDisplaySettingsPanel();
		});
		this.bindEditorPreviewDisplaySettingInputs();
		this.bindEditorPreviewDisplayHudSelection();
		window.addEventListener("keydown", event => this.handleEditorPreviewDisplaySettingsKeydown(event), true);
		this.editorPreviewDisplaySettingsPositionHandler = () => {
			this.positionEditorPreviewDisplaySettingsPanel();
		};
		window.addEventListener("resize", this.editorPreviewDisplaySettingsPositionHandler);
		window.addEventListener("scroll", this.editorPreviewDisplaySettingsPositionHandler, true);
		this.previewDialog.addEventListener("close", () => {
			if (this.previewDialog.open) return;
			if (this.editorPreviewDisplayActiveSettingsButton === this.editorPreviewDisplaySettingsButtons[1]) {
				this.closeEditorPreviewDisplaySettingsPanel(false);
			}
			this.clearEditorPreviewBoundaryOverlay("dialog");
			this.editorPreviewBoundaryWorkspaces.dialog = {};
			if (["layerMonochrome","compositeOpacity"].includes(this.editorPreviewDisplayModeHost.activeModeId)) {
				void this.editorPreviewDisplayModeHost.renderViewport();
			}
		});

		this.editorPreviewDisplayModesInitialized = true;
		this.syncEditorPreviewDisplayControls();
		this.updateEditorPreviewDisplayDebugState(this.isDebugModeEnabled?.() === true);
		this.updateEditorPreviewDisplayModeAvailability();
	},

	pruneEditorPreviewSavedMonochromeIds() {
		if (this.isLoadingCharacterFolder) return;
		const baseline = this.diskConfigBaselines?.get(this.currentFolder);
		if (baseline?.kind !== "present" || typeof baseline.text !== "string") return;
		const scope = JSON.stringify([this.projectStorageScope, this.currentFolder]);
		if (this.editorPreviewMonochromePrunedScope === scope
			&& this.editorPreviewMonochromePrunedText === baseline.text) return;
		try {
			const saved = JSON.parse(baseline.text);
			if (!Array.isArray(saved.layers)) return;
			const ids = saved.layers.map(layer => layer.id).filter(id => typeof id === "string");
			this.editorPreviewMonochromeColorStore ||= new window.CharacterLayerMonochrome.ColorAssignmentStore();
			this.editorPreviewMonochromeColorStore.get(scope, ids, { prune: true });
			this.editorPreviewMonochromePrunedScope = scope;
			this.editorPreviewMonochromePrunedText = baseline.text;
		} catch (error) {
			console.warn("保存済みレイヤーIDの色割り当てを整理できませんでした。", error);
		}
	},

	bindEditorPreviewDisplayHudSelection() {
		const hud = this.editorPreviewDisplayHud;
		hud.addEventListener("pointerdown", event => {
			if (event.button !== 0) return;
			this.editorPreviewDisplayHudPointer = {
				pointerId: event.pointerId,
				startX: event.clientX,
				startY: event.clientY,
				dragged: false
			};
			this.editorPreviewDisplayHudLastPointerWasDrag = false;
			event.stopPropagation();
		});
		hud.addEventListener("pointermove", event => {
			const pointer = this.editorPreviewDisplayHudPointer;
			if (!pointer || pointer.pointerId !== event.pointerId) return;
			if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 3) {
				pointer.dragged = true;
			}
			event.stopPropagation();
		});
		const finish = event => {
			const pointer = this.editorPreviewDisplayHudPointer;
			if (!pointer || (event?.pointerId !== undefined && pointer.pointerId !== event.pointerId)) return;
			this.editorPreviewDisplayHudLastPointerWasDrag = pointer.dragged;
			this.editorPreviewDisplayHudPointer = null;
			event?.stopPropagation?.();
		};
		hud.addEventListener("pointerup", finish);
		hud.addEventListener("pointercancel", finish);
		hud.addEventListener("click", event => {
			event.stopPropagation();
			if (this.editorPreviewDisplayHudLastPointerWasDrag) {
				this.editorPreviewDisplayHudLastPointerWasDrag = false;
				return;
			}
			this.selectEditorPreviewDisplayHudText();
		});
		for (const eventName of ["wheel", "dblclick", "contextmenu"]) {
			hud.addEventListener(eventName, event => event.stopPropagation());
		}
	},

	selectEditorPreviewDisplayHudText() {
		if (!this.editorPreviewDisplayHud?.textContent) return false;
		const range = document.createRange();
		range.selectNodeContents(this.editorPreviewDisplayHud);
		const selection = window.getSelection?.();
		if (!selection) return false;
		selection.removeAllRanges();
		selection.addRange(range);
		return true;
	},

	createEditorPreviewBoundaryColorOptions() {
		const darkCheckIds = new Set(["yellow", "cyan", "green", "white"]);
		this.editorPreviewBoundaryColorOptions.replaceChildren(
			...this.editorPreviewDisplayModesApi.HIGHLIGHT_COLOR_PRESETS.map(color => {
				const label = document.createElement("label");
				label.className = "editor-preview-boundary-color-option";
				label.title = color.label;
				const input = document.createElement("input");
				input.type = "radio";
				input.name = "editor-preview-boundary-color";
				input.value = color.id;
				input.setAttribute("aria-label", color.label);
				const swatch = document.createElement("span");
				swatch.className = "editor-preview-boundary-color-swatch";
				swatch.innerHTML = '<svg aria-hidden="true"><use href="#icon-check"></use></svg>';
				swatch.style.setProperty("--boundary-swatch", `var(${color.cssVariable})`);
				swatch.style.setProperty("--boundary-check", darkCheckIds.has(color.id) ? "#20252a" : "#fff");
				label.append(input, swatch);
				return label;
			})
		);
	},

	bindEditorPreviewDisplaySettingInputs() {
		this.editorPreviewBoundaryThresholdRange.addEventListener("input", event => {
			this.editorPreviewBoundaryThresholdInput.value = event.currentTarget.value;
		});
		this.editorPreviewBoundaryThresholdRange.addEventListener("change", event => {
			this.commitEditorPreviewBoundaryThreshold(event.currentTarget.value);
		});
		this.editorPreviewBoundaryThresholdInput.addEventListener("change", event => {
			this.commitEditorPreviewBoundaryThreshold(event.currentTarget.value);
		});
		this.editorPreviewBoundaryThicknessRange.addEventListener("input", event => {
			this.commitEditorPreviewBoundaryThickness(event.currentTarget.value);
		});
		this.editorPreviewBoundaryThicknessInput.addEventListener("change", event => {
			this.commitEditorPreviewBoundaryThickness(event.currentTarget.value);
		});
		document.querySelectorAll("input[name='editor-preview-boundary-placement']").forEach(input => {
			input.addEventListener("change", event => {
				if (event.currentTarget.checked) {
					this.updateEditorPreviewDisplaySettings({ boundaryPlacement: event.currentTarget.value }, false);
				}
			});
		});
		document.querySelectorAll("input[name='editor-preview-boundary-color']").forEach(input => {
			input.addEventListener("change", event => {
				if (event.currentTarget.checked) {
					this.updateEditorPreviewDisplaySettings({ highlightColorId: event.currentTarget.value }, false);
				}
			});
		});
	},

	commitEditorPreviewBoundaryThreshold(value) {
		const number = Number(value);
		if (!Number.isInteger(number) || number < 0 || number > 255) {
			this.syncEditorPreviewDisplaySettingsControls();
			this.editorPreviewDisplaySettingsStatus.textContent = "アルファしきい値は0から255の整数で指定してください。";
			return false;
		}
		this.updateEditorPreviewDisplaySettings({ alphaThreshold: number }, true);
		return true;
	},

	commitEditorPreviewBoundaryThickness(value) {
		const number = Number(value);
		if (!Number.isInteger(number) || number < 1 || number > 30) {
			this.syncEditorPreviewDisplaySettingsControls();
			this.editorPreviewDisplaySettingsStatus.textContent = "境界の太さは1から30の整数で指定してください。";
			return false;
		}
		this.updateEditorPreviewDisplaySettings({ boundaryThickness: number }, false);
		return true;
	},

	updateEditorPreviewDisplaySettings(changes, regenerateBoundary) {
		const previous = this.editorPreviewDisplaySettings;
		const next = this.editorPreviewDisplayModesApi.normalizeTransparencyBoundarySettings({ ...previous, ...changes });
		const changed = Object.keys(changes).filter(key => previous[key] !== next[key]);
		this.editorPreviewDisplaySettings = next;
		this.syncEditorPreviewDisplaySettingsControls();
		if (changed.length === 0) return;
		const saved = this.editorPreviewDisplaySettingsStore?.setSettings(next);
		if (saved?.error) {
			console.warn("透明境界の表示設定を保存できませんでした。", saved.error);
			this.editorPreviewDisplaySettingsStatus.textContent = "設定を反映しました。この画面だけで有効です。";
		} else {
			this.editorPreviewDisplaySettingsStatus.textContent = "設定をプレビューへ反映しました。";
		}
		if (this.editorPreviewDisplayModeHost?.activeModeId !== this.editorPreviewDisplayModesApi.DEFAULT_SELECTED_MODE_ID) return;
		if (regenerateBoundary) {
			void this.generateEditorTransparencyBoundary({ reuseAlphaPlane: true, debugTrigger: "alphaThreshold" });
		} else if (changed.length === 1 && changed[0] === "highlightColorId"
			&& this.recolorEditorTransparencyBoundary()) {
			// 色だけなら境界マスクを作り直さず、既存Canvasのアルファ形状をそのまま再利用します。
		} else {
			this.scheduleEditorTransparencyBoundaryRender();
		}
	},

	applyStoredEditorPreviewDisplaySettings(settings) {
		const previous = this.editorPreviewDisplaySettings;
		const next = this.editorPreviewDisplayModesApi.normalizeTransparencyBoundarySettings(settings);
		const changed = Object.keys(next).filter(key => previous[key] !== next[key]);
		if (changed.length === 0) return false;
		this.editorPreviewDisplaySettings = next;
		this.syncEditorPreviewDisplaySettingsControls();
		this.editorPreviewDisplaySettingsStatus.textContent = "別画面で変更された表示設定を反映しました。";
		this.showMessage("別画面で変更された透明境界の表示設定を反映しました。");
		if (this.editorPreviewDisplayModeHost?.activeModeId !== this.editorPreviewDisplayModesApi.DEFAULT_SELECTED_MODE_ID) return true;
		if (changed.includes("alphaThreshold")) {
			void this.generateEditorTransparencyBoundary({ reuseAlphaPlane: true, debugTrigger: "alphaThreshold" });
		} else if (changed.length === 1 && changed[0] === "highlightColorId"
			&& this.recolorEditorTransparencyBoundary()) {
			// 保存元が同じ別画面からの色変更も、既存Canvasの高速再着色で反映します。
		} else {
			this.scheduleEditorTransparencyBoundaryRender();
		}
		return true;
	},

	scheduleEditorTransparencyBoundaryRender() {
		if (this.editorPreviewDisplayRenderFrame) cancelAnimationFrame(this.editorPreviewDisplayRenderFrame);
		this.editorPreviewDisplayRenderFrame = requestAnimationFrame(() => {
			this.editorPreviewDisplayRenderFrame = 0;
			this.renderEditorTransparencyBoundary();
		});
	},

	syncEditorPreviewDisplaySettingsControls() {
		const settings = this.editorPreviewDisplaySettings;
		this.editorPreviewBoundaryThresholdRange.value = String(settings.alphaThreshold);
		this.editorPreviewBoundaryThresholdInput.value = String(settings.alphaThreshold);
		this.editorPreviewBoundaryThicknessRange.value = String(settings.boundaryThickness);
		this.editorPreviewBoundaryThicknessInput.value = String(settings.boundaryThickness);
		document.querySelectorAll("input[name='editor-preview-boundary-placement']").forEach(input => {
			input.checked = input.value === settings.boundaryPlacement;
		});
		document.querySelectorAll("input[name='editor-preview-boundary-color']").forEach(input => {
			input.checked = input.value === settings.highlightColorId;
		});
	},

	syncEditorPreviewDisplayControls() {
		if (!this.editorPreviewDisplayModeHost) return;
		this.editorPreviewDisplayEnabledInputs.forEach(input => {
			input.checked = this.editorPreviewDisplayModeHost.enabled;
		});
		this.editorPreviewDisplayModeSelects.forEach(select => {
			select.value = this.editorPreviewDisplayModeHost.selectedModeId;
		});
		this.updateEditorPreviewDisplaySettingsAvailability();
	},

	updateEditorPreviewDisplaySettingsAvailability() {
		const definition = this.editorPreviewDisplayModesApi.getPreviewDisplayModeDefinition(
			this.editorPreviewDisplayModeHost?.selectedModeId
		);
		const hasSettings = definition?.hasSettings === true;
		this.editorPreviewDisplaySettingsButtons.forEach(button => {
			button.disabled = !hasSettings || !this.hasEditorPreviewDisplaySource() || this.editorPreviewDisplayBusy;
		});
		if (!hasSettings) this.closeEditorPreviewDisplaySettingsPanel(false);
	},

	openEditorPreviewDisplaySettingsPanel(button, parent) {
		if (button.disabled) return;
		if (this.editorPreviewDisplayActiveSettingsButton) {
			this.editorPreviewDisplayActiveSettingsButton.setAttribute("aria-expanded", "false");
		}
		this.editorPreviewDisplayActiveSettingsButton = button;
		parent.append(this.editorPreviewDisplaySettingsPanel);
		this.editorPreviewDisplaySettingsPanel.hidden = false;
		button.setAttribute("aria-expanded", "true");
		this.positionEditorPreviewDisplaySettingsPanel();
		this.editorPreviewBoundaryThresholdRange.focus();
	},

	positionEditorPreviewDisplaySettingsPanel() {
		const panel = this.editorPreviewDisplaySettingsPanel;
		const button = this.editorPreviewDisplayActiveSettingsButton;
		if (!panel || panel.hidden || !button) return false;

		const viewportWidth = Math.max(1, window.innerWidth || document.documentElement?.clientWidth || 1);
		const viewportHeight = Math.max(1, window.innerHeight || document.documentElement?.clientHeight || 1);
		const margin = 8;
		const gap = 4;
		const buttonRect = button.getBoundingClientRect();

		// 前回の座標に影響されず、現在の表示領域に合わせた実寸を測ります。
		panel.style.left = `${margin}px`;
		panel.style.top = `${margin}px`;
		const panelRect = panel.getBoundingClientRect();
		const maximumLeft = Math.max(margin, viewportWidth - panelRect.width - margin);
		const preferredLeft = buttonRect.right - panelRect.width;
		const left = Math.min(maximumLeft, Math.max(margin, preferredLeft));

		const below = buttonRect.bottom + gap;
		const above = buttonRect.top - panelRect.height - gap;
		let top;
		if (below + panelRect.height <= viewportHeight - margin) {
			top = below;
		} else if (above >= margin) {
			top = above;
		} else {
			top = margin;
		}

		panel.style.left = `${Math.round(left)}px`;
		panel.style.top = `${Math.round(top)}px`;
		return true;
	},

	closeEditorPreviewDisplaySettingsPanel(returnFocus = true) {
		if (!this.editorPreviewDisplaySettingsPanel || this.editorPreviewDisplaySettingsPanel.hidden) return;
		if (this.editorPreviewDisplaySettingsPanel.querySelector(".editor-help-overlay")) window.CharacterEditorHelp?.closeGuide();
		const button = this.editorPreviewDisplayActiveSettingsButton;
		this.editorPreviewDisplaySettingsPanel.hidden = true;
		button?.setAttribute("aria-expanded", "false");
		this.editorPreviewDisplayActiveSettingsButton = null;
		if (returnFocus && button && document.contains(button)) button.focus();
	},

	handleEditorPreviewDisplaySettingsKeydown(event) {
		if (event.key !== "Escape" || this.editorPreviewDisplaySettingsPanel?.hidden) return;
		if (this.editorPreviewDisplaySettingsPanel.querySelector(".editor-help-overlay")) return;
		event.preventDefault();
		event.stopPropagation();
		this.closeEditorPreviewDisplaySettingsPanel();
	},

	async setEditorPreviewDisplayMode(modeId) {
		this.editorPreviewDisplayModeSelects.forEach(select => { select.value = modeId; });
		this.closeEditorPreviewDisplaySettingsPanel(false);
		try {
			const transition = this.editorPreviewDisplayModeHost.setSelectedMode(modeId);
			this.syncEditorPreviewDisplayControls();
			await transition;
		} catch (error) {
			this.showMessage(`表示モードを変更できませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
		if (!this.editorPreviewDisplayModeHost.enabled && this.editorPreviewDisplaySourceUpdatePending) {
			this.editorPreviewDisplaySourceUpdatePending = false;
			this.renderPreviewCanvases(false);
		}
		this.syncEditorPreviewDisplayControls();
	},

	async setEditorPreviewDisplayEnabled(enabled) {
		try {
			const transition = this.editorPreviewDisplayModeHost.setEnabled(enabled);
			// 解析完了を待たず、常設・拡大のスイッチ表示だけは同じ操作内で同期します。
			this.syncEditorPreviewDisplayControls();
			await transition;
		} catch (error) {
			this.showMessage(`表示モードを切り替えられませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			await this.editorPreviewDisplayModeHost.setEnabled(false);
		}
		if (!this.editorPreviewDisplayModeHost.enabled) this.setEditorPreviewDisplayBusy(false);
		if (!this.editorPreviewDisplayModeHost.enabled && this.editorPreviewDisplaySourceUpdatePending) {
			this.editorPreviewDisplaySourceUpdatePending = false;
			this.renderPreviewCanvases(false);
		}
		this.syncEditorPreviewDisplayControls();
	},

	setEditorPreviewDisplayBusy(busy) {
		this.editorPreviewDisplayBusy = Boolean(busy);
		const available = this.hasEditorPreviewDisplaySource();
		this.editorPreviewDisplayModeSelects.forEach(select => { select.disabled = !available || busy; });
		this.updateEditorPreviewDisplaySettingsAvailability();
		this.editorPreviewDisplaySettingsPanel.querySelectorAll("input").forEach(input => { input.disabled = busy; });
	},

	hasEditorPreviewDisplaySource() {
		return Boolean(this.editorPreviewHasCanvas);
	},

	updateEditorPreviewDisplayModeAvailability() {
		if (!this.editorPreviewDisplayModesInitialized) return;
		const available = this.hasEditorPreviewDisplaySource();
		this.editorPreviewDisplayEnabledInputs.forEach(input => { input.disabled = !available; });
		this.editorPreviewDisplayModeSelects.forEach(select => { select.disabled = !available || this.editorPreviewDisplayBusy; });
		this.updateEditorPreviewDisplaySettingsAvailability();
		if (!available) {
			this.closeEditorPreviewDisplaySettingsPanel(false);
			if (this.editorPreviewDisplayModeHost.enabled) void this.setEditorPreviewDisplayEnabled(false);
		}
	},

	getEditorPreviewDisplaySourceSignature() {
		return `${this.initialPreviewSignature}|${this.initialPreviewSourceCanvas.width}x${this.initialPreviewSourceCanvas.height}`;
	},

	beginEditorPreviewDisplaySourceUpdate() {
		if (!this.editorPreviewDisplayModesInitialized) return;
		if (this.editorPreviewDisplayRenderFrame) {
			cancelAnimationFrame(this.editorPreviewDisplayRenderFrame);
			this.editorPreviewDisplayRenderFrame = 0;
		}
		this.editorPreviewDisplayGenerationToken += 1;
		this.editorPreviewPendingCompositeMs = 0;
		this.editorPreviewBoundaryData = null;
		this.editorPreviewBoundarySignature = "";
		this.editorPreviewAlphaPlane = null;
		this.editorPreviewAlphaPlaneSignature = "";
		if (this.editorPreviewDisplayModeHost?.activeModeId === "layerMonochrome") {
			this.editorPreviewMonochromeController.invalidate({ keepDisplay: true });
		}
		if (this.editorPreviewDisplayModeHost?.activeModeId === "compositeOpacity") {
			this.compositeOpacity.invalidate({ keepDisplay: true });
		}
		// 更新中は直前の合成画像と境界を一緒に残し、新しい結果が揃ってから差し替えます。
		this.editorPreviewDisplaySourceUpdatePending = Boolean(
			this.editorPreviewDisplayModeHost?.enabled && this.compositionPreviewCanvas?.width > 1
		);
	},

	notifyEditorPreviewDisplaySourceUpdated() {
		if (!this.editorPreviewDisplayModesInitialized) return;
		this.updateEditorPreviewDisplayModeAvailability();
		if (this.editorPreviewDisplayModeHost.enabled && this.hasEditorPreviewDisplaySource()) {
			void this.editorPreviewDisplayModeHost.updateSource();
		} else if (!this.hasEditorPreviewDisplaySource()) {
			this.editorPreviewMonochromeController.invalidate();
			this.compositeOpacity.invalidate();
		}
	},

	createEditorPreviewBoundaryDebugMeasurement(trigger, options = {}) {
		if (!this.isDebugModeEnabled?.()) return null;
		const compositeMs = Number.isFinite(options.compositeMs)
			? options.compositeMs
			: (trigger === "source" ? this.editorPreviewPendingCompositeMs || 0 : 0);
		if (trigger === "source") this.editorPreviewPendingCompositeMs = 0;
		return {
			trigger,
			cacheHit: options.cacheHit === true || trigger === "displaySettings" || trigger === "alphaThreshold",
			startedAt: performance.now(),
			width: this.initialPreviewSourceCanvas.width,
			height: this.initialPreviewSourceCanvas.height,
			metrics: { compositeMs }
		};
	},

	finishEditorPreviewBoundaryDebugMeasurement(measurement, outcome, publish = true) {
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
			totalMs: performance.now() - measurement.startedAt + (metrics.compositeMs || 0),
			phases: {
				compositeMs: metrics.compositeMs,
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
		if (normalized.outcome === "success") {
			console.debug("[Debug][editor][transparencyBoundary]", this.getEditorPreviewBoundaryHudText(normalized), normalized);
		} else {
			console.debug("[Debug][editor][transparencyBoundary]", normalized);
		}
		if (publish && this.isDebugModeEnabled?.()) {
			this.editorPreviewDisplayLastDebugMeasurement = normalized;
			this.updateEditorPreviewBoundaryHud();
		}
		return normalized;
	},

	getEditorPreviewBoundaryDebugStatusSuffix(measurement) {
		if (!measurement || !this.isDebugModeEnabled?.()) return "";
		return `（${window.CharacterToolsDebugMode.formatDebugMilliseconds(measurement.totalMs)}）`;
	},

	getEditorPreviewBoundaryHudText(measurement = null) {
		const placementLabels = { outside: "外側", center: "中央", inside: "内側" };
		const lines = [
			`境界強調：${placementLabels[this.editorPreviewDisplaySettings.boundaryPlacement]} ${this.editorPreviewDisplaySettings.boundaryThickness}px`
		];
		if (measurement?.outcome === "success") {
			const format = window.CharacterToolsDebugMode.formatDebugMilliseconds;
			const phases = measurement.phases;
			const readAndClassify = (phases.pixelReadMs || 0) + (phases.alphaClassifyMs || 0);
			const draw = (phases.maskRenderMs || 0) + (phases.canvasTransferMs || 0);
			lines.push(`合計 ${format(measurement.totalMs)}｜合成 ${format(phases.compositeMs)}｜読取・分類 ${format(readAndClassify)}｜判定 ${format(phases.boundaryDetectMs)}｜描画 ${format(draw)}`);
		}
		return lines.join("\n");
	},

	updateEditorPreviewDisplayDebugState(enabled) {
		if (!enabled) this.editorPreviewDisplayLastDebugMeasurement = null;
		this.updateEditorPreviewBoundaryHud();
	},

	async generateEditorTransparencyBoundary(options = {}) {
		if (!this.hasEditorPreviewDisplaySource()) return false;
		const token = ++this.editorPreviewDisplayGenerationToken;
		const signature = this.getEditorPreviewDisplaySourceSignature();
		const settings = { ...this.editorPreviewDisplaySettings };
		const debugMeasurement = this.createEditorPreviewBoundaryDebugMeasurement(
			options.debugTrigger || "source",
			{ cacheHit: options.reuseAlphaPlane === true }
		);
		this.editorPreviewDisplaySettingsStatus.textContent = "境界表示を更新しています…";
		this.setEditorPreviewDisplayBusy(true);
		try {
			let boundaryData;
			const canReuseAlphaPlane = options.reuseAlphaPlane === true
				&& this.editorPreviewAlphaPlane instanceof Uint8Array
				&& this.editorPreviewAlphaPlaneSignature === signature
				&& this.editorPreviewAlphaPlane.length === this.initialPreviewSourceCanvas.width * this.initialPreviewSourceCanvas.height;
			if (canReuseAlphaPlane) {
				boundaryData = await this.editorTransparencyBoundaryApi.createBoundaryDataFromAlphaPlane(
					this.editorPreviewAlphaPlane,
					this.initialPreviewSourceCanvas.width,
					this.initialPreviewSourceCanvas.height,
					settings.alphaThreshold,
					{
						shouldAbort: () => token !== this.editorPreviewDisplayGenerationToken,
						metrics: debugMeasurement?.metrics
					}
				);
			} else {
				const scanned = await this.editorTransparencyBoundaryApi.scanCanvas(
					this.initialPreviewSourceCanvas,
					settings.alphaThreshold,
					{
						shouldAbort: () => token !== this.editorPreviewDisplayGenerationToken,
						metrics: debugMeasurement?.metrics
					}
				);
				this.editorPreviewAlphaPlane = scanned.alphaPlane;
				this.editorPreviewAlphaPlaneSignature = signature;
				const { alphaPlane: _alphaPlane, ...boundaryWithoutAlphaPlane } = scanned;
				boundaryData = boundaryWithoutAlphaPlane;
			}
			if (token !== this.editorPreviewDisplayGenerationToken
				|| signature !== this.getEditorPreviewDisplaySourceSignature()) {
				this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "aborted", false);
				return false;
			}
			this.editorPreviewBoundaryData = boundaryData;
			this.editorPreviewBoundarySignature = signature;
			if (this.editorPreviewDisplaySourceUpdatePending) {
				this.editorPreviewDisplaySourceUpdatePending = false;
				this.renderPreviewCanvases(false);
			}
			if (boundaryData.opaqueBoundaryCount === 0) {
				this.hideEditorPreviewBoundaryOverlays();
				this.editorPreviewDisplaySettingsStatus.textContent = "指定したしきい値では境界がありません。";
				this.showMessage("指定したしきい値では、合成画像内に透明・不透明の境界がありません。", "");
				this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "success");
				return true;
			}
			if (!this.renderEditorTransparencyBoundary(debugMeasurement)) {
				this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "error", false);
				return false;
			}
			const measurement = this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "success");
			this.editorPreviewDisplaySettingsStatus.textContent = "境界表示を更新しました。";
			this.showMessage(`透明境界を強調表示しました。${this.getEditorPreviewBoundaryDebugStatusSuffix(measurement)}`, "success");
			return true;
		} catch (error) {
			if (error?.name === "AbortError" || token !== this.editorPreviewDisplayGenerationToken) {
				this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "aborted", false);
				return false;
			}
			this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "error", false);
			if (this.editorPreviewDisplaySourceUpdatePending) {
				this.editorPreviewDisplaySourceUpdatePending = false;
				this.renderPreviewCanvases(false);
			}
			this.hideEditorPreviewBoundaryOverlays();
			const message = error?.name === "SecurityError"
				? "画像の画素を読み取れませんでした。起動方法と画像の参照元を確認してください。"
				: `透明境界を表示できませんでした: ${window.CharacterProjectAccess.describeError(error)}`;
			this.showMessage(message, "error");
			setTimeout(() => {
				if (token === this.editorPreviewDisplayGenerationToken) void this.setEditorPreviewDisplayEnabled(false);
			}, 0);
			return false;
		} finally {
			if (token === this.editorPreviewDisplayGenerationToken) this.setEditorPreviewDisplayBusy(false);
		}
	},

	getEditorPreviewBoundaryColor() {
		const preset = this.editorPreviewDisplayModesApi.getHighlightColorPreset(
			this.editorPreviewDisplaySettings.highlightColorId
		);
		if (!preset) return "#ff00ff";
		return getComputedStyle(document.documentElement).getPropertyValue(preset.cssVariable).trim() || preset.fallback;
	},

	recolorEditorTransparencyBoundary() {
		if (!this.editorPreviewDisplayModeHost?.enabled || !this.editorPreviewBoundaryData) return false;
		const overlays = [this.editorPreviewBoundaryOverlays.constant];
		if (this.previewDialog.open) overlays.push(this.editorPreviewBoundaryOverlays.dialog);
		if (overlays.some(overlay => !overlay || overlay.hidden || overlay.width <= 1 || overlay.height <= 1)) {
			return false;
		}
		const debugMeasurement = this.createEditorPreviewBoundaryDebugMeasurement("displaySettings", { cacheHit: true });
		try {
			const color = this.getEditorPreviewBoundaryColor();
			overlays.forEach(overlay => {
				this.editorTransparencyBoundaryApi.recolorOverlayCanvas(
					overlay,
					color,
					{ metrics: debugMeasurement?.metrics }
				);
			});
			this.finishEditorPreviewBoundaryDebugMeasurement(debugMeasurement, "success");
			this.updateEditorPreviewBoundaryHud();
			return true;
		} catch (_error) {
			// 高速経路を利用できない場合は、呼び出し側が通常の境界描画へ戻します。
			return false;
		}
	},

	renderEditorTransparencyBoundary(debugMeasurement = undefined) {
		if (!this.editorPreviewDisplayModeHost?.enabled || !this.editorPreviewBoundaryData) return false;
		const ownsDebugMeasurement = arguments.length === 0;
		const activeDebugMeasurement = ownsDebugMeasurement
			? this.createEditorPreviewBoundaryDebugMeasurement("displaySettings", { cacheHit: true })
			: debugMeasurement;
		const settings = {
			boundaryPlacement: this.editorPreviewDisplaySettings.boundaryPlacement,
			boundaryThickness: this.editorPreviewDisplaySettings.boundaryThickness,
			color: this.getEditorPreviewBoundaryColor()
		};
		try {
			this.renderEditorPreviewBoundaryOverlay(
				"constant",
				this.compositionPreviewCanvas,
				settings,
				activeDebugMeasurement
			);
			if (this.previewDialog.open) {
				this.renderEditorPreviewBoundaryOverlay("dialog", this.previewDialogCanvas, settings, activeDebugMeasurement);
				this.updateEditorPreviewBoundaryHud();
			} else {
				this.clearEditorPreviewBoundaryOverlay("dialog");
			}
			if (ownsDebugMeasurement) {
				this.finishEditorPreviewBoundaryDebugMeasurement(activeDebugMeasurement, "success");
			}
			return true;
		} catch (error) {
			if (ownsDebugMeasurement) {
				this.finishEditorPreviewBoundaryDebugMeasurement(activeDebugMeasurement, "error", false);
			}
			this.hideEditorPreviewBoundaryOverlays();
			this.showMessage(`境界表示を更新できませんでした: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			return false;
		}
	},

	renderEditorPreviewBoundaryOverlay(kind, baseCanvas, settings, debugMeasurement = null) {
		const overlay = this.editorPreviewBoundaryOverlays[kind];
		if (!overlay || baseCanvas.width <= 1 || baseCanvas.height <= 1) {
			this.clearEditorPreviewBoundaryOverlay(kind);
			return;
		}
		this.editorTransparencyBoundaryApi.renderBoundaryOverlay(
			overlay,
			this.editorPreviewBoundaryData,
			settings,
			{
				width: baseCanvas.width,
				height: baseCanvas.height,
				workspace: this.editorPreviewBoundaryWorkspaces[kind],
				metrics: debugMeasurement?.metrics
			}
		);
		overlay.hidden = false;
	},

	updateEditorPreviewBoundaryHud() {
		if (!this.previewDialog.open || !this.editorPreviewBoundaryData
			|| this.editorPreviewBoundaryOverlays.dialog.hidden) {
			this.editorPreviewDisplayHud.hidden = true;
			return;
		}
		const measurement = this.isDebugModeEnabled?.() ? this.editorPreviewDisplayLastDebugMeasurement : null;
		this.editorPreviewDisplayHud.textContent = this.getEditorPreviewBoundaryHudText(measurement);
		this.editorPreviewDisplayHud.hidden = false;
	},

	clearEditorPreviewBoundaryOverlay(kind) {
		const overlay = this.editorPreviewBoundaryOverlays?.[kind];
		if (!overlay) return;
		overlay.hidden = true;
		this.editorTransparencyBoundaryApi.clearOverlayCanvas(overlay);
		if (kind === "dialog" && this.editorPreviewDisplayHud) {
			this.editorPreviewDisplayHud.hidden = true;
			this.editorPreviewDisplayHud.textContent = "";
		}
	},

	hideEditorPreviewBoundaryOverlays() {
		if (!this.editorPreviewBoundaryOverlays) return;
		this.clearEditorPreviewBoundaryOverlay("constant");
		this.clearEditorPreviewBoundaryOverlay("dialog");
	},

	deactivateEditorTransparencyBoundary() {
		if (this.editorPreviewDisplayRenderFrame) {
			cancelAnimationFrame(this.editorPreviewDisplayRenderFrame);
			this.editorPreviewDisplayRenderFrame = 0;
		}
		this.editorPreviewDisplayGenerationToken += 1;
		this.editorPreviewBoundaryData = null;
		this.editorPreviewBoundarySignature = "";
		this.editorPreviewAlphaPlane = null;
		this.editorPreviewAlphaPlaneSignature = "";
		this.editorPreviewBoundaryWorkspaces = { constant: {}, dialog: {} };
		this.editorPreviewDisplayLastDebugMeasurement = null;
		this.setEditorPreviewDisplayBusy(false);
		this.hideEditorPreviewBoundaryOverlays();
		if (this.editorPreviewDisplaySourceUpdatePending) {
			this.editorPreviewDisplaySourceUpdatePending = false;
			this.renderPreviewCanvases(false);
		}
	},

	disposeEditorTransparencyBoundary() {
		this.deactivateEditorTransparencyBoundary();
		this.closeEditorPreviewDisplaySettingsPanel(false);
		if (this.editorPreviewDisplaySettingsPositionHandler) {
			window.removeEventListener("resize", this.editorPreviewDisplaySettingsPositionHandler);
			window.removeEventListener("scroll", this.editorPreviewDisplaySettingsPositionHandler, true);
			this.editorPreviewDisplaySettingsPositionHandler = null;
		}
		this.editorPreviewDisplaySettingsUnsubscribe?.();
		this.editorPreviewDisplaySettingsUnsubscribe = null;
		this.editorPreviewDisplaySettingsStore?.dispose?.();
	}
});
