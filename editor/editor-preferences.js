"use strict";

/*
 * sabunPepper Editor
 * このファイルは、テーマ・ドック・レイヤーカード表示など、作業環境ごとの見た目設定を担当します。
 */

Object.assign(window.ConfigEditor.prototype, {
	initializeEditorJsonFormatPreference() {
		const store = window.CharacterJsonFormat.store;
		const items = [...document.querySelectorAll("#app-more-menu-popover [data-json-format]")];
		const sync = () => items.forEach(item => item.setAttribute("aria-checked", String(item.dataset.jsonFormat === store.mode)));
		const restored = store.restore();
		if (restored.error) console.warn("設定ファイルのインデント設定を復元できませんでした。", restored.error);
		store.subscribe(sync);
		sync();
		items.forEach(item => item.addEventListener("click", () => {
			const result = store.setMode(item.dataset.jsonFormat);
			this.closeMoreMenu();
			this.showMessage(result.error ? "設定ファイルのインデントを変更しましたが、ブラウザへ記憶できませんでした。" : `設定ファイルのインデント：${item.textContent.trim()}`, result.error ? "error" : "");
		}));
	},

	initializeEditorFileSaveMethodPreference() {
		this.downloadSaveMenuItem = document.getElementById("editor-download-save-menu-item");
		this.fileSaveMethodStore = new window.CharacterFileSaveMethod.FileSaveMethodStore();
		const restored = this.fileSaveMethodStore.restore();
		if (restored.error) console.warn("ファイル保存方法の設定を復元できませんでした。", restored.error);
		this.fileSaveMethodStore.subscribe(() => this.syncEditorFileSaveMethodMenu());
		this.syncEditorFileSaveMethodMenu();
		this.downloadSaveMenuItem.addEventListener("click", () => {
			const result = this.fileSaveMethodStore.setEnabled(!this.fileSaveMethodStore.isEnabled());
			this.closeMoreMenu();
			this.showMessage(result.error
				? "保存方法を変更しましたが、ブラウザへ記憶できませんでした。"
				: `保存先選択の代わりにダウンロード：${result.enabled ? "オン" : "オフ"}`, result.error ? "error" : "");
		});
	},

	syncEditorFileSaveMethodMenu() {
		this.downloadSaveMenuItem?.setAttribute("aria-checked", String(this.fileSaveMethodStore?.isEnabled() === true));
	},

	useDownloadInsteadOfSavePicker() {
		return this.fileSaveMethodStore?.isEnabled() === true;
	},

	initializeEditorDebugModePreference() {
		this.debugModeMenuItem = document.getElementById("editor-debug-mode-menu-item");
		const debugApi = window.CharacterToolsDebugMode;
		if (!this.debugModeMenuItem || !debugApi?.DebugModeStore) {
			if (this.debugModeMenuItem) this.debugModeMenuItem.disabled = true;
			console.warn("デバッグモードの共通基盤を読み込めませんでした。");
			return;
		}
		this.debugModeStore?.dispose?.();
		this.debugModeStore = new debugApi.DebugModeStore();
		this.debugModeUnsubscribe = this.debugModeStore.subscribe(change => {
			this.syncEditorDebugModeMenu();
			this.updateEditorPreviewDisplayDebugState?.(change.enabled);
			if (change.source === "storage") {
				this.showMessage(`別画面の変更に合わせ、デバッグモードを${change.enabled ? "有効" : "無効"}にしました。`);
			}
		});
		const restored = this.debugModeStore.restore();
		if (restored.error) console.warn("デバッグモード設定を復元できませんでした。規定値を使用します。", restored.error);
		this.syncEditorDebugModeMenu();
		this.updateEditorPreviewDisplayDebugState?.(restored.enabled);
		this.debugModeMenuItem.addEventListener("click", () => this.toggleEditorDebugMode());
	},

	isDebugModeEnabled() {
		return this.debugModeStore?.isEnabled?.() === true;
	},

	syncEditorDebugModeMenu() {
		this.debugModeMenuItem?.setAttribute("aria-checked", String(this.isDebugModeEnabled()));
	},

	toggleEditorDebugMode() {
		if (!this.debugModeStore) return false;
		const result = this.debugModeStore.setEnabled(!this.debugModeStore.isEnabled());
		this.closeMoreMenu?.();
		const state = result.enabled ? "有効" : "無効";
		if (result.error) {
			console.warn("デバッグモード設定を保存できませんでした。", result.error);
			this.showMessage(`デバッグモードを${state}にしました。この画面だけで有効です。`, "error");
		} else {
			this.showMessage(`デバッグモードを${state}にしました。`);
		}
		return true;
	},

	// プロジェクトをコピーして別の場所で使っても、ブラウザ内の設定が混ざらない識別子ですわ
	createProjectStorageScope() {
		const projectRoot = new URL("../", window.location.href);
		projectRoot.search = "";
		projectRoot.hash = "";
		return encodeURIComponent(projectRoot.href);
	},

	// File System Access API用に、URL識別子から短い安定IDを作りますの
	createProjectScopeHash() {
		let hash = 0x811c9dc5;
		for (const character of this.projectStorageScope) {
			hash ^= character.codePointAt(0);
			hash = Math.imul(hash, 0x01000193);
		}
		return (hash >>> 0).toString(36);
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
			const selected = item.dataset.themeSetting === this.theme;
			item.setAttribute("aria-checked", String(selected));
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

	restoreLayerCardViewPreferences() {
		try {
			let savedText = window.localStorage.getItem(this.layerCardLayoutStorageKey);
			// 旧版の共通キーは、最初の一度だけ現在のプロジェクトへ引き継ぎますわ
			if (savedText === null && this.projectMode === "bundled") {
				savedText = window.localStorage.getItem(this.legacyLayerCardLayoutStorageKey);
				if (savedText !== null) {
					window.localStorage.setItem(this.layerCardLayoutStorageKey, savedText);
					window.localStorage.removeItem(this.legacyLayerCardLayoutStorageKey);
				}
			}
			const saved = JSON.parse(savedText || "{}");
			if (["side", "stack"].includes(saved.layout)) this.layerCardLayout = saved.layout;
			if ([1, 2, 3].includes(saved.maxColumns)) this.layerCardMaxColumns = saved.maxColumns;
			if (typeof saved.settingsDockCollapsed === "boolean") this.settingsDockCollapsed = saved.settingsDockCollapsed;
			if (typeof saved.layerNavigatorCollapsed === "boolean") this.layerNavigatorCollapsed = saved.layerNavigatorCollapsed;
			if (Number.isFinite(saved.settingsDockWidth)) this.settingsDockWidth = Math.max(260, Math.min(520, saved.settingsDockWidth));
			if (Number.isFinite(saved.layerNavigatorWidth)) this.layerNavigatorWidth = Math.max(200, Math.min(520, saved.layerNavigatorWidth));
		} catch (error) {
			console.warn("レイヤーカード表示設定を復元できませんでした。", error);
		}
	},

	applyLayerCardViewPreferences(shouldSave = false) {
		this.layersList.dataset.layout = this.layerCardLayout;
		this.layersList.dataset.maxColumns = String(this.layerCardMaxColumns);
		this.layerLayoutButtons.forEach((button) => {
			const selected = button.dataset.layerLayout === this.layerCardLayout;
			button.classList.toggle("is-selected", selected);
			button.setAttribute("aria-pressed", String(selected));
		});
		this.layerColumnButtons.forEach((button) => {
			const selected = Number(button.dataset.layerColumns) === this.layerCardMaxColumns;
			button.classList.toggle("is-selected", selected);
			button.setAttribute("aria-pressed", String(selected));
		});
		this.updateLayerGridColumns();
		requestAnimationFrame(() => this.updateLayerGridColumns());
		if (!shouldSave) return;
		this.saveEditorViewPreferences();
	},

	saveEditorViewPreferences() {
		try {
			window.localStorage.setItem(this.layerCardLayoutStorageKey, JSON.stringify({
				layout: this.layerCardLayout,
				maxColumns: this.layerCardMaxColumns,
				settingsDockCollapsed: this.settingsDockCollapsed,
				layerNavigatorCollapsed: this.layerNavigatorCollapsed,
				settingsDockWidth: this.settingsDockWidth,
				layerNavigatorWidth: this.layerNavigatorWidth
			}));
		} catch (error) {
			console.warn("エディター表示設定を保存できませんでした。", error);
		}
	},

	applyDockPreferences() {
		this.updateDockWidths();
		this.setSettingsPanelCollapsed(this.settingsDockCollapsed, false);
		this.setLayerNavigatorCollapsed(this.layerNavigatorCollapsed, false);
	},

	initializeDockResizers() {
		this.settingsDockResizer.addEventListener("pointerdown", (event) => this.startDockResize(event, "settings"));
		this.navigatorDockResizer.addEventListener("pointerdown", (event) => this.startDockResize(event, "navigator"));
	},

	updateDockWidths() {
		this.editorShell.style.setProperty("--settings-dock-width", `${this.settingsDockWidth}px`);
		this.editorShell.style.setProperty("--navigator-dock-width", `${this.layerNavigatorWidth}px`);
		this.settingsDockResizer.hidden = this.settingsPanel.classList.contains("is-collapsed");
		this.navigatorDockResizer.hidden = this.layerNavigator.classList.contains("is-collapsed");
	},

	startDockResize(event, side) {
		if (event.button !== 0) return;
		this.endDockResize?.();
		event.preventDefault();
		const handle = event.currentTarget;
		handle?.classList.add("is-resizing");
		const startX = event.clientX;
		const startWidth = side === "settings" ? this.settingsDockWidth : this.layerNavigatorWidth;
		const move = (moveEvent) => {
			if (moveEvent.pointerId !== event.pointerId) return;
			const width = side === "settings" ? startWidth + moveEvent.clientX - startX : startWidth - moveEvent.clientX + startX;
			if (side === "settings") this.settingsDockWidth = Math.max(260, Math.min(520, width));
			else this.layerNavigatorWidth = Math.max(200, Math.min(520, width));
			this.updateDockWidths();
			this.updateLayerGridColumns();
		};
		const end = (endEvent) => {
			if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			window.removeEventListener("blur", end);
			this.endDockResize = null;
			handle?.classList.remove("is-resizing");
			this.saveEditorViewPreferences();
		};
		this.endDockResize = end;
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
		window.addEventListener("blur", end);
	},

	updateLayerGridColumns() {
		const availableWidth = this.layersList.clientWidth;
		// 左右分割は設定欄とパーツ欄を保つため、少し広めの最小幅を使いますわ
		const minimumCardWidth = this.layerCardLayout === "side" ? 460 : 285;
		const gap = 10;
		const fittingColumns = Math.max(1, Math.floor((availableWidth + gap) / (minimumCardWidth + gap)));
		const actualColumns = Math.min(this.layerCardMaxColumns, fittingColumns);
		this.layersList.style.setProperty("--layer-card-columns", String(actualColumns));
	}
});
