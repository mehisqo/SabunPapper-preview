"use strict";

/*
 * sabunPepper Editor
 * このファイルは、アンドゥ・リドゥとキーボード操作を担当します。
 * 履歴は今回の起動中だけメモリへ保持し、下書き保存とは分離します。
 */

Object.assign(window.ConfigEditor.prototype, {
	// 履歴には参照を持たせず、JSON文字列として完全に独立した状態を積みますわ。文字列化に失敗しても編集画面の状態はそのまま維持いたしますの
	createHistorySnapshot() {
		try {
			return JSON.stringify(this.config);
		} catch (error) {
			this.reportHistoryFailure("アンドゥ・リドゥ履歴を記録できませんでした。", error);
			return null;
		}
	},

	initializeHistoryForFolder(folder = this.currentFolder, { reset = false } = {}) {
		if (!folder) return null;
		const snapshot = this.createHistorySnapshot();
		if (snapshot === null) return null;
		const existing = this.historyByFolder.get(folder);
		// 同じフォルダへ戻った時は、現在の設定と履歴の末尾が一致する場合だけ再利用しますわ。一致しない場合は外部読み込みなどがあったものとして、安全に基準点を作り直しますの
		if (reset || !existing || existing.currentSnapshot !== snapshot) {
			const state = { undo: [], redo: [], currentSnapshot: snapshot };
			this.historyByFolder.set(folder, state);
			this.updateHistoryControls();
			return state;
		}
		this.updateHistoryControls();
		return existing;
	},

	resetHistoryForCurrentFolder() {
		this.historyTextEdit = null;
		return this.initializeHistoryForFolder(this.currentFolder, { reset: true });
	},

	captureHistoryChange(beforeSnapshot = null) {
		if (this.isLoadingCharacterFolder || this.isApplyingHistory || !this.currentFolder || this.historyTextEdit) return;
		const afterSnapshot = this.createHistorySnapshot();
		if (afterSnapshot === null) return;
		let state = this.historyByFolder.get(this.currentFolder);
		if (!state) state = this.initializeHistoryForFolder(this.currentFolder);
		if (!state || state.currentSnapshot === afterSnapshot) return;
		const before = beforeSnapshot || state.currentSnapshot;
		if (before !== afterSnapshot) {
			state.undo.push(before);
			if (state.undo.length > this.historyLimit) state.undo.splice(0, state.undo.length - this.historyLimit);
			state.redo = [];
			state.currentSnapshot = afterSnapshot;
		}
		this.updateHistoryControls();
	},

	beginTextHistoryEdit() {
		if (this.isLoadingCharacterFolder || this.isApplyingHistory || !this.currentFolder) return;
		if (this.historyTextEdit?.folder === this.currentFolder) return;
		this.finishTextHistoryEdit();
		const snapshot = this.createHistorySnapshot();
		if (snapshot !== null) this.historyTextEdit = { folder: this.currentFolder, snapshot };
	},

	finishTextHistoryEdit() {
		const edit = this.historyTextEdit;
		this.historyTextEdit = null;
		if (!edit || edit.folder !== this.currentFolder) return;
		this.captureHistoryChange(edit.snapshot);
	},

	handleHistoryShortcut(event) {
		if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
		const key = event.key.toLowerCase();
		if (document.querySelector("dialog[open]")) {
			const textInput = event.target instanceof Element && event.target.closest("input, textarea, [contenteditable='true']");
			if (["s", "o"].includes(key) || (!textInput && ["z", "y"].includes(key))) event.preventDefault();
			return;
		}
		// 保存・外部JSON読み込みは入力欄を編集中でも同じ意味ですので、ブラウザ標準のページ保存／ファイルを開くより先にアプリ操作へ割り当てますわ
		if (key === "s") {
			event.preventDefault();
			if (!event.repeat) {
				if (event.shiftKey || this.projectMode !== "directory") void this.exportConfig();
				else void this.saveConfigDirect();
			}
			return;
		}
		if (key === "o") {
			event.preventDefault();
			if (!event.repeat) this.requestImportConfig();
			return;
		}
		// テキスト入力欄ではブラウザ標準の文字単位アンドゥをそのまま利用いたしますわ
		if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
		if (key === "z") {
			event.preventDefault();
			if (event.shiftKey) this.redo();
			else this.undo();
		} else if (key === "y") {
			event.preventDefault();
			this.redo();
		}
	},

	updateHistoryControls() {
		const state = this.historyByFolder.get(this.currentFolder);
		const undoCount = state?.undo.length || 0;
		const redoCount = state?.redo.length || 0;
		const ready = this.editorProjectScreenState === "ready";
		if (this.undoButton) this.undoButton.disabled = !ready || undoCount === 0;
		if (this.redoButton) this.redoButton.disabled = !ready || redoCount === 0;
		if (this.historyCount) {
			this.historyCount.textContent = `${undoCount}:${redoCount}`;
			this.historyCount.setAttribute("aria-label", `Undo回数 ${undoCount}、Redo回数 ${redoCount}`);
		}
	},

	undo() {
		this.finishTextHistoryEdit();
		const state = this.historyByFolder.get(this.currentFolder);
		if (!state?.undo.length) return;
		this.applyHistorySnapshot(state.undo[state.undo.length - 1], "undo");
	},

	redo() {
		this.finishTextHistoryEdit();
		const state = this.historyByFolder.get(this.currentFolder);
		if (!state?.redo.length) return;
		this.applyHistorySnapshot(state.redo[state.redo.length - 1], "redo");
	},

	applyHistorySnapshot(targetSnapshot, direction) {
		const state = this.historyByFolder.get(this.currentFolder);
		const currentSnapshot = this.createHistorySnapshot();
		if (!state || currentSnapshot === null) return;
		let restoredConfig;
		try {
			restoredConfig = JSON.parse(targetSnapshot);
			if (!restoredConfig || typeof restoredConfig !== "object" || !Array.isArray(restoredConfig.layers)) {
				throw new Error("履歴データの形式が不正です。");
			}
		} catch (error) {
			this.resetCorruptedHistory(error);
			return;
		}

		const previousConfig = this.config;
		const previousActiveLayerKey = this.activeLayerKey;
		this.isApplyingHistory = true;
		try {
			// 必要な項目だけを正規化するため、未知の値は復元いたしませんわ
			this.applyConfig(restoredConfig);
			this.activeLayerKey = null;
			if (direction === "undo") {
				state.undo.pop();
				state.redo.push(currentSnapshot);
			} else {
				state.redo.pop();
				state.undo.push(currentSnapshot);
			}
			if (state.undo.length > this.historyLimit) state.undo.splice(0, state.undo.length - this.historyLimit);
			if (state.redo.length > this.historyLimit) state.redo.splice(0, state.redo.length - this.historyLimit);
			state.currentSnapshot = targetSnapshot;
			// 同一画面内の履歴移動では、開き直しと違って作業中の閲覧位置を維持します。
			this.render({ scroll: "preserve" });
		} catch (error) {
			this.config = previousConfig;
			this.activeLayerKey = previousActiveLayerKey;
			this.resetCorruptedHistory(error);
			return;
		} finally {
			this.isApplyingHistory = false;
		}
		this.updateDocumentState();
		this.updateHistoryControls();
	},

	resetCorruptedHistory(error) {
		console.warn("アンドゥ・リドゥ履歴をリセットしました。", error);
		this.historyTextEdit = null;
		const snapshot = this.createHistorySnapshot();
		if (this.currentFolder && snapshot !== null) {
			this.historyByFolder.set(this.currentFolder, { undo: [], redo: [], currentSnapshot: snapshot });
		}
		this.updateHistoryControls();
		this.showMessage("アンドゥ・リドゥ履歴を復元できなかったため、履歴をリセットしました。", "error");
	},

	reportHistoryFailure(message, error) {
		console.warn(message, error);
		if (this.historyFailureReported) return;
		this.historyFailureReported = true;
		this.showMessage(message, "error");
	}
});
