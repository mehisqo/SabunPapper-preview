"use strict";

/*
 * sabunPepper Editor
 * この画面は config.json を編集・書出しするための補助ツールです。
 * 画像のドロップは「ファイル名を設定へ登録」するだけで、実ファイルのコピーは行いません。画像は対象キャラクターフォルダへ手動配置します。
 */

class ConfigEditor {
	constructor() {
		this.folderSelect = document.getElementById("character-folder-select");
		this.layersList = document.getElementById("layers-list");
		this.editorShell = document.getElementById("editor-shell");
		this.editorLayout = document.getElementById("editor-layout");
		this.settingsPanel = document.getElementById("settings-panel");
		this.layerNavigator = document.getElementById("layer-navigator");
		this.layerNavigatorList = document.getElementById("layer-navigator-list");
		this.layerLayoutButtons = [...document.querySelectorAll(".layer-layout-button")];
		this.layerColumnButtons = [...document.querySelectorAll(".layer-column-button")];
		this.compactLayerNavigatorList = document.getElementById("compact-layer-navigator-list");
		this.compactLayerScrollUpButton = document.getElementById("compact-layer-scroll-up");
		this.compactLayerScrollDownButton = document.getElementById("compact-layer-scroll-down");
		this.toggleNavigatorButton = document.getElementById("toggle-layer-navigator");
		this.toggleSettingsButton = document.getElementById("toggle-settings-panel");
		this.settingsDockResizer = document.getElementById("settings-dock-resizer");
		this.navigatorDockResizer = document.getElementById("navigator-dock-resizer");
		this.layerTemplate = document.getElementById("layer-template");
		this.layerNameTemplateList = document.getElementById("layer-name-templates");
		this.layerIdTemplateList = document.getElementById("layer-id-templates");
		this.message = document.getElementById("validation-message");
		this.documentStateElement = document.getElementById("document-state");
		this.configDirtyMark = document.getElementById("config-dirty-mark");
		this.concurrentEditorWarningElement = document.getElementById("concurrent-editor-warning");
		this.editingContextElement = document.getElementById("editing-context");
		this.newConfigButton = document.getElementById("new-config-btn");
		this.reloadFolderConfigButton = document.getElementById("reload-folder-config-btn");
		this.undoButton = document.getElementById("undo-btn");
		this.redoButton = document.getElementById("redo-btn");
		this.historyCount = document.getElementById("history-count");
		this.statusBar = document.querySelector(".status-bar");
		this.moreMenuButton = document.getElementById("app-more-menu-button");
		this.moreMenuPopover = document.getElementById("app-more-menu-popover");
		this.themeMenuItems = [...document.querySelectorAll("[data-theme-setting]")];
		this.openAboutDialogButton = document.getElementById("open-about-dialog");
		this.aboutDialog = document.getElementById("about-dialog");
		this.initialPreviewCanvas = document.getElementById("initial-preview-canvas");
		this.initialPreviewMessage = document.getElementById("initial-preview-message");
		this.compositionPreviewCanvas = document.getElementById("composition-preview-canvas");
		this.compactPreviewCanvas = document.getElementById("compact-preview-canvas");
		this.previewDialog = document.getElementById("preview-dialog");
		this.previewDialogCanvas = document.getElementById("preview-dialog-canvas");
		// 元解像度での合成はDOMに置かないCanvasへ一度だけ行い、各表示用Canvasへ縮小コピーしますわ
		this.initialPreviewSourceCanvas = document.createElement("canvas");
		this.initialPreviewSourceContext = this.initialPreviewSourceCanvas.getContext("2d");
		this.importInput = document.getElementById("config-import-input");
		this.partImageInput = document.getElementById("part-image-input");
		this.newConfigDialog = document.getElementById("new-config-dialog");
		this.discardChangesDialog = document.getElementById("discard-changes-dialog");
		this.discardChangesTitle = document.getElementById("discard-changes-title");
		this.discardChangesMessage = document.getElementById("discard-changes-message");
		this.discardChangesConfirm = document.getElementById("discard-changes-confirm");
		this.partReferenceDialog = document.getElementById("part-reference-dialog");
		this.layerKeys = new WeakMap();
		this.nextLayerKey = 1;
		this.activeLayerKey = null;
		this.layerNavigatorUpdateTimer = null;
		this.previewUrls = new Map(); // この画面でドロップした画像だけの一時プレビュー。
		this.previewUrlsByFolder = new Map();
		this.selectedPartFiles = new Map(); // 今回の追加操作で選んだ実ファイル。設定JSONには含めません。
		this.selectedPartFilesByFolder = new Map();
		this.partReferenceResults = new Map();
		this.partReferenceCheckToken = 0;
		this.partReferenceCheckSignature = null;
		this.partReferenceCheckSource = null;
		this.partReferenceChecking = false;
		this.initialPreviewImageCache = new Map();
		this.initialPreviewSignature = "";
		this.initialPreviewToken = 0;
		this.currentFolder = "";
		// プロジェクト直下の layer-templates.txt から読み込む、表示名とIDの対応表ですわ
		this.layerTemplates = [];
		// 基準スナップショットとの差分だけで未書き出し状態を判定しますわ
		this.cleanConfigSignature = null;
		// ビューアーの下書き印と同じく、表示用の差分は書き出し／読込基準と比較します。
		// 配置未確認も含む安全判定 cleanConfigSignature とは分けて保持しますわ。
		this.configDirtyBaselineSignature = null;
		this.documentSourceLabel = "空の設定";
		this.currentConfigFileState = "present";
		this.lastExportedAt = null;
		this.pendingDiscardAction = null;
		// 絶対パスは保持せず、ユーザーが選んだ保存先へのブラウザ管理ハンドルだけを保持しますわ
		this.lastConfigSaveHandle = null;
		// ブラウザーの file:// 保存領域は、フォルダ単位で分離されるとは限りませんわ。そのためエディターの一つ上であるツールルートのURLをキーへ含め、別フォルダへコピーしたテンプレート同士で作業環境の設定が混ざらないようにしますの
		this.projectStorageScope = this.createProjectStorageScope();
		// レイヤーカードの見せ方は作業環境ごとの好みなので、config.json ではなくブラウザへ保持しますわ
		this.layerCardLayoutStorageKey = `character-config-editor:layer-card-view:${this.projectStorageScope}`;
		// 更新前の共通キーは、最初にこの版を開いたプロジェクトへ一度だけ引き継ぎますわ
		this.legacyLayerCardLayoutStorageKey = "character-config-editor:layer-card-view";
		// テーマもレイヤーカード表示と同じく、設定JSONには含めない作業環境ごとの好みですわ。切替ボタンを追加する際は setTheme("light" / "dark") を呼び出しますの
		this.themeStorageKey = `character-config-editor:theme:${this.projectStorageScope}`;
		this.configSaveHandleStorageKey = `last-config-export:${this.projectStorageScope}`;
		this.legacyConfigSaveHandleStorageKey = "last-config-export";
		// 下書きはプロジェクトとキャラクターフォルダの組み合わせごとに保存しますわ。画像本体・Canvas・Object URLは含めず、JSON化できるconfigだけを対象にしますの
		this.draftStorageKeyPrefix = `editor-draft:${this.projectStorageScope}:`;
		this.lastOpenedFolderStorageKey = `editor-last-folder:${this.projectStorageScope}`;
		this.draftFormatVersion = 2;
		this.draftSaveTimer = null;
		this.draftSaveInProgress = null;
		this.draftIgnoredSignature = null;
		this.isLoadingCharacterFolder = false;
		this.draftStorageFailureReported = false;
		// アンドゥ・リドゥはファイルや下書きへ保存しない、今回の起動中だけの履歴ですわ。フォルダごとに独立させ、別キャラクターの操作が混ざらないようにしますの
		this.historyByFolder = new Map();
		this.historyLimit = 100;
		this.historyTextEdit = null;
		this.isApplyingHistory = false;
		this.historyFailureReported = false;
		// 同じフォルダを別ウィンドウで編集していないか確認する、生存記録用の情報ですわ
		this.editorInstanceId = globalThis.crypto?.randomUUID?.() || `editor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
		this.editorSessionKeyPrefix = `character-config-editor:active-session:${this.projectStorageScope}:`;
		this.activeEditorSessionFolder = "";
		this.editorSessionHeartbeatTimer = null;
		this.editorSessionHeartbeatInterval = 4000;
		this.editorSessionExpiration = 15000;
		// ファイル選択ダイアログ自身が覚える開始フォルダも、可能な限りプロジェクト別にしますわ
		this.configSavePickerId = `character-config-${this.createProjectScopeHash()}`;
		this.layerCardLayout = "side";
		this.layerCardMaxColumns = 1;
		this.settingsDockWidth = 350;
		this.layerNavigatorWidth = 250;
		this.settingsDockCollapsed = false;
		this.layerNavigatorCollapsed = false;
		this.theme = "system";
		// OS設定に沿う選択時だけ、このMediaQueryの変化で実際の表示テーマを更新しますわ
		this.systemThemeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
		this.draggedCentralLayerIndex = undefined;
		this.centralLayerDropTargetIndex = undefined;
		this.centralLayerDropBefore = false;
		this.centralLayerDropPlaceholder = document.createElement("div");
		this.centralLayerDropPlaceholder.className = "layer-card-drop-placeholder";
		this.centralLayerDropPlaceholder.textContent = "ここへ移動";
		// 横並びのパーツ一覧では、タイル一枚分ではなく細い挿入スロットだけを表示しますわ
		this.partDropPlaceholder = document.createElement("div");
		this.partDropPlaceholder.className = "part-drop-slot";
		this.partDropPlaceholder.title = "ここへ移動";
		this.partDropTarget = null;
		this.resetConfig();
	}

	async init() {
		// 保存ボタンのクリック時に IndexedDB を await すると、ブラウザによってはユーザー操作として扱われなくなる可能性がありますわ。先に復元しておきますの
		this.bindStaticEvents();
		this.initializeEditorPreviewDisplayModes();
		this.initializeEditorPreviewNavigation();
		this.initializePreviewPartHit();
		this.initializeEditorPreviewImages();
		this.initializeEditorDebugModePreference();
		this.initializeEditorFileSaveMethodPreference();
		this.initializeEditorJsonFormatPreference();
		this.applyDockPreferences();
		this.applyLayerCardViewPreferences();
		await this.initializeProjectUI();
	}

	bindStaticEvents() {
		this.initializePartReferenceRepairUI();
		this.initializePartFolderUI();
		this.initializeOtherCharacterPartsUI();
		this.initializePartImageImportUI();
		this.initializePartLinkAuditUI();
		this.initializeDockResizers();
		window.addEventListener("resize", () => {
			this.renderPreviewCanvases();
			this.updateLayerGridColumns();
		});
		// 閉じる直前や別アプリへ切り替える直前にも、待機中の下書きを可能な限り確定しますわ
		window.addEventListener("pagehide", event => {
			void this.flushDraftSave();
			this.releaseEditorSession();
			// BFCacheからは同じインスタンスへ戻るため、表示基盤と購読を保持します。
			if (event.persisted) return;
			void this.editorPreviewDisplayModeHost?.dispose();
			this.debugModeUnsubscribe?.();
			this.debugModeStore?.dispose?.();
		});
		window.addEventListener("pageshow", () => this.activateEditorSession(this.currentFolder));
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "hidden") void this.flushDraftSave();
		});
		window.addEventListener("storage", (event) => {
			if (event.key?.startsWith(this.editorSessionKeyPrefix)) this.updateConcurrentEditorWarning();
		});
		this.undoButton.addEventListener("click", () => this.undo());
		this.redoButton.addEventListener("click", () => this.redo());
		window.addEventListener("keydown", (event) => this.handleHistoryShortcut(event));
		this.folderSelect.addEventListener("change", () => this.requestCharacterFolderChange(this.folderSelect.value));
		document.getElementById("new-config-btn").addEventListener("click", () => this.requestNewConfig());
		document.getElementById("reload-folder-config-btn").addEventListener("click", () => this.requestReloadCurrentFolder());
		this.newConfigDialog.addEventListener("close", () => {
			if (this.newConfigDialog.returnValue === "confirm") this.createNewConfig();
		});
		// Esc/requestCloseは前回のreturnValueを残すため、確定として再利用しません。
		for (const dialog of [this.newConfigDialog, this.discardChangesDialog]) {
			dialog.addEventListener("cancel", () => { dialog.returnValue = "cancel"; });
		}
		this.discardChangesDialog.addEventListener("close", () => {
			const action = this.pendingDiscardAction;
			this.pendingDiscardAction = null;
			if (!action) return;
			if (this.discardChangesDialog.returnValue === "confirm") action.onConfirm();
			else if (action.onCancel) action.onCancel();
		});
		document.getElementById("add-layer-from-navigator").addEventListener("click", () => this.addLayerAboveActive());
		document.getElementById("delete-active-layer").addEventListener("click", () => this.requestDeleteActiveLayer());
		this.compactLayerScrollUpButton.addEventListener("click", () => this.scrollCompactLayerNavigator(-1));
		this.compactLayerScrollDownButton.addEventListener("click", () => this.scrollCompactLayerNavigator(1));
		this.compactLayerNavigatorList.addEventListener("scroll", () => this.updateCompactLayerScrollButtons());
		this.toggleNavigatorButton.addEventListener("click", () => this.toggleLayerNavigator());
		this.toggleSettingsButton.addEventListener("click", () => this.toggleSettingsPanel());
		this.moreMenuButton.addEventListener("click", () => this.toggleMoreMenu());
		this.openAboutDialogButton.addEventListener("click", () => {
			this.closeMoreMenu();
			if (typeof this.aboutDialog.showModal === "function") this.aboutDialog.showModal();
		});
		this.themeMenuItems.forEach((item) => item.addEventListener("click", () => {
			this.setTheme(item.dataset.themeSetting);
			this.closeMoreMenu();
		}));
		const handleSystemThemeChange = () => {
			if (this.theme === "system") this.applyThemePreference(false);
		};
		// Chromiumなどの現行ブラウザと、古い実装の両方でOSテーマの変更を受け取りますわ
		if (typeof this.systemThemeMediaQuery.addEventListener === "function") {
			this.systemThemeMediaQuery.addEventListener("change", handleSystemThemeChange);
		} else if (typeof this.systemThemeMediaQuery.addListener === "function") {
			this.systemThemeMediaQuery.addListener(handleSystemThemeChange);
		}
		document.addEventListener("click", (event) => {
			if (!event.target.closest(".app-more-menu-wrap")) this.closeMoreMenu();
		});
		this.layerLayoutButtons.forEach((button) => button.addEventListener("click", () => {
			this.layerCardLayout = button.dataset.layerLayout;
			this.applyLayerCardViewPreferences(true);
		}));
		this.layerColumnButtons.forEach((button) => button.addEventListener("click", () => {
			this.layerCardMaxColumns = Number(button.dataset.layerColumns);
			this.applyLayerCardViewPreferences(true);
		}));
		// 1列ではプレースホルダー上へのドロップも受け取るため、一覧全体で確定しますわ
		this.layersList.addEventListener("dragover", (event) => {
			if (this.draggedCentralLayerIndex !== undefined) event.preventDefault();
		});
		this.layersList.addEventListener("drop", (event) => this.dropCentralLayerCard(event));
		window.addEventListener("blur", () => this.clearEditorDragState());
		document.getElementById("import-config-btn").addEventListener("click", () => this.requestImportConfig());
		this.importInput.addEventListener("change", async () => {
			const file = this.importInput.files[0];
			if (file) await this.importConfig(file);
			this.importInput.value = "";
		});
		this.partImageInput.addEventListener("change", () => {
			const files = [...this.partImageInput.files];
			const supportedFiles = this.getSupportedPartFiles(files);
			if (this.pendingPartLayer && supportedFiles.length > 0) this.addPartFiles(this.pendingPartLayer, supportedFiles);
			this.showUnsupportedPartFileMessage(files, supportedFiles);
			this.pendingPartLayer = null;
			// 同じ画像を続けて選択しても change が発生するようにしますわ
			this.partImageInput.value = "";
		});
		document.getElementById("export-config-btn").addEventListener("click", () => {
			if (this.projectMode === "directory") void this.saveConfigDirect();
			else void this.exportConfig();
		});
		const saveMenuButton = document.getElementById("config-save-menu-button");
		const saveMenu = document.getElementById("config-save-menu");
		saveMenuButton.addEventListener("click", () => {
			saveMenu.hidden = !saveMenu.hidden;
			saveMenuButton.setAttribute("aria-expanded", String(!saveMenu.hidden));
			if (!saveMenu.hidden) saveMenu.querySelector("button")?.focus();
		});
		document.getElementById("config-save-as-button").addEventListener("click", () => {
			saveMenu.hidden = true;
			saveMenuButton.setAttribute("aria-expanded", "false");
			void this.exportConfig();
		});
		document.addEventListener("pointerdown", event => {
			if (!event.target.closest(".config-save-command")) {
				saveMenu.hidden = true;
				saveMenuButton.setAttribute("aria-expanded", "false");
			}
		});
		document.addEventListener("keydown", event => {
			if (event.key === "Escape" && !saveMenu.hidden) {
				saveMenu.hidden = true;
				saveMenuButton.setAttribute("aria-expanded", "false");
				saveMenuButton.focus();
			}
		});
		document.getElementById("initial-preview-open").addEventListener("click", () => this.openPreviewDialog());
		document.getElementById("composition-preview-open").addEventListener("click", () => this.openPreviewDialog());
		document.getElementById("compact-preview-open").addEventListener("click", () => this.openPreviewDialog());
		document.getElementById("close-preview-dialog").addEventListener("click", () => this.previewDialog.close());
		// dialog自身である背面をクリックした時だけ閉じ、画像のスクロール操作とは区別しますわ
		this.previewDialog.addEventListener("click", (event) => {
			if (event.target === this.previewDialog) this.previewDialog.close();
		});

		this.bindBasicSettings();
	}

	// 上部メニューは常時表示し、中央だけが内部スクロールする構成ですわ。fixedドックの座標をJavaScriptで計算する必要はありませんの
	toggleMoreMenu() {
		const opening = !this.moreMenuPopover.classList.contains("is-open");
		this.moreMenuPopover.classList.toggle("is-open", opening);
		if (opening) this.moreMenuPopover.style.setProperty("--more-menu-top", `${this.moreMenuPopover.getBoundingClientRect().top}px`);
		this.moreMenuButton.setAttribute("aria-expanded", String(opening));
	}

	closeMoreMenu() {
		this.moreMenuPopover.classList.remove("is-open");
		this.moreMenuButton.setAttribute("aria-expanded", "false");
	}

	getConfigSignature() {
		// config だけを比較対象にし、プレビューURLや選択中レイヤーなどの画面状態は含めませんわ
		return JSON.stringify(this.config);
	}

	hasUnsavedChanges() {
		return this.cleanConfigSignature === null || this.getConfigSignature() !== this.cleanConfigSignature;
	}

	hasUnexportedConfigChanges() {
		return Boolean(this.currentFolder) &&
			(this.configDirtyBaselineSignature === null ||
				this.getConfigSignature() !== this.configDirtyBaselineSignature);
	}

	formatDateTime(date) {
		return new Intl.DateTimeFormat("ja-JP", {
			year: "numeric", month: "2-digit", day: "2-digit",
			hour: "2-digit", minute: "2-digit"
		}).format(date);
	}

	updateDocumentState() {
		this.updateEditingContext();
		const dirty = this.hasUnsavedChanges();
		if (this.configDirtyMark) this.configDirtyMark.hidden = !this.hasUnexportedConfigChanges();
		this.updateCommandAvailability(dirty);
		if (this.documentStateElement) {
			let text = "読み込み済み";
			let className = "document-state";
			if (dirty) {
				text = this.currentConfigFileState === "unverified"
					? "書き出し済み・配置未確認"
					: this.lastExportedAt
					? `最終書き出し：${this.formatDateTime(this.lastExportedAt)}`
					: "";
			} else if (this.lastExportedAt) {
				text = `書き出し済み（${this.formatDateTime(this.lastExportedAt)}）`;
				className += " is-exported";
			}
			this.documentStateElement.textContent = text ? `${this.documentSourceLabel} ・ ${text}` : this.documentSourceLabel;
			this.documentStateElement.className = className;
			this.documentStateElement.title = `読み込み元：${this.documentSourceLabel}`;
		}
		if (dirty) this.scheduleDraftSave();
		// 編集後に元の読み込み内容へ完全に戻した場合、古い下書きが次回復元されないよう削除しますわ
		else if (!this.isLoadingCharacterFolder && this.currentFolder) void this.deleteDraft(this.currentFolder, false, true);
		this.captureHistoryChange();
	}

	// 効果のないコマンドは見た目だけ無効化しますわ。イベント側の安全確認は残しますの
	updateCommandAvailability(dirty = this.hasUnsavedChanges()) {
		const ready = this.editorProjectScreenState === "ready";
		if (this.newConfigButton) this.newConfigButton.disabled = !ready || this.isEmptyEditingConfig();
		if (this.reloadFolderConfigButton) {
			this.reloadFolderConfigButton.disabled = !ready || !this.currentFolder || !dirty;
		}
	}

	// 上部コマンドバーへ、現在の操作対象であるキャラクター名とフォルダ名を常時表示しますわ
	updateEditingContext() {
		if (!this.editingContextElement) return;
		const characterName = this.config?.characterName?.trim() || "未設定";
		const folder = this.currentFolder || "フォルダ未選択";
		const text = `編集中：${characterName} / ${folder}`;
		this.editingContextElement.textContent = text;
		this.editingContextElement.title = text;
	}

	markCurrentConfigAsLoaded(sourceLabel) {
		clearTimeout(this.draftSaveTimer);
		this.draftSaveTimer = null;
		this.cleanConfigSignature = this.getConfigSignature();
		this.configDirtyBaselineSignature = this.cleanConfigSignature;
		this.draftIgnoredSignature = null;
		this.documentSourceLabel = sourceLabel;
		this.lastExportedAt = null;
		this.updateDocumentState();
	}

	markCurrentConfigAsExported(savedSignature = this.getConfigSignature()) {
		// 別フォルダへの保存やダウンロードでは、編集中フォルダのconfig.jsonはまだ未確認です。
		this.cleanConfigSignature = this.currentConfigFileState === "present" ? savedSignature : null;
		this.configDirtyBaselineSignature = savedSignature;
		if (this.currentConfigFileState !== "present") this.currentConfigFileState = "unverified";
		this.draftIgnoredSignature = null;
		this.lastExportedAt = new Date();
		this.updateDocumentState();
	}

	markCurrentConfigAsMissing() {
		this.currentConfigFileState = "missing";
		this.cleanConfigSignature = null;
		this.configDirtyBaselineSignature = this.getConfigSignature();
		// 空の初期状態は下書きに残さない。既存下書きの削除もしません。
		this.draftIgnoredSignature = this.getConfigSignature();
		this.documentSourceLabel = `${this.currentFolder}/config.json 未作成`;
		this.lastExportedAt = null;
		this.updateDocumentState();
	}

	markCurrentConfigAsNew() {
		this.cleanConfigSignature = null;
		this.configDirtyBaselineSignature = this.getConfigSignature();
		// 空にした直後の状態は下書きへ残さず、次の実編集から保存を再開しますわ
		this.draftIgnoredSignature = this.getConfigSignature();
		this.documentSourceLabel = "空の設定";
		this.lastExportedAt = null;
		this.updateDocumentState();
		void this.deleteDraft(this.currentFolder);
	}

	markCurrentConfigAsDraftRestored(folder) {
		// 復元内容は書き出し前の作業なので、常に未書き出しとして扱いますわ
		this.cleanConfigSignature = null;
		this.configDirtyBaselineSignature = null;
		this.draftIgnoredSignature = null;
		this.documentSourceLabel = this.currentConfigFileState === "missing"
			? `${folder}/config.json 未作成（下書き復元）`
			: `${folder}/config.json（下書き復元）`;
		this.lastExportedAt = null;
		this.updateDocumentState();
	}

	requestDiscardChanges(title, message, confirmLabel, onConfirm, onCancel) {
		this.pendingDiscardAction = { onConfirm, onCancel };
		this.discardChangesTitle.textContent = title;
		this.discardChangesMessage.textContent = message;
		this.discardChangesConfirm.textContent = confirmLabel;
		if (typeof this.discardChangesDialog.showModal === "function") {
			this.discardChangesDialog.showModal();
			return;
		}
		// dialog未対応環境でも、未書き出し内容を確認なしで捨てませんわ
		const confirmed = window.confirm(`${title}\n\n${message}\n\n${confirmLabel}しますか？`);
		const action = this.pendingDiscardAction;
		this.pendingDiscardAction = null;
		if (confirmed) action.onConfirm();
		else if (action.onCancel) action.onCancel();
	}

	async confirmDraftSaveBeforeLeaving(confirmLabel) {
		await this.flushDraftSave();
		if (!this.shouldSaveCurrentDraft() || !this.draftStorageFailureReported) return true;
		// 保存失敗は破棄の了承ではないため、通常の切替確認とは別に判断を求めます。
		return new Promise(resolve => this.requestDiscardChanges(
			"下書きを保存できませんでした",
			"続けると、現在の未書き出しの編集内容を復元できなくなる可能性があります。必要な場合はキャンセルして、先に設定を書き出してください。",
			confirmLabel,
			() => resolve(true),
			() => resolve(false)
		));
	}

	requestCharacterFolderChange(folder) {
		if (this.projectFileBusy || this.projectBusy || this.isLoadingCharacterFolder || this.characterChangePending) {
			this.folderSelect.value = this.currentFolder;
			return;
		}
		if (!folder || folder === this.currentFolder) return;
		const loadFolder = async () => {
			this.characterChangePending = true;
			this.updateEditorIOAvailability();
			try {
				if (!await this.confirmDraftSaveBeforeLeaving("保存せずに切り替える")) {
					this.folderSelect.value = this.currentFolder;
					return;
				}
				await this.loadCharacterFolder(folder);
			} finally { this.characterChangePending = false; this.updateEditorIOAvailability(); }
		};
		if (!this.currentFolder || !this.hasUnsavedChanges()) {
			loadFolder();
			return;
		}
		this.requestDiscardChanges(
			"未書き出しの変更があります",
			`「${this.documentSourceLabel}」の編集内容は書き出されていません。「${folder}」を読み込むと、現在の編集内容は画面上から失われます。`,
			`「${folder}」を読み込む`,
			loadFolder,
			() => { this.folderSelect.value = this.currentFolder; }
		);
	}

	requestImportConfig() {
		const openPicker = () => this.importInput.click();
		const history = this.historyByFolder.get(this.currentFolder);
		const hasHistory = Boolean(history?.undo.length || history?.redo.length);
		// 完全に空で、さらに戻せる編集履歴もない時だけは置き換える内容がないため、確認を省略しますわ
		if (this.isEmptyEditingConfig() && !hasHistory) {
			openPicker();
			return;
		}
		const hasUnsavedChanges = this.hasUnsavedChanges();
		this.requestDiscardChanges(
			hasUnsavedChanges ? "未書き出しの変更があります" : "現在の設定を置き換えますか？",
			hasUnsavedChanges
				? `「${this.documentSourceLabel}」の編集内容は書き出されていません。外部JSONを読み込むと、現在の編集内容は画面上から失われます。このキャラクターのアンドゥ・リドゥ履歴も失われます。`
				: (this.isEmptyEditingConfig()
					? "現在の設定は空ですが、外部JSONを読み込むとアンドゥ・リドゥ履歴は失われます。"
					: `「${this.documentSourceLabel}」の設定内容を外部JSONで置き換えます。このキャラクターのアンドゥ・リドゥ履歴も失われます。`),
			"読み込みを続ける",
			openPicker
		);
	}

	// resetConfig() が作る既定値だけの状態を完全に空とみなしますわ。
	isEmptyEditingConfig() {
		return this.config.characterName.trim() === "" &&
			this.config.imagePath === "" &&
			!this.config.canvas &&
			this.config.layers.length === 0;
	}

	createLayer() {
		// 表記を正規化せず、名前とIDがともに空いている最小番号を再利用する。
		const names = new Set(this.config.layers.map(layer => layer.name));
		const ids = new Set(this.config.layers.map(layer => layer.id));
		let number = 1;
		while (names.has(`レイヤー${number}`) || ids.has(`layer${number}`)) number++;
		return { id: `layer${number}`, name: `レイヤー${number}`, allowNone: true, defaultIndex: -1, files: [] };
	}

	// HTMLのSVGスプライトを参照する小さなアイコン要素を生成しますわ。path定義をJSへ重複させず、アイコンの追加先も一か所に保てますの
	createIcon(iconName) {
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("class", `icon icon-${iconName}`);
		svg.setAttribute("aria-hidden", "true");
		const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
		use.setAttribute("href", `#icon-${iconName}`);
		svg.appendChild(use);
		return svg;
	}

