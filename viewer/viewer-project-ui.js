"use strict";

/*
 * sabunPepper Viewer
 * プロジェクトの開始・終了とキャラクター切替を担当します。
 * 読み込みは候補側で完了させてから切り替え、キャンセルや素材不正で現在の作業を壊しません。
 */
class ViewerProjectController {
	constructor() {
		this.api = window.CharacterProjectAccess;
		this.directoryStore = new window.CharacterProjectDirectoryStore.ProjectDirectoryStore({ access: this.api });
		this.select = document.getElementById("character-select");
		this.openProjectButton = document.getElementById("project-menu-button");
		this.menuButton = document.getElementById("project-history-menu-button");
		this.menu = document.getElementById("project-menu");
		this.recentProjectList = document.getElementById("recent-project-list");
		this.recentProjectMessage = document.getElementById("recent-project-message");
		this.startRecentProjectList = document.getElementById("start-recent-project-list");
		this.startRecentProjectMessage = document.getElementById("start-recent-project-message");
		this.clearRecentProjectsButton = document.getElementById("clear-recent-projects-button");
		this.recentProjectRecords = new Map();
		this.project = null; this.resources = null; this.busy = false;
		this.lastProjectDirectoryHandle = null;
	}

	async init() {
		try {
			const detection = await this.api.detectMode(location.href);
			this.mode = detection.mode;
			this.viewer = new window.CharacterViewer(null, this.mode === "bundled" ? null : "directory:unopened");
			if (this.mode === "directory") await this.restoreProjectPickerDirectory();
			this.bind(); this.showEmpty();
			if (this.mode === "bundled") this.showLoading();
			await this.viewer.viewerSaveHandleLoadPromise;
			if (this.mode === "bundled") {
				try { await this.openSource(this.api.createURLSource(new URL("../", location.href))); }
				catch (error) { await this.fallbackBundledProjectToDirectory(error); }
			}
			else if (detection.issues.length) this.viewer.setStatus("フォルダ選択モードです。同梱モード指定は未配置または読み取り不可です。");
		} catch (error) {
			if (!this.viewer) {
				this.mode = "error";
				this.viewer = new window.CharacterViewer(null, "directory:unopened");
				await this.viewer.viewerSaveHandleLoadPromise;
				this.bind(); this.showEmpty();
			}
			this.reportError(error);
		}
	}

	bind() {
		document.getElementById("project-menu-wrap").hidden = this.mode !== "directory";
		this.openProjectButton.addEventListener("click", () => { this.viewer.closePngSaveMenu?.(); this.pickProject(); });
		this.menuButton.addEventListener("click", () => this.toggleMenu());
		document.getElementById("start-open-project-button").addEventListener("click", () => this.pickProject());
		document.getElementById("close-project-button").addEventListener("click", () => this.closeProject());
		this.clearRecentProjectsButton.addEventListener("click", () => this.clearRecentProjects());
		window.addEventListener("focus", () => {
			if (this.mode === "directory" && !this.busy && (!this.menu.hidden || !this.project)) {
				void this.refreshRecentProjects();
			}
		});
		document.addEventListener("pointerdown", event => { if (!event.target.closest("#project-menu-wrap")) this.hideMenu(); });
		this.menu.addEventListener("keydown", event => {
			if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
			event.preventDefault();
			const items = [...this.menu.querySelectorAll("button:not(:disabled)")], current = items.indexOf(document.activeElement);
			const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
			items[next]?.focus();
		});
		document.addEventListener("keydown", event => {
			if (event.key === "Escape" && !this.menu.hidden) { this.hideMenu(); this.menuButton.focus(); }
			if (event.ctrlKey && event.shiftKey && !event.altKey && event.key.toLowerCase() === "s"
				&& !this.viewer.isPngFilenameShortcutSupported()) return;
			if ((this.busy || !this.project) && (event.ctrlKey || event.metaKey) && ["z", "y", "s", "o"].includes(event.key.toLowerCase())) {
				event.preventDefault(); event.stopImmediatePropagation();
			}
		}, true);
		this.select.addEventListener("change", () => this.selectCharacter(this.select.value));
		document.getElementById("reload-character-button").addEventListener("click", () => this.selectCharacter(this.viewer.characterFolder));
	}

