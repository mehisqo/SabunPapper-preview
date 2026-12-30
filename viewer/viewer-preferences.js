"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、テーマと追加メニューなど作業環境ごとの表示設定を担当します。
 * パーツ選択やトリミングの設定JSONには含めず、プロジェクト単位でブラウザへ保持します。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeViewerJsonFormatPreference() {
		const store = window.CharacterJsonFormat.store;
		const items = [...document.querySelectorAll("#more-menu-popover [data-json-format]")];
		const sync = () => items.forEach(item => item.setAttribute("aria-checked", String(item.dataset.jsonFormat === store.mode)));
		const restored = store.restore();
		if (restored.error) console.warn("設定ファイルのインデント設定を復元できませんでした。", restored.error);
		store.subscribe(sync);
		sync();
		items.forEach(item => item.addEventListener("click", () => {
			const result = store.setMode(item.dataset.jsonFormat);
			this.closeMoreMenu();
			this.setStatus(result.error ? "設定ファイルのインデントを変更しましたが、ブラウザへ記憶できませんでした。" : `設定ファイルのインデント：${item.textContent.trim()}`);
		}));
	},

	initializeViewerFileSaveMethodPreference() {
		this.downloadSaveMenuItem = document.getElementById("viewer-download-save-menu-item");
		this.fileSaveMethodStore = new window.CharacterFileSaveMethod.FileSaveMethodStore();
		const restored = this.fileSaveMethodStore.restore();
		if (restored.error) console.warn("ファイル保存方法の設定を復元できませんでした。", restored.error);
		this.fileSaveMethodStore.subscribe(() => {
			this.syncViewerFileSaveMethodMenu();
			this.syncImageSaveMethodUI?.();
		});
		this.syncViewerFileSaveMethodMenu();
		this.downloadSaveMenuItem.addEventListener("click", () => {
			const result = this.fileSaveMethodStore.setEnabled(!this.fileSaveMethodStore.isEnabled());
			this.closeMoreMenu();
			this.setStatus(result.error
				? "保存方法を変更しましたが、ブラウザへ記憶できませんでした。"
				: `保存先選択の代わりにダウンロード：${result.enabled ? "オン" : "オフ"}`);
		});
	},

	syncViewerFileSaveMethodMenu() {
		this.downloadSaveMenuItem?.setAttribute("aria-checked", String(this.fileSaveMethodStore?.isEnabled() === true));
	},

	useDownloadInsteadOfSavePicker() {
		return this.fileSaveMethodStore?.isEnabled() === true;
	},

	getEffectiveImageSaveMethod() {
		return this.imageSaveMethod;
	},

	// プロジェクトをコピーして別の場所で使っても、ブラウザ内のテーマ設定が混ざらない識別子ですわ
	createProjectStorageScope() {
		const projectRoot = new URL("../", window.location.href);
		projectRoot.search = "";
		projectRoot.hash = "";
		return encodeURIComponent(projectRoot.href);
	},

	initializeViewerPreferences() {
		this.moreMenuButton = document.getElementById("more-menu-button");
		this.moreMenuPopover = document.getElementById("more-menu-popover");
		this.themeMenuItems = [...document.querySelectorAll("[data-theme-setting]")];
		this.debugModeMenuItem = document.getElementById("debug-mode-menu-item");
		this.openAboutDialogButton = document.getElementById("open-about-dialog");
		this.aboutDialog = document.getElementById("about-dialog");
		this.initializeViewerDebugModePreference();
		this.initializeViewerZoomWheelPreference();
		this.initializeViewerPageZoomShortcutPreference();
		this.initializeViewerFileSaveMethodPreference();
		this.initializeViewerJsonFormatPreference();
		this.restoreThemePreference();
		this.restoreCropInputModePreference();
		this.initializeAutoCropPreferences();
		this.initializeOutputSettingsCropImportModePreference();
		this.restorePartDisplayModePreference();
		this.restoreDockWidthPreference();

		this.moreMenuButton.addEventListener("click", () => this.toggleMoreMenu());
		this.openAboutDialogButton.addEventListener("click", () => {
			this.closeMoreMenu();
			if (typeof this.aboutDialog.showModal === "function") this.aboutDialog.showModal();
		});
		this.themeMenuItems.forEach((item) => item.addEventListener("click", () => {
			this.setTheme(item.dataset.themeSetting);
			this.closeMoreMenu();
		}));
		this.partDisplayButtons.forEach((button) => button.addEventListener("click", () => {
			this.setPartDisplayMode(button.dataset.partDisplay);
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
			if (!event.target.closest(".more-menu-wrap")) this.closeMoreMenu();
		});
	},

	initializeViewerZoomWheelPreference() {
		this.previewWheelModeStore = new window.CharacterPreviewZoom.WheelModeStore();
		const error = this.previewWheelModeStore.restore();
		if (error) console.warn("ホイール操作の設定を復元できませんでした。", error);
		this.previewWheelModeStore.subscribe(() => {
			this.previewWheelDelta = 0;
			this.syncViewerZoomWheelMenu();
		});
		this.syncViewerZoomWheelMenu();
		document.querySelectorAll("#more-menu-popover [data-preview-wheel-mode]").forEach(button => {
			button.addEventListener("click", () => {
				const saveError = this.previewWheelModeStore.setMode(button.dataset.previewWheelMode);
				this.closeMoreMenu();
				this.setStatus(saveError
					? "ホイール操作を変更しましたが、ブラウザへ記憶できませんでした。"
					: `ホイール操作：${button.dataset.previewWheelMode === "stages" ? "テキストの段階" : "10%刻み"}`);
			});
		});
	},

	syncViewerZoomWheelMenu() {
		document.querySelectorAll("#more-menu-popover [data-preview-wheel-mode]").forEach(button => {
			button.setAttribute("aria-checked", String(button.dataset.previewWheelMode === this.previewWheelModeStore?.mode));
		});
	},

	initializeViewerPageZoomShortcutPreference() {
		this.pageZoomShortcutMenuItem = document.getElementById("viewer-page-zoom-shortcut");
		this.pageZoomShortcutStore = new window.CharacterPreviewZoom.PageZoomShortcutStore();
		const error = this.pageZoomShortcutStore.restore();
		if (error) console.warn("倍率ショートカットの設定を復元できませんでした。", error);
		this.pageZoomShortcutStore.subscribe(() => this.syncViewerPageZoomShortcutMenu());
		this.syncViewerPageZoomShortcutMenu();
		this.pageZoomShortcutMenuItem.addEventListener("click", () => {
			const saveError = this.pageZoomShortcutStore.setEnabled(!this.pageZoomShortcutStore.enabled);
			this.closeMoreMenu();
			this.setStatus(saveError
				? "倍率ショートカットを変更しましたが、ブラウザへ記憶できませんでした。"
				: `PageUp/PageDownで拡大・縮小：${this.pageZoomShortcutStore.enabled ? "オン" : "オフ"}`);
		});
	},

	syncViewerPageZoomShortcutMenu() {
		this.pageZoomShortcutMenuItem?.setAttribute("aria-checked", String(this.pageZoomShortcutStore?.enabled === true));
	},

	initializeViewerDebugModePreference() {
		const debugApi = window.CharacterToolsDebugMode;
		if (!this.debugModeMenuItem || !debugApi?.DebugModeStore) {
			if (this.debugModeMenuItem) this.debugModeMenuItem.disabled = true;
			console.warn("デバッグモードの共通基盤を読み込めませんでした。");
			return;
		}
		this.debugModeStore?.dispose?.();
		this.debugModeStore = new debugApi.DebugModeStore();
		this.debugModeUnsubscribe = this.debugModeStore.subscribe(change => {
			this.syncViewerDebugModeMenu();
			this.updatePreviewDisplayDebugState?.(change.enabled);
			if (change.source === "storage") {
				this.setStatus(`別画面の変更に合わせ、デバッグモードを${change.enabled ? "有効" : "無効"}にしました。`);
			}
		});
		const restored = this.debugModeStore.restore();
		if (restored.error) console.warn("デバッグモード設定を復元できませんでした。規定値を使用します。", restored.error);
		this.syncViewerDebugModeMenu();
		this.debugModeMenuItem.addEventListener("click", () => this.toggleViewerDebugMode());
	},

	isDebugModeEnabled() {
		return this.debugModeStore?.isEnabled?.() === true;
	},

	syncViewerDebugModeMenu() {
		this.debugModeMenuItem?.setAttribute("aria-checked", String(this.isDebugModeEnabled()));
	},

	toggleViewerDebugMode() {
		if (!this.debugModeStore) return false;
		const result = this.debugModeStore.setEnabled(!this.debugModeStore.isEnabled());
		this.closeMoreMenu?.();
		const state = result.enabled ? "有効" : "無効";
		if (result.error) {
			console.warn("デバッグモード設定を保存できませんでした。", result.error);
			this.setStatus(`デバッグモードを${state}にしました。この画面だけで有効です。`, "error");
		} else {
			this.setStatus(`デバッグモードを${state}にしました。`);
		}
		return true;
	},

	// 幅はプロジェクト単位で保持し、保存値がない場合は既定幅に戻します。
	restoreDockWidthPreference() {
		this.leftDockWidth = 320;
		this.rightDockWidth = 320;
		try {
			const saved = JSON.parse(window.localStorage.getItem(
				`character-viewer:dock-widths:v1:${this.projectStorageScope}`) || "null");
			if (saved?.version !== 1) return;
			if (Number.isFinite(saved.left)) this.leftDockWidth = Math.max(190, Math.min(480, saved.left));
			if (Number.isFinite(saved.right)) this.rightDockWidth = Math.max(260, Math.min(620, saved.right));
		} catch (error) {
			console.info("サイドバー幅を復元できませんでした。既定幅を使用します。", error);
		}
	},

	saveDockWidthPreference() {
		try {
			window.localStorage.setItem(`character-viewer:dock-widths:v1:${this.projectStorageScope}`, JSON.stringify({
				version: 1,
				left: this.leftDockWidth,
				right: this.rightDockWidth
			}));
			return true;
		} catch (error) {
			console.warn("サイドバー幅を保存できませんでした。", error);
			this.setStatus("サイドバー幅をブラウザへ保存できませんでした。");
			return false;
		}
	},

	// テーマファイルは任意ですわ。読込に失敗しても既定のグレー系配色のまま続行しますの
	async loadThemePalette() {
		try {
			const text = await this.loadThemeText("../viewer-theme.txt");
			this.themePalette = this.parseThemePalette(text);
			this.applyThemePalette();
		} catch (error) {
			// テーマファイルを配布しない構成も許可するため、画面上のエラーにはしませんわ
			this.themePalette = { light: Object.create(null), dark: Object.create(null) };
		}
	},

	// file://起動でも読めるXHRで、ルート直下の任意テーマファイルを取得しますわ
	loadThemeText(url) {
		return new Promise((resolve, reject) => {
			const request = new XMLHttpRequest();
			request.open("GET", url, true);
			request.onload = () => {
				if ((request.status >= 200 && request.status < 300) || (request.status === 0 && request.responseText)) {
					resolve(request.responseText);
				} else {
					reject(new Error(`テーマファイルを読み込めません: ${url}`));
				}
			};
			request.onerror = () => reject(new Error(`テーマファイルを読み込めません: ${url}`));
			request.send();
		});
	},

	// 形式は light.color1 = #RRGGBB のようなキー付きテキストですわ
	parseThemePalette(text) {
		const palette = { light: Object.create(null), dark: Object.create(null) };
		// 透明度付きカラーは背景との組み合わせで可読性を保証できないため、受け付けませんわ
		const colorPattern = /^(light|dark)\.(color[1-3])\s*=\s*(#[0-9a-f]{3}|#[0-9a-f]{6})\s*$/i;

		text.split(/\r?\n/).forEach((rawLine) => {
			const line = rawLine.trim();
			if (!line || line.startsWith(";") || line.startsWith("#")) return;
			const match = line.match(colorPattern);
			if (!match) return;

			const mode = match[1].toLowerCase();
			const colorKey = match[2].toLowerCase();
			// 重複時は先に書かれた有効値を使い、意図しない上書きを防ぎますわ
			if (palette[mode][colorKey]) return;
			palette[mode][colorKey] = match[3].toUpperCase();
		});

		return palette;
	},

	// 指定済みの色だけをCSS変数へ反映し、ない項目はスタイルシートの既定値へ任せますわ
	applyThemePalette() {
		const rootStyle = document.documentElement.style;
		["light", "dark"].forEach((mode) => {
			Object.entries(this.themePalette[mode]).forEach(([colorKey, color]) => {
				const colorNumber = colorKey.slice("color".length);
				rootStyle.setProperty(`--theme-${mode}-color-${colorNumber}`, color);
				if (colorKey === "color1") {
					rootStyle.setProperty(`--theme-${mode}-on-color-1`, this.getReadableColor(color));
				}
			});
		});
	},

	// 濃いアクセントには白、明るいアクセントには濃色を自動で合わせますわ
	getReadableColor(color) {
		const hex = color.slice(1);
		const compact = hex.length === 3;
		const red = parseInt(compact ? hex[0] + hex[0] : hex.slice(0, 2), 16);
		const green = parseInt(compact ? hex[1] + hex[1] : hex.slice(2, 4), 16);
		const blue = parseInt(compact ? hex[2] + hex[2] : hex.slice(4, 6), 16);
		const toLinear = (value) => {
			const channel = value / 255;
			return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
		};
		const luminance = 0.2126 * toLinear(red) + 0.7152 * toLinear(green) + 0.0722 * toLinear(blue);
		const whiteContrast = 1.05 / (luminance + 0.05);
		const darkContrast = (luminance + 0.05) / 0.05;
		return whiteContrast >= darkContrast ? "#FFFFFF" : "#1D2227";
	},

	restoreThemePreference() {
		try {
			const savedTheme = window.localStorage.getItem(this.themeStorageKey);
			if (["light", "dark", "system"].includes(savedTheme)) this.theme = savedTheme;
		} catch (error) {
			console.warn("テーマ設定を復元できませんでした。", error);
		}
		this.applyThemePreference(false);
	},

	applyThemePreference(shouldSave = false) {
		const effectiveTheme = this.theme === "system"
			? (this.systemThemeMediaQuery.matches ? "dark" : "light")
			: this.theme;
		document.documentElement.dataset.theme = effectiveTheme;
		this.themeMenuItems.forEach((item) => {
			item.setAttribute("aria-checked", String(item.dataset.themeSetting === this.theme));
		});
		if (!shouldSave) return;
		try {
			window.localStorage.setItem(this.themeStorageKey, this.theme);
		} catch (error) {
			console.warn("テーマ設定を保存できませんでした。", error);
		}
	},

	setTheme(theme) {
		if (!["light", "dark", "system"].includes(theme)) return;
		this.theme = theme;
		this.applyThemePreference(true);
	},

	initializeOutputSettingsCropImportModePreference() {
		this.outputSettingsCropImportModeStorageKey ||= "character-viewer:output-settings-crop-import-mode:v1";
		this.outputSettingsCropImportMode ||= "pixel";
		this.outputSettingsCropImportMenuItems = [
			...document.querySelectorAll("[data-output-settings-crop-import-mode]")
		];
		this.restoreOutputSettingsCropImportModePreference();
		this.outputSettingsCropImportMenuItems.forEach((item) => item.addEventListener("click", () => {
			this.setOutputSettingsCropImportMode(item.dataset.outputSettingsCropImportMode);
			this.closeMoreMenu?.();
		}));
		this.outputSettingsCropImportModeStorageListener = (event) => {
			if (event.key !== this.outputSettingsCropImportModeStorageKey) return;
			this.setOutputSettingsCropImportMode(event.newValue, false);
		};
		window.addEventListener("storage", this.outputSettingsCropImportModeStorageListener);
	},

	restoreOutputSettingsCropImportModePreference() {
		let savedMode = "pixel";
		try {
			savedMode = window.localStorage.getItem(this.outputSettingsCropImportModeStorageKey);
		} catch (error) {
			console.warn("出力設定の読込方法を復元できませんでした。", error);
		}
		this.setOutputSettingsCropImportMode(savedMode, false);
	},

	updateOutputSettingsCropImportModeMenu() {
		this.outputSettingsCropImportMenuItems?.forEach((item) => {
			item.setAttribute("aria-checked", String(
				item.dataset.outputSettingsCropImportMode === this.outputSettingsCropImportMode));
		});
	},

	setOutputSettingsCropImportMode(mode, shouldSave = true) {
		this.outputSettingsCropImportMode = this.normalizeOutputSettingsCropImportMode(mode);
		this.updateOutputSettingsCropImportModeMenu();
		if (!shouldSave) return true;
		try {
			window.localStorage.setItem(
				this.outputSettingsCropImportModeStorageKey, this.outputSettingsCropImportMode);
			return true;
		} catch (error) {
			console.warn("出力設定の読込方法を保存できませんでした。", error);
			this.setStatus?.("出力設定の読込方法をブラウザへ保存できませんでした。", "error");
			return false;
		}
	},

	// トリミングの入力方法は出力結果へ影響しないため、画面上の好みとしてだけ保存しますわ
	restoreCropInputModePreference() {
		try {
			const savedMode = window.localStorage.getItem(this.cropInputModeStorageKey);
			if (["rect", "margins"].includes(savedMode)) this.cropInputMode = savedMode;
		} catch (error) {
			console.warn("トリミング入力方法を復元できませんでした。", error);
		}
	},

	saveCropInputModePreference() {
		try {
			window.localStorage.setItem(this.cropInputModeStorageKey, this.cropInputMode);
		} catch (error) {
			console.warn("トリミング入力方法を保存できませんでした。", error);
		}
	},

	// パーツの見せ方は設定JSONへ含めず、このプロジェクトでの画面上の好みとして保持しますわ
	restorePartDisplayModePreference() {
		try {
			const savedMode = window.localStorage.getItem(this.partDisplayModeStorageKey);
			if (["thumbnail", "filename"].includes(savedMode)) this.partDisplayMode = savedMode;
		} catch (error) {
			console.warn("パーツ表示方式を復元できませんでした。", error);
		}
		this.updatePartDisplayModeButtons();
	},

	savePartDisplayModePreference() {
		try {
			window.localStorage.setItem(this.partDisplayModeStorageKey, this.partDisplayMode);
		} catch (error) {
			console.warn("パーツ表示方式を保存できませんでした。", error);
		}
	},

	setPartDisplayMode(mode) {
		if (!["thumbnail", "filename"].includes(mode) || mode === this.partDisplayMode) return;
		this.partDisplayMode = mode;
		this.savePartDisplayModePreference();
		this.updatePartDisplayModeButtons();
		if (this.config) this.createMenu();
	},

	updatePartDisplayModeButtons() {
		this.partDisplayButtons.forEach((button) => {
			const active = button.dataset.partDisplay === this.partDisplayMode;
			button.classList.toggle("is-active", active);
			button.setAttribute("aria-pressed", String(active));
		});
	},

	toggleMoreMenu() {
		const opening = !this.moreMenuPopover.classList.contains("is-open");
		if (opening) this.closePngSaveMenu?.();
		this.moreMenuPopover.classList.toggle("is-open", opening);
		if (opening) this.moreMenuPopover.style.setProperty("--more-menu-top", `${this.moreMenuPopover.getBoundingClientRect().top}px`);
		this.moreMenuButton.setAttribute("aria-expanded", String(opening));
	},

	closeMoreMenu() {
		this.moreMenuPopover.classList.remove("is-open");
		this.moreMenuButton.setAttribute("aria-expanded", "false");
	}
});