	requestNewConfig() {
		if (typeof this.newConfigDialog.showModal === "function") {
			this.newConfigDialog.showModal();
			return;
		}
		// dialog未対応ブラウザでも、確認なしで消去しないようにしますわ
		if (window.confirm("編集内容を空にしますか？ 現在編集中の設定は空の設定へ置き換えられます。")) {
			this.createNewConfig();
		}
	}

	// 対象キャラクターフォルダの config.json を読み直す、明示的な破棄操作ですわ。下書き復元では、この操作で下書きを消してファイルへ戻る役割も担いますの
	requestReloadCurrentFolder() {
		if (!this.currentFolder) {
			this.showMessage("読み直す対象のキャラクターフォルダがありません。", "error");
			return;
		}
		const reload = async () => {
			const folder = this.currentFolder;
			// 読込失敗時には復旧できる下書きを失わないよう、成功後だけ破棄します。
			if (await this.loadCharacterFolder(folder, { restoreDraft: false, resetHistory: true })) {
				await this.deleteDraft(folder);
			}
		};
		if (!this.hasUnsavedChanges()) {
			reload();
			return;
		}
		this.requestDiscardChanges(
			"フォルダの設定を読み直しますか？",
			`現在の編集内容を破棄して、「${this.currentFolder}/config.json」を読み直します。このキャラクターのアンドゥ・リドゥ履歴も失われます。`,
			"読み直す",
			reload
		);
	}

