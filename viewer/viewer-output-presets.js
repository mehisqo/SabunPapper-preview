"use strict";

/*
 * sabunPepper Viewer
 * 出力プリセットはプロジェクト共通ですが、内容はキャラクターごとに保持します。
 */
Object.assign(window.CharacterViewer.prototype, {
	initializeOutputPresets() {
		const byId = (id) => document.getElementById(id);
		this.outputPresetSelect = byId("output-preset-select");
		this.manageOutputPresetsButton = byId("manage-output-presets-btn");
		this.outputPresetManagerDialog = byId("output-preset-manager-dialog");
		this.outputPresetApplyDialog = byId("output-preset-apply-dialog");
		this.outputPresetList = byId("output-preset-list");
		this.outputPresetNameInput = byId("output-preset-name-input");
		this.renameOutputPresetButton = byId("rename-output-preset-btn");
		this.moveOutputPresetUpButton = byId("move-output-preset-up-btn");
		this.moveOutputPresetDownButton = byId("move-output-preset-down-btn");
		this.deleteOutputPresetButton = byId("delete-output-preset-btn");
		this.duplicateOutputPresetButton = byId("duplicate-output-preset-btn");
		this.outputPresetDirtyMark = byId("output-preset-dirty-mark");
		this.saveOutputPresetButton = byId("save-output-preset-btn");
		this.saveAsOutputPresetButton = byId("save-as-output-preset-btn");
		this.revertOutputPresetButton = byId("revert-output-preset-btn");
		this.outputPresetLibrary = [];
		this.activeOutputPresetId = "initial";
		this.managedOutputPresetId = "initial";
		this.hasWorkingOutputPreset = false;
		this.outputCharacterSettings = Object.create(null);
		this.outputPresetDirtyFolders = new Set();
		this.outputPresetTrackingReady = false;
		this.outputPresetSequence = 1;
		this.pendingOutputPresetId = null;
		this.outputPresetStateInitialized = false;
		this.outputPresetDraftSessionId = this.getOutputPresetDraftSessionId();
		// 管理画面を開いた時点の使用中プリセットを管理対象にします。
		this.manageOutputPresetsButton.addEventListener("click", () => {
			this.managedOutputPresetId = this.activeOutputPresetId;
			this.renderOutputPresetControls();
			this.outputPresetManagerDialog.showModal();
		});
		byId("close-output-preset-manager").addEventListener("click", () => this.outputPresetManagerDialog.close());
		byId("finish-output-preset-manager").addEventListener("click", () => this.outputPresetManagerDialog.close());
		this.outputPresetSelect.addEventListener("change", () => this.requestOutputPresetApply(this.outputPresetSelect.value));
		// 管理対象の選択では、編集画面の出力プリセットを切り替えません。
		this.outputPresetList.addEventListener("change", (event) => {
			const radio = event.target.closest('input[name="managed-output-preset"]');
			if (radio) this.selectManagedOutputPreset(radio.value);
		});
		byId("cancel-output-preset-apply").addEventListener("click", () => this.cancelOutputPresetApply());
		byId("confirm-output-preset-apply").addEventListener("click", () => this.confirmOutputPresetApply());
		this.outputPresetApplyDialog.addEventListener("cancel", () => this.cancelOutputPresetApply());
		this.renameOutputPresetButton.addEventListener("click", () => this.commitOutputPresetRename());
		this.outputPresetNameInput.addEventListener("keydown", (event) => {
			// IMEの変換確定は、名前の反映操作として扱いません。
			if (event.isComposing || event.keyCode === 229) return;
			if (event.key === "Enter") {
				event.preventDefault();
				this.commitOutputPresetRename();
			}
		});
		this.moveOutputPresetUpButton.addEventListener("click", () => this.moveManagedOutputPreset(-1));
		this.moveOutputPresetDownButton.addEventListener("click", () => this.moveManagedOutputPreset(1));
		this.deleteOutputPresetButton.addEventListener("click", () => this.deleteManagedOutputPreset());
		this.duplicateOutputPresetButton.addEventListener("click", () => this.duplicateManagedOutputPreset());
		this.saveOutputPresetButton.addEventListener("click", () => this.saveCurrentOutputPreset());
		this.saveAsOutputPresetButton.addEventListener("click", () => this.saveCurrentOutputPresetAs());
		this.revertOutputPresetButton.addEventListener("click", () => this.revertCurrentOutputPreset());
		byId("manager-save-output-preset-btn").addEventListener("click", () => this.saveManagedOutputPresetDraft());
		byId("manager-save-as-output-preset-btn").addEventListener("click", () => this.saveManagedOutputPresetDraftAs());
		byId("manager-revert-output-preset-btn").addEventListener("click", () => this.revertManagedOutputPresetDraft());
	},

	getOutputPresetStorageKey() {
		return `character-viewer:output-presets:v1:${this.projectStorageScope}`;
	},
	getOutputPresetDraftSessionId() {
		const key = `character-viewer:output-preset-draft-session:${this.projectStorageScope}`;
		try {
			let id = sessionStorage.getItem(key);
			if (!id) {
				id = crypto.randomUUID?.() || `draft-${Date.now()}`;
				sessionStorage.setItem(key, id);
			}
			return id;
		} catch {
			// セッション保存が使えない場合は、この画面のインスタンスIDを使います。
			return this.viewerInstanceId;
		}
	},
	getOutputPresetDraftStorageKey() {
		return `character-viewer:output-preset-draft:v2:${this.projectStorageScope}:${this.outputPresetDraftSessionId}`;
	},
	loadOutputPresetDraftState() {
		try {
			return JSON.parse(localStorage.getItem(this.getOutputPresetDraftStorageKey()) || "null") || {};
		} catch {
			return {};
		}
	},
	// 同じタブでは専用の下書きを復元し、全画面を閉じた後だけ最後の下書きも引き継げますわ
	// 他ウィンドウが稼働中なら、その下書きを勝手に開かないようにしますの
	getRestorableOutputPresetDraftState() {
		const own = this.loadOutputPresetDraftState();
		// 「下書きなし」も保存・破棄済みという有効な復元情報です。
		if (own.version === 2 && Number.isFinite(own.updatedAt)) return own;
		if (this.getOtherActiveViewerProjectSessions?.().length) return {};
		const prefix = `character-viewer:output-preset-draft:v2:${this.projectStorageScope}:`;
		let newest = null;
		try {
			for (let index = 0; index < localStorage.length; index += 1) {
				const key = localStorage.key(index);
				if (!key?.startsWith(prefix)) continue;
				const draft = JSON.parse(localStorage.getItem(key));
				if (draft?.version === 2 && Number.isFinite(draft.updatedAt) && (!newest || draft.updatedAt > newest.updatedAt)) newest = draft;
			}
		} catch (error) { console.info("変更中の出力プリセットを復元できませんでした。", error); }
		return newest || {};
	},
	saveOutputPresetDraftState() {
		try {
			localStorage.setItem(this.getOutputPresetDraftStorageKey(), JSON.stringify({
				version: 2,
				updatedAt: Date.now(),
				activePresetId: this.activeOutputPresetId,
				dirtyFolders: [...this.outputPresetDirtyFolders],
				state: this.hasWorkingOutputPreset ? this.getCurrentOutputPresetState() : null
			}));
			return true;
		} catch (error) {
			console.warn(error);
			this.setStatus("変更中の出力プリセットをブラウザへ保存できませんでした。画面を閉じずに保存を再試行してください。");
			return false;
		}
	},

	getDefaultExportSettings() {
		return {
			mode: "original",
			width: this.originalSize.width,
			height: this.originalSize.height,
			singleSize: Math.max(this.originalSize.width, this.originalSize.height),
			percent: 100,
			noUpscale: true
		};
	},

	getCurrentExportSettings() {
		return {
			mode: this.getExportMode(),
			width: Number(this.widthInput.value),
			height: Number(this.heightInput.value),
			singleSize: Number(this.singleSizeInput.value),
			percent: Number(this.percentInput.value),
			noUpscale: this.noUpscaleInput.checked
		};
	},

	getCurrentCropMargins() {
		return {
			left: this.crop.x,
			top: this.crop.y,
			right: this.originalSize.width - this.crop.x - this.crop.width,
			bottom: this.originalSize.height - this.crop.y - this.crop.height
		};
	},

	// 余白は0以上の整数だけを採用し、不正な指定はトリミングなしとして扱います。
	normalizeCropMargins(crop) {
		if (!crop || typeof crop !== "object"
			|| ![crop.left, crop.right, crop.top, crop.bottom].every((value) => Number.isInteger(value) && value >= 0)) return null;
		return { left: crop.left, right: crop.right, top: crop.top, bottom: crop.bottom };
	},

	normalizeExportSettings(exported, fallback = this.getDefaultExportSettings()) {
		const value = exported && typeof exported === "object" ? exported : {};
		const modes = ["original", "width", "height", "long-edge", "short-edge", "contain", "exact", "percent"];
		const integer = (candidate, defaultValue) => Number.isInteger(candidate) && candidate > 0 ? candidate : defaultValue;
		return {
			mode: modes.includes(value.mode) ? value.mode : fallback.mode,
			width: integer(value.width, fallback.width),
			height: integer(value.height, fallback.height),
			singleSize: integer(value.singleSize, fallback.singleSize),
			percent: Number.isFinite(value.percent) && value.percent >= 1 && value.percent <= 1000 ? value.percent : fallback.percent,
			noUpscale: typeof value.noUpscale === "boolean" ? value.noUpscale : fallback.noUpscale
		};
	},

	normalizeOutputCharacterSetting(value) {
		if (!value || typeof value !== "object") return null;
		return { export: this.normalizeExportSettings(value.export), crop: this.normalizeCropMargins(value.crop) };
	},

	cloneOutputCharacterSettings(settings) {
		const clone = Object.create(null);
		if (!settings || typeof settings !== "object") return clone;
		Object.entries(settings).forEach(([folder, value]) => {
			const normalized = this.normalizeOutputCharacterSetting(value);
			if (normalized) clone[folder] = normalized;
		});
		return clone;
	},

	normalizeOutputPreset(preset, usedIds) {
		if (!preset || typeof preset !== "object"
			|| typeof preset.id !== "string" || !preset.id || usedIds.has(preset.id)
			|| typeof preset.name !== "string" || !preset.name.trim()
			|| !preset.characterSettings || typeof preset.characterSettings !== "object") return null;
		usedIds.add(preset.id);
		return {
			id: preset.id,
			name: preset.name.trim().slice(0, 60),
			characterSettings: this.cloneOutputCharacterSettings(preset.characterSettings)
		};
	},

	loadOutputPresetLibrary() {
		try {
			const data = JSON.parse(localStorage.getItem(this.getOutputPresetStorageKey()) || "null");
			if (!data || data.version !== 1 || !Array.isArray(data.presets)) return [];
			const ids = new Set();
			return data.presets.flatMap((preset) => {
				const normalized = this.normalizeOutputPreset(preset, ids);
				return normalized ? [normalized] : [];
			});
		} catch (error) {
			console.warn("出力プリセットを復元できませんでした。", error);
			return [];
		}
	},

	saveOutputPresetLibrary() {
		try {
			localStorage.setItem(this.getOutputPresetStorageKey(), JSON.stringify({ version: 1, presets: this.outputPresetLibrary }));
			return true;
		} catch (error) {
			console.warn("出力プリセットを保存できませんでした。", error);
			this.setStatus("出力プリセットをブラウザへ保存できませんでした。");
			return false;
		}
	},

	// 各操作は保存直前に最新ライブラリを読み直します。操作がfalseを返した場合は保存しません。
	mutateLatestOutputPresetLibrary(mutator) {
		const library = this.loadOutputPresetLibrary();
		const result = mutator(library);
		if (result === false) return false;
		this.outputPresetLibrary = library;
		return this.saveOutputPresetLibrary() ? result : false;
	},

	getInitialOutputPresetState() {
		return { characterSettings: Object.create(null) };
	},

	getCurrentOutputPresetState() {
		return { characterSettings: this.cloneOutputCharacterSettings(this.outputCharacterSettings) };
	},

	getOutputPresetCharacterSetting(state, folder = this.characterFolder) {
		return state?.characterSettings?.[folder]
			? this.normalizeOutputCharacterSetting(state.characterSettings[folder])
			: { export: this.getDefaultExportSettings(), crop: null };
	},

	isSameExportSettings(first, second) {
		const a = this.normalizeExportSettings(first);
		const b = this.normalizeExportSettings(second);
		return ["mode", "width", "height", "singleSize", "percent", "noUpscale"].every((key) => a[key] === b[key]);
	},

	// トリミングなしと全余白0は同じ状態です。省略された出力設定も初期値に揃えて比較します。
	isSameOutputCharacterSetting(first, second) {
		const a = this.normalizeOutputCharacterSetting(first) || { export: this.getDefaultExportSettings(), crop: null };
		const b = this.normalizeOutputCharacterSetting(second) || { export: this.getDefaultExportSettings(), crop: null };
		const cropA = a.crop || { left: 0, right: 0, top: 0, bottom: 0 };
		const cropB = b.crop || { left: 0, right: 0, top: 0, bottom: 0 };
		return this.isSameExportSettings(a.export, b.export)
			&& ["left", "right", "top", "bottom"].every((key) => cropA[key] === cropB[key]);
	},

	isSameOutputPresetState(first, second) {
		const folders = new Set([...Object.keys(first?.characterSettings || {}), ...Object.keys(second?.characterSettings || {})]);
		return [...folders].every((folder) =>
			this.isSameOutputCharacterSetting(first?.characterSettings?.[folder], second?.characterSettings?.[folder]));
	},

	initializeCharacterOutputPresetState() {
		this.outputPresetTrackingReady = false;
		this.outputPresetLibrary = this.loadOutputPresetLibrary();
		// 復元はプロジェクトを開いた最初の1回だけ。キャラクター切り替えでは作業中の全キャラクター分を維持します。
		if (!this.outputPresetStateInitialized) {
			const draft = this.getRestorableOutputPresetDraftState();
			this.activeOutputPresetId = draft.activePresetId === "initial" || this.getOutputPresetById(draft.activePresetId)
				? draft.activePresetId : "initial";
			this.outputCharacterSettings = this.cloneOutputCharacterSettings(
				draft.state?.characterSettings || this.getOutputPresetById(this.activeOutputPresetId)?.characterSettings);
			this.outputPresetDirtyFolders = new Set((draft.dirtyFolders || []).filter((folder) => typeof folder === "string"));
			this.hasWorkingOutputPreset = this.outputPresetDirtyFolders.size > 0;
			this.outputPresetStateInitialized = true;
		}
		this.applyCurrentOutputPresetCharacterState();
		this.outputPresetSequence = 1;
		this.outputPresetTrackingReady = true;
		this.renderOutputPresetControls();
	},

	applyCurrentOutputPresetCharacterState() {
		const setting = this.getOutputPresetCharacterSetting(this.getCurrentOutputPresetState());
		this.setExportSettings(setting.export);
		const crop = setting.crop;
		if (crop) {
			const width = this.originalSize.width - crop.left - crop.right;
			const height = this.originalSize.height - crop.top - crop.bottom;
			if (width > 0 && height > 0) {
				this.setCropRect({ x: crop.left, y: crop.top, width, height });
			} else {
				this.resetCrop();
			}
		} else {
			this.resetCrop();
		}
	},
	getOutputPresetById(id) {
		return this.outputPresetLibrary.find((preset) => preset.id === id) || null;
	},
	getOutputPresetEntries() {
		return [
			{ id: "initial", name: "原寸", kind: "initial" },
			...this.outputPresetLibrary.map((preset) => ({ ...preset, kind: "saved" }))
		];
	},

	renderOutputPresetControls() {
		const entries = this.getOutputPresetEntries();
		if (!entries.some((entry) => entry.id === this.activeOutputPresetId)) this.activeOutputPresetId = "initial";
		if (!entries.some((entry) => entry.id === this.managedOutputPresetId)) this.managedOutputPresetId = this.activeOutputPresetId;

		// サイドバーは使用中プリセットと、その下書きの有無を表示します。
		this.outputPresetSelect.replaceChildren(...entries.map((entry) =>
			new Option(entry.name, entry.id, false, entry.id === this.activeOutputPresetId)));
		this.outputPresetSelect.value = this.activeOutputPresetId;
		this.outputPresetDirtyMark.hidden = !this.hasWorkingOutputPreset;
		this.saveOutputPresetButton.disabled = !this.hasWorkingOutputPreset || this.activeOutputPresetId === "initial";
		this.saveAsOutputPresetButton.disabled = !this.hasWorkingOutputPreset;
		this.revertOutputPresetButton.disabled = !this.hasWorkingOutputPreset;
		this.updateSettingsExportMenu?.();

		this.outputPresetList.replaceChildren(...entries.map((entry) => {
			const label = document.createElement("label");
			label.className = `preset-list-item${entry.kind === "initial" ? " is-initial" : ""}`;
			const radio = document.createElement("input");
			radio.type = "radio";
			radio.name = "managed-output-preset";
			radio.value = entry.id;
			radio.checked = entry.id === this.managedOutputPresetId;
			const text = document.createElement("span");
			text.textContent = `${entry.name}${this.hasWorkingOutputPreset && entry.id === this.activeOutputPresetId ? " *" : ""}`;
			label.append(radio, text);
			if (entry.id === this.activeOutputPresetId) {
				const active = document.createElement("small");
				active.className = "preset-active-mark";
				active.textContent = "使用中";
				label.append(active);
			}
			return label;
		}));

		const preset = this.getOutputPresetById(this.managedOutputPresetId);
		const saved = Boolean(preset);
		const index = this.outputPresetLibrary.findIndex((item) => item.id === this.managedOutputPresetId);
		const managesActive = this.managedOutputPresetId === this.activeOutputPresetId;
		// 名前ボタンの文字・アイコンはHTMLに置き、ここでは入力内容と有効状態だけを更新します。
		this.outputPresetNameInput.value = preset?.name || "";
		this.outputPresetNameInput.readOnly = false;
		this.outputPresetNameInput.disabled = !saved;
		this.renameOutputPresetButton.disabled = !saved;
		this.moveOutputPresetUpButton.disabled = !saved || index <= 0;
		this.moveOutputPresetDownButton.disabled = !saved || index < 0 || index >= this.outputPresetLibrary.length - 1;
		this.deleteOutputPresetButton.disabled = !saved;
		this.duplicateOutputPresetButton.disabled = !entries.some((entry) => entry.id === this.managedOutputPresetId);

		// 出力の下書きは使用中プリセット1件だけです。別の管理対象では操作できません。
		document.getElementById("manager-save-output-preset-btn").disabled = !managesActive || this.saveOutputPresetButton.disabled;
		document.getElementById("manager-save-as-output-preset-btn").disabled = !managesActive || this.saveAsOutputPresetButton.disabled;
		document.getElementById("manager-revert-output-preset-btn").disabled = !managesActive || this.revertOutputPresetButton.disabled;
	},
	selectManagedOutputPreset(id) {
		if (this.getOutputPresetEntries().some((entry) => entry.id === id)) {
			this.managedOutputPresetId = id;
			this.renderOutputPresetControls();
		}
	},
	// 下書きは使用中の1件だけなので、管理対象が異なる場合は操作を委譲しません。
	saveManagedOutputPresetDraft() {
		return this.managedOutputPresetId === this.activeOutputPresetId && this.saveCurrentOutputPreset();
	},

	saveManagedOutputPresetDraftAs() {
		return this.managedOutputPresetId === this.activeOutputPresetId && this.saveCurrentOutputPresetAs();
	},

	revertManagedOutputPresetDraft() {
		return this.managedOutputPresetId === this.activeOutputPresetId && this.revertCurrentOutputPreset();
	},
	requestOutputPresetApply(id) {
		if (!this.getOutputPresetEntries().some((entry) => entry.id === id) || id === this.activeOutputPresetId) return;
		const entry = id === "initial" ? { name: "原寸" } : this.getOutputPresetById(id);
		if (this.hasWorkingOutputPreset && entry) {
			// 確認中は適用せず、キャンセルなら元のプリセットと下書きを維持します。
			this.pendingOutputPresetId = id;
			document.getElementById("output-preset-apply-message").textContent = `変更中の出力設定があります。\n「${entry.name}」を適用すると、現在の変更は失われます。`;
			this.outputPresetApplyDialog.showModal();
			this.renderOutputPresetControls();
			return;
		}
		this.applyOutputPreset(id);
	},

	cancelOutputPresetApply() {
		this.pendingOutputPresetId = null;
		if (this.outputPresetApplyDialog.open) this.outputPresetApplyDialog.close();
		this.renderOutputPresetControls();
	},

	confirmOutputPresetApply() {
		const id = this.pendingOutputPresetId;
		this.pendingOutputPresetId = null;
		if (this.outputPresetApplyDialog.open) this.outputPresetApplyDialog.close();
		if (id) this.applyOutputPreset(id);
	},
	updateCurrentOutputPresetDraftState() {
		const current = { export: this.getCurrentExportSettings(), crop: this.getCurrentCropMargins() };
		const base = this.activeOutputPresetId === "initial" ? this.getInitialOutputPresetState() : this.getOutputPresetById(this.activeOutputPresetId);
		const baseSetting = this.getOutputPresetCharacterSetting(base);
		if (this.isSameOutputCharacterSetting(current, baseSetting)) {
			// 元の保存状態に戻ったキャラクターだけ、下書きありの判定を解除します。
			if (base?.characterSettings?.[this.characterFolder]) {
				this.outputCharacterSettings[this.characterFolder] = this.cloneOutputCharacterSettings({
					[this.characterFolder]: base.characterSettings[this.characterFolder]
				})[this.characterFolder];
			} else {
				delete this.outputCharacterSettings[this.characterFolder];
			}
			this.outputPresetDirtyFolders.delete(this.characterFolder);
		} else {
			this.outputCharacterSettings[this.characterFolder] = this.normalizeOutputCharacterSetting(current);
			this.outputPresetDirtyFolders.add(this.characterFolder);
		}
		this.hasWorkingOutputPreset = this.outputPresetDirtyFolders.size > 0;
	},

	handleOutputPresetChange() {
		if (!this.outputPresetTrackingReady || !this.characterFolder) return;
		this.updateCurrentOutputPresetDraftState();
		this.saveOutputPresetDraftState();
		this.renderOutputPresetControls();
	},

	normalizeOutputSettingsCropImportMode(mode) {
		return mode === "image-ratio" ? "image-ratio" : "pixel";
	},

	// 既存方式では余白pxを維持し、読み込み先に収まらない軸だけ画像全体へ戻します。
	preparePixelImportedCropMargins(crop, targetSize) {
		const prepared = crop ? { ...crop } : null;
		let adjustedWidth = false;
		let adjustedHeight = false;
		if (prepared && targetSize.width <= prepared.left + prepared.right) {
			prepared.left = 0;
			prepared.right = 0;
			adjustedWidth = true;
		}
		if (prepared && targetSize.height <= prepared.top + prepared.bottom) {
			prepared.top = 0;
			prepared.bottom = 0;
			adjustedHeight = true;
		}
		return {
			crop: prepared,
			adjustedWidth,
			adjustedHeight,
			minimumWidthAdjusted: false,
			minimumHeightAdjusted: false
		};
	},

	// 開始辺は切り捨て、終了辺は切り上げ、丸めによって選択範囲が狭まることを避けます。
	convertImportedCropAxis(startMargin, endMargin, sourceLength, targetLength) {
		const sourceEnd = sourceLength - endMargin;
		let start = Math.floor((startMargin / sourceLength) * targetLength);
		let end = Math.ceil((sourceEnd / sourceLength) * targetLength);
		start = Math.max(0, Math.min(targetLength - 1, start));
		end = Math.max(1, Math.min(targetLength, end));
		let minimumAdjusted = false;
		if (end <= start) {
			minimumAdjusted = true;
			end = Math.min(targetLength, start + 1);
			start = Math.max(0, end - 1);
		}
		return { start, end, minimumAdjusted };
	},

	prepareRatioImportedCropMargins(crop, sourceSize, targetSize) {
		if (!crop) {
			return {
				crop: null,
				adjustedWidth: false,
				adjustedHeight: false,
				minimumWidthAdjusted: false,
				minimumHeightAdjusted: false
			};
		}
		const horizontal = this.convertImportedCropAxis(
			crop.left, crop.right, sourceSize.width, targetSize.width);
		const vertical = this.convertImportedCropAxis(
			crop.top, crop.bottom, sourceSize.height, targetSize.height);
		return {
			crop: {
				left: horizontal.start,
				right: targetSize.width - horizontal.end,
				top: vertical.start,
				bottom: targetSize.height - vertical.end
			},
			adjustedWidth: false,
			adjustedHeight: false,
			minimumWidthAdjusted: horizontal.minimumAdjusted,
			minimumHeightAdjusted: vertical.minimumAdjusted
		};
	},

	prepareImportedCropMargins(crop, sourceSize, targetSize, mode = "pixel") {
		const normalizedMode = this.normalizeOutputSettingsCropImportMode(mode);
		const prepared = normalizedMode === "image-ratio"
			? this.prepareRatioImportedCropMargins(crop, sourceSize, targetSize)
			: this.preparePixelImportedCropMargins(crop, targetSize);
		return { ...prepared, cropImportMode: normalizedMode };
	},

	areImageAspectRatiosDifferent(sourceSize, targetSize) {
		const sourceRatio = sourceSize.width / sourceSize.height;
		const targetRatio = targetSize.width / targetSize.height;
		const tolerance = Number.EPSILON * Math.max(1, Math.abs(sourceRatio), Math.abs(targetRatio)) * 4;
		return Math.abs(sourceRatio - targetRatio) > tolerance;
	},

	prepareImportedOutputSettings(payload, cropImportMode = "pixel") {
		const normalized = this.normalizeOutputSettingsTransferPayload(payload);
		const targetSize = { width: this.originalSize.width, height: this.originalSize.height };
		const preparedCrop = this.prepareImportedCropMargins(
			normalized.crop, normalized.sourceImageSize, targetSize, cropImportMode);
		return {
			...normalized,
			...preparedCrop,
			sourceSizeDiffers: normalized.sourceImageSize.width !== this.originalSize.width
				|| normalized.sourceImageSize.height !== this.originalSize.height,
			aspectRatioDiffers: preparedCrop.cropImportMode === "image-ratio"
				&& this.areImageAspectRatiosDifferent(normalized.sourceImageSize, targetSize)
		};
	},

	applyImportedOutputSettings(payload, cropImportMode = "pixel") {
		const imported = this.prepareImportedOutputSettings(payload, cropImportMode);
		const previous = {
			export: this.getCurrentExportSettings(),
			cropRect: { ...this.crop },
			characterSettings: this.cloneOutputCharacterSettings(this.outputCharacterSettings),
			dirtyFolders: new Set(this.outputPresetDirtyFolders),
			hasWorking: this.hasWorkingOutputPreset,
			trackingReady: this.outputPresetTrackingReady
		};
		const applyView = (exported, crop) => {
			this.setExportSettings(exported);
			if (!crop) {
				this.resetCrop();
				return;
			}
			this.setCropRect({
				x: crop.left,
				y: crop.top,
				width: this.originalSize.width - crop.left - crop.right,
				height: this.originalSize.height - crop.top - crop.bottom
			});
		};
		const runWithoutHistory = (callback) => this.runWithoutViewerHistory
			? this.runWithoutViewerHistory(callback)
			: callback();

		try {
			this.outputPresetTrackingReady = false;
			runWithoutHistory(() => applyView(imported.export, imported.crop));
			this.outputPresetTrackingReady = previous.trackingReady;
			this.updateCurrentOutputPresetDraftState();
			this.renderOutputPresetControls();
			if (!this.saveOutputPresetDraftState()) throw new Error("変更中の出力設定をブラウザへ保存できませんでした。");
			this.recordViewerHistory?.();
			return imported;
		} catch (error) {
			this.outputPresetTrackingReady = false;
			this.outputCharacterSettings = previous.characterSettings;
			this.outputPresetDirtyFolders = previous.dirtyFolders;
			this.hasWorkingOutputPreset = previous.hasWorking;
			try {
				runWithoutHistory(() => {
					this.setExportSettings(previous.export);
					this.setCropRect(previous.cropRect);
				});
				this.renderOutputPresetControls();
			} catch (restoreError) {
				console.error("出力設定の読み込み前状態を画面へ戻せませんでした。", restoreError);
			} finally {
				this.outputPresetTrackingReady = previous.trackingReady;
			}
			throw error;
		}
	},

	setExportSettings(exported) {
		const settings = this.normalizeExportSettings(exported);
		[...this.exportModeInputs].find((input) => input.value === settings.mode).checked = true;
		this.widthInput.value = settings.width;
		this.heightInput.value = settings.height;
		this.singleSizeInput.value = settings.singleSize;
		this.percentInput.value = settings.percent;
		this.noUpscaleInput.checked = settings.noUpscale;
		this.updateExportSettings();
	},

	applyOutputPreset(id, shouldNotify = true) {
		const preset = this.getOutputPresetById(id);
		const state = id === "initial" ? this.getInitialOutputPresetState() : preset;
		if (!state) return false;
		this.outputPresetTrackingReady = false;
		this.outputCharacterSettings = this.cloneOutputCharacterSettings(state.characterSettings);
		this.activeOutputPresetId = id;
		this.hasWorkingOutputPreset = false;
		this.outputPresetDirtyFolders.clear();
		this.applyCurrentOutputPresetCharacterState();
		this.outputPresetTrackingReady = true;
		this.saveOutputPresetDraftState();
		this.renderOutputPresetControls();
		if (shouldNotify) this.setStatus(id === "initial" ? "初期出力状態へ戻しました。" : `出力プリセット「${preset.name}」を適用しました。`);
		return true;
	},
	createUniqueOutputPresetName(baseName, ignoredId = null, library = this.outputPresetLibrary) {
		const base = String(baseName || "").trim().slice(0, 60) || "新規出力プリセット";
		const names = new Set(library.filter((preset) => preset.id !== ignoredId).map((preset) => preset.name));
		if (!names.has(base)) return base;
		let suffix = 2;
		while (names.has(`${base}（${suffix}）`)) suffix += 1;
		return `${base}（${suffix}）`;
	},
	getNextOutputPresetName() {
		let name = "";
		while (!name || this.outputPresetLibrary.some((preset) => preset.name === name)) {
			name = `新規出力プリセット ${this.outputPresetSequence}`;
			this.outputPresetSequence += 1;
		}
		return name;
	},
	commitOutputPresetRename() {
		const id = this.managedOutputPresetId;
		const typed = this.outputPresetNameInput.value;
		const name = this.mutateLatestOutputPresetLibrary((library) => {
			const preset = library.find((item) => item.id === id);
			if (!preset) return false;
			preset.name = this.createUniqueOutputPresetName(typed, id, library);
			return preset.name;
		});
		if (!name) {
			this.setStatus("出力プリセットが見つからないため、名前を変更できませんでした。");
			return false;
		}
		this.renderOutputPresetControls();
		this.setStatus(`出力プリセット名を「${name}」へ変更しました。`);
		return true;
	},

	moveManagedOutputPreset(direction) {
		const id = this.managedOutputPresetId;
		const moved = this.mutateLatestOutputPresetLibrary((library) => {
			const index = library.findIndex((preset) => preset.id === id);
			const target = index + direction;
			if (index < 0 || target < 0 || target >= library.length) return false;
			[library[index], library[target]] = [library[target], library[index]];
			return true;
		});
		if (moved) this.renderOutputPresetControls();
		return Boolean(moved);
	},

	// 複製は最新の保存状態を使い、使用中のプリセットや下書きは切り替えません。
	duplicateManagedOutputPreset() {
		const id = this.managedOutputPresetId;
		const created = this.mutateLatestOutputPresetLibrary((library) => {
			const source = id === "initial" ? this.getInitialOutputPresetState() : library.find((preset) => preset.id === id);
			const name = id === "initial" ? "原寸" : source?.name;
			if (!source || !name) return false;
			const preset = {
				id: crypto.randomUUID?.() || `output-${Date.now()}`,
				name: this.createUniqueOutputPresetName(`${name}のコピー`, null, library),
				characterSettings: this.cloneOutputCharacterSettings(source.characterSettings)
			};
			library.push(preset);
			return preset;
		});
		if (!created) return false;
		this.managedOutputPresetId = created.id;
		this.renderOutputPresetControls();
		this.setStatus(`出力プリセット「${created.name}」を複製しました。`);
		return true;
	},

	deleteManagedOutputPreset() {
		const local = this.getOutputPresetById(this.managedOutputPresetId);
		if (!local || !confirm(`出力プリセット「${local.name}」を削除しますか？\n※すべてのキャラクターのアンドゥ・リドゥ履歴がリセットされます`)) return false;
		const id = local.id;
		const result = this.mutateLatestOutputPresetLibrary((library) => {
			const index = library.findIndex((preset) => preset.id === id);
			if (index < 0) return false;
			const [removed] = library.splice(index, 1);
			return { removed, nextId: library[index]?.id || library[index - 1]?.id || "initial" };
		});
		if (!result) {
			this.setStatus("出力プリセットが見つからないため、削除できませんでした。");
			return false;
		}
		this.managedOutputPresetId = result.nextId;
		if (this.activeOutputPresetId === id) {
			this.applyOutputPreset(result.nextId, false);
		} else {
			this.renderOutputPresetControls();
		}
		// 出力プリセットはプロジェクト共通のため、削除時は全キャラクターの履歴をリセットします。
		this.resetAllViewerHistories();
		this.setStatus(`出力プリセット「${result.removed.name}」を削除しました。履歴をリセットしました。`);
		return true;
	},

	saveCurrentOutputPreset() {
		if (this.activeOutputPresetId === "initial" || !this.hasWorkingOutputPreset) return false;
		const id = this.activeOutputPresetId;
		const state = this.getCurrentOutputPresetState();
		const folders = [...this.outputPresetDirtyFolders];
		const saved = this.mutateLatestOutputPresetLibrary((library) => {
			const preset = library.find((item) => item.id === id);
			if (!preset) return false;
			// 最新の保存内容に変更キャラクター分だけを反映し、他の画面が保存した別キャラクター分を維持します。
			folders.forEach((folder) => {
				const setting = state.characterSettings[folder];
				if (setting) {
					preset.characterSettings[folder] = this.cloneOutputCharacterSettings({ [folder]: setting })[folder];
				} else {
					delete preset.characterSettings[folder];
				}
			});
			return preset;
		});
		if (!saved) {
			this.setStatus("出力プリセットが見つからないため、上書き保存できませんでした。");
			return false;
		}
		this.outputCharacterSettings = this.cloneOutputCharacterSettings(saved.characterSettings);
		this.hasWorkingOutputPreset = false;
		this.outputPresetDirtyFolders.clear();
		this.saveOutputPresetDraftState();
		this.renderOutputPresetControls();
		this.setStatus(`「${saved.name}」をブラウザ内の出力プリセットへ上書きしました。`);
		return true;
	},

	// 別名保存は全キャラクター分の現在状態を保存し、新しい項目への切り替えを履歴に記録します。
	saveCurrentOutputPresetAs() {
		if (!this.hasWorkingOutputPreset) return false;
		const typed = prompt("新しい出力プリセット名を入力してください。", this.getNextOutputPresetName());
		if (typed === null) return false;
		const state = this.getCurrentOutputPresetState();
		const created = this.mutateLatestOutputPresetLibrary((library) => {
			const preset = {
				id: crypto.randomUUID?.() || `output-${Date.now()}`,
				name: this.createUniqueOutputPresetName(typed, null, library),
				characterSettings: this.cloneOutputCharacterSettings(state.characterSettings)
			};
			library.push(preset);
			return preset;
		});
		if (!created) return false;
		this.activeOutputPresetId = created.id;
		this.outputCharacterSettings = this.cloneOutputCharacterSettings(created.characterSettings);
		this.hasWorkingOutputPreset = false;
		this.outputPresetDirtyFolders.clear();
		this.saveOutputPresetDraftState();
		this.renderOutputPresetControls();
		this.recordViewerHistory();
		this.setStatus(`出力プリセット「${created.name}」を追加しました。`);
		return true;
	},

	revertCurrentOutputPreset() {
		if (!this.hasWorkingOutputPreset || !confirm("現在の変更を破棄して、保存済みの状態へ戻しますか？")) return false;
		this.applyOutputPreset(this.activeOutputPresetId, false);
		this.setStatus("変更を破棄しました。");
		return true;
	}
});
