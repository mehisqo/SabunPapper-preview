"use strict";

/*
 * sabunPepper Editor
 * プロジェクトの開始・終了。候補の検証と現在の下書き保存を済ませてから切り替えます。
 */
Object.assign(window.ConfigEditor.prototype, {
	async initializeProjectUI() {
		this.project = null;
		this.projectBusy = false;
		this.projectDirectoryStore = new window.CharacterProjectDirectoryStore.ProjectDirectoryStore({ access: window.CharacterProjectAccess });
		this.projectImageURLs = new Map();
		this.projectImagePending = new Set();
		this.editorRecentProjectRecords = new Map();
		const byId = id => document.getElementById(id);
		const menu = byId("editor-project-menu"), menuButton = byId("editor-project-history-menu-button");
		this.hideProjectMenu = () => { menu.hidden = true; menuButton.setAttribute("aria-expanded", "false"); };
		byId("editor-project-menu-button").addEventListener("click", () => this.pickEditorProject());
		menuButton.addEventListener("click", () => this.toggleEditorProjectMenu());
		document.addEventListener("pointerdown", event => { if (!event.target.closest("#editor-project-menu-wrap")) this.hideProjectMenu(); });
		menu.addEventListener("keydown", event => {
			const items = [...menu.querySelectorAll("button:not(:disabled)")];
			if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
				event.preventDefault();
				const current = items.indexOf(document.activeElement);
				items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length]?.focus();
			}
		});
		document.addEventListener("keydown", event => {
			if (event.key === "Escape" && !menu.hidden) { this.hideProjectMenu(); menuButton.focus(); }
			if ((!this.project || this.projectBusy || this.projectFileBusy || this.isLoadingCharacterFolder || this.characterChangePending) && (event.ctrlKey || event.metaKey) && ["s", "o", "z", "y"].includes(event.key.toLowerCase())) { event.preventDefault(); event.stopImmediatePropagation(); }
		}, true);
		byId("editor-start-open-project").addEventListener("click", () => this.pickEditorProject());
		byId("editor-close-project").addEventListener("click", () => this.closeEditorProject());
		byId("editor-clear-recent-projects").addEventListener("click", () => this.clearEditorRecentProjects());
		window.addEventListener("focus", () => {
			if (this.projectMode === "directory" && !this.projectBusy && (!menu.hidden || !this.project)) {
				void this.refreshEditorRecentProjects();
			}
		});
		// ファイルダイアログの待機中にプロジェクトを入れ替えないようにします。
		for (const name of ["exportConfig", "saveConfigDirect", "importConfig"]) {
			const original = this[name];
			this[name] = async (...args) => {
				if (!this.project || this.projectBusy || this.projectFileBusy || this.isLoadingCharacterFolder || this.characterChangePending) return;
				this.projectFileBusy = true;
				this.updateEditorIOAvailability();
				try { return await original.apply(this, args); } finally { this.projectFileBusy = false; this.updateEditorIOAvailability(); }
			};
		}
		this.setEditorProjectScreen("loading");
		try {
			this.projectMode = (await window.CharacterProjectAccess.detectMode(location.href)).mode;
			byId("editor-project-menu-wrap").hidden = this.projectMode !== "directory";
			if (this.projectMode === "bundled") {
				try { await this.openEditorProject(window.CharacterProjectAccess.createURLSource(new URL("../", location.href))); }
				catch (error) { await this.fallbackBundledProjectToDirectory(error); }
			}
			else {
				this.setEditorProjectScope("directory:unopened");
				this.restoreEditorProjectView();
				await this.restoreEditorProjectPicker();
				this.setEditorProjectScreen("empty");
			}
		} catch (error) { this.setEditorProjectScreen("error", window.CharacterProjectAccess.describeError(error)); }
	},

	async toggleEditorProjectMenu() {
		const menu = document.getElementById("editor-project-menu");
		const button = document.getElementById("editor-project-history-menu-button");
		if (!menu.hidden) { this.hideProjectMenu(); return; }
		menu.hidden = false;
		button.setAttribute("aria-expanded", "true");
		this.renderEditorRecentProjectMessage("履歴を読み込んでいます…");
		await this.refreshEditorRecentProjects();
		if (!menu.hidden) menu.querySelector("button:not(:disabled)")?.focus();
	},

	renderEditorRecentProjectMessage(message) {
		document.getElementById("editor-recent-project-list").replaceChildren();
		const messageElement = document.getElementById("editor-recent-project-message");
		messageElement.textContent = message;
		messageElement.hidden = false;
		document.getElementById("editor-clear-recent-projects").disabled = true;
	},

	renderEditorStartRecentProjectMessage(message) {
		const list = document.getElementById("editor-start-recent-project-list");
		list.replaceChildren();
		list.classList.remove("two-column-eligible");
		const messageElement = document.getElementById("editor-start-recent-project-message");
		messageElement.textContent = message;
		messageElement.hidden = false;
	},

	async refreshEditorRecentProjects() {
		const refreshToken = this.editorRecentRefreshToken = (this.editorRecentRefreshToken || 0) + 1;
		try {
			const records = await this.projectDirectoryStore.listRecent();
			if (refreshToken !== this.editorRecentRefreshToken) return;
			this.editorRecentProjectRecords = new Map(records.map(record => [this.projectDirectoryStore.scopeFromId(record.id), record]));
			const createButton = (record, index, forMenu) => {
				const button = document.createElement("button");
				button.type = "button";
				button.className = forMenu ? "editor-recent-project-item" : "editor-start-recent-project-item";
				if (forMenu) button.setAttribute("role", "menuitem");
				button.dataset.scope = this.projectDirectoryStore.scopeFromId(record.id);
				const name = document.createElement("span");
				name.className = "editor-recent-project-name";
				name.textContent = `${index === 0 ? "前回：" : ""}${record.projectName || "名称未設定"}`;
				const folder = document.createElement("span");
				folder.className = "editor-recent-project-folder";
				folder.textContent = record.folderName || record.handle?.name || "フォルダ名不明";
				button.append(name, folder);
				button.title = `${record.projectName || "名称未設定"}（${folder.textContent}）`;
				button.addEventListener("click", () => this.openEditorRecentProject(button.dataset.scope));
				return button;
			};
			document.getElementById("editor-recent-project-list").replaceChildren(...records.map((record, index) => createButton(record, index, true)));
			const startList = document.getElementById("editor-start-recent-project-list");
			startList.replaceChildren(...records.map((record, index) => createButton(record, index, false)));
			startList.classList.toggle("two-column-eligible", records.length > 5);
			const message = document.getElementById("editor-recent-project-message");
			message.textContent = records.length ? "" : "履歴はありません";
			message.hidden = records.length > 0;
			const startMessage = document.getElementById("editor-start-recent-project-message");
			startMessage.textContent = records.length ? "" : "履歴はありません";
			startMessage.hidden = records.length > 0;
			document.getElementById("editor-clear-recent-projects").disabled = records.length === 0;
		} catch (error) {
			if (refreshToken !== this.editorRecentRefreshToken) return;
			console.warn("最近開いたプロジェクトを読み込めませんでした。", error);
			this.editorRecentProjectRecords.clear();
			this.renderEditorRecentProjectMessage("履歴を読み込めませんでした");
			this.renderEditorStartRecentProjectMessage("履歴を読み込めませんでした");
		}
	},

	async rememberSuccessfulEditorProject(handle) {
		this.lastProjectDirectoryHandle = handle;
		try { sessionStorage.setItem("character-editor:last-project-picker-scope", this.project.scope); }
		catch { /* 記憶できない環境でも、この画面内では保持します。 */ }
		try {
			await this.projectDirectoryStore.recordSuccessfulOpen(this.project.scope, {
				projectName: this.project.settings.projectName,
				folderName: handle.name
			});
		} catch (error) {
			console.warn("最近開いたプロジェクトへ記録できませんでした。", error);
			this.showMessage(`プロジェクトは開きましたが、最近開いた履歴を保存できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
	},

	async openEditorRecentProject(scope) {
		if (this.projectMode !== "directory" || this.projectBusy || this.projectFileBusy || this.isLoadingCharacterFolder || this.characterChangePending) return;
		const record = this.editorRecentProjectRecords.get(scope);
		const handle = record?.handle;
		try {
			const permission = window.CharacterProjectAccess.requestDirectoryReadPermission(handle);
			this.hideProjectMenu();
			this.projectBusy = true;
			this.showMessage("フォルダの読み取り許可を確認しています…");
			await permission;
			if (!await this.openEditorProject(window.CharacterProjectAccess.createDirectorySource(handle), scope)) return;
			await this.rememberSuccessfulEditorProject(handle);
		} catch (error) {
			this.hideProjectMenu();
			if (this.project) this.showMessage(`プロジェクトを開けません: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			else this.setEditorProjectScreen("error", window.CharacterProjectAccess.describeError(error));
			if (error.code === "DIRECTORY_PERMISSION_TIMEOUT") return;
			if (window.confirm(`最近開いたプロジェクトを開けませんでした。\n${window.CharacterProjectAccess.describeError(error)}\n\nこの項目を履歴から外しますか？`)) {
				try {
					await this.projectDirectoryStore.removeFromRecent(scope);
					await this.refreshEditorRecentProjects();
					this.showMessage("開けなかった項目を最近開いた履歴から外しました。内部のプロジェクトIDは維持しています。");
				} catch (removeError) {
					this.showMessage(`履歴から外せませんでした：${window.CharacterProjectAccess.describeError(removeError)}`, "error");
				}
			}
		} finally {
			this.projectBusy = false;
			if (this.project) this.setEditorProjectScreen("ready");
		}
	},

	async clearEditorRecentProjects() {
		const button = document.getElementById("editor-clear-recent-projects");
		if (this.projectBusy || button.disabled) return;
		if (!window.confirm("最近開いたプロジェクトの履歴を消去しますか？\n下書きやプリセット、内部のプロジェクトIDは削除されません。")) return;
		try {
			const count = await this.projectDirectoryStore.clearRecent();
			await this.refreshEditorRecentProjects();
			this.showMessage(`最近開いたプロジェクトの履歴を${count}件消去しました。`);
		} catch (error) {
			this.showMessage(`最近開いた履歴を消去できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
	},

	async fallbackBundledProjectToDirectory(error) {
		console.error("同梱プロジェクトを開けなかったため、フォルダ選択モードへ切り替えます。", error);
		this.releaseEditorSession();
		this.previewUrlsByFolder?.forEach(urls => urls.forEach(url => URL.revokeObjectURL(url)));
		this.projectImageURLs?.forEach(url => URL.revokeObjectURL(url));
		this.projectMode = "directory";
		this.project = null; this.projectSource = null; this.projectSettings = null; this.currentFolder = "";
		this.currentConfigFileState = "present";
		this.previewUrls = new Map(); this.previewUrlsByFolder = new Map();
		this.selectedPartFiles = new Map(); this.selectedPartFilesByFolder = new Map();
		this.projectImageURLs = new Map(); this.projectImagePending = new Set();
		this.initialPreviewToken++; this.initialPreviewImageCache.clear(); this.initialPreviewSignature = "";
		this.setEditorProjectScope("directory:unopened");
		this.restoreEditorProjectView(); this.resetConfig(); this.render({ scroll: "reset" }); this.updateHistoryControls();
		this.concurrentEditorWarningElement.hidden = true;
		await this.restoreEditorProjectPicker();
		document.getElementById("editor-project-menu-wrap").hidden = false;
		this.setEditorProjectScreen("empty");
		const reason = window.CharacterProjectAccess.describeError(error).replace(/\s+/g, " ").trim();
		this.showMessage(`同梱プロジェクトを開けなかったため、フォルダ選択モードへ切り替えました：${reason}`, "error");
	},

	setEditorProjectScreen(state, error = "") {
		const previousState = this.editorProjectScreenState;
		this.editorProjectScreenState = state;
		const ready = state === "ready", loading = state === "loading";
		if (!ready) { this.resetPreviewPartHit?.(); this.editorPreviewPartHitSources = []; }
		document.body.classList.toggle("editor-project-empty", !ready);
		document.getElementById("editor-project-start").hidden = ready;
		document.getElementById("editor-project-start").setAttribute("aria-busy", String(loading));
		document.getElementById("editor-project-title").textContent = loading ? "プロジェクトを読み込んでいます…" : error ? "プロジェクトを開けませんでした" : "プロジェクトを開いてください";
		document.getElementById("editor-project-description").textContent = error || (loading ? "設定と画像を読み込んでいます。しばらくお待ちください。" : "character-folders.txt があるプロジェクトのルートフォルダを選択してください。");
		document.getElementById("editor-start-open-project").hidden = this.projectMode !== "directory" || loading || ready;
		const showRecent = this.projectMode === "directory" && !loading && !ready;
		document.getElementById("editor-start-recent-projects").hidden = !showRecent;
		if (showRecent && (state !== previousState || !document.getElementById("editor-start-recent-project-list").childElementCount)) {
			this.renderEditorStartRecentProjectMessage("履歴を読み込んでいます…");
			void this.refreshEditorRecentProjects();
		}
		this.updateEditorIOAvailability();
		document.getElementById("editor-close-project").disabled = !this.project || loading;
		if (ready) {
			// 読み込み中は左パネルが非表示で合成プレビューの幅を取得できないため、
			// 表示へ切り替わった次の描画時に確定した幅でCanvasを描き直します。
			requestAnimationFrame(() => {
				if (this.editorProjectScreenState === "ready") this.renderPreviewCanvases();
			});
		}
		if (!ready) {
			if (!this.project) this.folderSelect.replaceChildren(new Option(loading ? "読み込み中…" : "プロジェクト未選択", ""));
			this.showMessage(error || (loading ? "プロジェクトを読み込んでいます…" : "プロジェクトを開いてください。"), error ? "error" : "");
		}
	},

	updateEditorIOAvailability() {
		const ready = this.editorProjectScreenState === "ready";
		const locked = Boolean(this.editorProjectScreenState === "loading" || this.projectFileBusy || this.isLoadingCharacterFolder || this.characterChangePending);
		this.editorShell.inert = locked;
		for (const selector of [".editing-command-group", ".app-history-controls", ".app-layer-view-controls"]) document.querySelector(selector).inert = locked;
		this.folderSelect.disabled = !ready || locked;
		// 未読込時もカーソル位置から一時ガイドを探せるよう、操作だけを無効にする。
		for (const button of document.querySelectorAll("#import-config-btn, .config-save-command button, .app-layer-view-group button")) {
			button.disabled = !ready;
		}
		this.updateCommandAvailability();
		this.updateHistoryControls();
		this.updateConfigSaveCommand?.();
	},

	async restoreEditorProjectPicker() {
		try {
			const scope = sessionStorage.getItem("character-editor:last-project-picker-scope");
			if (!scope?.startsWith("directory:")) return;
			const record = await this.projectDirectoryStore.getRecord(scope);
			this.lastProjectDirectoryHandle = record?.handle || null;
		} catch { /* 起点だけの復元失敗は、フォルダ選択を妨げません。 */ }
	},

	async editorDirectoryScope(handle) {
		return this.projectDirectoryStore.getOrCreateScope(handle);
	},

	async pickEditorProject() {
		if (this.projectMode !== "directory" || this.projectBusy || this.projectFileBusy || this.isLoadingCharacterFolder || this.characterChangePending) return;
		this.hideProjectMenu(); this.projectBusy = true;
		try {
			if (typeof window.showDirectoryPicker !== "function") throw new Error("フォルダ選択に対応したChromeまたはEdgeで開いてください。");
			let startIn = "documents";
			if (this.lastProjectDirectoryHandle) {
				try {
					if (await this.lastProjectDirectoryHandle.queryPermission({ mode: "read" }) === "granted") {
						const entries = this.lastProjectDirectoryHandle.entries();
						try { await entries.next(); startIn = this.lastProjectDirectoryHandle; } finally { await entries.return?.(); }
					}
				} catch { /* 前回のフォルダが失われていればドキュメントへ戻します。 */ }
			}
			const handle = await window.showDirectoryPicker({ mode: "read", startIn });
			if (!await this.openEditorProject(window.CharacterProjectAccess.createDirectorySource(handle))) return;
			await this.rememberSuccessfulEditorProject(handle);
		} catch (error) {
			if (error.name !== "AbortError") {
				if (this.project) this.showMessage(`プロジェクトを開けません: ${window.CharacterProjectAccess.describeError(error)}`, "error");
				else this.setEditorProjectScreen("error", window.CharacterProjectAccess.describeError(error));
			}
		} finally { this.projectBusy = false; if (this.project) this.setEditorProjectScreen("ready"); }
	},

	setEditorProjectScope(scope) {
		this.projectStorageScope = scope;
		this.draftStorageKeyPrefix = `editor-draft:${scope}:`;
		this.lastOpenedFolderStorageKey = `editor-last-folder:${scope}`;
		this.configSaveHandleStorageKey = `last-config-export:${scope}`;
		this.configSavePickerId = `character-config-${this.createProjectScopeHash()}`;
		this.editorSessionKeyPrefix = `character-config-editor:active-session:${scope}:`;
		this.layerCardLayoutStorageKey = `character-config-editor:layer-card-view:${scope}`;
		this.themeStorageKey = `character-config-editor:theme:${scope}`;
		this.lastConfigSaveHandle = null;
		this.diskConfigBaselines = new Map();
		this.historyByFolder = new Map(); this.historyTextEdit = null;
		this.draftIgnoredSignature = null; this.draftStorageFailureReported = false;
	},

	restoreEditorProjectView() {
		// 記録のない項目へ、直前のプロジェクトの値を持ち越さないよう初期化します。
		this.theme = "system"; this.layerCardLayout = "side"; this.layerCardMaxColumns = 1;
		this.settingsDockWidth = 350; this.layerNavigatorWidth = 250;
		this.settingsDockCollapsed = false; this.layerNavigatorCollapsed = false;
		this.restoreThemePreference(); this.restoreLayerCardViewPreferences();
		this.applyDockPreferences(); this.applyLayerCardViewPreferences();
	},

	createCharacterFolderOption(entry) {
		const suffix = entry.configState === "missing" ? "（config.json 未作成）" : "";
		return new Option(`${entry.folder}${suffix}`, entry.folder);
	},

	updateCharacterFolderOption(folder, missing) {
		const entry = this.project?.characters.find(item => item.folder === folder);
		if (!entry) return;
		entry.configState = missing ? "missing" : "ready";
		const option = [...this.folderSelect.options].find(item => item.value === folder);
		if (option) option.textContent = this.createCharacterFolderOption(entry).textContent;
	},

	async openEditorProject(source, registeredScope = "") {
		this.setEditorProjectScreen("loading");
		const previous = { ...this };
		let committed = false;
		try {
			const api = window.CharacterProjectAccess, project = await api.loadProject(source, { allowMissingConfig: true });
			if (!project.usable) throw new Error("利用可能なキャラクターがありません。\n" + project.issues.map(issue => window.CharacterProjectAccess.formatProjectIssue(issue)).join("\n"));
			const previewZoomSteps = await window.CharacterPreviewZoom.loadSteps(source);
			const scope = source.kind === "bundled" ? encodeURIComponent(source.rootURL) : registeredScope || await this.editorDirectoryScope(source.handle);
			if (this.project?.scope === scope) return true;
			if (!await this.confirmDraftSaveBeforeLeaving("保存せずに切り替える")) return false;
			this.releaseEditorSession(); committed = true;
			this.project = { ...project, scope }; this.projectSource = source; this.projectSettings = project.settings;
			this.editorPreviewZoomSteps = previewZoomSteps;
			this.editorPreviewWheelDelta = 0;
			this.setEditorProjectScope(scope);
			this.restoreEditorProjectView();
			this.currentFolder = ""; this.currentConfigFileState = "present";
			this.previewUrls = new Map(); this.previewUrlsByFolder = new Map(); this.projectImageURLs = new Map(); this.projectImagePending = new Set();
			this.selectedPartFiles = new Map(); this.selectedPartFilesByFolder = new Map();
			this.initialPreviewImageCache = new Map(); this.initialPreviewSignature = ""; this.initialPreviewToken++;
			await this.restoreLastConfigSaveHandle();
			await this.loadLayerTemplates();
			const folders = project.characters.map(entry => entry.folder);
			this.folderSelect.replaceChildren(...project.characters.map(entry => this.createCharacterFolderOption(entry)));
			const folder = await this.getLastOpenedFolder(folders) || folders[0];
			if (!await this.loadCharacterFolder(folder)) throw new Error("キャラクターを読み込めませんでした。");
			previous.previewUrlsByFolder?.forEach(urls => urls.forEach(url => URL.revokeObjectURL(url)));
			previous.projectImageURLs?.forEach(url => URL.revokeObjectURL(url));
			if (project.issues.length) this.showMessage(project.issues.map(issue => window.CharacterProjectAccess.formatProjectIssue(issue)).join(" / "), "error");
			return true;
		} catch (error) {
			if (committed) {
				this.releaseEditorSession();
				this.previewUrlsByFolder?.forEach(urls => urls.forEach(url => URL.revokeObjectURL(url)));
				this.projectImageURLs?.forEach(url => URL.revokeObjectURL(url));
				Object.assign(this, previous);
				// releaseEditorSessionで停止したタイマーIDは再利用しません。
				this.editorSessionHeartbeatTimer = null; this.activeEditorSessionFolder = "";
				this.applyThemePreference(false); this.applyDockPreferences(); this.applyLayerCardViewPreferences();
				if (this.project) {
					this.folderSelect.replaceChildren(...this.project.characters.map(entry => this.createCharacterFolderOption(entry)));
					this.folderSelect.value = this.currentFolder; this.render({ scroll: "reset" }); this.activateEditorSession(this.currentFolder);
				}
			}
			throw error;
		} finally { if (this.project) this.setEditorProjectScreen("ready"); }
	},

	async closeEditorProject() {
		if (!this.project || this.projectMode !== "directory" || this.projectBusy || this.projectFileBusy || this.isLoadingCharacterFolder || this.characterChangePending) return;
		this.hideProjectMenu(); this.projectBusy = true;
		try {
			if (!await this.confirmDraftSaveBeforeLeaving("保存せずに閉じる")) return;
			this.releaseEditorSession();
			this.previewUrlsByFolder.forEach(urls => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); });
			this.previewUrlsByFolder.clear(); this.previewUrls.clear();
			this.selectedPartFilesByFolder.clear(); this.selectedPartFiles.clear();
			this.projectImageURLs.forEach(url => URL.revokeObjectURL(url)); this.projectImageURLs.clear();
			this.initialPreviewToken++; this.initialPreviewImageCache.clear(); this.initialPreviewSignature = "";
			this.project = null; this.projectSource = null; this.projectSettings = null; this.currentFolder = "";
			this.editorPreviewZoomSteps = [];
			this.currentConfigFileState = "present";
			this.setEditorProjectScope("directory:unopened"); this.restoreEditorProjectView(); this.resetConfig(); this.render({ scroll: "reset" });
			this.updateHistoryControls();
			this.concurrentEditorWarningElement.hidden = true;
			this.setEditorProjectScreen("empty");
		} catch (error) { this.showMessage(window.CharacterProjectAccess.describeError(error), "error"); }
		finally { this.projectBusy = false; }
	}
});
