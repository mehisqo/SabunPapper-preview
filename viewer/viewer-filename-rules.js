"use strict";

/*
 * sabunPepper Viewer
 * 画像保存時のファイル名規則、そのブラウザ保存形式、共通検証を担当します。
 * モーダルやPNG生成はこの基盤を利用し、命名処理を個別に実装しません。
 */

(() => {
	const TEMPLATE_LIMIT = 1000;
	const BUILDER_ITEM_LIMIT = 100;
	const CUSTOM_TEXT_LIMIT = 20;
	const HISTORY_LIMIT = 50;
	const NORMAL_HISTORY_LIMIT = 20;
	const PINNED_HISTORY_LIMIT = 30;
	const INVALID_FILENAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
	const HAS_INVALID_FILENAME_CHARACTER = /[<>:"/\\|?*\u0000-\u001f\u007f]/;
	const INVALID_LITERAL_CHARACTERS = /[:"/\\|?*\u0000-\u001f\u007f]/;
	const RESERVED_FILENAME = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?=\.|$)/i;

	const IMAGE_FILENAME_ITEMS = Object.freeze([
		{ type: "variable", key: "projectName", label: "プロジェクト名", template: "<projectName>", category: "基本情報" },
		{ type: "variable", key: "characterName", label: "キャラクター名", template: "<characterName>", category: "基本情報" },
		{ type: "variable", key: "folderName", label: "フォルダ名", template: "<folderName>", category: "基本情報" },
		{ type: "variable", key: "partsPreset", label: "パーツプリセット", template: "<partsPreset>", category: "プリセット" },
		{ type: "variable", key: "outputPreset", label: "出力プリセット", template: "<outputPreset>", category: "プリセット" },
		{ type: "variable", key: "parts", label: "パーツ名", template: "<parts>", category: "パーツ" },
		{ type: "variable", key: "combinationIndex", label: "全体組み合わせ番号", template: "<combinationIndex>", category: "パーツ" },
		{ type: "variable", key: "batchIndex", label: "候補番号", template: "<batchIndex>", category: "パーツ", batchOnly: true },
		{ type: "variable", key: "width", label: "出力幅", template: "<width>", category: "出力サイズ" },
		{ type: "variable", key: "height", label: "出力高さ", template: "<height>", category: "出力サイズ" },
		{ type: "composite", key: "size", label: "出力サイズ", template: "<width>x<height>", category: "出力サイズ" },
		{ type: "variable", key: "date", label: "日付", template: "<date>", category: "日時" },
		{ type: "variable", key: "time", label: "時刻", template: "<time>", category: "日時" },
		{ type: "variable", key: "year", label: "年", template: "<year>", category: "日時" },
		{ type: "variable", key: "month", label: "月", template: "<month>", category: "日時" },
		{ type: "variable", key: "day", label: "日", template: "<day>", category: "日時" },
		{ type: "variable", key: "hour", label: "時", template: "<hour>", category: "日時" },
		{ type: "variable", key: "minute", label: "分", template: "<minute>", category: "日時" },
		{ type: "variable", key: "second", label: "秒", template: "<second>", category: "日時" }
	]);
	const VARIABLE_ITEMS = new Map(IMAGE_FILENAME_ITEMS
		.filter((item) => item.type === "variable")
		.map((item) => [item.key, item]));
	const BUILDER_ITEMS = new Map(IMAGE_FILENAME_ITEMS.filter(item => !item.batchOnly).map((item) => [`${item.type}:${item.key}`, item]));

	function clone(value) {
		return typeof structuredClone === "function"
			? structuredClone(value)
			: JSON.parse(JSON.stringify(value));
	}

	function isRecord(value) {
		return Boolean(value) && typeof value === "object" && !Array.isArray(value);
	}

	function countUnicodeCharacters(value) {
		return Array.from(value).length;
	}

	function pad2(value) {
		return String(value).padStart(2, "0");
	}

	Object.assign(window.CharacterViewer.prototype, {
		getImageFilenameItems(options = {}) {
			return IMAGE_FILENAME_ITEMS.filter(item => options.batch ? item.key !== "partsPreset" : !item.batchOnly);
		},

		getImageFilenameRuleLimits() {
			return Object.freeze({
				template: TEMPLATE_LIMIT,
				builderItems: BUILDER_ITEM_LIMIT,
				customText: CUSTOM_TEXT_LIMIT,
				history: HISTORY_LIMIT,
				normalHistory: NORMAL_HISTORY_LIMIT,
				pinnedHistory: PINNED_HISTORY_LIMIT
			});
		},

		getDefaultImageFilenamePartsFormat() {
			return {
				nameOrder: "layer-part",
				formatType: "brackets",
				entrySeparator: "-",
				nameSeparator: "_",
				openingBracket: "(",
				closingBracket: ")",
				noneLabel: "なし",
				layerLabel: "name",
				includeLayerNumber: false,
				includePartNumber: false,
				identitySeparator: "_",
				omitNone: false
			};
		},

		getDefaultImageFilenameRuleSettings() {
			return {
				template: "<characterName>-<partsPreset>-<outputPreset>",
				trimOuterSpaces: false,
				partsFormat: this.getDefaultImageFilenamePartsFormat()
			};
		},

		getDefaultImageFilenameBuilderState() {
			return {
				editorMode: "direct",
				items: [
					{ type: "variable", key: "characterName" },
					{ type: "variable", key: "partsPreset" },
					{ type: "variable", key: "outputPreset" }
				],
				separatorType: "hyphen",
				customSeparator: ""
			};
		},

		initializeImageFilenameRules() {
			this.imageFilenameRuleStorageListener = (event) => this.handleImageFilenameRuleStorageChange(event);
			window.addEventListener("storage", this.imageFilenameRuleStorageListener);
			this.imageFilenameTargetLayerIds = new Set();
			this.imageSaveMethod = this.loadImageSaveMethod();
			this.resetImageFilenameRuleState(this.projectStorageScope);
		},

		getImageFilenameRuleStorageKey(scope = this.projectStorageScope) {
			return `character-viewer:image-filename-rules:v1:${scope}`;
		},

		getImageFilenameRuleDraftSessionId(scope = this.projectStorageScope) {
			const key = `character-viewer:image-filename-rules-draft-session:${scope}`;
			try {
				let id = sessionStorage.getItem(key);
				const duplicated = id && this.getOtherActiveViewerProjectSessions?.()
					.some((session) => session.draftSessionId === id);
				if (!id || duplicated) {
					id = this.viewerInstanceId
						|| globalThis.crypto?.randomUUID?.()
						|| `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`;
					sessionStorage.setItem(key, id);
				}
				return id;
			} catch {
				return this.viewerInstanceId;
			}
		},

		getImageFilenameRuleDraftStoragePrefix(scope = this.projectStorageScope) {
			return `character-viewer:image-filename-rules-draft:v1:${scope}:`;
		},

		getImageFilenameRuleDraftStorageKey(scope = this.projectStorageScope, sessionId = this.imageFilenameRuleDraftSessionId) {
			return `${this.getImageFilenameRuleDraftStoragePrefix(scope)}${sessionId}`;
		},

		getImageFilenameTargetLayersStorageKey(folder = this.characterFolder, scope = this.projectStorageScope) {
			return `character-viewer:image-filename-target-layers:v1:${scope}:${encodeURIComponent(folder || "")}`;
		},

		getImageSaveMethodStorageKey() {
			return "character-viewer:image-save-method:v1";
		},

		resetImageFilenameRuleState(scope = this.projectStorageScope) {
			this.imageFilenameRuleDraftSessionId = this.getImageFilenameRuleDraftSessionId(scope);
			this.imageFilenameRuleApplied = this.getDefaultImageFilenameRuleSettings();
			this.imageFilenameRuleDraft = null;
			this.imageFilenameRuleHistory = [];
			this.imageFilenameBuilderState = this.getDefaultImageFilenameBuilderState();
			this.pendingExternalImageFilenameRuleApplied = null;
			this.restoreImageFilenameRuleState();
			this.restoreImageFilenameTargetLayers();
		},

		normalizeImageFilenameTemplate(value, label = "命名規則") {
			if (typeof value !== "string") throw new Error(`${label}は文字列で指定してください。`);
			if (value.length > TEMPLATE_LIMIT) throw new Error(`${label}は${TEMPLATE_LIMIT}文字以内で指定してください。`);
			return value;
		},

		normalizeImageFilenameCustomText(value, label, options = {}) {
			if (typeof value !== "string") throw new Error(`${label}は文字列で指定してください。`);
			if (countUnicodeCharacters(value) > CUSTOM_TEXT_LIMIT) throw new Error(`${label}は${CUSTOM_TEXT_LIMIT}文字以内で指定してください。`);
			if (!options.allowEmpty && value.length === 0) throw new Error(`${label}を入力してください。`);
			if (!options.allowWhitespaceOnly && !value.trim()) throw new Error(`${label}には空白以外の文字を入力してください。`);
			if (HAS_INVALID_FILENAME_CHARACTER.test(value)) throw new Error(`${label}にファイル名として使用できない文字が含まれています。`);
			return value;
		},

		normalizeImageFilenamePartsFormat(value) {
			if (!isRecord(value)) throw new Error("<parts>の表記設定が正しくありません。");
			if (!["layer-part", "part-layer", "part-only"].includes(value.nameOrder)) throw new Error("<parts>の表記順が正しくありません。");
			if (!["brackets", "separator"].includes(value.formatType)) throw new Error("<parts>の表記形式が正しくありません。");
			const layerLabel = value.layerLabel ?? "name";
			if (!["name", "id", "name-id", "id-name"].includes(layerLabel)) throw new Error("レイヤー表記が正しくありません。");
			for (const key of ["includeLayerNumber", "includePartNumber", "omitNone"]) {
				if (value[key] !== undefined && typeof value[key] !== "boolean") throw new Error("番号・省略設定は真偽値で指定してください。");
			}
			const omitNone = value.omitNone ?? false;
			const openingBracket = this.normalizeImageFilenameCustomText(value.openingBracket, "開始カッコ", { allowEmpty: true, allowWhitespaceOnly: true });
			const closingBracket = this.normalizeImageFilenameCustomText(value.closingBracket, "終了カッコ", { allowEmpty: true, allowWhitespaceOnly: true });
			if ((openingBracket.length === 0) !== (closingBracket.length === 0)) throw new Error("カッコなしの場合は開始・終了を両方空にしてください。");
			return {
				nameOrder: value.nameOrder,
				formatType: value.formatType,
				entrySeparator: this.normalizeImageFilenameCustomText(value.entrySeparator, "レイヤー間の区切り", { allowEmpty: true, allowWhitespaceOnly: true }),
				nameSeparator: this.normalizeImageFilenameCustomText(value.nameSeparator, "名称間の区切り", { allowEmpty: true, allowWhitespaceOnly: true }),
				openingBracket,
				closingBracket,
				noneLabel: this.normalizeImageFilenameCustomText(value.noneLabel, "パーツ「なし」の表記", { allowEmpty: omitNone, allowWhitespaceOnly: omitNone }),
				layerLabel,
				includeLayerNumber: value.includeLayerNumber ?? false,
				includePartNumber: value.includePartNumber ?? false,
				identitySeparator: this.normalizeImageFilenameCustomText(value.identitySeparator ?? "_", "番号・ID間の区切り", { allowEmpty: true, allowWhitespaceOnly: true }),
				omitNone
			};
		},

		normalizeImageFilenameRuleSettings(value) {
			if (!isRecord(value)) throw new Error("画像ファイル名規則が正しくありません。");
			if (typeof value.trimOuterSpaces !== "boolean") throw new Error("半角スペース設定が正しくありません。");
			return {
				template: this.normalizeImageFilenameTemplate(value.template),
				trimOuterSpaces: value.trimOuterSpaces,
				partsFormat: this.normalizeImageFilenamePartsFormat(value.partsFormat)
			};
		},

		areImageFilenameRuleSettingsEqual(left, right) {
			try {
				return JSON.stringify(this.normalizeImageFilenameRuleSettings(left))
					=== JSON.stringify(this.normalizeImageFilenameRuleSettings(right));
			} catch {
				return false;
			}
		},

		hasImageFilenameRuleLocalEdit(reference = this.imageFilenameRuleApplied) {
			if (this.imageFilenameRuleDraft && !this.areImageFilenameRuleSettingsEqual(this.imageFilenameRuleDraft, reference)) return true;
			if (!this.imageFilenameRulesDialog?.open || !this.imageFilenameRuleEditingSettings) return false;
			// 入力途中でまだ正規化できない内容も、外部更新によって失ってはいけません。
			return JSON.stringify(this.imageFilenameRuleEditingSettings) !== JSON.stringify(reference);
		},

		hasImageFilenameRuleConflict() {
			return Boolean(this.pendingExternalImageFilenameRuleApplied);
		},

		parseImageFilenameTemplate(template, options = {}) {
			const source = this.normalizeImageFilenameTemplate(template);
			const segments = [];
			let literal = "";
			const flushLiteral = () => {
				if (!literal) return;
				if (INVALID_LITERAL_CHARACTERS.test(literal)) throw new Error("命名規則にファイル名として使用できない文字が含まれています。");
				segments.push({ type: "text", value: literal });
				literal = "";
			};
			for (let index = 0; index < source.length;) {
				const character = source[index];
				if (character === ">") throw new Error("山カッコの対応または変数名を確認してください。");
				if (character !== "<") {
					literal += character;
					index += 1;
					continue;
				}
				flushLiteral();
				const end = source.indexOf(">", index + 1);
				if (end < 0 || source.slice(index + 1, end).includes("<")) throw new Error("山カッコの対応または変数名を確認してください。");
				const key = source.slice(index + 1, end);
				if (!VARIABLE_ITEMS.has(key)) throw new Error(`未対応の変数があります：<${key}>`);
				if ((!options.batch && VARIABLE_ITEMS.get(key).batchOnly) || (options.batch && key === "partsPreset")) {
					throw new Error(`この保存方法では <${key}> を使用できません。`);
				}
				segments.push({ type: "variable", key });
				index = end + 1;
			}
			flushLiteral();
			return segments;
		},

		doesImageFilenameRuleUseParts(settings) {
			try {
				const normalized = this.normalizeImageFilenameRuleSettings(settings);
				return this.parseImageFilenameTemplate(normalized.template)
					.some((segment) => segment.type === "variable" && segment.key === "parts");
			} catch {
				return false;
			}
		},

		isImageFilenameTargetLayerSelectionEnabled() {
			return Boolean(this.config);
		},

		normalizeImageFilenameHistory(value) {
			if (!Array.isArray(value) || value.length > HISTORY_LIMIT) throw new Error("命名規則の履歴が正しくありません。");
			const seen = new Set();
			let pinnedCount = 0;
			let normalCount = 0;
			return value.map((entry) => {
				if (!isRecord(entry) || typeof entry.pinned !== "boolean") throw new Error("命名規則の履歴項目が正しくありません。");
				const template = this.normalizeImageFilenameTemplate(entry.template, "履歴の命名規則");
				this.parseImageFilenameTemplate(template);
				if (seen.has(template)) throw new Error("命名規則の履歴に重複があります。");
				seen.add(template);
				if (entry.pinned) pinnedCount += 1;
				else normalCount += 1;
				return { template, pinned: entry.pinned };
			}).map((entry, index, entries) => {
				if (pinnedCount > PINNED_HISTORY_LIMIT || normalCount > NORMAL_HISTORY_LIMIT) throw new Error("命名規則の履歴件数が上限を超えています。");
				if (index && entries[index - 1].pinned === false && entry.pinned === true) throw new Error("命名規則の履歴順序が正しくありません。");
				return entry;
			});
		},

		normalizeImageFilenameBuilderState(value) {
			if (!isRecord(value)) throw new Error("項目で作成の保存状態が正しくありません。");
			if (!["direct", "builder"].includes(value.editorMode)) throw new Error("命名規則の入力方式が正しくありません。");
			if (!Array.isArray(value.items) || value.items.length > BUILDER_ITEM_LIMIT) throw new Error("命名項目の件数が正しくありません。");
			const items = value.items.map((item) => {
				if (!isRecord(item)) throw new Error("命名項目が正しくありません。");
				if (item.type === "text") {
					if (typeof item.value !== "string" || item.value.length === 0) throw new Error("任意テキストの命名項目が正しくありません。");
					return { type: "text", value: item.value };
				}
				const definition = BUILDER_ITEMS.get(`${item.type}:${item.key}`);
				if (!definition) throw new Error("未対応の命名項目があります。");
				return { type: item.type, key: item.key };
			});
			const separatorTypes = ["hyphen", "underscore", "space", "none", "custom"];
			if (!separatorTypes.includes(value.separatorType)) throw new Error("命名項目の区切り設定が正しくありません。");
			const customSeparator = this.normalizeImageFilenameCustomText(value.customSeparator, "カスタム項目間区切り", {
				allowEmpty: value.separatorType !== "custom",
				allowWhitespaceOnly: true
			});
			const result = { editorMode: value.editorMode, items, separatorType: value.separatorType, customSeparator };
			this.buildImageFilenameTemplateFromItems(result);
			return result;
		},

		getImageFilenameBuilderSeparator(state) {
			const separators = { hyphen: "-", underscore: "_", space: " ", none: "", custom: state.customSeparator };
			return separators[state.separatorType];
		},

		buildImageFilenameTemplateFromItems(state = this.imageFilenameBuilderState) {
			const separator = this.getImageFilenameBuilderSeparator(state);
			const template = state.items.map((item) => {
				if (item.type === "text") return item.value;
				return BUILDER_ITEMS.get(`${item.type}:${item.key}`)?.template || "";
			}).join(separator);
			return this.normalizeImageFilenameTemplate(template, "項目から生成した命名規則");
		},

		normalizeImageFilenameRuleCommonState(value) {
			if (!isRecord(value) || value.version !== 1) throw new Error("画像ファイル名規則の保存形式が正しくありません。");
			return {
				version: 1,
				applied: this.normalizeImageFilenameRuleSettings(value.applied),
				history: this.normalizeImageFilenameHistory(value.history)
			};
		},

		normalizeImageFilenameRuleDraftState(value) {
			if (!isRecord(value) || value.version !== 1 || !Number.isFinite(value.updatedAt)) throw new Error("画像ファイル名規則の下書き形式が正しくありません。");
			return {
				version: 1,
				updatedAt: value.updatedAt,
				draft: value.draft === null ? null : this.normalizeImageFilenameRuleSettings(value.draft),
				builderState: this.normalizeImageFilenameBuilderState(value.builderState)
			};
		},

		loadImageFilenameRuleCommonState() {
			const fallback = { version: 1, applied: this.getDefaultImageFilenameRuleSettings(), history: [] };
			try {
				const text = localStorage.getItem(this.getImageFilenameRuleStorageKey());
				return text === null ? fallback : this.normalizeImageFilenameRuleCommonState(JSON.parse(text));
			} catch (error) {
				console.warn("画像ファイル名規則を復元できませんでした。", error);
				if (this.config) this.setStatus("画像ファイル名規則を復元できなかったため、初期設定を使用します。");
				return fallback;
			}
		},

		loadImageFilenameRuleDraftState(key = this.getImageFilenameRuleDraftStorageKey()) {
			try {
				const text = localStorage.getItem(key);
				return text === null ? null : this.normalizeImageFilenameRuleDraftState(JSON.parse(text));
			} catch (error) {
				console.warn("画像ファイル名規則の下書きを復元できませんでした。", error);
				if (this.config) this.setStatus("画像ファイル名規則の下書きを復元できませんでした。");
				return null;
			}
		},

		getRestorableImageFilenameRuleDraftState() {
			const own = this.loadImageFilenameRuleDraftState();
			if (own) return own;
			if (this.getOtherActiveViewerProjectSessions?.().length) return null;
			const prefix = this.getImageFilenameRuleDraftStoragePrefix();
			let newest = null;
			try {
				for (let index = 0; index < localStorage.length; index += 1) {
					const key = localStorage.key(index);
					if (!key?.startsWith(prefix)) continue;
					const state = this.loadImageFilenameRuleDraftState(key);
					if (state && (!newest || state.updatedAt > newest.updatedAt)) newest = state;
				}
			} catch (error) {
				console.info("以前の画像ファイル名規則の下書きを確認できませんでした。", error);
			}
			return newest;
		},

		restoreImageFilenameRuleState() {
			const common = this.loadImageFilenameRuleCommonState();
			const working = this.getRestorableImageFilenameRuleDraftState();
			this.imageFilenameRuleApplied = clone(common.applied);
			this.imageFilenameRuleHistory = clone(common.history);
			this.imageFilenameRuleDraft = working?.draft ? clone(working.draft) : null;
			this.imageFilenameBuilderState = working?.builderState
				? clone(working.builderState)
				: this.getDefaultImageFilenameBuilderState();
		},

		saveImageFilenameRuleCommonState() {
			try {
				const value = this.normalizeImageFilenameRuleCommonState({
					version: 1,
					applied: this.imageFilenameRuleApplied,
					history: this.imageFilenameRuleHistory
				});
				localStorage.setItem(this.getImageFilenameRuleStorageKey(), JSON.stringify(value));
				return true;
			} catch (error) {
				console.warn("画像ファイル名規則を保存できませんでした。", error);
				this.setStatus("画像ファイル名規則をブラウザへ保存できませんでした。画面を閉じると失われる可能性があります。");
				return false;
			}
		},

		async updateImageFilenameRuleCommonState(mutator) {
			const update = () => {
				try {
					const latest = this.loadImageFilenameRuleCommonState();
					const changed = mutator(clone(latest));
					if (changed === false) return false;
					const next = this.normalizeImageFilenameRuleCommonState(changed || latest);
					localStorage.setItem(this.getImageFilenameRuleStorageKey(), JSON.stringify(next));
					this.imageFilenameRuleApplied = clone(next.applied);
					this.imageFilenameRuleHistory = clone(next.history);
					return true;
				} catch (error) {
					console.warn("画像ファイル名規則を更新できませんでした。", error);
					this.setStatus("画像ファイル名規則をブラウザへ保存できませんでした。");
					return false;
				}
			};
			const lockName = `character-viewer:image-filename-rules:${this.projectStorageScope}`;
			return navigator.locks?.request
				? navigator.locks.request(lockName, { mode: "exclusive" }, update)
				: update();
		},

		async recordImageFilenameRuleHistory(template) {
			const normalizedTemplate = this.normalizeImageFilenameTemplate(template, "履歴の命名規則");
			this.parseImageFilenameTemplate(normalizedTemplate);
			let outcome = "added";
			const saved = await this.updateImageFilenameRuleCommonState((state) => {
				const existing = state.history.find((entry) => entry.template === normalizedTemplate);
				if (existing?.pinned) {
					outcome = "pinned";
					return state;
				}
				if (existing) {
					outcome = "moved";
					state.history = state.history.filter((entry) => entry !== existing);
				}
				const firstNormal = state.history.findIndex((entry) => !entry.pinned);
				state.history.splice(firstNormal < 0 ? state.history.length : firstNormal, 0, { template: normalizedTemplate, pinned: false });
				const normal = state.history.filter((entry) => !entry.pinned);
				if (normal.length > this.getImageFilenameRuleLimits().normalHistory) {
					state.history.splice(state.history.lastIndexOf(normal.at(-1)), 1);
				}
				return state;
			});
			return { ok: saved, outcome };
		},

		saveImageFilenameRuleDraftState() {
			try {
				const value = this.normalizeImageFilenameRuleDraftState({
					version: 1,
					updatedAt: Date.now(),
					draft: this.imageFilenameRuleDraft,
					builderState: this.imageFilenameBuilderState
				});
				localStorage.setItem(this.getImageFilenameRuleDraftStorageKey(), JSON.stringify(value));
				return true;
			} catch (error) {
				console.warn("画像ファイル名規則の下書きを保存できませんでした。", error);
				this.setStatus("画像ファイル名規則の下書きをブラウザへ保存できませんでした。画面を閉じると失われる可能性があります。");
				return false;
			}
		},

		hasImageFilenameRuleDraft() {
			if (!this.imageFilenameRuleDraft) return false;
			return JSON.stringify(this.imageFilenameRuleDraft) !== JSON.stringify(this.imageFilenameRuleApplied);
		},

		restoreImageFilenameTargetLayers(folder = this.characterFolder) {
			this.imageFilenameTargetLayerIds = new Set();
			if (!folder) return this.imageFilenameTargetLayerIds;
			try {
				const text = localStorage.getItem(this.getImageFilenameTargetLayersStorageKey(folder));
				if (text === null) return this.imageFilenameTargetLayerIds;
				const value = JSON.parse(text);
				if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.layerIds)) throw new Error("対象レイヤーの保存形式が正しくありません。");
				const known = new Set((this.config?.layers || []).map((layer) => layer.id));
				value.layerIds.forEach((id) => {
					if (typeof id !== "string" || !id || this.imageFilenameTargetLayerIds.has(id)) throw new Error("対象レイヤーIDが正しくありません。");
					if (known.has(id)) this.imageFilenameTargetLayerIds.add(id);
				});
			} catch (error) {
				console.warn("画像ファイル名へ含めるレイヤーを復元できませんでした。", error);
				if (this.config) this.setStatus("画像ファイル名へ含めるレイヤーを復元できませんでした。");
			}
			return this.imageFilenameTargetLayerIds;
		},

		saveImageFilenameTargetLayers(folder = this.characterFolder) {
			if (!folder) return true;
			try {
				const known = new Set((this.config?.layers || []).map((layer) => layer.id));
				const layerIds = [...this.imageFilenameTargetLayerIds].filter((id) => known.has(id));
				localStorage.setItem(this.getImageFilenameTargetLayersStorageKey(folder), JSON.stringify({ version: 1, layerIds }));
				return true;
			} catch (error) {
				console.warn("画像ファイル名へ含めるレイヤーを保存できませんでした。", error);
				this.setStatus("画像ファイル名へ含めるレイヤーをブラウザへ保存できませんでした。");
				return false;
			}
		},

		loadImageSaveMethod() {
			try {
				const value = localStorage.getItem(this.getImageSaveMethodStorageKey());
				return ["download", "save-as"].includes(value) ? value : "download";
			} catch {
				return "download";
			}
		},

		saveImageSaveMethod(value) {
			if (!["download", "save-as"].includes(value)) return false;
			this.imageSaveMethod = value;
			try {
				localStorage.setItem(this.getImageSaveMethodStorageKey(), value);
				return true;
			} catch (error) {
				console.warn("画像の保存方法を記憶できませんでした。", error);
				this.setStatus("画像の保存方法をブラウザへ記憶できませんでした。");
				return false;
			}
		},

		handleImageFilenameRuleStorageChange(event) {
			if (event.storageArea !== localStorage) return;
			if (event.key === this.getImageFilenameRuleStorageKey()) {
				let common;
				try {
					const value = event.newValue === null
						? { version: 1, applied: this.getDefaultImageFilenameRuleSettings(), history: [] }
						: JSON.parse(event.newValue);
					common = this.normalizeImageFilenameRuleCommonState(value);
				} catch (error) {
					console.warn("別画面の画像ファイル名規則を読み込めませんでした。", error);
					if (this.config) this.setStatus("別画面で変更された画像ファイル名規則が不正なため、現在の設定を維持します。");
					return;
				}
				const previousApplied = clone(this.imageFilenameRuleApplied);
				const appliedChanged = !this.areImageFilenameRuleSettingsEqual(previousApplied, common.applied);
				const hasLocalEdit = this.hasImageFilenameRuleLocalEdit(previousApplied);
				this.imageFilenameRuleHistory = clone(common.history);
				if (!appliedChanged) {
					this.renderImageFilenameHistory?.();
					return;
				}

				// 反映済み設定は常にプロジェクトの最新値へ合わせ、メインのPNG保存も最新値を使います。
				// この画面の下書き・入力欄は別に保持し、利用者が競合を解決するまで触れません。
				this.imageFilenameRuleApplied = clone(common.applied);
				const localValue = this.imageFilenameRulesDialog?.open && this.imageFilenameRuleEditingSettings
					? this.imageFilenameRuleEditingSettings
					: this.imageFilenameRuleDraft;
				if (hasLocalEdit && !this.areImageFilenameRuleSettingsEqual(localValue, common.applied)) {
					this.pendingExternalImageFilenameRuleApplied = clone(common.applied);
					if (this.config) this.setStatus("別画面で命名規則が変更されました。命名規則画面で使用する設定を選んでください。");
					this.renderImageFilenameHistory?.();
					this.renderImageFilenameRuleConflict?.();
					this.renderImageFilenameDraftButtons?.();
					this.updateImageFilenameRuleAvailability?.();
				} else {
					this.imageFilenameRuleApplied = clone(common.applied);
					this.imageFilenameRuleDraft = null;
					this.pendingExternalImageFilenameRuleApplied = null;
					this.saveImageFilenameRuleDraftState();
					this.renderImageFilenameRules?.();
					if (this.config) this.setStatus(hasLocalEdit
						? "別画面の命名規則がこの画面の編集内容と一致したため、同期しました。"
						: "別画面で変更された命名規則を反映しました。");
				}
				this.renderImageFilenameTargetLayers?.();
				return;
			}
			if (event.key === this.getImageFilenameTargetLayersStorageKey()) {
				this.restoreImageFilenameTargetLayers();
				this.renderImageFilenameTargetLayers?.();
				this.handlePartsPresetSelectionChange();
				this.recordViewerHistory();
			}
		},

		sanitizeImageFilenameValue(value, label, warnings) {
			const source = String(value ?? "");
			const sanitized = source.replace(INVALID_FILENAME_CHARACTERS, "_");
			if (sanitized !== source) warnings.push(`${label}に使用できない文字があったため「_」へ置き換えました。`);
			return sanitized;
		},

		getActivePartsPresetName() {
			return this.activePartsPresetId === "initial"
				? "標準"
				: this.getPartsPresetById?.(this.activePartsPresetId)?.name || "標準";
		},

		getActiveOutputPresetName() {
			return this.activeOutputPresetId === "initial"
				? "原寸"
				: this.getOutputPresetById?.(this.activeOutputPresetId)?.name || "原寸";
		},

		buildImageFilenamePartsValue(partsFormat, warnings) {
			return this.buildImageFilenamePartsSegments(partsFormat, warnings).map((segment) => segment.text).join("");
		},

		// 保存名と対話プレビューは、同じ構成要素から組み立てます。
		buildImageFilenamePartsSegments(partsFormat, warnings, options = {}) {
			const layers = (options.config || this.config)?.layers || [];
			const targetIds = options.targetLayerIds ? new Set(options.targetLayerIds) : this.imageFilenameTargetLayerIds;
			const targets = layers.filter((layer) => targetIds.has(layer.id));
			if (!targets.length) {
				warnings.push("画像ファイル名へ含めるレイヤーが設定されていないため、<parts>をunconfiguredへ置き換えました。");
				return [{ text: "unconfigured", owner: null }];
			}
			const entries = [];
			for (const layer of targets) {
				const index = (options.selected || this.selected)?.[layer.id];
				const hasPart = Number.isInteger(index) && index >= 0 && index < layer.files.length;
				if (!hasPart && partsFormat.omitNone) continue;
				const separator = partsFormat.identitySeparator ?? "_";
				const partName = hasPart
					? this.sanitizeImageFilenameValue(options.partNames?.get(layer.id)?.[index] ?? this.getImageFilenamePartName(layer.files[index]), `パーツ「${layer.name}」`, warnings)
					: partsFormat.noneLabel;
				const part = [];
				if (hasPart && partsFormat.includePartNumber) part.push({ text: pad2(index + 1), owner: "part-number" }, { text: separator, owner: "identity-separator" });
				part.push({ text: partName, owner: hasPart ? "name-order" : "none-label" });
				if (partsFormat.nameOrder === "part-only") {
					entries.push(part);
					continue;
				}
				const label = partsFormat.layerLabel ?? "name";
				const layerName = options.layerNames?.get(layer.id) ?? layer.name;
				const names = label === "id" ? [layer.id]
					: label === "name-id" ? [layerName, layer.id]
					: label === "id-name" ? [layer.id, layerName] : [layerName];
				const layerSegments = [];
				names.forEach((name, index) => {
					if (index) layerSegments.push({ text: separator, owner: "identity-separator" });
					layerSegments.push({ text: this.sanitizeImageFilenameValue(name, `レイヤー「${layer.name}」`, warnings), owner: "layer-label" });
				});
				// 展開順は既存のJSON順。番号はエディターの上からの全レイヤー表示順です。
				if (partsFormat.includeLayerNumber) layerSegments.unshift({ text: pad2(layers.length - layers.indexOf(layer)), owner: "layer-number" }, { text: separator, owner: "identity-separator" });
				const first = partsFormat.nameOrder === "layer-part" ? layerSegments : part;
				const second = partsFormat.nameOrder === "layer-part" ? part : layerSegments;
				entries.push(partsFormat.formatType === "brackets"
					? [...first, { text: partsFormat.openingBracket, owner: "brackets" }, ...second, { text: partsFormat.closingBracket, owner: "brackets" }]
					: [...first, { text: partsFormat.nameSeparator, owner: "name-separator" }, ...second]);
			}
			return entries.flatMap((entry, index) => index ? [{ text: partsFormat.entrySeparator, owner: "entry-separator" }, ...entry] : entry).filter((segment) => segment.text);
		},

		getImageFilenamePartName(file) {
			const name = String(file || "").replace(/\\/g, "/").split("/").pop() || "";
			return name.replace(/\.(?:png|webp)$/i, "");
		},

		getImageFilenameDateValues(date = new Date()) {
			const year = String(date.getFullYear()).padStart(4, "0");
			const month = pad2(date.getMonth() + 1);
			const day = pad2(date.getDate());
			const hour = pad2(date.getHours());
			const minute = pad2(date.getMinutes());
			const second = pad2(date.getSeconds());
			return { year, month, day, hour, minute, second, date: `${year}${month}${day}`, time: `${hour}${minute}${second}` };
		},

		createImageFilenameVariableContext(options = {}) {
			const warnings = [];
			const presetEdits = {
				parts: Boolean(this.isPartsPresetDirty?.()),
				output: Boolean(this.outputPresetDirtyFolders?.has(this.characterFolder))
			};
			const editedSettings = [presetEdits.parts ? "パーツ設定" : "", presetEdits.output ? "出力設定" : ""].filter(Boolean);
			const presetEditMessage = editedSettings.length
				? `未保存の${editedSettings.join("・")}を使用しています。変更のあるプリセット名には ~edit を付けます。` : "";
			if (presetEditMessage) warnings.push(presetEditMessage);
			const size = options.size || this.getExportSize?.() || { width: 0, height: 0 };
			const dateValues = this.getImageFilenameDateValues(options.date || new Date());
			const folderName = String(this.characterFolder || "").replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
			const partsFormat = options.settings?.partsFormat || this.imageFilenameRuleApplied.partsFormat;
			const rawValues = {
				projectName: this.projectSettings?.projectName || "",
				characterName: this.config?.characterName || "",
				folderName,
				partsPreset: `${this.getActivePartsPresetName()}${presetEdits.parts ? "~edit" : ""}`,
				outputPreset: `${this.getActiveOutputPresetName()}${presetEdits.output ? "~edit" : ""}`,
				width: String(size.width),
				height: String(size.height),
				...dateValues
			};
			const values = Object.fromEntries(Object.entries(rawValues).map(([key, value]) => {
				const label = VARIABLE_ITEMS.get(key)?.label || key;
				return [key, this.sanitizeImageFilenameValue(value, label, warnings)];
			}));
			values.parts = this.buildImageFilenamePartsValue(partsFormat, warnings);
			if ((options.settings || this.imageFilenameRuleApplied)?.template.includes("<combinationIndex>")) {
				const number = this.getPngCombinationIndex();
				values.combinationIndex = number.value;
				if (number.excludedLayerIds.length) warnings.push(`パーツが空のレイヤーを組み合わせ番号から除外しました：${number.excludedLayerIds.join("、")}`);
			}
			return { values, warnings, presetEdits, presetEditMessage };
		},

		validateImageFilenameRule(settings = this.imageFilenameRuleApplied, options = {}) {
			const warnings = [];
			const errors = [];
			let normalized;
			let segments;
			try {
				normalized = this.normalizeImageFilenameRuleSettings(settings);
				segments = this.parseImageFilenameTemplate(normalized.template, options);
			} catch (error) {
				return { ok: false, template: settings?.template ?? "", filename: "", body: "", length: 0, usesCurrentTime: false, warnings, errors: [error.message] };
			}
			const usesCurrentTime = segments.some((segment) => segment.type === "variable"
				&& ["date", "time", "year", "month", "day", "hour", "minute", "second"].includes(segment.key));
			let context;
			try {
				context = options.context || this.createImageFilenameVariableContext({ ...options, settings: normalized });
			} catch (error) {
				return { ok: false, template: normalized.template, filename: "", body: "", length: 0, usesCurrentTime, warnings, errors: [error.message] };
			}
			warnings.push(...(context.warnings || []));
			let body = segments.map((segment) => segment.type === "text" ? segment.value : String(context.values[segment.key] ?? "")).join("");
			body = body.replace(/(?:\.png)+$/i, "");
			const leadingSpaces = body.match(/^ +/)?.[0].length || 0;
			const trailingSpaces = body.match(/ +$/)?.[0].length || 0;
			if (normalized.trimOuterSpaces) body = body.replace(/^ +| +$/g, "");
			else if (leadingSpaces || trailingSpaces) warnings.push(`ファイル名の前後に半角スペースがあります（先頭${leadingSpaces}文字、末尾${trailingSpaces}文字）。`);
			if (!body || /^\s*$/u.test(body)) errors.push("ファイル名が空または空白だけです。");
			if (HAS_INVALID_FILENAME_CHARACTER.test(body)) errors.push("完成したファイル名に使用できない文字が残っています。");
			if (!errors.length && RESERVED_FILENAME.test(body)) {
				body = body.replace(RESERVED_FILENAME, "$1_");
				warnings.push("Windowsの予約名を安全な名前へ置き換えました。");
			}
			const filename = !body || /^\s*$/u.test(body) || HAS_INVALID_FILENAME_CHARACTER.test(body) ? "" : `${body}.png`;
			const length = filename.length;
			if (length > 255) errors.push(`ファイル名が長すぎます（${length} / 255）。`);
			else if (length > 200) warnings.push(`ファイル名が長いため、保存先によっては保存できない場合があります（${length} / 255）。`);
			return {
				ok: errors.length === 0,
				template: normalized.template,
				filename,
				body,
				length,
				usesCurrentTime,
				warnings: [...new Set(warnings)],
				errors
			};
		}
	});
})();