	createNewConfig() {
		this.resetConfig();
		this.markCurrentConfigAsNew();
		this.render({ scroll: "reset" });
		this.showMessage("編集内容を空の設定へ置き換えました。", "success");
	}

	resetConfig() {
		this.config = {
			characterName: "",
			imagePath: "",
			layers: []
		};
		this.activeLayerKey = null;
	}


	// config.layers は下から上の描画順です。画面では逆順で、上から前面に表示しますわ
	getVisualLayers() {
		return this.config.layers.map((layer, index) => ({ layer, index })).reverse();
	}

	getLayerKey(layer) {
		if (!this.layerKeys.has(layer)) this.layerKeys.set(layer, `editor-layer-${this.nextLayerKey++}`);
		return this.layerKeys.get(layer);
	}

	getActiveLayer() {
		return this.config.layers.find((layer) => this.getLayerKey(layer) === this.activeLayerKey) || null;
	}

	formatLayerNumber(visualIndex) {
		return String(visualIndex + 1).padStart(2, "0");
	}








	showMessage(text, type = "") {
		this.message.textContent = text;
		this.message.className = `validation-message ${type}`;
	}
}

// 分割した機能ファイルから同じクラスを安全に拡張できるよう、ここだけで公開しますわ
window.ConfigEditor = ConfigEditor;
window.addEventListener("DOMContentLoaded", () => {
	window.configEditor = new ConfigEditor();
	void window.configEditor.init();
});
