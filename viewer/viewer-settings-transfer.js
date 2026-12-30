"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、外部へ持ち運ぶ設定JSONの生成と形式検証を担当します。
 * 書き出しと読み込みで同じ規則を使い、形式の食い違いを防ぎます。
 */

Object.assign(window.CharacterViewer.prototype, {
	getSettingsTransferTypes() {
		return Object.freeze({
			partsSelection: "parts-selection",
			partsPreset: "parts-preset",
			partsPresetPack: "parts-preset-pack",
			outputSettings: "output-settings",
			outputPreset: "output-preset",
			outputPresetPack: "output-preset-pack",
			projectSettingsBackup: "project-settings-backup"
		});
	},

	// この外枠だけを共通化し、どの設定JSONも安全に種類を判定できますわ
	createSettingsTransferEnvelope(type, payload) {
		const normalizedPayload = this.normalizeSettingsTransferPayload(type, payload);
		return {
			format: "character-viewer",
			version: 1,
			type,
			exportedAt: new Date().toISOString(),
			...this.normalizeTransferProjectInfo(this.projectSettings || {}),
			payload: normalizedPayload
		};
	},

	parseSettingsTransferEnvelope(text) {
		let data;
		try {
			data = JSON.parse(text);
		} catch {
			throw new Error("JSONの形式が正しくありません。");
		}
		if (!this.isSettingsTransferRecord(data)) throw new Error("設定JSONの形式が正しくありません。");
		if (data.format !== "character-viewer") throw new Error("sabunPepper Viewer 用の設定JSONではありません。");
		if (data.version !== 1) throw new Error(`未対応の設定JSONバージョンです: ${data.version}`);
		if (!Object.values(this.getSettingsTransferTypes()).includes(data.type)) throw new Error("設定JSONの種類を判別できません。");

		return {
			format: data.format,
			version: data.version,
			type: data.type,
			exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : null,
			...this.normalizeTransferProjectInfo(data),
			payload: this.normalizeSettingsTransferPayload(data.type, data.payload)
		};
	},

	// 旧JSONの項目欠落は未設定として扱います。IDやブラウザ保存スコープは外へ持ち出しません。
	normalizeTransferProjectInfo(data) {
		const result = {};
		for (const key of ["projectName", "projectCompatibilityKey"]) {
			if (data[key] !== undefined && typeof data[key] !== "string") throw new Error(`${key} は文字列で指定してください。`);
			result[key] = (data[key] || "").trim();
		}
		return result;
	},

	isSettingsTransferRecord(value) {
		return Boolean(value) && typeof value === "object" && !Array.isArray(value);
	},

	normalizeSettingsTransferPayload(type, payload) {
		const types = this.getSettingsTransferTypes();
		if (type === types.partsSelection) return this.normalizePartsSelectionTransferPayload(payload);
		if (type === types.partsPreset) return this.normalizePartsPresetTransferPayload(payload);
		if (type === types.partsPresetPack) return this.normalizePartsPresetPackTransferPayload(payload);
		if (type === types.outputSettings) return this.normalizeOutputSettingsTransferPayload(payload);
		if (type === types.outputPreset) return this.normalizeOutputPresetTransferPayload(payload);
		if (type === types.outputPresetPack) return this.normalizeOutputPresetPackTransferPayload(payload);
		if (type === types.projectSettingsBackup) return this.normalizeProjectSettingsBackupTransferPayload(payload);
		throw new Error("設定JSONの種類を判別できません。");
	},

	normalizeTransferCharacterFolder(folder) {
		if (typeof folder !== "string") throw new Error("キャラクターフォルダ名がありません。");
		const normalized = window.CharacterProjectAccess.resolvePath(folder.trim());
		if (!normalized) {
			throw new Error("キャラクターフォルダ名が正しくありません。");
		}
		return normalized;
	},

	normalizeTransferSelectedParts(selectedParts) {
		if (!this.isSettingsTransferRecord(selectedParts)) throw new Error("パーツ選択の形式が正しくありません。");
		const normalized = Object.create(null);
		Object.entries(selectedParts).forEach(([layerId, file]) => {
			if (typeof layerId !== "string" || !layerId.trim()) throw new Error("レイヤーIDが正しくありません。");
			if (file !== null && (typeof file !== "string" || !file.trim())) {
				throw new Error("パーツファイル名が正しくありません。");
			}
			normalized[layerId] = file === null ? null : file.trim();
		});
		return normalized;
	},

	normalizeTransferPresetName(name, kind) {
		if (typeof name !== "string" || !name.trim()) throw new Error(`${kind}名がありません。`);
		return name.trim().slice(0, 60);
	},

	normalizeTransferPartsPreset(preset) {
		if (!this.isSettingsTransferRecord(preset)) throw new Error("パーツプリセットの形式が正しくありません。");
		const targetLayerIds = preset.targetLayerIds ?? [];
		if (!Array.isArray(targetLayerIds) || targetLayerIds.some((id) => typeof id !== "string" || !id.trim())) {
			throw new Error("対象レイヤーの形式が正しくありません。");
		}
		return {
			name: this.normalizeTransferPresetName(preset.name, "パーツプリセット"),
			selectedParts: this.normalizeTransferSelectedParts(preset.selectedParts),
			targetLayerIds: [...new Set(targetLayerIds)]
		};
	},

	normalizePartsSelectionTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload)) throw new Error("パーツ選択設定の形式が正しくありません。");
		return {
			characterFolder: this.normalizeTransferCharacterFolder(payload.characterFolder),
			selectedParts: this.normalizeTransferSelectedParts(payload.selectedParts)
		};
	},

	normalizePartsPresetTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload)) throw new Error("パーツプリセットの形式が正しくありません。");
		return {
			characterFolder: this.normalizeTransferCharacterFolder(payload.characterFolder),
			preset: this.normalizeTransferPartsPreset(payload.preset)
		};
	},

	normalizePartsPresetPackTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload) || !Array.isArray(payload.presets)) {
			throw new Error("パーツプリセットパックの形式が正しくありません。");
		}
		return {
			characterFolder: this.normalizeTransferCharacterFolder(payload.characterFolder),
			presets: payload.presets.map((preset) => this.normalizeTransferPartsPreset(preset))
		};
	},

	normalizeTransferExportSettings(exported) {
		if (!this.isSettingsTransferRecord(exported)) throw new Error("出力設定の形式が正しくありません。");
		const allowedModes = ["original", "width", "height", "long-edge", "short-edge", "contain", "exact", "percent"];
		const positiveInteger = (value) => Number.isInteger(value) && value > 0;
		if (!allowedModes.includes(exported.mode)
			|| !positiveInteger(exported.width)
			|| !positiveInteger(exported.height)
			|| !positiveInteger(exported.singleSize)
			|| !Number.isFinite(exported.percent)
			|| exported.percent < 1
			|| exported.percent > 1000
			|| typeof exported.noUpscale !== "boolean") {
			throw new Error("出力設定の値が正しくありません。");
		}
		return {
			mode: exported.mode,
			width: exported.width,
			height: exported.height,
			singleSize: exported.singleSize,
			percent: exported.percent,
			noUpscale: exported.noUpscale
		};
	},

	normalizeTransferCropMargins(crop) {
		if (!this.isSettingsTransferRecord(crop)) throw new Error("トリミング範囲の形式が正しくありません。");
		const values = [crop.left, crop.right, crop.top, crop.bottom];
		if (!values.every((value) => Number.isInteger(value) && value >= 0)) {
			throw new Error("トリミング範囲の値が正しくありません。");
		}
		return { left: crop.left, right: crop.right, top: crop.top, bottom: crop.bottom };
	},

	normalizeTransferSourceImageSize(size) {
		if (!this.isSettingsTransferRecord(size)
			|| !Number.isInteger(size.width) || size.width < 1
			|| !Number.isInteger(size.height) || size.height < 1) {
			throw new Error("書き出し元画像サイズが正しくありません。");
		}
		return { width: size.width, height: size.height };
	},

	normalizeOutputSettingsTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload)) throw new Error("現在の出力設定の形式が正しくありません。");
		const sourceImageSize = this.normalizeTransferSourceImageSize(payload.sourceImageSize);
		let crop = payload.crop === null ? null : this.normalizeTransferCropMargins(payload.crop);
		if (crop && crop.left === 0 && crop.right === 0 && crop.top === 0 && crop.bottom === 0) crop = null;
		if (crop && (sourceImageSize.width <= crop.left + crop.right
			|| sourceImageSize.height <= crop.top + crop.bottom)) {
			throw new Error("トリミング範囲が書き出し元画像に収まりません。");
		}
		return {
			characterFolder: this.normalizeTransferCharacterFolder(payload.characterFolder),
			sourceImageSize,
			export: this.normalizeTransferExportSettings(payload.export),
			crop
		};
	},

	normalizeTransferOutputCharacterSettings(settings) {
		if (!this.isSettingsTransferRecord(settings)) throw new Error("キャラクター別出力設定の形式が正しくありません。");
		const normalized = Object.create(null);
		Object.entries(settings).forEach(([folder, setting]) => {
			if (!this.isSettingsTransferRecord(setting)) throw new Error("キャラクター別出力設定の形式が正しくありません。");
			const crop = setting.crop === null ? null : this.normalizeTransferCropMargins(setting.crop);
			normalized[this.normalizeTransferCharacterFolder(folder)] = {
				export: this.normalizeTransferExportSettings(setting.export),
				crop
			};
		});
		return normalized;
	},

	normalizeTransferOutputPreset(preset) {
		if (!this.isSettingsTransferRecord(preset)) throw new Error("出力プリセットの形式が正しくありません。");
		return {
			name: this.normalizeTransferPresetName(preset.name, "出力プリセット"),
			characterSettings: this.normalizeTransferOutputCharacterSettings(preset.characterSettings)
		};
	},

	normalizeOutputPresetTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload)) throw new Error("出力プリセットの形式が正しくありません。");
		return { preset: this.normalizeTransferOutputPreset(payload.preset) };
	},

	normalizeOutputPresetPackTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload) || !Array.isArray(payload.presets)) {
			throw new Error("出力プリセットパックの形式が正しくありません。");
		}
		return { presets: payload.presets.map((preset) => this.normalizeTransferOutputPreset(preset)) };
	},

	normalizeProjectSettingsBackupTransferPayload(payload) {
		if (!this.isSettingsTransferRecord(payload)
			|| !Array.isArray(payload.characters)
			|| !Array.isArray(payload.outputPresets)
			|| !Array.isArray(payload.imageFilenameTargetLayers)) {
			throw new Error("プロジェクト設定バックアップの形式が正しくありません。");
		}
		const folders = new Set();
		const characters = payload.characters.map((character) => {
			if (!this.isSettingsTransferRecord(character) || !Array.isArray(character.partsPresets)) {
				throw new Error("プロジェクト内キャラクター設定の形式が正しくありません。");
			}
			const folder = this.normalizeTransferCharacterFolder(character.folder);
			if (folders.has(folder)) throw new Error("プロジェクト設定に同名のキャラクターフォルダが重複しています。");
			folders.add(folder);
			return {
				folder,
				partsPresets: character.partsPresets.map((preset) => this.normalizeTransferPartsPreset(preset))
			};
		});
		const imageFilenameRules = this.normalizeImageFilenameRulesTransferValue(payload.imageFilenameRules);
		const targetFolders = new Set();
		const imageFilenameTargetLayers = payload.imageFilenameTargetLayers.map((entry) => {
			if (!this.isSettingsTransferRecord(entry) || !Array.isArray(entry.layerIds)) {
				throw new Error("画像ファイル名へ含める対象レイヤーの形式が正しくありません。");
			}
			const folder = this.normalizeTransferCharacterFolder(entry.folder);
			if (targetFolders.has(folder)) throw new Error("対象レイヤー設定に同じキャラクターフォルダが重複しています。");
			targetFolders.add(folder);
			const layerIds = [];
			const seenLayerIds = new Set();
			entry.layerIds.forEach((id) => {
				if (typeof id !== "string" || !id.trim() || seenLayerIds.has(id)) {
					throw new Error("対象レイヤー設定のレイヤーIDが正しくありません。");
				}
				seenLayerIds.add(id);
				layerIds.push(id);
			});
			return { folder, layerIds };
		});
		return {
			characters,
			outputPresets: payload.outputPresets.map((preset) => this.normalizeTransferOutputPreset(preset)),
			imageFilenameRules,
			imageFilenameTargetLayers
		};
	}
});
