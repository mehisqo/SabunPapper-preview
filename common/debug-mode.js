"use strict";

/*
 * ビューアー・エディター共通のデバッグモード状態を管理します。
 * UIや個別機能の計測内容は扱わず、保存・復元・別画面同期・購読だけを担当します。
 */
(function (root) {
	const DEBUG_MODE_SETTINGS_VERSION = 1;
	const DEBUG_MODE_STORAGE_KEY = "character-tools:debug-mode:v1";
	const DEFAULT_DEBUG_MODE_ENABLED = false;

	function normalizeDebugModeSettings(value) {
		if (!value || typeof value !== "object" || value.version !== DEBUG_MODE_SETTINGS_VERSION) {
			return { version: DEBUG_MODE_SETTINGS_VERSION, enabled: DEFAULT_DEBUG_MODE_ENABLED };
		}
		return {
			version: DEBUG_MODE_SETTINGS_VERSION,
			enabled: typeof value.enabled === "boolean" ? value.enabled : DEFAULT_DEBUG_MODE_ENABLED
		};
	}

	function parseDebugModeSettings(text) {
		if (typeof text !== "string" || !text.trim()) return normalizeDebugModeSettings(null);
		try {
			return normalizeDebugModeSettings(JSON.parse(text));
		} catch (error) {
			return normalizeDebugModeSettings(null);
		}
	}

	function normalizeDebugMilliseconds(value) {
		return Number.isFinite(value) ? Math.max(0, value) : 0;
	}

	function formatDebugMilliseconds(value) {
		return `${normalizeDebugMilliseconds(value).toFixed(1)}ms`;
	}

	function normalizeDebugMeasurement(value) {
		const source = value && typeof value === "object" ? value : {};
		const phases = source.phases && typeof source.phases === "object" ? source.phases : {};
		const normalizedPhases = {};
		Object.entries(phases).forEach(([key, duration]) => {
			if (/^[a-z][a-zA-Z0-9]*Ms$/.test(key)) normalizedPhases[key] = normalizeDebugMilliseconds(duration);
		});
		return {
			featureId: typeof source.featureId === "string" && source.featureId ? source.featureId : "unknown",
			trigger: typeof source.trigger === "string" && source.trigger ? source.trigger : "unknown",
			outcome: typeof source.outcome === "string" && source.outcome ? source.outcome : "unknown",
			width: Number.isInteger(source.width) && source.width > 0 ? source.width : 0,
			height: Number.isInteger(source.height) && source.height > 0 ? source.height : 0,
			pixelCount: Number.isInteger(source.pixelCount) && source.pixelCount >= 0 ? source.pixelCount : 0,
			totalMs: normalizeDebugMilliseconds(source.totalMs),
			phases: normalizedPhases,
			yieldCount: Number.isInteger(source.yieldCount) && source.yieldCount >= 0 ? source.yieldCount : 0,
			yieldWaitMs: normalizeDebugMilliseconds(source.yieldWaitMs),
			cacheHit: source.cacheHit === true
		};
	}

	class DebugModeStore {
		constructor(options = {}) {
			this.storageKey = options.storageKey || DEBUG_MODE_STORAGE_KEY;
			this.listeners = new Set();
			this.enabled = DEFAULT_DEBUG_MODE_ENABLED;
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

		isEnabled() {
			return this.enabled;
		}

		readStoredSettings() {
			if (!this.storage) {
				return {
					settings: normalizeDebugModeSettings(null),
					error: this.storageAccessError || new Error("デバッグ設定の保存領域を利用できません。")
				};
			}
			try {
				return {
					settings: parseDebugModeSettings(this.storage.getItem(this.storageKey)),
					error: null
				};
			} catch (error) {
				return { settings: normalizeDebugModeSettings(null), error };
			}
		}

		restore() {
			const { settings, error } = this.readStoredSettings();
			const changed = this.applyEnabled(settings.enabled, "restore", { error });
			return { enabled: this.enabled, changed, restored: !error, error };
		}

		setEnabled(enabled) {
			const normalized = Boolean(enabled);
			let error = null;
			let persisted = false;
			try {
				if (!this.storage) throw this.storageAccessError || new Error("デバッグ設定の保存領域を利用できません。");
				this.storage.setItem(this.storageKey, JSON.stringify({
					version: DEBUG_MODE_SETTINGS_VERSION,
					enabled: normalized
				}));
				persisted = true;
			} catch (caught) {
				error = caught;
			}
			const changed = this.applyEnabled(normalized, "local", { persisted, error });
			return { enabled: this.enabled, changed, persisted, error };
		}

		applyEnabled(enabled, source, details = {}) {
			if (this.disposed) return false;
			const normalized = Boolean(enabled);
			const previousEnabled = this.enabled;
			this.enabled = normalized;
			if (previousEnabled === normalized) return false;
			const change = Object.freeze({
				enabled: normalized,
				previousEnabled,
				source,
				...details
			});
			this.listeners.forEach(listener => {
				try {
					listener(change);
				} catch (error) {
					console.warn("デバッグモードの変更通知を処理できませんでした。", error);
				}
			});
			return true;
		}

		handleStorageEvent(event) {
			if (this.disposed || event?.key !== this.storageKey) return false;
			if (event.storageArea && this.storage && event.storageArea !== this.storage) return false;
			const settings = parseDebugModeSettings(event.newValue);
			return this.applyEnabled(settings.enabled, "storage");
		}

		subscribe(listener) {
			if (typeof listener !== "function") throw new TypeError("デバッグモードの購読処理は関数で指定してください。");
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

	const api = Object.freeze({
		DEBUG_MODE_SETTINGS_VERSION,
		DEBUG_MODE_STORAGE_KEY,
		DEFAULT_DEBUG_MODE_ENABLED,
		normalizeDebugModeSettings,
		parseDebugModeSettings,
		normalizeDebugMeasurement,
		formatDebugMilliseconds,
		DebugModeStore
	});

	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterToolsDebugMode = api;
})(globalThis);
