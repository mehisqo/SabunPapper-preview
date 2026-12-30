"use strict";

/*
 * sabunPepper Viewer
 * 設定JSONと合成画像の前回保存先だけを IndexedDB に記憶します。
 * プリセットなど通常の設定データはlocalStorageで扱います。
 */

Object.assign(window.CharacterViewer.prototype, {
	openViewerStorage() {
		return window.CharacterProjectAccess.openDatabase("character-viewer", 1, database => {
			if (!database.objectStoreNames.contains("file-handles")) database.createObjectStore("file-handles");
		});
	},

	async useViewerStore(mode, createRequest) {
		return window.CharacterProjectAccess.useStore(await this.openViewerStorage(), "file-handles", mode, createRequest);
	},

	async restoreLastViewerSettingsSaveHandle() {
		try {
			const key = this.settingsSaveHandleStorageKey;
			const handle = await this.useViewerStore("readonly", store => store.get(key));
			if (key === this.settingsSaveHandleStorageKey) this.lastSettingsSaveHandle = handle || null;
		} catch (error) {
			console.info("前回の設定JSON保存先は復元できませんでした。", error);
		}
	},

	async rememberViewerSettingsSaveHandle(handle) {
		this.lastSettingsSaveHandle = handle;
		const key = this.settingsSaveHandleStorageKey;
		try {
			await this.useViewerStore("readwrite", store => store.put(handle, key));
		} catch (error) {
			// 今回の保存自体は成功しているため、記憶失敗だけでは画面へ警告を出しませんわ
			console.info("設定JSON保存先を記憶できませんでした。", error);
		}
	},

	async restoreLastViewerImageSaveHandle() {
		try {
			const key = this.imageSaveHandleStorageKey;
			const handle = await this.useViewerStore("readonly", store => store.get(key));
			if (key === this.imageSaveHandleStorageKey) this.lastImageSaveHandle = handle || null;
		} catch (error) {
			console.info("前回の画像保存先は復元できませんでした。", error);
		}
	},

	async rememberViewerImageSaveHandle(handle) {
		this.lastImageSaveHandle = handle;
		const key = this.imageSaveHandleStorageKey;
		try {
			await this.useViewerStore("readwrite", store => store.put(handle, key));
		} catch (error) {
			// 画像自体は保存済みなので、次回開始位置の記憶失敗だけでは保存失敗にしません。
			console.info("画像保存先を記憶できませんでした。", error);
		}
	}
});
