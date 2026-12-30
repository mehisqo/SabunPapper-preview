"use strict";
/*
 * sabunPepper Viewer
 * キャラクターごとのパーツプリセットと下書きを扱いますわ。
 */
Object.assign(window.CharacterViewer.prototype, {
	initializePartsPresets() {
		const byId = (id) => document.getElementById(id);
		this.partsPresetSelect = byId("parts-preset-select");
		this.rightDockPresetList = byId("right-dock-preset-list");
		this.managePartsPresetsButton = byId("manage-parts-presets-btn");
		this.partsPresetManagerDialog = byId("parts-preset-manager-dialog");
		this.partsPresetList = byId("parts-preset-list");
		this.partsPresetNameInput = byId("parts-preset-name-input");
		this.renamePartsPresetButton = byId("rename-parts-preset-btn");
		this.movePartsPresetUpButton = byId("move-parts-preset-up-btn");
		this.movePartsPresetDownButton = byId("move-parts-preset-down-btn");
		this.deletePartsPresetButton = byId("delete-parts-preset-btn");
		this.partsPresetDirtyMark = byId("parts-preset-dirty-mark");
		this.savePartsPresetButton = byId("save-parts-preset-btn");
		this.saveAsPartsPresetButton = byId("save-as-parts-preset-btn");
		this.revertPartsPresetButton = byId("revert-parts-preset-btn");

		this.partsPresetPack = [];
		this.partsPresetDrafts = Object.create(null);
		this.partsPresetTargetLayerDrafts = Object.create(null);
		this.activePartsPresetId = "initial";
		this.managedPartsPresetId = this.activePartsPresetId;
		this.partsPresetTrackingReady = false;
		this.partsPresetSequence = 1;

		// メインバーと右パネルは同じプリセットの切替処理を使います。
		this.partsPresetSelect.onchange = () => {
			this.rightDockPresetRevealPending = true;
			this.applyPartsPreset(this.partsPresetSelect.value);
		};
		this.rightDockPresetList.onchange = (event) => {
			if (event.target.checked) this.applyPartsPreset(event.target.value);
		};
		this.savePartsPresetButton.onclick = () => this.saveCurrentPartsPreset();
		this.saveAsPartsPresetButton.onclick = () => this.saveCurrentPartsPresetAs();
		this.revertPartsPresetButton.onclick = () => this.revertCurrentPartsPreset();

		// 管理画面を開いたときだけ使用中の項目に揃え、以降の選択は編集画面から独立させます。
		this.managePartsPresetsButton.onclick = () => {
			this.managedPartsPresetId = this.activePartsPresetId;
			this.renderPartsPresetControls();
			this.partsPresetManagerDialog.showModal();
		};
		byId("close-parts-preset-manager").onclick = () => this.partsPresetManagerDialog.close();
		byId("finish-parts-preset-manager").onclick = () => this.partsPresetManagerDialog.close();
		this.partsPresetList.onchange = (event) => {
			const radio = event.target.closest('input[name="managed-parts-preset"]');
			if (radio) this.selectManagedPartsPreset(radio.value);
		};
		this.renamePartsPresetButton.onclick = () => this.commitManagedPartsPresetRename();
		this.partsPresetNameInput.onkeydown = (event) => {
			// IMEの変換確定は、名前の反映操作として扱いません。
			if (event.isComposing || event.keyCode === 229) return;
			if (event.key === "Enter") {
				event.preventDefault();
				this.commitManagedPartsPresetRename();
			}
		};
		this.movePartsPresetUpButton.onclick = () => this.moveManagedPartsPreset(-1);
		this.movePartsPresetDownButton.onclick = () => this.moveManagedPartsPreset(1);
		this.deletePartsPresetButton.onclick = () => this.deleteManagedPartsPreset();
		byId("duplicate-parts-preset-btn").onclick = () => this.duplicateManagedPartsPreset();
		byId("manager-save-parts-preset-btn").onclick = () => this.saveManagedPartsPresetDraft();
		byId("manager-save-as-parts-preset-btn").onclick = () => this.saveManagedPartsPresetDraftAs();
		byId("manager-revert-parts-preset-btn").onclick = () => this.revertManagedPartsPresetDraft();
		byId("discard-all-parts-preset-drafts-btn").onclick = () => this.discardAllPartsPresetDrafts();
	},
	// 選択内容は画像の配列番号ではなくファイル名で保存し、「なし」はnullで表します。
	getInitialPartsPresetSelection() {
		const selection = Object.create(null);
		this.config.layers.forEach((layer) => {
			selection[layer.id] = layer.defaultIndex === -1 ? null : layer.files[layer.defaultIndex];
		});
		return selection;
	},

	getCurrentPartsPresetSelection() {
		const selection = Object.create(null);
		this.config.layers.forEach((layer) => {
			const index = this.selected[layer.id];
			selection[layer.id] = index === -1 ? null : layer.files[index];
		});
		return selection;
	},

	isSamePartsPresetSelection(left, right) {
		const fileFor = (selection, id) => selection && Object.hasOwn(selection, id) ? selection[id] ?? null : null;
		return this.config.layers.every(({ id }) => fileFor(left, id) === fileFor(right, id));
	},

	getCurrentPartsPresetTargetLayers() {
		return this.config.layers.filter((layer) => this.imageFilenameTargetLayerIds?.has(layer.id)).map((layer) => layer.id);
	},

	getPartsPresetBaseTargetLayers(id = this.activePartsPresetId) {
		return id === "initial" ? [] : this.getPartsPresetById(id)?.targetLayerIds || [];
	},

	isSamePartsPresetTargetLayers(left = [], right = []) {
		const leftIds = new Set(left), rightIds = new Set(right);
		return this.config.layers.every((layer) => leftIds.has(layer.id) === rightIds.has(layer.id));
	},

	applyPartsPresetTargetLayers(ids) {
		const targets = new Set(ids || []);
		this.imageFilenameTargetLayerIds = new Set(this.config.layers.filter((layer) => targets.has(layer.id)).map((layer) => layer.id));
		this.saveImageFilenameTargetLayers();
		this.renderImageFilenameTargetLayers();
	},

	// 保存済みプリセットと下書きは、プロジェクト・キャラクター単位の別キーで保持します。
	getPartsPresetPackStorageKey(folder = this.characterFolder) {
		return `character-viewer:parts-preset-pack:v1:${this.projectStorageScope}:${encodeURIComponent(folder || "")}`;
	},

	getPartsPresetDraftStorageKey(folder = this.characterFolder) {
		return `character-viewer:parts-preset-drafts:v1:${this.projectStorageScope}:${encodeURIComponent(folder || "")}`;
	},

	loadPartsPresetPack(folder = this.characterFolder) {
		try {
			const data = JSON.parse(localStorage.getItem(this.getPartsPresetPackStorageKey(folder)) || "null");
			const ids = new Set();
			if (data?.version !== 1 || !Array.isArray(data.presets)) return [];

			return data.presets.flatMap((preset) => {
				if (!preset || typeof preset.id !== "string" || ids.has(preset.id)
					|| !String(preset.name || "").trim() || !preset.selectedParts) return [];
				ids.add(preset.id);
				return [{
					id: preset.id,
					name: String(preset.name).trim().slice(0, 60),
					selectedParts: { ...preset.selectedParts },
					targetLayerIds: Array.isArray(preset.targetLayerIds) ? [...new Set(preset.targetLayerIds.filter((id) => typeof id === "string"))] : []
				}];
			});
		} catch {
			return [];
		}
	},

	savePartsPresetPack(folder = this.characterFolder, presets = this.partsPresetPack) {
		try {
			localStorage.setItem(this.getPartsPresetPackStorageKey(folder), JSON.stringify({ version: 1, presets }));
			return true;
		} catch (error) {
			console.warn(error);
			this.setStatus("プリセットをブラウザへ保存できませんでした。");
			return false;
		}
	},

	loadPartsPresetDraftState() {
		try {
			return JSON.parse(localStorage.getItem(this.getPartsPresetDraftStorageKey()) || "null") || {};
		} catch {
			return {};
		}
	},

	savePartsPresetDraftState(state = {
		version: 1,
		activePresetId: this.activePartsPresetId,
		drafts: this.partsPresetDrafts,
		targetLayerDrafts: this.partsPresetTargetLayerDrafts || {}
	}) {
		try {
			localStorage.setItem(this.getPartsPresetDraftStorageKey(), JSON.stringify(state));
			return true;
		} catch (error) {
			console.warn(error);
			this.setStatus("変更中のプリセットをブラウザへ保存できませんでした。画面を閉じずに保存を再試行してください。");
			return false;
		}
	},

	// 本体の保存前には画面の状態を変更せず、下書きの整理も保存を確認してから確定します。
	savePartsPresetChanges(presets, {
		discardDraftId,
		activePresetId = this.activePartsPresetId,
		managedPresetId = this.managedPartsPresetId
	} = {}) {
		if (!this.savePartsPresetPack(this.characterFolder, presets)) return false;
		this.partsPresetPack = presets;
		if (discardDraftId !== undefined) {
			const drafts = Object.assign(Object.create(null), this.partsPresetDrafts);
			const targetLayerDrafts = Object.assign(Object.create(null), this.partsPresetTargetLayerDrafts);
			delete drafts[discardDraftId];
			delete targetLayerDrafts[discardDraftId];
			if (!this.savePartsPresetDraftState({ version: 1, activePresetId, drafts, targetLayerDrafts })) {
				this.renderPartsPresetControls();
				this.setStatus("プリセット本体は保存しましたが、下書きの整理を保存できませんでした。変更中の内容を保持しています。");
				return false;
			}
			this.partsPresetDrafts = drafts;
			this.partsPresetTargetLayerDrafts = targetLayerDrafts;
		}
		this.activePartsPresetId = activePresetId;
		this.managedPartsPresetId = managedPresetId;
		return true;
	},
	// キャラクターを開く際は、現存するプリセットIDに対応する下書きだけを復元します。
	initializeCharacterPartsPresetState() {
		this.partsPresetTrackingReady = false;
		this.rightDockPresetRevealPending = true;
		this.partsPresetPack = this.loadPartsPresetPack();
		const state = this.loadPartsPresetDraftState();
		const ids = new Set(["initial", ...this.partsPresetPack.map((preset) => preset.id)]);
		this.partsPresetDrafts = Object.create(null);
		this.partsPresetTargetLayerDrafts = Object.create(null);
		Object.entries(state.drafts || {}).forEach(([id, selection]) => {
			if (ids.has(id) && selection && typeof selection === "object") {
				this.partsPresetDrafts[id] = { ...selection };
				const targets = state.targetLayerDrafts?.[id];
				this.partsPresetTargetLayerDrafts[id] = Array.isArray(targets) ? [...targets] : this.getPartsPresetBaseTargetLayers(id);
			}
		});
		this.activePartsPresetId = ids.has(state.activePresetId) ? state.activePresetId : "initial";
		this.applyPartsPreset(this.activePartsPresetId, false);
		this.partsPresetTrackingReady = true;
		this.renderPartsPresetControls();
	},
	getPartsPresetById(id) {
		return this.partsPresetPack.find((preset) => preset.id === id) || null;
	},

	getPartsPresetBaseSelection(id = this.activePartsPresetId) {
		return id === "initial" ? this.getInitialPartsPresetSelection() : this.getPartsPresetById(id)?.selectedParts;
	},

	getPartsPresetEntries() {
		return [
			{ id: "initial", name: "標準", kind: "initial" },
			...this.partsPresetPack.map((preset) => ({ ...preset, kind: "saved" }))
		];
	},

	isPartsPresetDirty(id = this.activePartsPresetId) {
		return Boolean(this.partsPresetDrafts[id]);
	},
	// 名前の反映時は自分自身を除外し、新規保存時は既存名をすべて重複判定に使います。
	createUniquePartsPresetName(name, ignoreId = null) {
		const base = String(name || "新規プリセット").trim().slice(0, 60) || "新規プリセット";
		const used = new Set(this.partsPresetPack.filter((preset) => preset.id !== ignoreId).map((preset) => preset.name));
		let result = base;
		let suffix = 2;
		while (used.has(result)) result = `${base}（${suffix++}）`;
		return result;
	},

	getNextPartsPresetName() {
		return this.createUniquePartsPresetName(`新規プリセット ${this.partsPresetSequence++}`);
	},
	renderRightDockPartsPresets(entries) {
		const list = this.rightDockPresetList;
		const rows = list.children;
		// 適用時に行を作り直すと、矢印キーで移ったフォーカスが失われます。
		if (rows.length !== entries.length || entries.some((entry, index) => rows[index].firstElementChild.value !== entry.id)) {
			list.replaceChildren(...entries.map((entry) => {
				const row = document.createElement("label");
				const radio = document.createElement("input");
				const name = document.createElement("span");
				const draft = document.createElement("small");
				row.className = "right-dock-preset-row";
				radio.type = "radio";
				radio.name = "right-dock-parts-preset";
				radio.value = entry.id;
				draft.className = "right-dock-preset-draft";
				draft.textContent = "下書き";
				row.append(radio, name, draft);
				return row;
			}));
		}
		entries.forEach((entry, index) => {
			const [radio, name, draft] = rows[index].children;
			radio.checked = entry.id === this.activePartsPresetId;
			radio.disabled = this.partsPresetSelect.disabled;
			name.textContent = entry.name;
			draft.hidden = !this.isPartsPresetDirty(entry.id);
		});
		this.revealRightDockActivePreset();
	},
	revealRightDockActivePreset() {
		if (!this.rightDockPresetRevealPending || this.rightDockTab !== "presets" || !this.rightDockBody.clientHeight) return;
		const row = this.rightDockPresetList.querySelector("input:checked")?.parentElement;
		if (!row) return;
		const { top, bottom } = row.getBoundingClientRect();
		const body = this.rightDockBody;
		const viewTop = body.getBoundingClientRect().top + body.clientTop;
		const viewBottom = viewTop + body.clientHeight;
		// ページ全体は動かさず、一覧内で必要な分だけスクロールします。
		if (top < viewTop || bottom - top > body.clientHeight) body.scrollTop += top - viewTop;
		else if (bottom > viewBottom) body.scrollTop += bottom - viewBottom;
		this.rightDockPresetRevealPending = false;
	},
	renderPartsPresetControls() {
		const entries = this.getPartsPresetEntries();
		if (!entries.some((entry) => entry.id === this.activePartsPresetId)) this.activePartsPresetId = "initial";
		if (!entries.some((entry) => entry.id === this.managedPartsPresetId)) this.managedPartsPresetId = this.activePartsPresetId;

		// メインバーは使用中の項目、管理画面は管理対象の項目から表示状態を求めます。
		this.partsPresetSelect.replaceChildren(...entries.map((entry) =>
			new Option(entry.name, entry.id, false, entry.id === this.activePartsPresetId)));
		this.renderRightDockPartsPresets(entries);
		const activeDirty = this.isPartsPresetDirty();
		this.partsPresetDirtyMark.hidden = !activeDirty;
		this.savePartsPresetButton.disabled = !activeDirty || this.activePartsPresetId === "initial";
		this.saveAsPartsPresetButton.disabled = !activeDirty;
		this.revertPartsPresetButton.disabled = !activeDirty;

		this.partsPresetList.replaceChildren(...entries.map((entry) => {
			const label = document.createElement("label");
			const radio = document.createElement("input");
			const text = document.createElement("span");
			label.className = `preset-list-item${entry.kind === "initial" ? " is-initial" : ""}`;
			radio.type = "radio";
			radio.name = "managed-parts-preset";
			radio.value = entry.id;
			radio.checked = entry.id === this.managedPartsPresetId;
			text.textContent = `${entry.name}${this.isPartsPresetDirty(entry.id) ? " *" : ""}`;
			label.append(radio, text);
			if (entry.id === this.activePartsPresetId) {
				const active = document.createElement("small");
				active.className = "preset-active-mark";
				active.textContent = "使用中";
				label.append(active);
			}
			return label;
		}));

		const preset = this.getPartsPresetById(this.managedPartsPresetId);
		const index = this.partsPresetPack.indexOf(preset);
		const managedDirty = this.isPartsPresetDirty(this.managedPartsPresetId);
		this.partsPresetNameInput.value = preset?.name || "";
		this.partsPresetNameInput.disabled = !preset;
		this.partsPresetNameInput.readOnly = false;
		// ボタンの文字・アイコンはHTMLを維持し、再描画では有効状態だけを変更します。
		this.renamePartsPresetButton.disabled = !preset;
		this.movePartsPresetUpButton.disabled = !preset || index <= 0;
		this.movePartsPresetDownButton.disabled = !preset || index >= this.partsPresetPack.length - 1;
		this.deletePartsPresetButton.disabled = !preset;
		document.getElementById("duplicate-parts-preset-btn").disabled = !entries.some((entry) => entry.id === this.managedPartsPresetId);
		document.getElementById("manager-save-parts-preset-btn").disabled = !preset || !managedDirty;
		document.getElementById("manager-save-as-parts-preset-btn").disabled = !managedDirty;
		document.getElementById("manager-revert-parts-preset-btn").disabled = !managedDirty;
		document.getElementById("discard-all-parts-preset-drafts-btn").disabled = !Object.keys(this.partsPresetDrafts).length;
		this.updateSettingsExportMenu?.();
	},

	// 保存済みの選択より、そのプリセットに保持している下書きを優先して適用します。
	applyPartsPreset(id, notify = true) {
		const selection = this.partsPresetDrafts[id] || this.getPartsPresetBaseSelection(id);
		if (!selection) return;
		this.partsPresetTrackingReady = false;
		this.applyPartsPresetSelection(selection);
		this.applyPartsPresetTargetLayers(this.partsPresetTargetLayerDrafts?.[id] || this.getPartsPresetBaseTargetLayers(id));
		this.activePartsPresetId = id;
		this.partsPresetTrackingReady = true;
		this.savePartsPresetDraftState();
		this.renderPartsPresetControls();
		if (notify) this.setStatus(id === "initial" ? "標準へ戻しました。" : `プリセット「${this.getPartsPresetById(id).name}」を適用しました。`);
	},
	// 未指定・見つからないファイルは初期選択のままにし、「なし」は許可レイヤーだけに適用します。
	applyPartsPresetSelection(selection) {
		this.setDefaults({ ignoreLock: true });
		this.config.layers.forEach((layer) => {
			if (!Object.hasOwn(selection, layer.id)) return;
			const file = selection[layer.id];
			if (file === null && layer.allowNone) {
				this.selectPart(layer, -1, { ignoreLock: true });
			} else {
				const index = layer.files.indexOf(file);
				if (index !== -1) this.selectPart(layer, index, { ignoreLock: true });
			}
		});
	},
	handlePartsPresetSelectionChange() {
		if (!this.partsPresetTrackingReady) return;
		const selection = this.getCurrentPartsPresetSelection();
		const base = this.getPartsPresetBaseSelection();
		const targets = this.getCurrentPartsPresetTargetLayers();
		this.partsPresetTargetLayerDrafts ||= Object.create(null);
		if (this.isSamePartsPresetSelection(selection, base)
			&& this.isSamePartsPresetTargetLayers(targets, this.getPartsPresetBaseTargetLayers())) {
			delete this.partsPresetDrafts[this.activePartsPresetId];
			delete this.partsPresetTargetLayerDrafts[this.activePartsPresetId];
		} else {
			this.partsPresetDrafts[this.activePartsPresetId] = { ...selection };
			this.partsPresetTargetLayerDrafts[this.activePartsPresetId] = targets;
		}
		this.savePartsPresetDraftState();
		this.renderPartsPresetControls();
	},
	saveCurrentPartsPreset() {
		const preset = this.getPartsPresetById(this.activePartsPresetId);
		if (!preset || !this.isPartsPresetDirty()) return;
		const updated = { ...preset, selectedParts: this.getCurrentPartsPresetSelection(), targetLayerIds: this.getCurrentPartsPresetTargetLayers() };
		const presets = this.partsPresetPack.map(item => item.id === preset.id ? updated : item);
		if (!this.savePartsPresetChanges(presets, { discardDraftId: preset.id })) return false;
		this.renderPartsPresetControls();
		this.setStatus(`「${preset.name}」をブラウザ内のプリセットへ上書きしました。`);
		return true;
	},
	// メインバーの別名保存は元の下書きを確定し、新しい項目への切り替えを履歴に記録します。
	saveCurrentPartsPresetAs() {
		if (!this.isPartsPresetDirty()) return;
		const name = window.prompt("新しいパーツプリセット名を入力してください。", this.getNextPartsPresetName());
		if (name === null) return;
		const preset = {
			id: crypto.randomUUID?.() || `parts-${Date.now()}`,
			name: this.createUniquePartsPresetName(name),
			selectedParts: this.getCurrentPartsPresetSelection(),
			targetLayerIds: this.getCurrentPartsPresetTargetLayers()
		};
		if (!this.savePartsPresetChanges([...this.partsPresetPack, preset], {
			discardDraftId: this.activePartsPresetId, activePresetId: preset.id
		})) return false;
		this.renderPartsPresetControls();
		this.recordViewerHistory();
		this.setStatus(`プリセット「${preset.name}」を追加しました。`);
		return true;
	},
	revertCurrentPartsPreset() {
		if (!this.isPartsPresetDirty() || !confirm("現在の変更を破棄して、保存済みの状態へ戻しますか？")) return;
		delete this.partsPresetDrafts[this.activePartsPresetId];
		delete this.partsPresetTargetLayerDrafts?.[this.activePartsPresetId];
		this.applyPartsPreset(this.activePartsPresetId, false);
		this.setStatus("変更を破棄しました。");
	},
	discardAllPartsPresetDrafts() {
		if (!Object.keys(this.partsPresetDrafts).length
			|| !confirm("このキャラクターのパーツプリセットにある、すべての変更を破棄しますか？")) return;
		this.partsPresetDrafts = Object.create(null);
		this.partsPresetTargetLayerDrafts = Object.create(null);
		this.applyPartsPreset(this.activePartsPresetId, false);
		this.setStatus("すべての変更を破棄しました。");
	},
	hasPartsPresetDrafts(folder = this.characterFolder) {
		if (folder === this.characterFolder) return Object.keys(this.partsPresetDrafts || {}).length > 0;
		try {
			const state = JSON.parse(localStorage.getItem(this.getPartsPresetDraftStorageKey(folder)) || "{}");
			return Object.keys(state.drafts || {}).length > 0;
		} catch {
			return false;
		}
	},

	hasAnyPartsPresetDrafts() {
		return (this.projectCharacterFolders || [this.characterFolder]).some((folder) => this.hasPartsPresetDrafts(folder));
	}
});

