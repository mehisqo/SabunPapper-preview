"use strict";

/*
 * ビューアー・エディター共通のプレビュー表示モード定義と切り替え基盤。
 * DOM生成やアプリ固有の合成状態は扱わず、各アプリからコントローラーとcontextを受け取ります。
 */
(function (root) {
	const NORMAL_MODE_ID = "normal";
	const DEFAULT_SELECTED_MODE_ID = "transparencyBoundary";
	const TRANSPARENCY_BOUNDARY_SETTINGS_VERSION = 1;
	const TRANSPARENCY_BOUNDARY_SETTINGS_STORAGE_KEY = "character-tools:transparency-boundary-settings:v1";
	const MIN_ALPHA_THRESHOLD = 0;
	const MAX_ALPHA_THRESHOLD = 255;
	const MIN_BOUNDARY_THICKNESS = 1;
	const MAX_BOUNDARY_THICKNESS = 30;

	const BOUNDARY_PLACEMENTS = Object.freeze({
		OUTSIDE: "outside",
		CENTER: "center",
		INSIDE: "inside"
	});

	const HIGHLIGHT_COLOR_PRESETS = Object.freeze([
		Object.freeze({ id: "magenta", label: "マゼンタ", cssVariable: "--color-boundary-magenta", fallback: "#ff00ff" }),
		Object.freeze({ id: "red", label: "レッド", cssVariable: "--color-boundary-red", fallback: "#ff0000" }),
		Object.freeze({ id: "yellow", label: "イエロー", cssVariable: "--color-boundary-yellow", fallback: "#ffff00" }),
		Object.freeze({ id: "cyan", label: "シアン", cssVariable: "--color-boundary-cyan", fallback: "#00ffff" }),
		Object.freeze({ id: "blue", label: "ブルー", cssVariable: "--color-boundary-blue", fallback: "#0080ff" }),
		Object.freeze({ id: "green", label: "グリーン", cssVariable: "--color-boundary-green", fallback: "#00ff00" }),
		Object.freeze({ id: "white", label: "ホワイト", cssVariable: "--color-boundary-white", fallback: "#ffffff" }),
		Object.freeze({ id: "black", label: "ブラック", cssVariable: "--color-boundary-black", fallback: "#000000" })
	]);

	const PREVIEW_DISPLAY_MODES = Object.freeze([
		Object.freeze({
			id: DEFAULT_SELECTED_MODE_ID,
			label: "透明境界を強調",
			hasSettings: true,
			settingsRendererId: DEFAULT_SELECTED_MODE_ID
		}),
		Object.freeze({ id: "layerMonochrome", label: "単色・レイヤー別", hasSettings: false }),
		Object.freeze({ id: "compositeOpacity", label: "半透明を不透明化", hasSettings: false })
	]);

	const DEFAULT_TRANSPARENCY_BOUNDARY_SETTINGS = Object.freeze({
		version: TRANSPARENCY_BOUNDARY_SETTINGS_VERSION,
		alphaThreshold: 0,
		boundaryPlacement: BOUNDARY_PLACEMENTS.OUTSIDE,
		boundaryThickness: 10,
		highlightColorId: "magenta"
	});

	function getPreviewDisplayModeDefinition(id) {
		return PREVIEW_DISPLAY_MODES.find(mode => mode.id === id) || null;
	}

	function getHighlightColorPreset(id) {
		return HIGHLIGHT_COLOR_PRESETS.find(color => color.id === id) || null;
	}

	function normalizeInteger(value, minimum, maximum, fallback) {
		const number = typeof value === "number" ? value : Number(value);
		return Number.isInteger(number) && number >= minimum && number <= maximum
			? number
			: fallback;
	}

	function normalizeTransparencyBoundarySettings(value) {
		const source = value && typeof value === "object" ? value : {};
		const placementValues = Object.values(BOUNDARY_PLACEMENTS);
		return {
			version: TRANSPARENCY_BOUNDARY_SETTINGS_VERSION,
			alphaThreshold: normalizeInteger(
				source.alphaThreshold,
				MIN_ALPHA_THRESHOLD,
				MAX_ALPHA_THRESHOLD,
				DEFAULT_TRANSPARENCY_BOUNDARY_SETTINGS.alphaThreshold
			),
			boundaryPlacement: placementValues.includes(source.boundaryPlacement)
				? source.boundaryPlacement
				: DEFAULT_TRANSPARENCY_BOUNDARY_SETTINGS.boundaryPlacement,
			boundaryThickness: normalizeInteger(
				source.boundaryThickness,
				MIN_BOUNDARY_THICKNESS,
				MAX_BOUNDARY_THICKNESS,
				DEFAULT_TRANSPARENCY_BOUNDARY_SETTINGS.boundaryThickness
			),
			highlightColorId: getHighlightColorPreset(source.highlightColorId)
				? source.highlightColorId
				: DEFAULT_TRANSPARENCY_BOUNDARY_SETTINGS.highlightColorId
		};
	}

	function parseTransparencyBoundarySettings(text) {
		if (typeof text !== "string" || !text.trim()) {
			return normalizeTransparencyBoundarySettings(null);
		}
		try {
			const value = JSON.parse(text);
			if (!value || value.version !== TRANSPARENCY_BOUNDARY_SETTINGS_VERSION) {
				return normalizeTransparencyBoundarySettings(null);
			}
			return normalizeTransparencyBoundarySettings(value);
		} catch (_error) {
			return normalizeTransparencyBoundarySettings(null);
		}
	}

	class TransparencyBoundarySettingsStore {
		constructor(options = {}) {
			this.storageKey = options.storageKey || TRANSPARENCY_BOUNDARY_SETTINGS_STORAGE_KEY;
			this.listeners = new Set();
			this.settings = normalizeTransparencyBoundarySettings(null);
			this.disposed = false;
			this.storageAccessError = null;
			if (Object.prototype.hasOwnProperty.call(options, "storage")) {
				this.storage = options.storage;
			} else {
				try {
					this.storage = root.localStorage || null;
				} catch (error) {
					this.storage = null;
					this.storageAccessError = error;
				}
			}
			this.eventTarget = Object.prototype.hasOwnProperty.call(options, "eventTarget")
				? options.eventTarget
				: root;
			this.boundStorageHandler = event => this.handleStorageEvent(event);
			this.eventTarget?.addEventListener?.("storage", this.boundStorageHandler);
		}

		getSettings() {
			return { ...this.settings };
		}

		restore() {
			let error = null;
			let restored = false;
			let settings = normalizeTransparencyBoundarySettings(null);
			try {
				if (!this.storage) throw this.storageAccessError || new Error("表示設定の保存領域を利用できません。");
				settings = parseTransparencyBoundarySettings(this.storage.getItem(this.storageKey));
				restored = true;
			} catch (caught) {
				error = caught;
			}
			const changed = this.applySettings(settings, "restore", { error });
			return { settings: this.getSettings(), changed, restored, error };
		}

		setSettings(value) {
			const settings = normalizeTransparencyBoundarySettings(value);
			let error = null;
			let persisted = false;
			try {
				if (!this.storage) throw this.storageAccessError || new Error("表示設定の保存領域を利用できません。");
				this.storage.setItem(this.storageKey, JSON.stringify(settings));
				persisted = true;
			} catch (caught) {
				error = caught;
			}
			const changed = this.applySettings(settings, "local", { persisted, error });
			return { settings: this.getSettings(), changed, persisted, error };
		}

		applySettings(value, source, details = {}) {
			if (this.disposed) return false;
			const settings = normalizeTransparencyBoundarySettings(value);
			const previousSettings = this.settings;
			const changed = Object.keys(settings).some(key => settings[key] !== previousSettings[key]);
			this.settings = settings;
			if (!changed) return false;
			const change = Object.freeze({
				settings: this.getSettings(),
				previousSettings: { ...previousSettings },
				source,
				...details
			});
			this.listeners.forEach(listener => {
				try { listener(change); }
				catch (error) { console.warn("表示設定の変更通知を処理できませんでした。", error); }
			});
			return true;
		}

		handleStorageEvent(event) {
			if (this.disposed || event?.key !== this.storageKey) return false;
			if (event.storageArea && this.storage && event.storageArea !== this.storage) return false;
			return this.applySettings(parseTransparencyBoundarySettings(event.newValue), "storage");
		}

		subscribe(listener) {
			if (typeof listener !== "function") throw new TypeError("表示設定の購読処理は関数で指定してください。");
			if (this.disposed) return () => {};
			this.listeners.add(listener);
			return () => this.listeners.delete(listener);
		}

		dispose() {
			if (this.disposed) return;
			this.disposed = true;
			this.eventTarget?.removeEventListener?.("storage", this.boundStorageHandler);
			this.listeners.clear();
		}
	}

	function resolveActivePreviewDisplayMode(selectedModeId, enabled) {
		const selected = getPreviewDisplayModeDefinition(selectedModeId)
			? selectedModeId
			: DEFAULT_SELECTED_MODE_ID;
		return enabled ? selected : NORMAL_MODE_ID;
	}

	class PreviewDisplayModeControllerHost {
		constructor(options = {}) {
			this.controllers = options.controllers || {};
			this.selectedModeId = getPreviewDisplayModeDefinition(options.selectedModeId)
				? options.selectedModeId
				: DEFAULT_SELECTED_MODE_ID;
			this.enabled = Boolean(options.enabled);
			this.activeModeId = NORMAL_MODE_ID;
			this.disposed = false;
			this.transitionToken = 0;
		}

		get controller() {
			return this.activeModeId === NORMAL_MODE_ID
				? null
				: this.controllers[this.activeModeId] || null;
		}

		async callController(controller, method, context) {
			if (controller && typeof controller[method] === "function") {
				await controller[method](context);
			}
		}

		async transition(context) {
			if (this.disposed) return NORMAL_MODE_ID;
			const token = ++this.transitionToken;
			const nextModeId = resolveActivePreviewDisplayMode(this.selectedModeId, this.enabled);
			if (nextModeId === this.activeModeId) return this.activeModeId;

			const previousController = this.controller;
			await this.callController(previousController, "deactivate", context);
			if (token !== this.transitionToken || this.disposed) return this.activeModeId;

			this.activeModeId = nextModeId;
			const nextController = this.controller;
			await this.callController(nextController, "activate", context);
			if (token !== this.transitionToken || this.disposed) {
				// 同じインスタンスを新しい切替が再利用している場合、その有効化は停止しません。
				if (this.controller !== nextController) await this.callController(nextController, "deactivate", context);
				return this.activeModeId;
			}
			return this.activeModeId;
		}

		async setSelectedMode(id, context) {
			if (!getPreviewDisplayModeDefinition(id)) throw new Error("未対応の表示モードです。");
			this.selectedModeId = id;
			return this.transition(context);
		}

		async setEnabled(enabled, context) {
			this.enabled = Boolean(enabled);
			return this.transition(context);
		}

		async updateSource(context) {
			if (this.disposed) return;
			await this.callController(this.controller, "updateSource", context);
		}

		async renderViewport(context) {
			if (this.disposed) return;
			await this.callController(this.controller, "renderViewport", context);
		}

		async dispose(context) {
			if (this.disposed) return;
			this.disposed = true;
			this.transitionToken += 1;
			const activeController = this.controller;
			this.activeModeId = NORMAL_MODE_ID;
			await this.callController(activeController, "dispose", context);
		}
	}

	const api = Object.freeze({
		NORMAL_MODE_ID,
		DEFAULT_SELECTED_MODE_ID,
		TRANSPARENCY_BOUNDARY_SETTINGS_VERSION,
		TRANSPARENCY_BOUNDARY_SETTINGS_STORAGE_KEY,
		MIN_ALPHA_THRESHOLD,
		MAX_ALPHA_THRESHOLD,
		MIN_BOUNDARY_THICKNESS,
		MAX_BOUNDARY_THICKNESS,
		BOUNDARY_PLACEMENTS,
		HIGHLIGHT_COLOR_PRESETS,
		PREVIEW_DISPLAY_MODES,
		DEFAULT_TRANSPARENCY_BOUNDARY_SETTINGS,
		getPreviewDisplayModeDefinition,
		getHighlightColorPreset,
		normalizeTransparencyBoundarySettings,
		parseTransparencyBoundarySettings,
		TransparencyBoundarySettingsStore,
		resolveActivePreviewDisplayMode,
		PreviewDisplayModeControllerHost
	});

	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterPreviewDisplayModes = api;
})(globalThis);
