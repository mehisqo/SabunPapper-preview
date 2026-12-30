"use strict";

/* 保存先ダイアログを使う操作をダウンロードへ切り替える、両アプリ共通の環境設定。 */
(function (root) {
	const KEY = "character-tools:download-instead-of-save-picker:v1";

	function readValue(text) {
		if (text === null) return false;
		try {
			const value = JSON.parse(text);
			return value?.version === 1 && value.downloadInsteadOfPicker === true;
		} catch { return false; }
	}

	class FileSaveMethodStore {
		constructor(options = {}) {
			if (Object.prototype.hasOwnProperty.call(options, "storage")) this.storage = options.storage;
			else {
				try { this.storage = root.localStorage; }
				catch { this.storage = null; }
			}
			this.eventTarget = Object.prototype.hasOwnProperty.call(options, "eventTarget") ? options.eventTarget : root;
			this.key = options.key || KEY;
			this.enabled = false;
			this.listeners = new Set();
			this.onStorage = event => {
				if (event.key !== this.key || event.storageArea !== this.storage) return;
				this.enabled = readValue(event.newValue);
				this.listeners.forEach(listener => listener(this.enabled));
			};
			this.eventTarget?.addEventListener?.("storage", this.onStorage);
		}

		restore() {
			try { this.enabled = readValue(this.storage.getItem(this.key)); return { enabled: this.enabled, error: null }; }
			catch (error) { this.enabled = false; return { enabled: false, error }; }
		}

		isEnabled() { return this.enabled; }

		setEnabled(enabled) {
			this.enabled = enabled === true;
			let error = null;
			try { this.storage.setItem(this.key, JSON.stringify({ version: 1, downloadInsteadOfPicker: this.enabled })); }
			catch (caught) { error = caught; }
			this.listeners.forEach(listener => listener(this.enabled));
			return { enabled: this.enabled, error };
		}

		subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }

		dispose() {
			this.eventTarget?.removeEventListener?.("storage", this.onStorage);
			this.listeners.clear();
		}
	}

	const api = Object.freeze({ KEY, FileSaveMethodStore, readValue });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterFileSaveMethod = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