	async fallbackBundledProjectToDirectory(error) {
		console.error("同梱プロジェクトを開けなかったため、フォルダ選択モードへ切り替えます。", error);
		this.mode = "directory";
		this.project = null;
		this.releaseResources(this.resources); this.resources = null;
		this.viewer.releaseViewerSession?.();
		this.viewer.config = null; this.viewer.characterFolder = "";
		this.viewer.projectSettings = null; this.viewer.projectCharacterFolders = [];
		this.viewer.clearCharacterLayers?.();
		this.viewer.statusCharacter.textContent = "";
		document.title = "sabunPepper Viewer";
		this.resetProjectState("directory:unopened");
		await this.restoreProjectPickerDirectory();
		document.getElementById("project-menu-wrap").hidden = false;
		this.showEmpty();
		const reason = window.CharacterProjectAccess.describeError(error).replace(/\s+/g, " ").trim();
		this.viewer.setStatus(`同梱プロジェクトを開けなかったため、フォルダ選択モードへ切り替えました：${reason}`, "error");
	}
	async toggleMenu() {
		this.viewer.closePngSaveMenu?.();
		if (!this.menu.hidden) { this.hideMenu(); return; }
		this.menu.hidden = false;
		this.menuButton.setAttribute("aria-expanded", "true");
		this.renderRecentProjectMessage("履歴を読み込んでいます…");
		await this.refreshRecentProjects();
		if (!this.menu.hidden) this.menu.querySelector("button:not(:disabled)")?.focus();
	}

	hideMenu() {
		this.menu.hidden = true;
		this.menuButton.setAttribute("aria-expanded", "false");
	}

	renderRecentProjectMessage(message) {
		this.recentProjectList.replaceChildren();
		this.recentProjectMessage.textContent = message;
		this.recentProjectMessage.hidden = false;
		this.clearRecentProjectsButton.disabled = true;
	}

	renderStartRecentProjectMessage(message) {
		this.startRecentProjectList.replaceChildren();
		this.startRecentProjectList.classList.remove("two-column-eligible");
		this.startRecentProjectMessage.textContent = message;
		this.startRecentProjectMessage.hidden = false;
	}

	async refreshRecentProjects() {
		const refreshToken = this.recentRefreshToken = (this.recentRefreshToken || 0) + 1;
		try {
			const records = await this.directoryStore.listRecent();
			if (refreshToken !== this.recentRefreshToken) return;
			this.recentProjectRecords = new Map(records.map(record => [this.directoryStore.scopeFromId(record.id), record]));
			const createButton = (record, index, forMenu) => {
				const button = document.createElement("button");
				button.type = "button";
				button.className = forMenu ? "recent-project-item" : "start-recent-project-item";
				if (forMenu) button.setAttribute("role", "menuitem");
				button.dataset.scope = this.directoryStore.scopeFromId(record.id);
				const name = document.createElement("span");
				name.className = "recent-project-name";
				name.textContent = `${index === 0 ? "前回：" : ""}${record.projectName || "名称未設定"}`;
				const folder = document.createElement("span");
				folder.className = "recent-project-folder";
				folder.textContent = record.folderName || record.handle?.name || "フォルダ名不明";
				button.append(name, folder);
				button.title = `${record.projectName || "名称未設定"}（${folder.textContent}）`;
				button.addEventListener("click", () => this.openRecentProject(button.dataset.scope));
				return button;
			};
			this.recentProjectList.replaceChildren(...records.map((record, index) => createButton(record, index, true)));
			this.startRecentProjectList.replaceChildren(...records.map((record, index) => createButton(record, index, false)));
			this.startRecentProjectList.classList.toggle("two-column-eligible", records.length > 5);
			this.recentProjectMessage.textContent = records.length ? "" : "履歴はありません";
			this.recentProjectMessage.hidden = records.length > 0;
			this.startRecentProjectMessage.textContent = records.length ? "" : "履歴はありません";
			this.startRecentProjectMessage.hidden = records.length > 0;
			this.clearRecentProjectsButton.disabled = records.length === 0;
		} catch (error) {
			if (refreshToken !== this.recentRefreshToken) return;
			console.warn("最近開いたプロジェクトを読み込めませんでした。", error);
			this.recentProjectRecords.clear();
			this.renderRecentProjectMessage("履歴を読み込めませんでした");
			this.renderStartRecentProjectMessage("履歴を読み込めませんでした");
		}
	}

