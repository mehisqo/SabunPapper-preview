"use strict";

/*
 * sabunPepper Editor
 * このファイルは、設定JSONの検証・書き出し・外部読み込みを担当します。
 * 名前を付けて保存と、フォルダ選択モードでの直接保存を扱います。
 */

// 直接保存の失敗文言は、後から調整しやすいようにここへ集約します。
const DIRECT_CONFIG_SAVE_MESSAGES = Object.freeze({
	checking: () => "全画像のリンク確認中は保存できません。確認が終わってから、もう一度保存してください。",
	invalid: errors => `設定に不備があるため保存できません。次の内容を修正してください。\n\n${errors.join("\n")}`,
	baseline: () => "保存先の基準状態を確認できません。ファイルは書き換えていません。キャラクターの設定を読み直してから、もう一度保存してください。",
	changed: ({ baseline, current, state }) => {
		const reason = state === "unknown"
			? "保存先のファイル状態を確認できません。"
			: baseline.kind === "present" && current.kind === "missing"
			? "読み込んだ保存先ファイルが見つかりません。"
			: baseline.kind === "missing" && current.kind === "present"
				? "未作成だった保存先にconfig.jsonが作成されています。"
				: "保存先のconfig.jsonがアプリ外で変わりました。";
		return `${reason}\n\n上書きせずに停止しました。設定を読み直すか、名前を付けて保存してください。`;
	},
	deletedConfirm: () => "読み込み後に保存先のconfig.jsonが削除されています。\nこのまま新しいconfig.jsonとして保存しますか？",
	deletedCancelled: () => "保存を取り消しました。config.jsonは新しく作成していません。",
	changedConfirm: wasMissing => wasMissing
		? "未作成だった保存先にconfig.jsonが作成されています。\nこのファイルを上書きすると、アプリ外で作成された内容は失われます。上書き保存しますか？"
		: "保存先のconfig.jsonがアプリ外で変更されています。\nこのファイルを上書きすると、アプリ外の変更は失われます。上書き保存しますか？",
	changedCancelled: () => "保存を取り消しました。アプリ外で変更されたconfig.jsonは上書きしていません。",
	changedDuringConfirmation: () => "確認中にconfig.jsonが再び変更または削除されました。上書きせずに停止しました。もう一度内容を確認してください。",
	appeared: () => "確認後にconfig.jsonが作成されました。上書きせずに停止しました。設定を読み直すか、名前を付けて保存してください。",
	permissionDenied: () => "プロジェクトフォルダへの書き込みが許可されませんでした。",
	targetChanged: () => "確認中に編集対象が変わりました。もう一度保存してください。",
	beforeWrite: reason => `直接保存できませんでした：${reason}\n\n保存先のファイルは書き換えていません。権限や編集対象を確認してから、もう一度保存してください。`,
	afterWrite: reason => `直接保存に失敗しました：${reason}\n\n保存先のファイルが空（0KB）または不完全になっている可能性があります。画面を閉じずに別名で保存し、元のファイルを確認してください。`
});

