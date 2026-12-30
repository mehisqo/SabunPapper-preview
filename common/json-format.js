"use strict";

/* 両アプリ共通の、ユーザーが書き出すJSONの整形設定。 */
(function (root) {
	const KEY = "character-tools:json-format:v1";
	const MODES = new Set(["tab", "spaces-2", "spaces-4", "compact"]);

	function normalizeMode(mode) {
		return MODES.has(mode) ? mode : "tab";
	}

	class JsonFormatStore {
		constructor(options = {}) {
			if (Object.prototype.hasOwnProperty.call(options, "storage")) this.storage = options.storage;
			else {
				try { this.storage = root.localStorage; }
				catch (error) { this.storage = null; this.storageError = error; }
			}
			this.eventTarget = Object.prototype.hasOwnProperty.call(options, "eventTarget") ? options.eventTarget : root;
			this.key = options.key || KEY;
			this.mode = "tab";
			this.listeners = new Set();
			this.onStorage = event => {
				if (event.key !== this.key || event.storageArea !== this.storage) return;
				this.mode = normalizeMode(event.newValue);
				this.listeners.forEach(listener => listener(this.mode));
			};
			this.eventTarget?.addEventListener?.("storage", this.onStorage);
		}

		restore() {
			try {
				if (!this.storage) throw this.storageError || new Error("JSON整形設定の保存領域を利用できません。");
				this.mode = normalizeMode(this.storage.getItem(this.key));
				return { mode: this.mode, error: null };
			} catch (error) {
				this.mode = "tab";
				return { mode: this.mode, error };
			}
		}

		setMode(mode) {
			this.mode = normalizeMode(mode);
			let error = null;
			try {
				if (!this.storage) throw this.storageError || new Error("JSON整形設定の保存領域を利用できません。");
				this.storage.setItem(this.key, this.mode);
			} catch (caught) { error = caught; }
			this.listeners.forEach(listener => listener(this.mode));
			return { mode: this.mode, error };
		}

		stringify(value) {
			const spaces = { tab: "\t", "spaces-2": 2, "spaces-4": 4 }[this.mode];
			return JSON.stringify(value, null, spaces);
		}

		subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }

		dispose() {
			this.eventTarget?.removeEventListener?.("storage", this.onStorage);
			this.listeners.clear();
		}
	}

	const store = new JsonFormatStore();
	const api = Object.freeze({ KEY, JsonFormatStore, store, stringify: value => store.stringify(value) });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterJsonFormat = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
