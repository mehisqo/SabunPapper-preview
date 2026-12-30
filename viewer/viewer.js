"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、ビューアー本体の初期化・素材読込・共通状態を担当します。
 * 個別の画面操作や保存形式は、役割別のファイルから拡張しています。
 */

class CharacterViewer {
	constructor(config = null, storageScope = null) {
		this.config = config;
		this.viewer = document.getElementById("viewer");
		this.menu = document.getElementById("menu");
		this.status = document.getElementById("status");
		this.statusCharacter = document.getElementById("status-character");
		this.title = document.getElementById("viewer-title");
		this.exportCanvas = document.getElementById("exportCanvas");
		this.ctx = this.exportCanvas.getContext("2d");

		// 画面まわりの状態は設定JSONとは別物ですわ。表示の都合だけをここで扱いますの
		this.shell = document.getElementById("viewer-shell");
		this.leftDock = document.querySelector(".left-dock");
		this.rightDock = document.querySelector(".right-dock");
		this.leftResizer = document.getElementById("left-resizer");
		this.rightResizer = document.getElementById("right-resizer");
		this.previewWorkspace = document.getElementById("preview-workspace");
		this.previewPanArea = document.getElementById("preview-pan-area");
		this.previewZoomSurface = document.getElementById("preview-zoom-surface");
		this.columnButtons = [...document.querySelectorAll(".column-button")];
		this.partDisplayButtons = [...document.querySelectorAll(".part-display-button")];
		this.maximumColumns = 1;
		this.partDisplayMode = "thumbnail";
		this.previewZoom = 1;
		this.previewZoomSteps = [];
		this.leftDockWidth = 320;
		this.rightDockWidth = 320;

		// テーマは設定JSONではなく、このプロジェクトでの表示上の好みとして保存しますわ
		this.projectStorageScope = storageScope || this.createProjectStorageScope();
		this.themeStorageKey = `character-viewer:theme:${this.projectStorageScope}`;
		this.cropInputModeStorageKey = `character-viewer:crop-input-mode:${this.projectStorageScope}`;
		this.partDisplayModeStorageKey = `character-viewer:part-display-mode:${this.projectStorageScope}`;
		// 出力設定JSONの読込方法は、プロジェクトに依存しないビューアー共通設定ですわ
		this.outputSettingsCropImportModeStorageKey = "character-viewer:output-settings-crop-import-mode:v1";
		this.outputSettingsCropImportMode = "pixel";
		// 設定JSONの保存先は、プロジェクトごとに補助情報として記憶しますわ
		this.settingsSaveHandleStorageKey = `viewer-settings-export:${this.projectStorageScope}`;
		const scopeHash = [...this.projectStorageScope].reduce((hash, character) => ((hash * 31) + character.charCodeAt(0)) >>> 0, 0);
		// 保存ダイアログのIDは32文字以内。プロジェクト識別用ハッシュを含めても上限内に収めます。
		this.settingsSavePickerId = `cv-settings-${scopeHash.toString(36)}`;
		this.lastSettingsSaveHandle = null;
		this.imageSaveHandleStorageKey = `viewer-image-export:${this.projectStorageScope}`;
		this.imageSavePickerId = `cv-image-${scopeHash.toString(36)}`;
		this.lastImageSaveHandle = null;
		this.concurrentViewerWarningElement = document.getElementById("concurrent-viewer-warning");
		// 同じキャラクターを別ウィンドウで開いていないか確認する、生存記録用の情報ですわ
		this.viewerInstanceId = globalThis.crypto?.randomUUID?.() || `viewer-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		this.viewerSessionKeyPrefix = `character-viewer:active-session:${this.projectStorageScope}:`;
		this.activeViewerSessionFolder = "";
		this.viewerSessionHeartbeatTimer = null;
		this.viewerSessionHeartbeatInterval = 4000;
		this.viewerSessionExpiration = 15000;
		this.theme = "system";
		this.cropInputMode = "rect";
		this.systemThemeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
		this.themePalette = { light: Object.create(null), dark: Object.create(null) };

		// file name -> HTMLImageElement。プレビューとPNG書き出しで共用しますわ
		this.imageCache = new Map();
		this.imageStates = new Map();
		// layer id -> 選択中のfiles配列の添字。-1は「なし」ですの
		this.selected = Object.create(null);
		this.layerElements = Object.create(null);
		this.thumbnailElements = Object.create(null);
		this.thumbnailBoundsCache = new Map();

		this.initializeViewerPreferences();
		this.viewerSaveHandleLoadPromise = Promise.all([
			this.restoreLastViewerSettingsSaveHandle(),
			this.restoreLastViewerImageSaveHandle()
		]);
		this.initializeViewerSessionWarning();
		this.initializeImageFilenameRules();
		this.initializeImageFilenameRuleUI();
		this.initializePngBatchUI();
		this.initializePartsPresets();
		this.initializeOutputPresets();
		this.initializeViewerHistory();
		// テーマファイルを先に読み込み、キャラクターの初期表示で色が切り替わらないようにしますわ
		this.themePaletteLoadPromise = Promise.resolve();
		this.initializeViewerChrome();
	}

	// 同じ画面上で別キャラクターの設定・画像へ安全に切り替えますわ
	async load(config, folder, prepared = null) {
		// キャラクターを組み立て直す間の内部更新は、利用者の操作履歴へ混ぜませんわ
		this.isInitializingCharacter = true;
		this.resetPreviewPartHit?.();
		this.invalidatePreviewDisplaySource?.();
		this.clearCompositeAlphaBoundsCache();
		this.config = config;
		this.characterFolder = folder || "";
		// 保存済み構成を新たに読んだ時だけ整理。別タブの未保存IDと更新を奪い合わない。
		new window.CharacterLayerMonochrome.ColorAssignmentStore().get(
			JSON.stringify([this.projectStorageScope, this.characterFolder]),
			config.layers.map(layer => layer.id), { prune: true });
		this.loadedCharacterAlreadyHadHistory = this.viewerHistoryByCharacter?.has(this.characterFolder) || false;
		this.imageCache = prepared?.images || new Map();
		this.imageStates = prepared?.imageStates || new Map();
		this.preparedImageResults = Boolean(prepared);
		this.preparedOriginalSize = prepared?.originalSize || null;
		this.projectImageURLs = prepared?.urls || null;
		this.selected = Object.create(null);
		this.layerElements = Object.create(null);
		this.thumbnailElements = Object.create(null);
		this.thumbnailBoundsCache = new Map();
		this.partsPresetTrackingReady = false;
		this.restoreImageFilenameTargetLayers(this.characterFolder);
		this.restoreLayerLocks();
		// パーツの選択中プリセットと変更中の内容は、キャラクター別に復元しますわ
		this.outputPresetTrackingReady = false;
		// 出力プリセットの変更中状態は、この画面のキャラクター切替をまたいで引き継ぎますわ
		try {
			await this.init();
			// 初めて開くキャラクターは、内部初期化で混ざった履歴を必ず起点1件へ整えますわ
			if (!this.loadedCharacterAlreadyHadHistory) this.resetViewerHistoryForCurrentCharacter();
		} finally {
			this.isInitializingCharacter = false;
		}
		this.updatePreviewDisplayModeAvailability?.();
		this.schedulePreviewDisplaySourceRefresh?.();
		this.schedulePreviewPartHitRefresh?.();
	}

	async init() {
		try {
			this.validateConfig();
			this.setStatus("画像を読み込んでいます…");
			document.title = `${this.config.characterName} - sabunPepper Viewer`;
			// DOMを作る前に全画像を読み込むため、切替時にちらつきませんわ
			if (!this.preparedImageResults) await this.preloadImages();
			this.originalSize = this.preparedImageResults ? this.preparedOriginalSize : this.getOriginalSize();
			this.updatePreviewZoomLimit();
			// 出力用の画素領域はPNG保存時だけ確保します。
			this.exportCanvas.width = 1;
			this.exportCanvas.height = 1;
			// 非正方形のキャラクターでも、プレビューとトリミング枠の比率を一致させますわ
			this.viewer.style.aspectRatio = this.originalSize ? `${this.originalSize.width} / ${this.originalSize.height}` : "";
			this.crop = this.originalSize ? { x: 0, y: 0, width: this.originalSize.width, height: this.originalSize.height } : null;
			this.previewWorkspace.classList.toggle("is-image-size-unknown", !this.originalSize);
			document.getElementById("crop-selection").hidden = !this.originalSize;
			this.clearCharacterLayers();
			this.createLayers();
			this.createMenu();
			this.setDefaults({ ignoreLock: true });
			this.initializeCharacterPartsPresetState();
			if (this.originalSize) {
				this.initializeExportSettings();
				this.initializeCropSettings();
				this.initializeCharacterOutputPresetState();
				this.activateViewerHistoryForCharacter();
			}
			this.bindButtons();
			this.enableControls();
			this.updatePreviewDisplayModeAvailability?.();
			if (this.originalSize) requestAnimationFrame(() => this.fitPreview());
			this.updateImageReferenceWarnings?.();
			this.applyImageSizeAvailability();
			this.setStatus(this.originalSize
				? `${this.imageCache.size}枚の画像を読み込みました。`
				: "画像サイズを特定できません。パーツ一覧は確認できます。画像を配置して再読込してください。");
		} catch (error) {
			console.error(error);
			this.setStatus(`エラー: ${window.CharacterProjectAccess.describeError(error)}`);
			this.disableControls();
			throw error;
		}
	}

	// 設定ミスを早く見つけられるよう、必要最小限の検証を行いますわ
	validateConfig() {
		if (!this.config || !Array.isArray(this.config.layers)) {
			throw new Error("config.json の layers が設定されていません。");
		}
		if (Object.hasOwn(this.config, "canvas")) window.CharacterCanvasSize.validate(this.config.canvas);
		const ids = new Set();
		if (Object.hasOwn(this.config, "baseImage") || Object.hasOwn(this.config, "emptyImage")) {
			throw new Error("旧形式の背景画像・透明画像が含まれています。背景はレイヤーへ移し、baseImage / emptyImage を削除してください。");
		}
		this.config.layers.forEach((layer) => {
			if (!layer.id || !layer.name || !Array.isArray(layer.files)) {
				throw new Error("各レイヤーには id、name、files が必要です。");
			}
			if (ids.has(layer.id)) throw new Error(`レイヤー id が重複しています: ${layer.id}`);
			ids.add(layer.id);
			const minimum = layer.allowNone ? -1 : 0;
			if (layer.defaultIndex < minimum || layer.defaultIndex >= layer.files.length) {
				throw new Error(`${layer.name} の defaultIndex が不正です。`);
			}
			layer.files.forEach((file) => {
				if (!this.isSupportedImageName(file)) {
					throw new Error(`${layer.name} の「${file}」は PNG または WebP ではありません。`);
				}
			});
		});
	}

	isSupportedImageName(fileName) {
		return typeof fileName === "string" && /\.(png|webp)$/i.test(fileName.trim());
	}

	setStatus(message, type = "") {
		this.status.textContent = message;
		this.status.className = `status ${type}`;
	}

	setCharacterStatus(characterName, folder) {
		this.statusCharacter.textContent = `${characterName || folder} / ${folder}`;
	}

	imageUrl(file) { return this.projectImageURLs ? (this.projectImageURLs.get(file) || "") : this.config.imagePath + file; }

	applyImageSizeAvailability() {
		if (!this.config || this.originalSize) return;
		document.querySelectorAll(".left-dock button,.left-dock input,.left-dock select,#save-btn,#png-save-menu-button,#import-settings-btn,#zoom-range,#zoom-input,#fit-zoom,#actual-size-zoom,#zoom-out,#zoom-in,#preview-display-enabled,#preview-display-mode-select,#preview-display-settings-button,#undo-btn,#redo-btn").forEach(element => {
			element.disabled = true;
		});
	}

	// 前のキャラクターのプレビュー用画像だけを除去しますわ。トリミング枠は残しますの
	clearCharacterLayers() {
		this.viewer.querySelectorAll(".layer").forEach((element) => element.remove());
		this.menu.replaceChildren();
	}

	// 同じファイルを複数回指定しても一度だけ読み込むようにしますわ
	async preloadImages() {
		const files = new Set();
		this.config.layers.forEach((layer) => {
			layer.files.forEach((file) => files.add(file));
		});
		await Promise.all([...files].map((file) => this.loadImage(file)));
	}

	loadImage(file) {
		if (this.imageCache.has(file)) return Promise.resolve(this.imageCache.get(file));
		return new Promise((resolve, reject) => {
			const image = new Image();
			image.onload = () => { this.imageCache.set(file, image); resolve(image); };
			image.onerror = () => reject(new Error(`画像を読み込めません: ${this.imageUrl(file)}`));
			image.src = this.imageUrl(file);
		});
	}

	// 定義済みの寸法を優先し、省略時だけ登録画像から初回取得します。
	getOriginalSize() {
		if (Object.hasOwn(this.config, "canvas")) return window.CharacterCanvasSize.validate(this.config.canvas);
		const files = [];
		this.config.layers.forEach((layer) => layer.files.forEach((file) => files.push(file)));
		const candidate = window.CharacterCanvasSize.fromImages(files.map(file => ({file, image:this.imageCache.get(file)})));
		return candidate ? { width:candidate.width, height:candidate.height } : null;
	}

	// config.layersの並び順が、そのまま描画順（下から上）になりますわ
	createLayers() {
		this.config.layers.forEach((layer) => {
			const image = document.createElement("img");
			image.className = "layer";
			image.id = `${layer.id}-layer`;
			image.alt = "";
			this.viewer.appendChild(image);
			this.layerElements[layer.id] = image;
		});
	}

	// 元画像を変形せず、キャンバスの左上へ配置します。
	drawImageTo(context, image) { context.drawImage(image, 0, 0); }

	clamp(value, minimum, maximum) { return Math.min(maximum, Math.max(minimum, value)); }

	bindButtons() {
		if (this.buttonsBound) return;
		document.getElementById("random-btn").addEventListener("click", () => this.setRandomParts());
		document.getElementById("save-btn").addEventListener("click", () => {
			this.closePngSaveMenu();
			this.exportPng();
		});
		this.initializeSettingsTransfer();
		const importInput = document.getElementById("settings-import-input");
		document.getElementById("import-settings-btn").addEventListener("click", () => importInput.click());
		importInput.addEventListener("change", () => {
			if (importInput.files[0]) this.importSettings(importInput.files[0]);
			// 同じファイルを連続して選んだ場合もchangeが発生するようにしますわ
			importInput.value = "";
		});
		this.buttonsBound = true;
	}

	disableControls() { document.querySelectorAll("button, input, select").forEach((element) => { element.disabled = true; }); }

	// 読込エラー後に別キャラクターを選び直した場合にも、正常に操作を再開できますわ
	enableControls() {
		document.querySelectorAll("button, input, select").forEach((element) => { element.disabled = false; });
		// 個別に無効化すべき管理ボタンは、全体の有効化後に改めて整えますわ
		this.renderPartsPresetControls();
		this.renderLayerLocks();
		if (this.exportSettingsInitialized && this.originalSize) this.updateExportSettings();
		this.updateViewerHistoryButtons?.();
		this.updateImageFilenameRuleAvailability?.();
		this.updatePreviewDisplayModeAvailability?.();
		this.applyImageSizeAvailability();
	}
}

// 分割した機能ファイルから同じクラスを安全に拡張できるよう、ここだけで公開しますわ
window.CharacterViewer = CharacterViewer;
