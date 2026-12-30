"use strict";

/*
 * sabunPepper Viewer
 * 画像ファイル名規則の専用JSON書き出し・読み込み・履歴統合を担当します。
 * キャラクター別の対象レイヤーと、利用環境固有の画像保存方法は含めません。
 */

Object.assign(window.CharacterViewer.prototype, {
	normalizeImageFilenameRulesTransferValue(value) {
		if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("画像ファイル名規則の設定が正しくありません。");
		const settings = this.normalizeImageFilenameRuleSettings(value);
		this.parseImageFilenameTemplate(settings.template);
		return { ...settings, history: this.normalizeImageFilenameHistory(value.history) };
	},

	createImageFilenameRulesTransferEnvelope(settings) {
		const common = this.loadImageFilenameRuleCommonState();
		const normalized = this.normalizeImageFilenameRuleSettings(settings);
		this.parseImageFilenameTemplate(normalized.template);
		return {
			format: "character-viewer",
			version: 1,
			type: "image-filename-rules",
			exportedAt: new Date().toISOString(),
			...this.normalizeTransferProjectInfo(this.projectSettings || {}),
			payload: {
				imageFilenameRules: {
					template: normalized.template,
					history: common.history,
					trimOuterSpaces: normalized.trimOuterSpaces,
					partsFormat: normalized.partsFormat
				}
			}
		};
	},

	parseImageFilenameRulesTransferEnvelope(text) {
		let data;
		try { data = JSON.parse(text); }
		catch { throw new Error("JSONの形式が正しくありません。"); }
		if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("設定JSONの形式が正しくありません。");
		if (data.format !== "character-viewer") throw new Error("sabunPepper Viewer 用の設定JSONではありません。");
		if (data.version !== 1) throw new Error(`未対応の設定JSONバージョンです: ${data.version}`);
		if (data.type !== "image-filename-rules") throw new Error("画像ファイル名規則の設定JSONではありません。");
		if (!data.payload || typeof data.payload !== "object" || Array.isArray(data.payload)) throw new Error("設定JSONのpayloadが正しくありません。");
		return {
			format: data.format,
			version: data.version,
			type: data.type,
			exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : null,
			...this.normalizeTransferProjectInfo(data),
			payload: { imageFilenameRules: this.normalizeImageFilenameRulesTransferValue(data.payload.imageFilenameRules) }
		};
	},

	getImageFilenameRulesExportFilename() {
		const sourceName = this.projectSettings?.projectName
			|| window.characterLoader?.project?.source?.name
			|| "character-viewer";
		let safeName = String(sourceName).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_").trim().replace(/[ .]+$/g, "");
		if (!safeName) safeName = "character-viewer";
		if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?=\.|$)/i.test(safeName)) safeName = `${safeName}_`;
		return `${safeName.slice(0, 180)}-image-filename-rules.json`;
	},

	toggleImageFilenameExportMenu() {
		const opening = this.imageFilenameExportMenu.hidden;
		this.closeImageFilenameExportMenu();
		if (!opening) return;
		this.imageFilenameExportMenu.hidden = false;
		this.imageFilenameExportButton.setAttribute("aria-expanded", "true");
		this.imageFilenameExportMenu.querySelector("[role='menuitem']")?.focus();
	},

	closeImageFilenameExportMenu() {
		if (!this.imageFilenameExportMenu) return;
		this.imageFilenameExportMenu.hidden = true;
		this.imageFilenameExportButton?.setAttribute("aria-expanded", "false");
	},

	handleImageFilenameExportMenuKeydown(event) {
		const items = [...this.imageFilenameExportMenu.querySelectorAll("[role='menuitem']:not(:disabled)")];
		if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
		event.preventDefault();
		const current = items.indexOf(document.activeElement);
		const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
		items[index]?.focus();
	},

	async exportImageFilenameRules(source) {
		if (!this.config || this.imageFilenameTransferBusy) return false;
		let settings;
		try {
			settings = source === "draft"
				? this.validateImageFilenameRuleUISettings(this.collectImageFilenameRuleSettings())
				: this.loadImageFilenameRuleCommonState().applied;
			const validation = this.validateImageFilenameRule(settings);
			if (!validation.ok) throw new Error(validation.errors.join(" "));
			const envelope = this.createImageFilenameRulesTransferEnvelope(settings);
			const filename = this.getImageFilenameRulesExportFilename();
			this.imageFilenameTransferBusy = true;
			this.updateImageFilenameRuleAvailability();
			const saved = await this.saveSettingsTransferFile(envelope, filename);
			if (!saved) {
				this.setImageFilenameRuleDialogStatus("設定の書き出しをキャンセルしました。");
				return false;
			}
			this.setImageFilenameRuleDialogStatus(`${this.lastSettingsTransferSaveMethod === "download" ? "設定のダウンロードを要求しました" : "設定を保存しました"}: ${filename}`);
			return true;
		} catch (error) {
			console.error(error);
			this.setImageFilenameRuleDialogStatus(error.savePickerWarning || `設定を書き出せません: ${window.CharacterProjectAccess.describeError(error)}`);
			if (source === "draft") this.imageFilenameRuleInput?.focus();
			return false;
		} finally {
			this.imageFilenameTransferBusy = false;
			this.updateImageFilenameRuleAvailability();
		}
	},

	async importImageFilenameRulesFile(file) {
		if (!this.config || this.imageFilenameTransferBusy) return;
		this.imageFilenameTransferBusy = true;
		this.updateImageFilenameRuleAvailability();
		try {
			const envelope = this.parseImageFilenameRulesTransferEnvelope(await file.text());
			this.pendingImageFilenameRulesImport = { envelope, fileName: file.name };
			const rules = envelope.payload.imageFilenameRules;
			const pinned = rules.history.filter((entry) => entry.pinned).length;
			const source = envelope.projectName ? `\n書き出し元：${envelope.projectName}` : "";
			this.imageFilenameImportMessage.textContent = `「${file.name}」には履歴${rules.history.length}件（うちピン止め${pinned}件）と命名規則の設定が含まれています。${source}\n\n履歴のみ追加：現在の編集中の規則を変えず、履歴だけを統合します。\n規則を読み込む：履歴を統合し、規則と<parts>の表記を未反映の編集内容として読み込みます。`;
			this.imageFilenameImportDialog.showModal();
		} catch (error) {
			console.error(error);
			this.pendingImageFilenameRulesImport = null;
			this.setImageFilenameRuleDialogStatus(`設定を読み込めません: ${window.CharacterProjectAccess.describeError(error)}`);
		} finally {
			this.imageFilenameTransferBusy = false;
			this.updateImageFilenameRuleAvailability();
		}
	},

	cancelImageFilenameRulesImport() {
		this.pendingImageFilenameRulesImport = null;
		if (this.imageFilenameImportDialog?.open) this.imageFilenameImportDialog.close();
		document.getElementById("image-filename-import")?.focus();
	},

	mergeImageFilenameRuleHistory(currentHistory, incomingHistory) {
		const limits = this.getImageFilenameRuleLimits();
		const history = currentHistory.map((entry) => ({ ...entry }));
		const result = { added: 0, addedPinned: 0, duplicate: 0, pinUpdated: 0, overflow: 0 };
		const incomingNew = [];

		incomingHistory.forEach((entry) => {
			const index = history.findIndex((current) => current.template === entry.template);
			if (index < 0) { incomingNew.push(entry); return; }
			result.duplicate += 1;
			if (!entry.pinned || history[index].pinned) return;
			const pinnedCount = history.filter((current) => current.pinned).length;
			if (pinnedCount >= limits.pinnedHistory) { result.overflow += 1; return; }
			const [updated] = history.splice(index, 1);
			updated.pinned = true;
			const firstNormal = history.findIndex((current) => !current.pinned);
			history.splice(firstNormal < 0 ? history.length : firstNormal, 0, updated);
			result.pinUpdated += 1;
		});

		const append = (entry) => {
			const pinnedCount = history.filter((current) => current.pinned).length;
			const normalCount = history.length - pinnedCount;
			if ((entry.pinned && pinnedCount >= limits.pinnedHistory) || (!entry.pinned && normalCount >= limits.normalHistory)) {
				result.overflow += 1;
				return;
			}
			const firstNormal = history.findIndex((current) => !current.pinned);
			if (entry.pinned) history.splice(firstNormal < 0 ? history.length : firstNormal, 0, { ...entry });
			else history.push({ ...entry });
			result.added += 1;
			if (entry.pinned) result.addedPinned += 1;
		};
		incomingNew.filter((entry) => entry.pinned).forEach(append);
		incomingNew.filter((entry) => !entry.pinned).forEach(append);
		return { history, result };
	},

	formatImageFilenameRulesImportResult(result) {
		const prefix = result.overflow ? "一部読み込み" : "読み込み完了";
		const parts = [`追加${result.added}件（うちピン止め${result.addedPinned}件）`, `重複${result.duplicate}件`];
		if (result.pinUpdated) parts.push(`ピン止め更新${result.pinUpdated}件`);
		if (result.overflow) parts.push(`上限超過${result.overflow}件`);
		return `${prefix}：${parts.join("／")}`;
	},

	async confirmImageFilenameRulesImport(mode) {
		const pending = this.pendingImageFilenameRulesImport;
		if (!pending || this.imageFilenameTransferBusy) return;
		this.pendingImageFilenameRulesImport = null;
		if (this.imageFilenameImportDialog.open) this.imageFilenameImportDialog.close();
		this.imageFilenameTransferBusy = true;
		this.updateImageFilenameRuleAvailability();
		let mergeResult;
		try {
			const saved = await this.updateImageFilenameRuleCommonState((state) => {
				const merged = this.mergeImageFilenameRuleHistory(state.history, pending.envelope.payload.imageFilenameRules.history);
				state.history = merged.history;
				mergeResult = merged.result;
				return state;
			});
			if (!saved) {
				this.setImageFilenameRuleDialogStatus("履歴をブラウザへ保存できなかったため、読み込みを中止しました。");
				return;
			}
			if (mode === "rule") {
				const imported = pending.envelope.payload.imageFilenameRules;
				const settings = this.normalizeImageFilenameRuleSettings(imported);
				this.imageFilenameBuilderState.editorMode = "direct";
				this.imageFilenameRuleDraft = JSON.stringify(settings) === JSON.stringify(this.imageFilenameRuleApplied) ? null : this.cloneImageFilenameRuleValue(settings);
				this.imageFilenameRuleEditingSettings = this.cloneImageFilenameRuleValue(settings);
				this.saveImageFilenameRuleDraftState();
			}
			this.renderImageFilenameRules();
			const suffix = mode === "rule" ? " 規則は未反映の編集内容として読み込みました。" : "";
			this.setImageFilenameRuleDialogStatus(`${this.formatImageFilenameRulesImportResult(mergeResult)}${suffix}`);
		} catch (error) {
			console.error(error);
			this.setImageFilenameRuleDialogStatus(`設定を読み込めません: ${window.CharacterProjectAccess.describeError(error)}`);
		} finally {
			this.imageFilenameTransferBusy = false;
			this.updateImageFilenameRuleAvailability();
		}
	}
});
