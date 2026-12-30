"use strict";

/*
 * sabunPepper Editor
 * このファイルは、IndexedDBを使う下書き・保存先・最終フォルダの記憶を担当します。
 * 保存に失敗しても、画面上の編集は止めない設計です。
 */

Object.assign(window.ConfigEditor.prototype, {
	openEditorStorage() {
		return window.CharacterProjectAccess.openDatabase("character-viewer-editor", 2, database => {
			for (const name of ["file-handles", "editor-drafts", "editor-metadata"]) {
				if (!database.objectStoreNames.contains(name)) database.createObjectStore(name);
			}
		});
	},

	async useEditorStore(storeName, mode, createRequest) {
		const database = await this.openEditorStorage();
		return window.CharacterProjectAccess.useStore(database, storeName, mode, createRequest);
	},

	getDraftStorageKey(folder) { return `${this.draftStorageKeyPrefix}${folder}`; },

	async getLastOpenedFolder(availableFolders) {
		const key = this.lastOpenedFolderStorageKey;
		try {
			const folder = await this.useEditorStore("editor-metadata", "readonly", (store) => store.get(key));
			return availableFolders.includes(folder) ? folder : null;
		} catch (error) {
			console.info("最後に開いたフォルダは復元できませんでした。", error);
			return null;
		}
	},

	async rememberLastOpenedFolder(folder) {
		if (!folder) return;
		const key = this.lastOpenedFolderStorageKey;
		try { await this.useEditorStore("editor-metadata", "readwrite", (store) => store.put(folder, key)); }
		catch (error) { console.info("最後に開いたフォルダを保存できませんでした。", error); }
	},

	async loadDraft(folder) {
		const key = this.getDraftStorageKey(folder);
		const record = await this.useEditorStore("editor-drafts", "readonly", (store) => store.get(key));
		if (!record) return null;
		if (record.version !== this.draftFormatVersion || record.folder !== folder || !record.config || typeof record.config !== "object") {
			throw new Error("下書きの形式が現在のエディターに対応していません。");
		}
		return record;
	},

	async deleteDraft(folder, reportFailure = true, onlyIfClean = false) {
		if (!folder) return;
		const key = this.getDraftStorageKey(folder);
		const configSignature = this.getConfigSignature();
		if (folder === this.currentFolder) {
			clearTimeout(this.draftSaveTimer);
			this.draftSaveTimer = null;
			if (this.draftSaveInProgress) await this.draftSaveInProgress.catch(() => undefined);
		}
		try { await this.useEditorStore("editor-drafts", "readwrite", (store) => {
			// 待機中に再編集・対象切替があれば、古い削除で新しい下書きを消しません。
			// 空設定への置換はdirtyでも削除するため、内容の一致とclean限定の条件は分けます。
			if (key !== this.getDraftStorageKey(this.currentFolder) || configSignature !== this.getConfigSignature()) return store.get(key);
			if (onlyIfClean && this.hasUnsavedChanges()) return store.get(key);
			return store.delete(key);
		}); }
		catch (error) {
			console.warn("下書きを削除できませんでした。", error);
			if (reportFailure) this.showMessage("下書きを削除できませんでした。", "error");
		}
	},

	shouldSaveCurrentDraft() {
		if (this.isLoadingCharacterFolder || !this.currentFolder || !this.hasUnsavedChanges()) return false;
		return this.getConfigSignature() !== this.draftIgnoredSignature;
	},

	scheduleDraftSave() {
		if (!this.shouldSaveCurrentDraft()) return;
		clearTimeout(this.draftSaveTimer);
		this.draftSaveTimer = setTimeout(() => { this.draftSaveTimer = null; void this.saveCurrentDraft(); }, 900);
	},

	async flushDraftSave() {
		if (this.draftSaveTimer !== null) { clearTimeout(this.draftSaveTimer); this.draftSaveTimer = null; }
		if (this.draftSaveInProgress) await this.draftSaveInProgress.catch(() => undefined);
		if (this.shouldSaveCurrentDraft()) await this.saveCurrentDraft();
	},

	async saveCurrentDraft() {
		if (!this.shouldSaveCurrentDraft()) return;
		const folder = this.currentFolder;
		const key = this.getDraftStorageKey(folder);
		let config;
		try { config = JSON.parse(JSON.stringify(this.config)); }
		catch (error) { this.reportDraftStorageFailure(error); return; }
		const record = { version: this.draftFormatVersion, folder, savedAt: Date.now(), config };
		const saveTask = this.useEditorStore("editor-drafts", "readwrite", (store) => store.put(record, key));
		this.draftSaveInProgress = saveTask;
		try { await saveTask; this.draftStorageFailureReported = false; }
		catch (error) { this.reportDraftStorageFailure(error); }
		finally { if (this.draftSaveInProgress === saveTask) this.draftSaveInProgress = null; }
	},

	reportDraftStorageFailure(error) {
		console.warn("下書きを保存できませんでした。", error);
		if (this.draftStorageFailureReported) return;
		this.draftStorageFailureReported = true;
		this.showMessage("下書きを保存できませんでした。画面を閉じずに保存を再試行してください。", "error");
	}
,    async restoreLastConfigSaveHandle() {
		const storageKey = this.configSaveHandleStorageKey;
		try {
			let handle = await this.useEditorStore("file-handles", "readonly", store => store.get(storageKey));

			// 以前の版は全プロジェクトで一つの保存先を共有していました。旧値がある場合は、最初にこの版を開いたプロジェクトへ一度だけ引き継いでから共通キーを削除しますわ
			if (!handle && this.projectMode === "bundled") {
				const legacyHandle = await this.useEditorStore("file-handles", "readonly", store => store.get(this.legacyConfigSaveHandleStorageKey));
				if (legacyHandle) {
					handle = legacyHandle;
					await this.rememberConfigSaveHandle(legacyHandle, true);
				}
			}
			if (this.configSaveHandleStorageKey === storageKey) this.lastConfigSaveHandle = handle || null;
		} catch (error) {
			// 未対応ブラウザやストレージを消去した場合でも、通常の保存は継続しますわ
			console.info("前回のJSON保存先は復元できませんでした。", error);
		}
	}

,    async rememberConfigSaveHandle(handle, removeLegacyHandle = false) {
		const storageKey = this.configSaveHandleStorageKey;
		this.lastConfigSaveHandle = handle;
		try {
			await this.useEditorStore("file-handles", "readwrite", store => store.put(handle, storageKey));
			if (removeLegacyHandle) {
				await this.useEditorStore("file-handles", "readwrite", store => store.delete(this.legacyConfigSaveHandleStorageKey));
			}
		} catch (error) {
			// 今回の保存は成功しているため、記憶だけ失敗してもユーザーへは警告しませんわ
			console.info("JSON保存先を記憶できませんでした。", error);
		}
	}
});
