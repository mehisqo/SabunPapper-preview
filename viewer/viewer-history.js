"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、キャラクターごとの合成状態を一時的に戻す履歴を担当します。
 * ブラウザを閉じた後へは持ち越さず、現在開いている間だけ最大100件を保管します。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeViewerHistory() {
		this.viewerHistoryByCharacter = new Map();
		this.viewerHistoryRestoring = false;
		this.viewerHistorySuspended = 0;
		this.viewerHistoryLimit = 100;
		this.undoViewerHistoryButton = document.getElementById("undo-btn");
		this.redoViewerHistoryButton = document.getElementById("redo-btn");
		this.viewerHistoryCount = document.getElementById("history-count");
		this.undoViewerHistoryButton.addEventListener("click", () => this.undoViewerHistory());
		this.redoViewerHistoryButton.addEventListener("click", () => this.redoViewerHistory());
		document.addEventListener("keydown", (event) => this.handleViewerHistoryShortcut(event));
		this.updateViewerHistoryButtons();
	},

	getViewerHistoryKey() {
		return this.characterFolder || "";
	},

	createViewerHistorySnapshot() {
		return {
			activePartsPresetId: this.activePartsPresetId,
			activeOutputPresetId: this.activeOutputPresetId,
			selectedParts: this.getCurrentPartsPresetSelection(),
			targetLayerIds: [...this.imageFilenameTargetLayerIds],
			crop: { ...this.crop },
			export: this.getCurrentExportSettings(),
			outputCharacterSettings: this.cloneOutputCharacterSettings(this.outputCharacterSettings)
		};
	},

	isSameViewerHistorySnapshot(first, second) {
		if (!first || !second) return false;
		const sameCrop = ["x", "y", "width", "height"].every((key) => first.crop?.[key] === second.crop?.[key]);
		return first.activePartsPresetId === second.activePartsPresetId
			&& first.activeOutputPresetId === second.activeOutputPresetId
			&& sameCrop
			&& this.isSamePartsPresetSelection(first.selectedParts, second.selectedParts)
			&& this.isSamePartsPresetTargetLayers(first.targetLayerIds, second.targetLayerIds)
			&& this.isSameExportSettings(first.export, second.export)
			&& this.isSameOutputPresetState(
				{ characterSettings: first.outputCharacterSettings },
				{ characterSettings: second.outputCharacterSettings }
			);
	},

	activateViewerHistoryForCharacter() {
		if (!this.characterFolder || !this.crop) return;
		const key = this.getViewerHistoryKey();
		const current = this.createViewerHistorySnapshot();
		const history = this.viewerHistoryByCharacter.get(key);
		if (!history) {
			this.viewerHistoryByCharacter.set(key, { past: [current], future: [] });
			this.updateViewerHistoryButtons();
			return;
		}
		// 切替で戻った時は、既存履歴へ初期化処理を追加しませんわ
		this.updateViewerHistoryButtons();
	},

	resetViewerHistoryForCurrentCharacter() {
		if (!this.characterFolder || !this.crop || !this.exportSettingsInitialized) return;
		this.viewerHistoryByCharacter.set(this.getViewerHistoryKey(), {
			past: [this.createViewerHistorySnapshot()],
			future: []
		});
		this.updateViewerHistoryButtons();
	},

	resetAllViewerHistories() {
		this.viewerHistoryByCharacter.clear();
		this.resetViewerHistoryForCurrentCharacter();
	},

	recordViewerHistory() {
		if (this.isInitializingCharacter || this.viewerHistoryRestoring || this.viewerHistorySuspended || !this.characterFolder || !this.crop || !this.exportSettingsInitialized) return;
		const key = this.getViewerHistoryKey();
		const current = this.createViewerHistorySnapshot();
		const history = this.viewerHistoryByCharacter.get(key) || { past: [], future: [] };
		if (this.isSameViewerHistorySnapshot(history.past.at(-1), current)) return;
		history.past.push(current);
		if (history.past.length > this.viewerHistoryLimit) history.past.shift();
		history.future = [];
		this.viewerHistoryByCharacter.set(key, history);
		this.updateViewerHistoryButtons();
	},

	runWithoutViewerHistory(callback) {
		this.viewerHistorySuspended += 1;
		try {
			return callback();
		} finally {
			this.viewerHistorySuspended -= 1;
		}
	},

	restoreViewerHistorySnapshot(snapshot) {
		if (!snapshot) return false;
		this.viewerHistoryRestoring = true;
		this.partsPresetTrackingReady = false;
		this.outputPresetTrackingReady = false;
		try {
			// 履歴は見た目の値だけでなく、どのプリセット由来かも戻しますわ
			this.activePartsPresetId = this.getPartsPresetEntries().some((entry) => entry.id === snapshot.activePartsPresetId)
				? snapshot.activePartsPresetId
				: "initial";
			this.activeOutputPresetId = this.getOutputPresetEntries().some((entry) => entry.id === snapshot.activeOutputPresetId)
				? snapshot.activeOutputPresetId
				: "initial";
			this.outputCharacterSettings = this.cloneOutputCharacterSettings(snapshot.outputCharacterSettings);
			this.applyPartsPresetSelection(snapshot.selectedParts);
			this.applyPartsPresetTargetLayers(snapshot.targetLayerIds);
			this.setExportSettings(snapshot.export);
			this.setCropRect(snapshot.crop);
		} finally {
			this.partsPresetTrackingReady = true;
			this.outputPresetTrackingReady = true;
			this.viewerHistoryRestoring = false;
		}
		this.handlePartsPresetSelectionChange();
		this.handleOutputPresetChange();
		return true;
	},

	undoViewerHistory() {
		const history = this.viewerHistoryByCharacter.get(this.getViewerHistoryKey());
		if (!history || history.past.length < 2) return false;
		const current = history.past.pop();
		history.future.push(current);
		const restored = this.restoreViewerHistorySnapshot(history.past.at(-1));
		this.updateViewerHistoryButtons();
		if (restored) this.setStatus("操作を元に戻しました。");
		return restored;
	},

	redoViewerHistory() {
		const history = this.viewerHistoryByCharacter.get(this.getViewerHistoryKey());
		if (!history?.future.length) return false;
		const snapshot = history.future.pop();
		history.past.push(snapshot);
		const restored = this.restoreViewerHistorySnapshot(snapshot);
		this.updateViewerHistoryButtons();
		if (restored) this.setStatus("操作をやり直しました。");
		return restored;
	},

	updateViewerHistoryButtons() {
		const history = this.viewerHistoryByCharacter?.get(this.getViewerHistoryKey());
		const undoCount = Math.max(0, (history?.past.length || 0) - 1);
		const redoCount = history?.future.length || 0;
		if (this.undoViewerHistoryButton) this.undoViewerHistoryButton.disabled = undoCount === 0;
		if (this.redoViewerHistoryButton) this.redoViewerHistoryButton.disabled = redoCount === 0;
		if (this.viewerHistoryCount) {
			this.viewerHistoryCount.textContent = `${undoCount}:${redoCount}`;
			this.viewerHistoryCount.setAttribute("aria-label", `Undo回数 ${undoCount}、Redo回数 ${redoCount}`);
		}
	},

	handleViewerHistoryShortcut(event) {
		if (event.defaultPrevented) return;
		if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
		if (document.querySelector("dialog[open]")) {
			const textInput = event.target instanceof Element && event.target.closest("input, textarea, [contenteditable='true']");
			if (!textInput && ["z", "y"].includes(event.key.toLowerCase())) event.preventDefault();
			return;
		}
		// 文字入力中はブラウザ標準のアンドゥを優先し、選択式のプルダウンではアプリ履歴を使いますわ
		if (event.target.closest("input, textarea, [contenteditable='true']")) return;
		const key = event.key.toLowerCase();
		if (key === "z") {
			const changed = event.shiftKey ? this.redoViewerHistory() : this.undoViewerHistory();
			if (changed) event.preventDefault();
		} else if (key === "y" && !event.shiftKey) {
			if (this.redoViewerHistory()) event.preventDefault();
		}
	}
});

/* プリセット適用は内部で複数の項目を更新するため、一連の操作として1件だけ記録しますわ */
{
	const prototype = window.CharacterViewer.prototype;
	const applyPartsPreset = prototype.applyPartsPreset;
	const applyOutputPreset = prototype.applyOutputPreset;

	prototype.applyPartsPreset = function applyPartsPresetWithHistory(id, notify = true) {
		const applied = this.runWithoutViewerHistory(() => applyPartsPreset.call(this, id, notify));
		if (applied !== false && notify) this.recordViewerHistory();
		return applied;
	};

	prototype.applyOutputPreset = function applyOutputPresetWithHistory(id, shouldNotify = true) {
		const applied = this.runWithoutViewerHistory(() => applyOutputPreset.call(this, id, shouldNotify));
		if (applied !== false && shouldNotify) this.recordViewerHistory();
		return applied;
	};
}