	async rememberSuccessfulDirectoryProject(handle) {
		this.lastProjectDirectoryHandle = handle;
		try { sessionStorage.setItem("character-viewer:last-project-picker-scope", this.project.scope); }
		catch { /* 記憶できない環境でも、この画面内では保持します。 */ }
		try {
			await this.directoryStore.recordSuccessfulOpen(this.project.scope, {
				projectName: this.project.settings.projectName,
				folderName: handle.name
			});
		} catch (error) {
			console.warn("最近開いたプロジェクトへ記録できませんでした。", error);
			this.viewer.setStatus(`プロジェクトは開きましたが、最近開いた履歴を保存できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
	}

	async openRecentProject(scope) {
		if (this.mode !== "directory" || this.busy) return;
		if (this.viewer.settingsTransferBusy) {
			this.viewer.setStatus("設定ファイルの処理が完了してからプロジェクトを開いてください。");
			return;
		}
		const record = this.recentProjectRecords.get(scope);
		const handle = record?.handle;
		try {
			const permission = this.api.requestDirectoryReadPermission(handle);
			this.hideMenu();
			this.setBusy(true);
			this.viewer.setStatus("フォルダの読み取り許可を確認しています…");
			await permission;
			this.showLoading();
			await this.openSource(this.api.createDirectorySource(handle), scope);
			await this.rememberSuccessfulDirectoryProject(handle);
		} catch (error) {
			this.hideMenu();
			this.reportError(error);
			if (error.code === "DIRECTORY_PERMISSION_TIMEOUT") return;
			if (window.confirm(`最近開いたプロジェクトを開けませんでした。\n${window.CharacterProjectAccess.describeError(error)}\n\nこの項目を履歴から外しますか？`)) {
				try {
					await this.directoryStore.removeFromRecent(scope);
					await this.refreshRecentProjects();
					this.viewer.setStatus("開けなかった項目を最近開いた履歴から外しました。内部のプロジェクトIDは維持しています。");
				} catch (removeError) {
					this.viewer.setStatus(`履歴から外せませんでした：${window.CharacterProjectAccess.describeError(removeError)}`, "error");
				}
			}
		} finally {
			this.setBusy(false);
			if (this.project) this.showProject(); else this.showEmpty(false);
		}
	}

	async clearRecentProjects() {
		if (this.busy || this.clearRecentProjectsButton.disabled) return;
		if (!window.confirm("最近開いたプロジェクトの履歴を消去しますか？\n下書きやプリセット、内部のプロジェクトIDは削除されません。")) return;
		try {
			const count = await this.directoryStore.clearRecent();
			await this.refreshRecentProjects();
			this.viewer.setStatus(`最近開いたプロジェクトの履歴を${count}件消去しました。`);
		} catch (error) {
			this.viewer.setStatus(`最近開いた履歴を消去できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
	}

	setBusy(value) {
		this.busy = value; this.viewer.shell.inert = value;
		if (value) {
			this.disabledStates = [...document.querySelectorAll("button,input,select")].map(element => [element, element.disabled]);
			this.disabledStates.forEach(([element]) => { element.disabled = true; });
		} else {
			this.disabledStates?.forEach(([element, disabled]) => { if (element.isConnected) element.disabled = disabled; });
			this.disabledStates = null;
		}
	}

	async pickProject() {
		if (this.mode !== "directory" || this.busy) return;
		if (this.viewer.settingsTransferBusy) { this.viewer.setStatus("設定ファイルの処理が完了してからプロジェクトを開いてください。"); return; }
		this.hideMenu(); this.setBusy(true);
		try {
			if (typeof showDirectoryPicker !== "function") throw new Error("フォルダ選択に対応したChromeまたはEdgeで開いてください。");
			const startIn = await this.getProjectPickerStartDirectory();
			// 固定idのブラウザ記憶より、今回指定した起点を優先します。
			const handle = await showDirectoryPicker({ mode: "read", startIn });
			this.showLoading();
			await this.openSource(this.api.createDirectorySource(handle));
			await this.rememberSuccessfulDirectoryProject(handle);
		} catch (error) {
			if (error.name === "AbortError") {
				if (!this.project && this.projectScreenState === "loading") this.showEmpty();
				this.viewer.setStatus("フォルダ選択をキャンセルしました。");
			}
			else this.reportError(error);
		} finally {
			this.setBusy(false);
			if (this.project) this.showProject(); else this.showEmpty(false);
		}
	}

	async restoreProjectPickerDirectory() {
		// 再読込では選択起点だけ復元し、プロジェクト自体は自動で開きません。
		try {
			const scope = sessionStorage.getItem("character-viewer:last-project-picker-scope");
			if (!scope?.startsWith("directory:")) return;
			const record = await this.directoryStore.getRecord(scope);
			this.lastProjectDirectoryHandle = record?.handle || null;
		} catch { /* 起点の復元失敗はプロジェクトを開く操作を妨げません。 */ }
	}
	async getProjectPickerStartDirectory() {
		const handle = this.lastProjectDirectoryHandle;
		if (!handle) return "documents";
		try {
			// 全件走査せず、空フォルダも含めて現在アクセスできるかだけ確認します。
			if (await handle.queryPermission({ mode: "read" }) !== "granted") return "documents";
			const entries = handle.entries();
			try { await entries.next(); } finally { await entries.return?.(); }
			return handle;
		} catch { return "documents"; }
	}
	async getDirectoryScope(handle) {
		return this.directoryStore.getOrCreateScope(handle);
	}

	async prepareCharacter(project, folder) {
		const entry = project.characters.find(item => item.folder === folder);
		if (!entry) throw new Error("キャラクターが見つかりません。");
		const config = JSON.parse(await project.source.readText(this.api.resolvePath("config.json", folder)));
		this.api.validateConfig(config, folder);
		this.viewer.validateConfig.call({ config, isSupportedImageName: this.viewer.isSupportedImageName });
		const base = this.api.resolvePath(config.imagePath || "", folder);
		const files = new Set();
		for (const layer of config.layers) layer.files.forEach(file => files.add(file));
		const result = { config, folder, images: new Map(), urls: new Map(), imageStates: new Map(), originalSize: null };
		try {
			const byPath = new Map();
			for (const file of files) {
				// パス構文・ルート外参照は設定の不正なので、画像の欠落として握りつぶしません。
				const path = this.api.resolvePath(file, base);
				if (!byPath.has(path)) {
					const referenceStatus = window.CharacterPartReferenceCheck.isWithinFolder(path, folder) ? "local" : "external";
					let url = null;
					try {
						const blob = await project.source.readFile(path);
						url = URL.createObjectURL(blob);
						const image = await new Promise((resolve, reject) => {
							const candidate = new Image();
							const timer = setTimeout(() => { candidate.src = ""; reject(new Error("画像の読込がタイムアウトしました。")); }, 15000);
							candidate.onload = () => { clearTimeout(timer); resolve(candidate); };
							candidate.onerror = () => { clearTimeout(timer); reject(new Error("画像をデコードできません。")); };
							candidate.src = url;
						});
						byPath.set(path, { image, url, state: { status: referenceStatus, path, code: "OK", reason: "参照できます。" } });
					} catch (error) {
						if (url) URL.revokeObjectURL(url);
						const missing = error?.code === "NOT_FOUND";
						byPath.set(path, { state: {
							status: missing ? "missing" : "unverified", path,
							code: error?.code || "IMAGE_DECODE_FAILED",
							reason: missing ? "参照先のファイルが見つかりません。" : `画像を確認できません: ${window.CharacterProjectAccess.describeError(error)}`
						} });
					}
				}
				const loaded = byPath.get(path);
				result.imageStates.set(file, loaded.state);
				if (loaded.image) { result.images.set(file, loaded.image); result.urls.set(file, loaded.url); }
			}
			// 定義も読込可能な画像もない場合は、寸法不明の一覧だけを開きます。
			result.originalSize = this.viewer.getOriginalSize.call({ config, imageCache: result.images });
			if (result.originalSize && ![result.originalSize.width, result.originalSize.height].every(value => Number.isInteger(value) && value > 0)) {
				throw new Error("画像のサイズを取得できません。");
			}
			return result;
		} catch (error) { this.releaseResources(result); throw error; }
	}
	releaseResources(resources) { new Set(resources?.urls?.values() || []).forEach(url => URL.revokeObjectURL(url)); }
	flushDrafts() {
		if (!this.project || !this.viewer.config) return;
		if (!this.viewer.savePartsPresetDraftState()
			|| !this.viewer.saveOutputPresetDraftState()
			|| !this.viewer.saveImageFilenameRuleDraftState()) {
			throw new Error("下書きをブラウザへ保存できませんでした。現在のプロジェクトを維持します。");
		}
	}

	async openSource(source, registeredScope = "") {
		const project = await this.api.loadProject(source);
		if (!project.usable) throw new Error("利用可能なキャラクターがありません。\n" + project.issues.map(issue => window.CharacterProjectAccess.formatProjectIssue(issue)).join("\n"));
		const previewZoomSteps = await window.CharacterPreviewZoom.loadSteps(source);
		project.scope = source.kind === "bundled" ? encodeURIComponent(source.rootURL) : registeredScope || await this.getDirectoryScope(source.handle);
		if (this.project?.scope === project.scope) { this.viewer.setStatus("このプロジェクトは既に開いています。"); return; }
		let prepared;
		for (const entry of project.characters) {
			try { prepared = await this.prepareCharacter(project, entry.folder); break; }
			catch (error) { project.issues.push({ path: entry.folder, message: window.CharacterProjectAccess.describeError(error) }); }
		}
		if (!prepared) throw new Error("表示できるキャラクターがありません。\n" + project.issues.map(issue => window.CharacterProjectAccess.formatProjectIssue(issue)).join("\n"));
		const previous = { project: this.project, resources: this.resources, state: { ...this.viewer } };
		let committing = false;
		try {
			let palette = { light: Object.create(null), dark: Object.create(null) };
			try { palette = this.viewer.parseThemePalette(await source.readText("viewer-theme.txt")); } catch { /* テーマは任意です。 */ }
			this.flushDrafts();
			committing = true;
			this.viewer.releaseViewerSession();
			this.resetProjectState(project.scope);
			this.project = project; this.viewer.projectSettings = project.settings;
			this.viewer.previewZoomSteps = previewZoomSteps;
			this.viewer.previewWheelDelta = 0;
			this.viewer.projectCharacterFolders = project.characters.map(entry => entry.folder);
			this.viewer.themePalette = palette;
			for (const mode of ["light", "dark"]) {
				for (let n = 1; n <= 3; n++) document.documentElement.style.removeProperty(`--theme-${mode}-color-${n}`);
				document.documentElement.style.removeProperty(`--theme-${mode}-on-color-1`);
			}
			this.viewer.applyThemePalette();
			await Promise.all([
				this.viewer.restoreLastViewerSettingsSaveHandle(),
				this.viewer.restoreLastViewerImageSaveHandle()
			]);
			this.renderCharacterOptions(project);
			await this.applyPrepared(prepared); prepared = null;
			this.showProject();
			this.viewer.setStatus(`「${project.settings.projectName}」を開きました。`);
			if (project.issues.length) window.alert("一部のキャラクターや設定を読み込めませんでした。利用可能なキャラクターでプロジェクトを開きました。\n" + project.issues.map(issue => window.CharacterProjectAccess.formatProjectIssue(issue)).join("\n"));
		} catch (error) {
			if (committing) {
				this.viewer.releaseViewerSession();
				Object.assign(this.viewer, previous.state);
				this.project = previous.project; this.resources = previous.resources;
				for (const mode of ["light", "dark"]) {
					for (let n = 1; n <= 3; n++) document.documentElement.style.removeProperty(`--theme-${mode}-color-${n}`);
					document.documentElement.style.removeProperty(`--theme-${mode}-on-color-1`);
				}
				this.viewer.applyThemePalette(); this.viewer.applyThemePreference(false);
				if (previous.project && previous.resources) {
					this.renderCharacterOptions(previous.project);
					await this.applyPrepared(previous.resources);
				} else {
					this.viewer.config = null; this.viewer.characterFolder = "";
					this.viewer.clearCharacterLayers(); this.showEmpty(false);
				}
			}
			throw error;
		} finally { if (prepared) this.releaseResources(prepared); }
	}

	resetProjectState(scope) {
		const v = this.viewer;
		// ドラッグ中の切り替えでも、旧プロジェクトの幅を旧スコープへ保存してから移ります。
		v.endDockResize?.();
		v.projectStorageScope = scope;
		v.themeStorageKey = `character-viewer:theme:${scope}`;
		v.cropInputModeStorageKey = `character-viewer:crop-input-mode:${scope}`;
		v.partDisplayModeStorageKey = `character-viewer:part-display-mode:${scope}`;
		v.settingsSaveHandleStorageKey = `viewer-settings-export:${scope}`;
		const hash = [...scope].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
		v.settingsSavePickerId = `cv-settings-${hash.toString(36)}`; v.lastSettingsSaveHandle = null;
		v.imageSaveHandleStorageKey = `viewer-image-export:${scope}`;
		v.imageSavePickerId = `cv-image-${hash.toString(36)}`; v.lastImageSaveHandle = null;
		v.viewerSessionKeyPrefix = `character-viewer:active-session:${scope}:`;
		v.resetImageFilenameRuleState(scope);
		v.outputPresetDraftSessionId = v.getOutputPresetDraftSessionId();
		v.outputPresetStateInitialized = false; v.outputCharacterSettings = Object.create(null);
		v.outputPresetDirtyFolders = new Set(); v.hasWorkingOutputPreset = false;
		v.activeOutputPresetId = "initial"; v.managedOutputPresetId = "initial"; v.pendingOutputPresetId = null;
		v.viewerHistoryByCharacter = new Map();
		v.theme = "system"; v.cropInputMode = "rect"; v.partDisplayMode = "thumbnail";
		v.restoreThemePreference(); v.restoreCropInputModePreference(); v.restorePartDisplayModePreference();
		v.restoreDockWidthPreference();
		v.updateDockLayout();
	}

	renderCharacterOptions(project) {
		// 表示名は重複しても、切替の識別子は従来どおりフォルダ名です。
		this.select.replaceChildren(...project.characters.map(entry =>
			new Option(`${entry.config.characterName} / ${entry.folder}`, entry.folder)
		));
	}

	async applyPrepared(prepared) {
		const old = this.resources;
		await this.viewer.load(prepared.config, prepared.folder, prepared);
		this.resources = prepared;
		this.select.value = prepared.folder;
		this.viewer.activateViewerSession(prepared.folder);
		this.viewer.setCharacterStatus(prepared.config.characterName, prepared.folder);
		if (old !== prepared) this.releaseResources(old);
	}
	async selectCharacter(folder) {
		if (!this.project || this.busy) return;
		if (this.viewer.settingsTransferBusy) { this.select.value = this.viewer.characterFolder; this.viewer.setStatus("設定ファイルの処理が完了してから切り替えてください。"); return; }
		this.setBusy(true);
		const previous = { resources: this.resources, state: { ...this.viewer } };
		let prepared = null;
		let applying = false;
		try {
			prepared = await this.prepareCharacter(this.project, folder);
			this.flushDrafts();
			const entry = this.project.characters.find(item => item.folder === folder);
			const changed = JSON.stringify(entry.config) !== JSON.stringify(prepared.config);
			// 古い構成のUndoを新構成へ適用しない。別Mapにして失敗時の復旧を保つ。
			if (changed) {
				this.viewer.viewerHistoryByCharacter = new Map(this.viewer.viewerHistoryByCharacter);
				this.viewer.viewerHistoryByCharacter.delete(folder);
			}
			applying = true;
			await this.applyPrepared(prepared);
			entry.config = structuredClone(prepared.config);
			this.renderCharacterOptions(this.project);
			this.select.value = folder;
			prepared = null;
		} catch (error) {
			if (applying) {
				this.viewer.releaseViewerSession();
				Object.assign(this.viewer, previous.state);
				this.resources = previous.resources;
				try { if (previous.resources) await this.applyPrepared(previous.resources); }
				catch (restoreError) { this.reportError(restoreError); }
			}
			this.select.value = this.viewer.characterFolder || "";
			this.reportError(error);
		} finally {
			if (prepared) this.releaseResources(prepared);
			this.setBusy(false); this.showProject();
		}
	}

	closeProject() {
		if (this.mode !== "directory" || !this.project || this.busy) return;
		if (this.viewer.settingsTransferBusy) { this.viewer.setStatus("設定ファイルの処理が完了してから閉じてください。"); return; }
		this.hideMenu();
		try {
			this.flushDrafts();
			const v = this.viewer;
			v.resetPreviewPartHit?.(); v.setCropEditing?.(false);
			if (v.previewPartHit?.enabled) v.setPreviewPartHitStatus("パーツ名：待機中", "キャラクター読込後に準備します。");
			v.releaseViewerSession(); v.closeSettingsExportMenu(); v.closePngSaveMenu();
			if (v.imageFilenameRulesDialog?.open) v.closeImageFilenameRulesDialog();
			v.clearCharacterLayers();
			this.releaseResources(this.resources); this.resources = null; this.project = null;
			v.config = null; v.characterFolder = ""; v.projectImageURLs = null; v.projectCharacterFolders = [];
			v.imageCache.clear(); v.imageStates.clear(); v.thumbnailBoundsCache.clear(); v.viewerHistoryByCharacter.clear();
			v.layerElements = Object.create(null); v.thumbnailElements = Object.create(null);
			v.originalSize = null; v.crop = null;
			v.previewZoomSteps = []; v.updatePreviewZoomLimit();
			v.updateImageReferenceWarnings?.();
			v.exportCanvas.width = 1; v.exportCanvas.height = 1;
			v.projectSettings = null;
			v.partsPresetPack = []; v.partsPresetDrafts = Object.create(null);
			v.partsPresetTargetLayerDrafts = Object.create(null); v.lockedLayerIds = new Set();
			v.outputPresetLibrary = []; v.outputCharacterSettings = Object.create(null);
			v.resetPreviewDisplayModeForProjectClose?.();
			this.resetProjectState("directory:unopened");
			for (const [id, name] of [["parts-preset-select", "標準"], ["output-preset-select", "原寸"]]) document.getElementById(id).replaceChildren(new Option(name, "initial"));
			v.partsPresetDirtyMark.hidden = true; v.outputPresetDirtyMark.hidden = true;
			v.partsPresetTrackingReady = false; v.outputPresetTrackingReady = false;
			v.statusCharacter.textContent = ""; v.concurrentViewerWarningElement.hidden = true;
			v.updateViewerHistoryButtons(); this.showEmpty();
			document.getElementById("start-open-project-button").focus();
		} catch (error) { this.reportError(error); }
	}
	// 未選択・読込中・表示中・エラーの共通表示。同梱/フォルダ選択で同じ状態を使います。
	setProjectScreen(state) {
		const previousState = this.projectScreenState;
		this.projectScreenState = state;
		const panel = document.getElementById("project-start");
		if (state === "ready") document.body.classList.remove("project-empty");
		else document.body.classList.add("project-empty");
		panel.hidden = state === "ready";
		if (state === "loading") panel.setAttribute("aria-busy", "true");
		else panel.removeAttribute("aria-busy");
		document.getElementById("start-open-project-button").hidden = this.mode !== "directory" || !["empty", "error"].includes(state);
		const showRecent = this.mode === "directory" && ["empty", "error"].includes(state);
		document.getElementById("start-recent-projects").hidden = !showRecent;
		if (showRecent && (state !== previousState || !this.startRecentProjectList.childElementCount)) {
			this.renderStartRecentProjectMessage("履歴を読み込んでいます…");
			void this.refreshRecentProjects();
		}
	}
	showLoading() {
		this.setProjectScreen("loading");
		document.getElementById("project-start-title").textContent = "プロジェクトを読み込んでいます…";
		document.getElementById("project-start-description").textContent = "設定と画像を読み込んでいます。しばらくお待ちください。";
		// 作業中の選択肢は残し、次のプロジェクトの読込失敗時にそのまま戻せるようにします。
		if (!this.project) this.select.replaceChildren(new Option("読み込み中…", ""));
		this.viewer.setStatus("プロジェクトを読み込んでいます…");
	}
	showProject() {
		this.setProjectScreen("ready");
		this.viewer.enableControls(); this.viewer.renderOutputPresetControls(); this.viewer.shell.inert = false;
		this.viewer.updatePreviewDisplayModeAvailability?.();
		this.viewer.applyImageSizeAvailability?.();
		document.getElementById("close-project-button").disabled = false;
		document.getElementById("reload-character-button").disabled = false;
	}
	showEmpty(updateMessage = true) {
		this.setProjectScreen(!updateMessage && this.projectScreenState === "error" ? "error" : "empty");
		if (updateMessage) {
			document.getElementById("project-start-title").textContent = "プロジェクトを開いてください";
			document.getElementById("project-start-description").textContent = "character-folders.txt があるプロジェクトのルートフォルダを選択してください。";
		}
		this.select.replaceChildren(new Option("プロジェクト未選択", "")); this.viewer.disableControls();
		document.getElementById("reload-character-button").disabled = true;
		document.querySelectorAll("#project-menu-wrap button,#start-open-project-button,#start-recent-project-list button,#more-menu-button,#more-menu-popover button,#open-main-help,#about-dialog button").forEach(element => { element.disabled = false; });
		this.viewer.updatePreviewDisplayModeAvailability?.();
		document.getElementById("close-project-button").disabled = true;
		if (updateMessage) this.viewer.setStatus("プロジェクトを開いてください。");
	}
	reportError(error) {
		console.error(error); this.viewer?.setStatus(`エラー: ${window.CharacterProjectAccess.describeError(error)}`);
		if (!this.project) {
			this.setProjectScreen("error");
			document.getElementById("project-start-title").textContent = "プロジェクトを開けませんでした";
			document.getElementById("project-start-description").textContent = window.CharacterProjectAccess.describeError(error);
		} else window.alert(window.CharacterProjectAccess.describeError(error));
	}
}

window.addEventListener("DOMContentLoaded", () => {
	const controller = new ViewerProjectController();
	window.characterLoader = controller;
	void controller.init();
});