Object.assign(window.ConfigEditor.prototype, {
	showDirectConfigSaveFailure(kind, detail) {
		const message = DIRECT_CONFIG_SAVE_MESSAGES[kind](detail);
		this.showMessage(message.replace(/\n+/g, " "), "error");
		window.alert(message);
		return false;
	},

	updateConfigSaveCommand() {
		const button = document.getElementById("export-config-btn");
		const menuButton = document.getElementById("config-save-menu-button");
		const menu = document.getElementById("config-save-menu");
		if (!button || !menuButton || !menu) return;
		const direct = this.projectMode === "directory";
		button.closest(".config-save-command")?.classList.toggle("is-split", direct);
		const missing = this.currentConfigFileState === "missing";
		button.querySelector("span").textContent = direct
			? missing ? "設定を作成して保存" : "設定を上書き保存"
			: "設定を書き出す";
		button.title = direct
			? `${missing ? "現在のキャラクターフォルダにconfig.jsonを作成" : "現在のキャラクターフォルダのconfig.jsonを上書き"}（Ctrl+S）`
			: "設定を書き出す（Ctrl+S）";
		menuButton.hidden = !direct;
		if (!direct || this.projectFileBusy) {
			menu.hidden = true;
			menuButton.setAttribute("aria-expanded", "false");
		}
	},

	async saveConfigDirect() {
		if (this.projectMode !== "directory" || this.projectSource?.kind !== "directory" || !this.currentFolder) return false;
		if (this.partLinkAuditBusy) return this.showDirectConfigSaveFailure("checking");
		this.commitBasicSettings?.();
		const errors = this.validate(true);
		if (errors.length) return this.showDirectConfigSaveFailure("invalid", errors);
		const source = this.projectSource;
		const projectScope = this.project?.scope;
		const folder = this.currentFolder;
		const baseline = this.diskConfigBaselines?.get(folder);
		const data = this.createConfigExportData();
		const signature = this.getConfigSignature();
		const json = window.CharacterJsonFormat.stringify(data);
		const access = window.CharacterProjectAccess;
		const check = window.CharacterConfigSaveCheck;
		const target = check.compareSaveDestination({
			sourceProjectScope: projectScope, sourceFolder: folder,
			targetProjectScope: projectScope, targetFolder: folder
		});
		if (target.state !== "same" || !baseline) {
			return this.showDirectConfigSaveFailure("baseline");
		}
		const stillCurrent = () => this.projectSource === source && this.project?.scope === projectScope &&
			this.currentFolder === folder && this.getConfigSignature() === signature;
		let writeStarted = false;
		let createdFile = false;
		let overwroteExternalChange = false;
		try {
			// 権限要求はクリック／ショートカットのユーザー操作が有効な間に開始します。
			if (typeof source.handle.requestPermission === "function" &&
				await source.handle.requestPermission({ mode: "readwrite" }) !== "granted") {
				throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.permissionDenied());
			}
			if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
			let directory = source.handle;
			for (const part of folder.split("/")) directory = await directory.getDirectoryHandle(part);
			let handle = null;
			let current;
			try {
				handle = await directory.getFileHandle("config.json");
				current = { kind: "present", text: await (await handle.getFile()).text() };
			} catch (error) {
				if (error.name !== "NotFoundError") throw error;
				current = { kind: "missing" };
			}
			if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
			const comparison = check.compareExternalFile(baseline, current);
			if (comparison.state !== "unchanged") {
				if (baseline.kind === "present" && current.kind === "missing" && comparison.state === "changed") {
					if (!window.confirm(DIRECT_CONFIG_SAVE_MESSAGES.deletedConfirm())) {
						this.showMessage(DIRECT_CONFIG_SAVE_MESSAGES.deletedCancelled(), "");
						return false;
					}
					if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
				} else if (current.kind === "present" && comparison.state === "changed") {
					if (!window.confirm(DIRECT_CONFIG_SAVE_MESSAGES.changedConfirm(baseline.kind === "missing"))) {
						this.showMessage(DIRECT_CONFIG_SAVE_MESSAGES.changedCancelled(), "");
						return false;
					}
					if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
					try {
						handle = await directory.getFileHandle("config.json");
						const latestText = await (await handle.getFile()).text();
						if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
						if (latestText !== current.text) return this.showDirectConfigSaveFailure("changedDuringConfirmation");
					} catch (error) {
						if (error.name === "NotFoundError") return this.showDirectConfigSaveFailure("changedDuringConfirmation");
						throw error;
					}
					overwroteExternalChange = true;
				} else {
					return this.showDirectConfigSaveFailure("changed", { baseline, current, state: comparison.state });
				}
			}
			if (!handle) {
				// 未作成の競合を直前に再確認します。APIに原子的な比較・書き込みはありません。
				try {
					await directory.getFileHandle("config.json");
					return this.showDirectConfigSaveFailure("appeared");
				} catch (error) { if (error.name !== "NotFoundError") throw error; }
				if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
				handle = await directory.getFileHandle("config.json", { create: true });
				createdFile = true;
			}
			if (!stillCurrent()) throw new Error(DIRECT_CONFIG_SAVE_MESSAGES.targetChanged());
			writeStarted = true;
			await access.writeTextFile(handle, json);
			this.diskConfigBaselines.set(folder, { kind: "present", text: json });
			this.pruneEditorPreviewSavedMonochromeIds?.();
			this.currentConfigFileState = "present";
			this.updateCharacterFolderOption?.(folder, false);
			const entry = this.project.characters.find(item => item.folder === folder);
			if (entry) entry.config = data;
			this.markCurrentConfigAsExported(signature);
			this.documentSourceLabel = access.resolvePath("config.json", folder);
			this.updateDocumentState();
			this.updateConfigSaveCommand();
			this.showMessage(`${folder}/config.json を${createdFile ? "新しいファイルとして" : overwroteExternalChange ? "外部変更を上書きして" : "直接"}保存しました。`, "success");
			return true;
		} catch (error) {
			console.error("config.json の直接保存に失敗しました。", error);
			return this.showDirectConfigSaveFailure(writeStarted || createdFile ? "afterWrite" : "beforeWrite", window.CharacterProjectAccess.describeError(error));
		}
	},

	// ファイルの可読性のための順序。編集状態の署名は並べ替え前のまま保持します。
	createConfigExportData(config = this.config) {
		const data = structuredClone(config);
		return {
			characterName:data.characterName,
			...(Object.hasOwn(data, "canvas") ? { canvas:data.canvas } : {}),
			imagePath:data.imagePath,
			layers:data.layers
		};
	},

	async finishConfigExport(savedSignature, { verifyPlacement = false } = {}) {
		this.markCurrentConfigAsExported(savedSignature);
		if (this.currentConfigFileState !== "unverified") return true;
		if (verifyPlacement && this.projectSource?.kind === "directory") {
			try {
				const path = window.CharacterProjectAccess.resolvePath("config.json", this.currentFolder);
				const savedInFolder = JSON.parse(await this.readProjectText(path));
				if (JSON.stringify(savedInFolder) === JSON.stringify(this.createConfigExportData(JSON.parse(savedSignature)))) {
					this.currentConfigFileState = "present";
					this.updateCharacterFolderOption?.(this.currentFolder, false);
					this.cleanConfigSignature = savedSignature;
					this.documentSourceLabel = path;
					this.updateDocumentState();
					return true;
				}
			} catch (error) {
				if (error.code !== "NOT_FOUND") console.info("対象フォルダへの配置は確認できませんでした。", error);
			}
		}
		// 保存先ダイアログでは別の場所を選べるため、未確認の間は下書きを保持します。
		this.documentSourceLabel = `${this.currentFolder}/config.json 配置未確認`;
		this.updateDocumentState();
		return false;
	},

	validate(quiet = false) {
		const errors = [];
		errors.push(...(this.getBasicSettingsErrors?.() || []));
		if (!this.config.canvas) errors.push("キャンバスサイズを設定してください。");
		try { window.CharacterProjectAccess.validateConfig(this.config, this.currentFolder); }
		catch (error) { errors.push(window.CharacterProjectAccess.describeError(error)); }
		if (!this.config.characterName.trim()) errors.push("キャラクター名を入力してください。");
		const ids = new Set();
		// 画面と同じ前面→背面順で検証し、エラー番号も表示番号と一致させますわ
		this.getVisualLayers().forEach(({ layer }, visualIndex) => {
			const label = `レイヤー ${this.formatLayerNumber(visualIndex)}`;
			if (!layer.name.trim()) errors.push(`${label}の表示名がありません。`);
			if (!layer.id.trim()) errors.push(`${label}のIDがありません。`);
			else if (ids.has(layer.id)) errors.push(`${label}のIDが重複しています: ${layer.id}`);
			else ids.add(layer.id);
			if (!layer.allowNone && layer.files.length === 0) errors.push(`${label}は「なし」を許可しない場合、画像が1つ以上必要です。`);
			layer.files.forEach((file) => {
				if (!this.isSupportedImageName(file)) {
					errors.push(`${label}の「${file}」は PNG または WebP ではありません。`);
				}
			});
			if (layer.defaultIndex < (layer.allowNone ? -1 : 0) || layer.defaultIndex >= layer.files.length) {
				errors.push(`${label}の初期パーツが不正です。`);
			}
		});
		this.updateDocumentState();
		if (!quiet) this.showMessage(errors.length ? errors.join(" ") : "設定は有効です。", errors.length ? "error" : "success");
		return errors;
	},

	async exportConfig() {
		if (this.partLinkAuditBusy) return false;
		this.commitBasicSettings?.();
		const errors = this.validate(false);
		if (errors.length) return false;
		// TODO: 安全で自然な保存前リンク精査が実現できたら、この位置へ戻す。
		// 保存先を先に選ぶと showSaveFilePicker() が既存ファイルを0KBにし、後からの確認取消でも復旧できない。
		// 先に非同期精査すると保存ダイアログに必要なユーザー操作が失効し得るため、毎回の確認画面が必要だった。
		// 正常時まで確認画面を出す運用は見送り、現在は手動の［全画像のリンクを確認］だけを残している。
		const data = this.createConfigExportData();
		const json = window.CharacterJsonFormat.stringify(data);
		const savedSignature = this.getConfigSignature();

		// 保存先選択は、同期的な形式検証とJSON生成の後に開始します。
		if (typeof window.showSaveFilePicker === "function" && !this.useDownloadInsteadOfSavePicker()) {
			let destinationChosen = false;
			let fileWriteFinished = false;
			try {
				const pickerOptions = {
					id: this.configSavePickerId,
					suggestedName: "config.json",
					types: [{
						description: "sabunPepper Editor 設定JSON",
						accept: { "application/json": [".json"] }
					}]
				};
				if (this.lastConfigSaveHandle) pickerOptions.startIn = this.lastConfigSaveHandle;
				const handle = await window.showSaveFilePicker(pickerOptions);
				destinationChosen = true;
				await window.CharacterProjectAccess.writeTextFile(handle, json);
				fileWriteFinished = true;
				await this.rememberConfigSaveHandle(handle);
				const placed = await this.finishConfigExport(savedSignature, { verifyPlacement: true });
				this.showMessage(placed ? "config.json を保存しました。" :
					"config.json を書き出しました。編集中のキャラクターフォルダへの配置は未確認です。内容は下書きにも保持します。", "success");
				return true;
			} catch (error) {
				if (destinationChosen) {
					console.error("保存先選択後の config.json 保存に失敗しました。", error);
					if (fileWriteFinished) {
						this.showMessage(`config.json の書き込みは完了しましたが、保存後の処理に失敗しました: ${window.CharacterProjectAccess.describeError(error)}`, "error");
						return false;
					}
					const warning = "config.json の保存に失敗しました。選択したファイルが空（0KB）になっている可能性があります。画面を閉じずに別名で保存し直し、元のファイルを確認してください。";
					this.showMessage(`${warning} 詳細: ${window.CharacterProjectAccess.describeError(error)}`, "error");
					window.alert(warning);
					return false;
				}
				if (error.name === "AbortError") {
					this.showMessage("保存をキャンセルしました。", "");
					return false;
				}
				console.warn("File System Access API を使った保存に失敗しました。", error);
			}
		}

		// API未対応・保存先選択前のエラー時はダウンロードへ切り替えます。キャンセル・選択後の書込失敗は上で終了します。
		const blob = new Blob([json], { type: "application/json" });
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = "config.json";
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 0);
		await this.finishConfigExport(savedSignature);
		this.showMessage("config.json のダウンロードを要求しました。対象フォルダへ手動で配置してください。", "success");
		return true;
	},

	async importConfig(file) {
		try {
			await this.flushDraftSave();
			this.applyConfig(JSON.parse(await file.text()));
			this.clearTemporaryPartPreviews();
			await this.prepareEditorProjectImages();
			const readSignature = this.getConfigSignature();
			this.render({ scroll: "reset" });
			await this.renderInitialPreview?.();
			this.markCurrentConfigAsLoaded(file.name);
			if (readSignature !== this.getConfigSignature()) {
				this.cleanConfigSignature = this.configDirtyBaselineSignature = readSignature;
				this.updateDocumentState();
			}
			// 外部JSONは別の基準点として扱い、以前の設定へ戻る履歴は残しませんわ
			this.resetHistoryForCurrentFolder();
			if (readSignature === this.getConfigSignature()) await this.deleteDraft(this.currentFolder);
			this.showMessage(`${file.name} を読み込みました。`, "success");
		} catch (error) {
			console.error(error);
			this.showMessage(`設定JSONの読み込み処理を完了できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
		}
	}
});
