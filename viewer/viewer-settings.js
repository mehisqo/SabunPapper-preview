"use strict";

/*
 * sabunPepper Viewer
 * 設定JSONの書き出し・読み込みと、プリセットへの反映を担当します。
 * 書き出しの共通形式と厳密な検証は viewer-settings-transfer.js へ分けています。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeSettingsTransfer() {
		if (this.settingsTransferInitialized) return;
		this.settingsTransferInitialized = true;
		this.exportSettingsButton = document.getElementById("export-settings-btn");
		this.settingsExportPopover = document.getElementById("settings-export-popover");
		this.settingsExportItems = [...this.settingsExportPopover.querySelectorAll("[data-settings-export]")];
		this.projectSettingsImportDialog = document.getElementById("project-settings-import-dialog");
		this.projectSettingsImportMessage = document.getElementById("project-settings-import-message");

		this.exportSettingsButton.addEventListener("click", () => this.toggleSettingsExportMenu());
		this.settingsExportItems.forEach((button) => button.addEventListener("click", () => {
			this.closeSettingsExportMenu();
			this.exportSettings(button.dataset.settingsExport);
		}));
		document.addEventListener("pointerdown", (event) => {
			if (!this.settingsExportPopover.contains(event.target) && !this.exportSettingsButton.contains(event.target)) {
				this.closeSettingsExportMenu();
			}
		});
		document.addEventListener("keydown", (event) => {
			if (event.key === "Escape") this.closeSettingsExportMenu();
		});
		document.getElementById("cancel-project-settings-import").addEventListener("click", () => this.cancelProjectSettingsImport());
		document.getElementById("add-project-settings-import").addEventListener("click", () => this.confirmProjectSettingsImport("add"));
		document.getElementById("replace-project-settings-import").addEventListener("click", () => this.confirmProjectSettingsImport("replace"));
		this.projectSettingsImportDialog.addEventListener("cancel", () => this.cancelProjectSettingsImport());
		this.updateSettingsExportMenu();
	},

	toggleSettingsExportMenu() {
		const shouldOpen = !this.settingsExportPopover.classList.contains("is-open");
		if (shouldOpen) {
			this.updateSettingsExportMenu();
			this.closePngSaveMenu?.();
		}
		this.settingsExportPopover.classList.toggle("is-open", shouldOpen);
		this.exportSettingsButton.setAttribute("aria-expanded", String(shouldOpen));
	},

	closeSettingsExportMenu() {
		if (!this.settingsExportPopover) return;
		this.settingsExportPopover.classList.remove("is-open");
		this.exportSettingsButton?.setAttribute("aria-expanded", "false");
	},

	updateSettingsExportMenu() {
		if (!this.settingsExportItems) return;
		const hasPartsPreset = Boolean(this.getPartsPresetById(this.activePartsPresetId));
		const hasOutputPreset = Boolean(this.getOutputPresetById(this.activeOutputPresetId));
		this.settingsExportItems.forEach((button) => {
			if (button.dataset.settingsExport === "parts-preset") button.disabled = !hasPartsPreset;
			if (button.dataset.settingsExport === "output-preset") button.disabled = !hasOutputPreset;
		});
	},

	// 旧形式の生成口も残し、読み込み機能を新形式へ移すまで互換性を保ちますわ
	getSettingsData() {
		return {
			format: "character-viewer-settings",
			version: 1,
			selectedParts: this.getCurrentPartsPresetSelection(),
			export: this.getCurrentExportSettings(),
			crop: this.getCurrentCropMargins()
		};
	},

	getTransferPartsPreset(preset) {
		return {
			name: preset.name,
			selectedParts: { ...preset.selectedParts },
			targetLayerIds: [...(preset.targetLayerIds || [])]
		};
	},

	getTransferOutputPreset(preset) {
		return {
			name: preset.name,
			characterSettings: this.cloneOutputCharacterSettings(preset.characterSettings)
		};
	},

	getProjectCharacterConfig(folder) {
		if (folder === this.characterFolder) return this.config;
		return window.characterLoader?.project?.characters?.find((entry) => entry.folder === folder)?.config || null;
	},

	getTransferImageFilenameTargetLayers(folders) {
		return folders.flatMap((folder) => {
			const key = this.getImageFilenameTargetLayersStorageKey(folder);
			const text = localStorage.getItem(key);
			if (text === null) return [];
			let value;
			try { value = JSON.parse(text); }
			catch { throw new Error(`「${folder}」の画像ファイル名対象レイヤー設定が破損しています。`); }
			if (!this.isSettingsTransferRecord(value) || value.version !== 1 || !Array.isArray(value.layerIds)) {
				throw new Error(`「${folder}」の画像ファイル名対象レイヤー設定が正しくありません。`);
			}
			const config = this.getProjectCharacterConfig(folder);
			const known = new Set((config?.layers || []).map((layer) => layer.id));
			const seen = new Set();
			const layerIds = value.layerIds.filter((id) => {
				if (typeof id !== "string" || !id || seen.has(id)) throw new Error(`「${folder}」の対象レイヤーIDが正しくありません。`);
				seen.add(id);
				return !config || known.has(id);
			});
			return [{ folder, layerIds }];
		});
	},

	createSettingsTransferForExport(kind) {
		const types = this.getSettingsTransferTypes();
		if (kind === types.partsSelection) {
			return this.createSettingsTransferEnvelope(types.partsSelection, {
				characterFolder: this.characterFolder,
				selectedParts: this.getCurrentPartsPresetSelection()
			});
		}
		if (kind === types.partsPreset) {
			const preset = this.getPartsPresetById(this.activePartsPresetId);
			if (!preset) throw new Error("名前付きのパーツプリセットを選択してください。");
			return this.createSettingsTransferEnvelope(types.partsPreset, {
				characterFolder: this.characterFolder,
				preset: this.getTransferPartsPreset(preset)
			});
		}
		if (kind === types.partsPresetPack) {
			return this.createSettingsTransferEnvelope(types.partsPresetPack, {
				characterFolder: this.characterFolder,
				presets: this.partsPresetPack.map((preset) => this.getTransferPartsPreset(preset))
			});
		}
		if (kind === types.outputSettings) {
			return this.createSettingsTransferEnvelope(types.outputSettings, {
				characterFolder: this.characterFolder,
				sourceImageSize: { ...this.originalSize },
				export: this.getCurrentExportSettings(),
				crop: this.getCurrentCropMargins()
			});
		}
		if (kind === types.outputPreset) {
			const preset = this.getOutputPresetById(this.activeOutputPresetId);
			if (!preset) throw new Error("名前付きの出力プリセットを選択してください。");
			return this.createSettingsTransferEnvelope(types.outputPreset, {
				preset: this.getTransferOutputPreset(preset)
			});
		}
		if (kind === types.outputPresetPack) {
			return this.createSettingsTransferEnvelope(types.outputPresetPack, {
				presets: this.outputPresetLibrary.map((preset) => this.getTransferOutputPreset(preset))
			});
		}
		if (kind === types.projectSettingsBackup) {
			const folders = this.projectCharacterFolders?.length ? this.projectCharacterFolders : [this.characterFolder];
			const commonFilenameRules = this.loadImageFilenameRuleCommonState();
			return this.createSettingsTransferEnvelope(types.projectSettingsBackup, {
				characters: folders.map((folder) => {
					const presets = folder === this.characterFolder ? this.partsPresetPack : this.loadPartsPresetPack(folder);
					return {
						folder,
						partsPresets: presets.map((preset) => this.getTransferPartsPreset(preset))
					};
				}),
				outputPresets: this.outputPresetLibrary.map((preset) => this.getTransferOutputPreset(preset)),
				imageFilenameRules: {
					...commonFilenameRules.applied,
					history: commonFilenameRules.history
				},
				imageFilenameTargetLayers: this.getTransferImageFilenameTargetLayers(folders)
			});
		}
		throw new Error("書き出す設定の種類を判別できません。");
	},

	getSettingsExportFilename(kind, envelope) {
		const safeName = (value, fallback) => {
			let name = String(value || "").replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-").trim().slice(0, 60).replace(/[ .]+$/, "");
			if (!name) name = fallback;
			if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = `_${name}`;
			return name;
		};
		const baseName = safeName(this.config?.characterName || this.characterFolder, "character");
		// プロジェクト共通の設定へ、現在選択中キャラクター名を混ぜないようにしますわ
		const projectBaseName = safeName(envelope.projectName || this.projectSettings?.projectName, "character-viewer");
		let suffix = "settings";
		if (kind === "parts-selection") suffix = "parts-selection";
		if (kind === "parts-preset") suffix = `parts-preset-${envelope.payload.preset.name}`;
		if (kind === "parts-preset-pack") suffix = "parts-preset-pack";
		if (kind === "output-settings") suffix = "output-settings";
		if (kind === "output-preset") suffix = `output-preset-${envelope.payload.preset.name}`;
		if (kind === "output-preset-pack") suffix = "output-preset-pack";
		if (kind === "project-settings-backup") suffix = "project-settings-backup";
		suffix = safeName(suffix, "settings");
		const filenameBase = ["output-preset", "output-preset-pack", "project-settings-backup"].includes(kind) ? projectBaseName : `${projectBaseName}-${baseName}`;
		return `${filenameBase}-${suffix}.json`;
	},

	async exportSettings(kind) {
		if (!this.config || this.settingsTransferBusy) return;
		this.settingsTransferBusy = true;
		try {
			if (!this.confirmSettingsExportWithoutDrafts(kind)) return;
			const envelope = this.createSettingsTransferForExport(kind);
			const filename = this.getSettingsExportFilename(kind, envelope);
			const saved = await this.saveSettingsTransferFile(envelope, filename);
			if (saved) this.setStatus(`${this.lastSettingsTransferSaveMethod === "download" ? "設定のダウンロードを要求しました" : "設定を保存しました"}: ${filename}`);
		} catch (error) {
			console.error(error);
			this.setStatus(error.savePickerWarning || `設定を書き出せません: ${window.CharacterProjectAccess.describeError(error)}`);
		} finally { this.settingsTransferBusy = false; }
	},

	// 下書きはブラウザ内だけの作業状態ですわ。設定JSONへ混ぜず、事前確認だけ行いますの
	confirmSettingsExportWithoutDrafts(kind) {
		const types = this.getSettingsTransferTypes();
		if ([types.partsSelection, types.outputSettings].includes(kind)) return true;
		const hasPartsDraft = [types.partsPreset, types.partsPresetPack].includes(kind)
			? this.hasPartsPresetDrafts?.()
			: kind === types.projectSettingsBackup && this.hasAnyPartsPresetDrafts?.();
		const hasOutputDraft = [types.outputPreset, types.outputPresetPack, types.projectSettingsBackup].includes(kind)
			&& this.hasWorkingOutputPreset;
		const hasImageFilenameDraft = kind === types.projectSettingsBackup && this.hasImageFilenameRuleDraft?.();
		if (!hasPartsDraft && !hasOutputDraft && !hasImageFilenameDraft) return true;
		return window.confirm("変更中の内容は書き出されません。反映済みの設定だけを書き出します。続けますか？");
	},

	// 共通設定がオフのときだけ、対応ブラウザの保存先選択を優先しますわ
	async saveSettingsTransferFile(envelope, filename) {
		const text = window.CharacterJsonFormat.stringify(envelope);
		if (typeof window.showSaveFilePicker === "function" && !this.useDownloadInsteadOfSavePicker()) {
			let destinationChosen = false;
			let fileWriteFinished = false;
			try {
				const pickerOptions = {
					id: this.settingsSavePickerId,
					suggestedName: filename,
					types: [{ description: "JSON ファイル", accept: { "application/json": [".json"] } }]
				};
				if (this.lastSettingsSaveHandle) pickerOptions.startIn = this.lastSettingsSaveHandle;
				const handle = await window.showSaveFilePicker(pickerOptions);
				destinationChosen = true;
				await window.CharacterProjectAccess.writeTextFile(handle, text);
				fileWriteFinished = true;
				await this.rememberViewerSettingsSaveHandle(handle);
				this.lastSettingsTransferSaveMethod = "save-as";
				return true;
			} catch (error) {
				if (destinationChosen) {
					if (!fileWriteFinished) {
						const warning = "設定JSONの保存に失敗しました。選択したファイルが空（0KB）になっている可能性があります。画面を閉じずに別名で保存し直し、元のファイルを確認してください。";
						this.setStatus(warning);
						window.alert(warning);
						const saveError = new Error(window.CharacterProjectAccess.describeError(error), { cause: error });
						saveError.savePickerWarning = warning;
						throw saveError;
					}
					throw error;
				}
				if (error?.name === "AbortError") return false;
				console.warn("名前を付けて保存できなかったため、ブラウザ保存へ切り替えます。", error);
			}
		}
		const blob = new Blob([text], { type: "application/json" });
		const link = document.createElement("a");
		link.download = filename;
		link.href = URL.createObjectURL(blob);
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 0);
		this.lastSettingsTransferSaveMethod = "download";
		return true;
	},

	createImportedPresetId(prefix) {
		return typeof crypto?.randomUUID === "function"
			? crypto.randomUUID()
			: `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
	},

	createUniqueImportedPresetName(baseName, presets) {
		const base = String(baseName || "新規プリセット").trim().slice(0, 60) || "新規プリセット";
		const usedNames = new Set(presets.map((preset) => preset.name));
		if (!usedNames.has(base)) return base;
		let number = 2;
		while (usedNames.has(`${base}（${number}）`)) number += 1;
		return `${base}（${number}）`;
	},

	createImportedPartsPreset(source, targetPack) {
		return {
			id: this.createImportedPresetId("parts-preset"),
			name: this.createUniqueImportedPresetName(source.name, targetPack),
			selectedParts: { ...source.selectedParts },
			targetLayerIds: [...(source.targetLayerIds || [])]
		};
	},

	createImportedOutputPreset(source, targetLibrary) {
		return {
			id: this.createImportedPresetId("output-preset"),
			name: this.createUniqueImportedPresetName(source.name, targetLibrary),
			characterSettings: this.cloneOutputCharacterSettings(source.characterSettings)
		};
	},

	appendImportedPartsPresets(sources, characterFolder = this.characterFolder) {
		const targetPack = [...(characterFolder === this.characterFolder ? this.partsPresetPack : this.loadPartsPresetPack(characterFolder))];
		sources.forEach((source) => targetPack.push(this.createImportedPartsPreset(source, targetPack)));
		if (!this.savePartsPresetPack(characterFolder, targetPack)) throw new Error("パーツプリセットをブラウザー内に保存できませんでした。読み込み元のJSONは変更していません。");
		if (characterFolder === this.characterFolder) { this.partsPresetPack = targetPack; this.renderPartsPresetControls(); }
		return sources.length;
	},

	replaceImportedPartsPresets(sources, characterFolder) {
		const targetPack = [];
		sources.forEach((source) => targetPack.push(this.createImportedPartsPreset(source, targetPack)));
		if (!this.savePartsPresetPack(characterFolder, targetPack)) throw new Error("パーツプリセットをブラウザー内に保存できませんでした。読み込み元のJSONは変更していません。");
		if (characterFolder !== this.characterFolder) return sources.length;

		this.partsPresetPack = targetPack;
		const current = this.getCurrentPartsPresetSelection();
		const targets = this.getCurrentPartsPresetTargetLayers();
		const initial = this.getInitialPartsPresetSelection();
		this.partsPresetDrafts = Object.create(null);
		this.partsPresetTargetLayerDrafts = Object.create(null);
		if (this.isSamePartsPresetSelection(current, initial) && this.isSamePartsPresetTargetLayers(targets, [])) {
			this.activePartsPresetId = "initial";
			this.hasWorkingPartsPreset = false;
		} else {
			const matching = targetPack.find((preset) => this.isSamePartsPresetSelection(current, preset.selectedParts)
				&& this.isSamePartsPresetTargetLayers(targets, preset.targetLayerIds));
			this.activePartsPresetId = matching?.id || "initial";
			if (!matching) {
				this.partsPresetDrafts[this.activePartsPresetId] = { ...current };
				this.partsPresetTargetLayerDrafts[this.activePartsPresetId] = targets;
			}
		}
		const draftSaved = this.savePartsPresetDraftState();
		this.renderPartsPresetControls();
		if (!draftSaved) throw new Error("パーツプリセット本体は保存しましたが、下書きの状態を保存できませんでした。画面を閉じずに現在の設定を確認してください。");
		return sources.length;
	},

	appendImportedOutputPresets(sources) {
		const previousLibrary = this.outputPresetLibrary;
		const added = this.mutateLatestOutputPresetLibrary((library) => {
			sources.forEach((source) => library.push(this.createImportedOutputPreset(source, library)));
			return sources.length;
		});
		if (added === false) {
			this.outputPresetLibrary = previousLibrary;
			throw new Error("出力プリセットをブラウザー内に保存できませんでした。読み込み元のJSONは変更していません。");
		}
		this.renderOutputPresetControls();
		return added;
	},

	replaceImportedOutputPresets(sources) {
		const targetLibrary = [];
		sources.forEach((source) => targetLibrary.push(this.createImportedOutputPreset(source, targetLibrary)));
		const previousLibrary = this.outputPresetLibrary;
		this.outputPresetLibrary = targetLibrary;
		if (!this.saveOutputPresetLibrary()) {
			this.outputPresetLibrary = previousLibrary;
			throw new Error("出力プリセットをブラウザー内に保存できませんでした。読み込み元のJSONは変更していません。");
		}
		const current = this.getCurrentOutputPresetState();
		const initial = this.getInitialOutputPresetState();
		if (this.isSameOutputPresetState(current, initial)) {
			this.activeOutputPresetId = "initial";
			this.hasWorkingOutputPreset = false;
			this.outputPresetDirtyFolders.clear();
		} else {
			const matching = targetLibrary.find((preset) => this.isSameOutputPresetState(current, preset));
			this.activeOutputPresetId = matching?.id || "initial";
			this.hasWorkingOutputPreset = !matching;
			this.outputPresetDirtyFolders = new Set(this.hasWorkingOutputPreset ? Object.keys(current.characterSettings) : []);
		}
		const draftSaved = this.saveOutputPresetDraftState();
		this.renderOutputPresetControls();
		if (!draftSaved) throw new Error("出力プリセット本体は保存しましたが、下書きの状態を保存できませんでした。画面を閉じずに現在の設定を確認してください。");
		return sources.length;
	},

	applyImportedPartsSelection(selectedParts) {
		this.partsPresetTrackingReady = false;
		this.applyPartsPresetSelection(selectedParts);
		this.partsPresetTrackingReady = true;
		this.handlePartsPresetSelectionChange();
	},

	requestProjectSettingsImport(envelope, fileName) {
		const folders = new Set(this.projectCharacterFolders || [this.characterFolder]);
		const matchingCharacterCount = envelope.payload.characters.filter((character) => folders.has(character.folder)).length;
		this.pendingProjectSettingsImport = envelope;
		const rules = envelope.payload.imageFilenameRules;
		const pinnedCount = rules.history.filter((entry) => entry.pinned).length;
		this.projectSettingsImportMessage.textContent = `「${fileName}」には、${envelope.payload.characters.length}キャラクター分のパーツプリセット、${envelope.payload.outputPresets.length}件の出力プリセット、命名規則の履歴${rules.history.length}件（うちピン止め${pinnedCount}件）、${envelope.payload.imageFilenameTargetLayers.length}キャラクター分の対象レイヤー設定が含まれています。\n\n追加：プリセットと履歴を追加し、対象レイヤーは現在未設定のキャラクターだけへ追加します。\n置換：プリセット、命名規則、履歴、一致するキャラクターの対象レイヤー設定を置き換えます。\n\n現在のプロジェクトと一致するキャラクターフォルダは ${matchingCharacterCount}件です。`;
		this.projectSettingsImportDialog.showModal();
	},

	cancelProjectSettingsImport() {
		this.pendingProjectSettingsImport = null;
		if (this.projectSettingsImportDialog.open) this.projectSettingsImportDialog.close();
	},

	applyProjectImageFilenameTargetLayers(entries, mode, onSaved = () => {}) {
		const projectCharacters = new Map((window.characterLoader?.project?.characters || [])
			.map((entry) => [entry.folder, entry.config]));
		if (this.config && this.characterFolder) projectCharacters.set(this.characterFolder, this.config);
		const result = { applied: 0, preserved: 0, skippedFolders: 0, skippedLayerIds: 0 };
		entries.forEach((entry) => {
			const config = projectCharacters.get(entry.folder);
			if (!config) { result.skippedFolders += 1; return; }
			const key = this.getImageFilenameTargetLayersStorageKey(entry.folder);
			if (mode === "add" && localStorage.getItem(key) !== null) { result.preserved += 1; return; }
			const known = new Set(config.layers.map((layer) => layer.id));
			const layerIds = entry.layerIds.filter((id) => {
				if (known.has(id)) return true;
				result.skippedLayerIds += 1;
				return false;
			});
			localStorage.setItem(key, JSON.stringify({ version: 1, layerIds }));
			result.applied += 1;
			onSaved(entry.folder);
		});
		this.restoreImageFilenameTargetLayers();
		this.renderImageFilenameTargetLayers?.();
		return result;
	},

	async applyProjectImageFilenameRules(payload, mode) {
		let historyMerge = null;
		const saved = await this.updateImageFilenameRuleCommonState((state) => {
			if (mode === "replace") {
				state.applied = this.normalizeImageFilenameRuleSettings(payload.imageFilenameRules);
				state.history = payload.imageFilenameRules.history.map((entry) => ({ ...entry }));
				return state;
			}
			const merged = this.mergeImageFilenameRuleHistory(state.history, payload.imageFilenameRules.history);
			state.history = merged.history;
			historyMerge = merged.result;
			return state;
		});
		if (!saved) throw new Error("画像ファイル名規則をブラウザへ保存できませんでした。");
		return historyMerge;
	},

	async confirmProjectSettingsImport(mode) {
		const envelope = this.pendingProjectSettingsImport;
		this.pendingProjectSettingsImport = null;
		if (this.projectSettingsImportDialog.open) this.projectSettingsImportDialog.close();
		if (!envelope) return;
		const controller = window.characterLoader;
		if (this.settingsTransferBusy || controller?.busy) return;
		this.settingsTransferBusy = true;
		controller?.setBusy(true);
		const folders = new Set(this.projectCharacterFolders || [this.characterFolder]);
		const characters = envelope.payload.characters.filter((character) => folders.has(character.folder));
		const completed = [];
		let stage = "命名規則と履歴";
		try {
			const historyMerge = await this.applyProjectImageFilenameRules(envelope.payload, mode);
			completed.push("命名規則と履歴");
			stage = "命名対象レイヤー";
			const targetResult = this.applyProjectImageFilenameTargetLayers(envelope.payload.imageFilenameTargetLayers, mode, folder => completed.push(`命名対象：${folder}`));
			if (mode === "replace") {
				for (const character of characters) {
					stage = `パーツプリセット：${character.folder}`;
					this.replaceImportedPartsPresets(character.partsPresets, character.folder);
					completed.push(stage);
				}
				stage = "出力プリセット";
				this.replaceImportedOutputPresets(envelope.payload.outputPresets);
				const draftNotice = this.hasImageFilenameRuleDraft() ? " 命名規則の未反映編集はそのまま残っています。" : "";
				const skipped = targetResult.skippedFolders + targetResult.skippedLayerIds;
				this.setStatus(`プロジェクト設定を置き換えました。パーツプリセット: ${characters.length}キャラクター、出力プリセット: ${envelope.payload.outputPresets.length}件、命名対象: ${targetResult.applied}キャラクター${skipped ? `（不一致${skipped}件を除外）` : ""}。${draftNotice}`);
				return;
			}
			let addedParts = 0;
			for (const character of characters) {
				stage = `パーツプリセット：${character.folder}`;
				addedParts += this.appendImportedPartsPresets(character.partsPresets, character.folder);
				completed.push(stage);
			}
			stage = "出力プリセット";
			const addedOutput = this.appendImportedOutputPresets(envelope.payload.outputPresets);
			const historyResult = this.formatImageFilenameRulesImportResult(historyMerge);
			const skipped = targetResult.skippedFolders + targetResult.skippedLayerIds;
			this.setStatus(`プロジェクト設定を追加しました。パーツプリセット: ${addedParts}件、出力プリセット: ${addedOutput}件、命名規則: ${historyResult}、命名対象: ${targetResult.applied}キャラクター${targetResult.preserved ? `（既存${targetResult.preserved}件を維持）` : ""}${skipped ? `（不一致${skipped}件を除外）` : ""}`);
		} catch (error) {
			console.error(error);
			this.setStatus(`プロジェクト設定の読み込みを完了できませんでした。停止した処理：${stage}。${completed.length ? `反映済み：${completed.join("、")}。` : "完了を確認できた処理はありません。"} 停止した処理にも変更が残っている可能性があります。現在の設定を確認してください。 ${window.CharacterProjectAccess.describeError(error)}`);
		} finally {
			this.settingsTransferBusy = false;
			if (controller) {
				controller.setBusy(false);
				if (controller.project) controller.showProject();
			}
		}
	},

	// 同じキーでも内容の形式検証は省略しません。名前の変更だけでは確認不要です。
	confirmSettingsProjectCompatibility(envelope) {
		const current = this.normalizeTransferProjectInfo(this.projectSettings || {});
		const incoming = this.normalizeTransferProjectInfo(envelope);
		if (current.projectCompatibilityKey && current.projectCompatibilityKey === incoming.projectCompatibilityKey) return true;
		const reason = current.projectCompatibilityKey && incoming.projectCompatibilityKey
			? "プロジェクトの互換性キーが異なります。"
			: "互換性キーが未設定のため、プロジェクトの互換性を確認できません。";
		const approved = window.confirm(`${reason}\n\n現在：${current.projectName || "名称未設定"}\nキー：${current.projectCompatibilityKey || "未設定"}\n\nファイル：${incoming.projectName || "名称未設定"}\nキー：${incoming.projectCompatibilityKey || "未設定"}\n\nこの設定ファイルの読み込みを続けますか？`);
		if (!approved) this.setStatus("設定ファイルの読み込みをキャンセルしました。");
		return approved;
	},

	async importSettings(file) {
		if (!this.config || this.settingsTransferBusy) return;
		const controller = window.characterLoader;
		if (controller?.busy) return;
		this.settingsTransferBusy = true;
		controller?.setBusy(true);
		try {
			const text = await file.text();
			const rawData = JSON.parse(text);
			// 旧版の単体設定は、既存ファイルを無駄にしないため読み込みだけ残しますわ
			if (rawData?.format === "character-viewer-settings" && rawData.version === 1) {
				if (!this.confirmSettingsProjectCompatibility({})) return;
				this.applySettings(rawData);
				this.setStatus(`旧形式の設定を読み込みました: ${file.name}`);
				return;
			}
			const envelope = this.parseSettingsTransferEnvelope(text);
			if (!this.confirmSettingsProjectCompatibility(envelope)) return;
			this.applySettingsTransferEnvelope(envelope, file.name);
		} catch (error) {
			console.error(error);
			this.setStatus(`設定を読み込めません: ${window.CharacterProjectAccess.describeError(error)}`);
		} finally {
			this.settingsTransferBusy = false;
			if (controller) { controller.setBusy(false); if (controller.project) controller.showProject(); }
		}
	},

	applySettingsTransferEnvelope(envelope, fileName) {
		const types = this.getSettingsTransferTypes();
		if (envelope.type === types.partsSelection) {
			this.applyImportedPartsSelection(envelope.payload.selectedParts);
			this.setStatus("パーツ選択を読み込みました。必要ならパーツプリセットへ追加してください。");
			return;
		}
		if (envelope.type === types.partsPreset) {
			const count = this.appendImportedPartsPresets([envelope.payload.preset]);
			this.setStatus(`パーツプリセットを ${count}件追加しました: ${fileName}`);
			return;
		}
		if (envelope.type === types.partsPresetPack) {
			const count = this.appendImportedPartsPresets(envelope.payload.presets);
			this.setStatus(`パーツプリセットパックを読み込み、${count}件追加しました。`);
			return;
		}
		if (envelope.type === types.outputSettings) {
			// 別画面で設定が変わっても、進行中の1回には混ぜず次回読込から使用します。
			const cropImportMode = this.normalizeOutputSettingsCropImportMode(
				this.outputSettingsCropImportMode);
			const result = this.applyImportedOutputSettings(envelope.payload, cropImportMode);
			const appliedMode = this.normalizeOutputSettingsCropImportMode(
				result.cropImportMode || cropImportMode);
			const modeLabel = appliedMode === "image-ratio" ? "画像比率基準" : "ピクセル基準";
			const notices = [];
			if (result.sourceSizeDiffers) notices.push("書き出し元とは画像サイズが異なります");
			if (appliedMode === "pixel") {
				if (result.adjustedWidth && result.adjustedHeight) notices.push("トリミング範囲を画像全体へ補正しました");
				else if (result.adjustedWidth) notices.push("左右を画像全体へ補正しました");
				else if (result.adjustedHeight) notices.push("上下を画像全体へ補正しました");
			} else {
				if (result.minimumWidthAdjusted && result.minimumHeightAdjusted) {
					notices.push("トリミング範囲を最低1×1pxへ補正しました");
				} else if (result.minimumWidthAdjusted) {
					notices.push("トリミング範囲の幅を最低1pxへ補正しました");
				} else if (result.minimumHeightAdjusted) {
					notices.push("トリミング範囲の高さを最低1pxへ補正しました");
				}
				if (result.aspectRatioDiffers) {
					notices.push("縦横比が異なるため、トリミング範囲の形を確認してください");
				}
			}
			if (result.characterFolder !== this.characterFolder) notices.push(`書き出し元: ${result.characterFolder}`);
			this.setStatus(`現在の出力設定を読み込みました（${modeLabel}）: ${fileName}${notices.length ? `。${notices.join("。")}` : ""}`);
			return;
		}
		if (envelope.type === types.outputPreset) {
			const count = this.appendImportedOutputPresets([envelope.payload.preset]);
			this.setStatus(`出力プリセットを ${count}件追加しました: ${fileName}`);
			return;
		}
		if (envelope.type === types.outputPresetPack) {
			const count = this.appendImportedOutputPresets(envelope.payload.presets);
			this.setStatus(`出力プリセットパックを読み込み、${count}件追加しました。`);
			return;
		}
		if (envelope.type === types.projectSettingsBackup) {
			this.requestProjectSettingsImport(envelope, fileName);
			return;
		}
		throw new Error("設定JSONの種類を判別できません。");
	},

	// 旧形式は読み込み機能を新形式へ切り替えるまで、既存利用者のため残しておきますわ
	applySettings(data) {
		if (!data || data.format !== "character-viewer-settings" || data.version !== 1) {
			throw new Error("sabunPepper Viewer の設定JSONではありません。");
		}
		if (data.selectedParts && typeof data.selectedParts === "object") this.applyPartsPresetSelection(data.selectedParts);
		const exported = data.export;
		if (exported && typeof exported === "object") {
			this.setExportSettings({ ...this.getDefaultExportSettings(), ...exported, mode: exported.mode === "pixels" ? "contain" : exported.mode });
		}
		const crop = this.normalizeCropMargins(data.crop);
		if (!crop) return;
		const width = this.originalSize.width - crop.left - crop.right;
		const height = this.originalSize.height - crop.top - crop.bottom;
		if (width > 0 && height > 0) this.setCropRect({ x: crop.left, y: crop.top, width, height });
	}
});
