"use strict";

/* 基本設定：名前はblur、寸法は2欄の外へ移動した時にまとめて確定します。 */
Object.assign(window.ConfigEditor.prototype, {
	bindBasicSettings() {
		const get = id => document.getElementById(id);
		this.basicSettingsControls = {
			name:get("config-character-name"), width:get("config-canvas-width"), height:get("config-canvas-height"),
			error:get("config-canvas-error")
		};
		const fields = this.basicSettingsControls;
		fields.name.addEventListener("focus", () => this.beginTextHistoryEdit());
		fields.name.addEventListener("blur", () => { this.commitCharacterName(); this.finishTextHistoryEdit(); });
		for (const input of [fields.width, fields.height]) {
			input.addEventListener("focus", () => this.beginTextHistoryEdit());
			input.addEventListener("input", () => {
				this.canvasFieldsEdited = true;
			});
			input.addEventListener("focusout", event => {
				if (event.relatedTarget === fields.width || event.relatedTarget === fields.height) return;
				this.commitCanvasFields(); this.finishTextHistoryEdit();
			});
		}
		get("config-canvas-retrieve").addEventListener("click", () => void this.retrieveCanvasSize());
	},
	renderBasicSettings() {
		const fields = this.basicSettingsControls;
		if (!fields) return;
		fields.name.value = this.config.characterName;
		this.canvasFieldsEdited = false;
		this.syncCanvasSizeFields();
		fields.error.textContent = "";
	},
	syncCanvasSizeFields() {
		const fields = this.basicSettingsControls;
		if (!fields) return;
		if (!this.canvasFieldsEdited) {
			fields.width.value = this.config.canvas?.width ?? "";
			fields.height.value = this.config.canvas?.height ?? "";
		}
	},
	commitCharacterName() {
		const name = this.basicSettingsControls?.name;
		if (!name || this.config.characterName === name.value.trim()) return;
		this.config.characterName = name.value.trim();
		name.value = this.config.characterName;
		this.validate(true);
	},
	getBasicSettingsErrors() {
		const fields = this.basicSettingsControls;
		if (!fields) return [];
		try { window.CharacterCanvasSize.validate({ width:Number(fields.width.value), height:Number(fields.height.value) }); }
		catch (error) { return [window.CharacterProjectAccess.describeError(error)]; }
		return [];
	},
	commitCanvasFields() {
		const fields = this.basicSettingsControls;
		if (!fields) return true;
		// 新規・未設定の空欄は編集中の状態として保持。保存時にはvalidateで止めます。
		if (!this.config.canvas && !fields.width.value && !fields.height.value) return true;
		const errors = this.getBasicSettingsErrors();
		fields.error.textContent = errors.join(" ");
		if (errors.length) return false;
		this.canvasFieldsEdited = false;
		this.setCharacterCanvasSize({ width:Number(fields.width.value), height:Number(fields.height.value) });
		return true;
	},
	commitBasicSettings() {
		this.commitCharacterName();
		const valid = this.commitCanvasFields();
		this.finishTextHistoryEdit();
		return valid;
	},
	setCharacterCanvasSize(size) {
		const valid = window.CharacterCanvasSize.validate(size);
		if (this.config.canvas?.width === valid.width && this.config.canvas?.height === valid.height) return false;
		this.config.canvas = valid;
		this.syncCanvasSizeFields();
		this.validate(true);
		void this.renderInitialPreview();
		return true;
	},
	async getRegisteredCanvasCandidate() {
		const config = this.config;
		const entries = await Promise.all([...new Set(config.layers.flatMap(layer => layer.files))].map(async file => {
			const source = this.assetUrl(file) || this.previewUrls.get(file);
			try { return { file, image:source ? await this.loadInitialPreviewImage(source) : null }; }
			catch { return { file, image:null }; }
		}));
		if (config !== this.config) return null;
		return window.CharacterCanvasSize.fromImages(entries);
	},
	async retrieveCanvasSize() {
		this.finishTextHistoryEdit();
		const config = this.config, signature = this.getConfigSignature();
		const pendingFields = `${this.basicSettingsControls.width.value}|${this.basicSettingsControls.height.value}`;
		const button = document.getElementById("config-canvas-retrieve");
		button.disabled = true;
		try {
			const size = await this.getRegisteredCanvasCandidate();
			if (config !== this.config || signature !== this.getConfigSignature() ||
				pendingFields !== `${this.basicSettingsControls.width.value}|${this.basicSettingsControls.height.value}`) return;
			if (!size) return this.showMessage("読み込める登録画像がなく、サイズを取得できません。", "error");
			if (config.canvas?.width === size.width && config.canvas?.height === size.height) {
				return this.showMessage(`現在と同じサイズです。基準画像：${size.file}`, "success");
			}
			this.canvasFieldsEdited = false;
			this.basicSettingsControls.error.textContent = "";
			this.setCharacterCanvasSize(size);
			this.showMessage(`キャンバスサイズを適用しました：${size.width} × ${size.height} px（基準画像：${size.file}）`, "success");
		} catch (error) { this.showMessage(`サイズを取得できません：${window.CharacterProjectAccess.describeError(error)}`, "error"); }
		finally { button.disabled = false; }
	}
});