/* 管理対象への操作は、使用中のプリセットへの操作と分けて定義します。 */
{
	const proto = window.CharacterViewer.prototype;

	proto.selectManagedPartsPreset = function(id) {
		if (!this.getPartsPresetEntries().some((entry) => entry.id === id)) return;
		this.managedPartsPresetId = id;
		this.renderPartsPresetControls();
	};

	proto.commitManagedPartsPresetRename = function() {
		const preset = this.getPartsPresetById(this.managedPartsPresetId);
		if (!preset) return false;
		preset.name = this.createUniquePartsPresetName(this.partsPresetNameInput.value, preset.id);
		this.savePartsPresetPack();
		this.renderPartsPresetControls();
		this.setStatus(`プリセット名を「${preset.name}」へ変更しました。`);
		return true;
	};

	proto.moveManagedPartsPreset = function(direction) {
		const index = this.partsPresetPack.findIndex((preset) => preset.id === this.managedPartsPresetId);
		const target = index + direction;
		if (target < 0 || target >= this.partsPresetPack.length) return false;
		[this.partsPresetPack[index], this.partsPresetPack[target]] = [this.partsPresetPack[target], this.partsPresetPack[index]];
		this.savePartsPresetPack();
		this.renderPartsPresetControls();
		return true;
	};

	// 複製元は保存済みの状態です。下書きは複製せず、編集画面の選択も変えません。
	proto.duplicateManagedPartsPreset = function() {
		const entry = this.getPartsPresetEntries().find((candidate) => candidate.id === this.managedPartsPresetId);
		const selection = this.getPartsPresetBaseSelection(this.managedPartsPresetId);
		if (!entry || !selection) return false;
		const preset = {
			id: crypto.randomUUID?.() || `parts-${Date.now()}`,
			name: this.createUniquePartsPresetName(`${entry.name}のコピー`),
			selectedParts: { ...selection },
			targetLayerIds: [...this.getPartsPresetBaseTargetLayers(this.managedPartsPresetId)]
		};
		this.partsPresetPack.push(preset);
		this.managedPartsPresetId = preset.id;
		this.savePartsPresetPack();
		this.renderPartsPresetControls();
		this.setStatus(`プリセット「${preset.name}」を複製しました。`);
		return true;
	};

	proto.deleteManagedPartsPreset = function() {
		const preset = this.getPartsPresetById(this.managedPartsPresetId);
		const characterName = this.config?.characterName || this.characterFolder;
		if (!preset || !confirm(`プリセット「${preset.name}」を削除しますか？\n※${characterName}のアンドゥ・リドゥ履歴がリセットされます`)) return false;
		const index = this.partsPresetPack.indexOf(preset);
		const next = this.partsPresetPack[index + 1] || this.partsPresetPack[index - 1];
		const nextId = next?.id || "initial";
		const wasActive = this.activePartsPresetId === preset.id;
		this.partsPresetPack.splice(index, 1);
		delete this.partsPresetDrafts[preset.id];
		delete this.partsPresetTargetLayerDrafts?.[preset.id];
		this.managedPartsPresetId = nextId;

		// 使用中の項目を削除した場合だけ、隣のプリセット（なければ標準）を適用します。
		if (wasActive) {
			this.activePartsPresetId = nextId;
			this.applyPartsPreset(nextId, false);
		} else {
			this.renderPartsPresetControls();
		}
		this.savePartsPresetPack();
		this.savePartsPresetDraftState();
		this.resetViewerHistoryForCurrentCharacter();
		this.setStatus(`プリセット「${preset.name}」を削除しました。履歴をリセットしました。`);
		return true;
	};

	proto.saveManagedPartsPresetDraft = function() {
		const preset = this.getPartsPresetById(this.managedPartsPresetId);
		const draft = this.partsPresetDrafts[this.managedPartsPresetId];
		if (!preset || !draft) return false;
		const updated = { ...preset, selectedParts: { ...draft },
			targetLayerIds: [...(this.partsPresetTargetLayerDrafts?.[preset.id] || this.getPartsPresetBaseTargetLayers(preset.id))] };
		const presets = this.partsPresetPack.map(item => item.id === preset.id ? updated : item);
		if (!this.savePartsPresetChanges(presets, { discardDraftId: preset.id })) return false;
		this.renderPartsPresetControls();
		this.setStatus(`「${preset.name}」をブラウザ内のパーツプリセットへ上書きしました。`);
		return true;
	};

	// 管理画面の別名保存では、元の下書きと編集画面の選択を維持します。
	proto.saveManagedPartsPresetDraftAs = function() {
		const draft = this.partsPresetDrafts[this.managedPartsPresetId];
		if (!draft) return false;
		const name = window.prompt("新しいパーツプリセット名を入力してください。", this.getNextPartsPresetName());
		if (name === null) return false;
		const preset = {
			id: crypto.randomUUID?.() || `parts-${Date.now()}`,
			name: this.createUniquePartsPresetName(name),
			selectedParts: { ...draft },
			targetLayerIds: [...(this.partsPresetTargetLayerDrafts?.[this.managedPartsPresetId] || this.getPartsPresetBaseTargetLayers(this.managedPartsPresetId))]
		};
		if (!this.savePartsPresetChanges([...this.partsPresetPack, preset], { managedPresetId: preset.id })) return false;
		this.renderPartsPresetControls();
		this.setStatus(`プリセット「${preset.name}」を追加しました。`);
		return true;
	};

	proto.revertManagedPartsPresetDraft = function() {
		if (!this.isPartsPresetDirty(this.managedPartsPresetId)
			|| !confirm("選択中プリセットの下書きを破棄して、保存済みの状態へ戻しますか？")) return false;
		delete this.partsPresetDrafts[this.managedPartsPresetId];
		delete this.partsPresetTargetLayerDrafts?.[this.managedPartsPresetId];
		if (this.activePartsPresetId === this.managedPartsPresetId) {
			this.applyPartsPreset(this.activePartsPresetId, false);
		} else {
			this.savePartsPresetDraftState();
			this.renderPartsPresetControls();
		}
		this.setStatus("下書きを破棄しました。");
		return true;
	};
}
