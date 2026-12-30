"use strict";

/*
 * sabunPepper Editor
 * キャラクター設定を読み込み、画面へ反映する機能です。
 * 下書き復元と通常の config.json 読み込みを、同じ入口で扱っています。
 */

Object.assign(window.ConfigEditor.prototype, {
	async loadCharacterFolder(folder, { restoreDraft = true, resetHistory = false } = {}) {
		if (this.isLoadingCharacterFolder || this.projectFileBusy) return false;
		const previousFolder = this.currentFolder;
		const previousConfig = this.config;
		const previousPreviewUrls = this.previewUrls;
		const previousConfigFileState = this.currentConfigFileState;
		this.isLoadingCharacterFolder = true;
		this.resetPreviewPartHit?.();
		this.editorPreviewPartHitSources = [];
		this.updateEditorIOAvailability();
		try {
			this.folderSelect.disabled = true;
			const configPath = window.CharacterProjectAccess.resolvePath("config.json", folder);
			let text = null;
			let missingConfig = false;
			try { text = await this.readProjectText(configPath); }
			catch (error) {
				if (this.projectSource?.kind !== "directory" || error.code !== "NOT_FOUND" ||
					typeof this.projectSource.isFileMissing !== "function" ||
					!await this.projectSource.isFileMissing(configPath)) throw error;
				missingConfig = true;
			}
			this.currentFolder = folder;
			this.currentConfigFileState = missingConfig ? "missing" : "present";
			if (missingConfig) this.resetConfig();
			else this.applyConfig(JSON.parse(text));
			let draft = null;
			let draftError = null;
			if (restoreDraft) {
				try {
					draft = await this.loadDraft(folder);
					if (draft) this.applyConfig(draft.config);
				} catch (error) {
					// 読めない下書きは保持し、通常の設定で起動して復元失敗を知らせます。
					console.warn("下書きを復元できませんでした。", error);
					draftError = error;
					// アクセス拒否・一時的なDB障害では、復旧できる下書きを削除しません。
				}
			}
			await this.prepareEditorProjectImages();
			this.previewUrls = this.previewUrlsByFolder.get(folder) || new Map();
			this.previewUrlsByFolder.set(folder, this.previewUrls);
			this.selectedPartFiles = this.selectedPartFilesByFolder.get(folder) || new Map();
			this.selectedPartFilesByFolder.set(folder, this.selectedPartFiles);
			if (!restoreDraft) this.clearTemporaryPartPreviews();
			this.folderSelect.value = folder;
			const readSignature = this.getConfigSignature();
			this.render({ scroll: "reset" });
			await this.renderInitialPreview?.();
			this.diskConfigBaselines?.set(folder, missingConfig ? { kind: "missing" } : { kind: "present", text });
			this.updateCharacterFolderOption?.(folder, missingConfig);
			this.updateConfigSaveCommand?.();
			// render内で初期パーツの不正値を正規化した後の内容を基準にしますわ
			if (draft) {
				this.markCurrentConfigAsDraftRestored(folder);
				this.showMessage(`${folder} の未書き出し下書きを復元しました。`, "success");
			} else if (missingConfig) {
				this.markCurrentConfigAsMissing();
				this.showMessage(draftError
					? `下書きを復元できませんでした。${folder}/config.json も未作成です。下書きは削除していません。`
					: `${folder}/config.json は未作成です。空の設定から編集し、このフォルダへ書き出してください。`,
				draftError ? "error" : "success");
			} else {
				this.markCurrentConfigAsLoaded(`${folder}/config.json`);
				if (readSignature !== this.getConfigSignature()) {
					// 初回取得したサイズはまだファイルへ書いていないので、未書き出しとして保持します。
					this.cleanConfigSignature = this.configDirtyBaselineSignature = readSignature;
					this.updateDocumentState();
				}
				this.showMessage(
					draftError ? "下書きを復元できませんでした。config.json を読み込みました。" : `${folder}/config.json を読み込みました。`,
					draftError ? "error" : "success"
				);
			}
			// 通常のフォルダ切替では同じ内容の履歴だけ再利用し、再読み込み時は明示的に破棄しますわ
			this.initializeHistoryForFolder(folder, { reset: resetHistory });
			this.activateEditorSession(folder);
			await this.rememberLastOpenedFolder(folder);
			return true;
		} catch (error) {
			console.error(error);
			this.currentFolder = previousFolder; this.config = previousConfig;
			this.previewUrls = previousPreviewUrls;
			this.currentConfigFileState = previousConfigFileState;
			if (previousFolder) this.folderSelect.value = previousFolder;
			this.showMessage(`設定を読み込めません: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			return false;
		} finally {
			this.isLoadingCharacterFolder = false;
			this.pruneEditorPreviewSavedMonochromeIds?.();
			this.updateEditorIOAvailability();
			// 初回サイズ取得も未書き出し。読込中に抑制した下書き予約をここで再開します。
			this.scheduleDraftSave?.();
		}
	}

	// 設定を必要なプロパティだけへ正規化し、未知の値がビューアへ混ざらないようにしますわ
,    applyConfig(data) {
		if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.layers)) {
			throw new Error("layers を含む設定JSONを選択してください。");
		}
		if (typeof data.characterName !== "string") {
			throw new Error("キャラクター名（characterName）がありません。文字列で指定してください。");
		}
		const record = value => value && typeof value === "object" && !Array.isArray(value);
		const canvas = Object.hasOwn(data, "canvas") ? window.CharacterCanvasSize.validate(data.canvas) : null;
		if (Object.hasOwn(data, "baseImage") || Object.hasOwn(data, "emptyImage")) {
			throw new Error("旧形式の背景画像・透明画像が含まれています。背景はレイヤーへ移し、baseImage / emptyImage を削除してください。");
		}
		for (const key of ["characterName", "imagePath"]) {
			if (data[key] !== undefined && typeof data[key] !== "string") throw new Error(`${key} は文字列で指定してください。`);
		}
		for (const [index, layer] of data.layers.entries()) {
			if (!record(layer)) throw new Error(`レイヤー ${index + 1} の形式が正しくありません。`);
			for (const key of ["id", "name"]) if (layer[key] !== undefined && typeof layer[key] !== "string") throw new Error(`レイヤー ${index + 1} の ${key} は文字列で指定してください。`);
			if (layer.allowNone !== undefined && typeof layer.allowNone !== "boolean") throw new Error(`レイヤー ${index + 1} の allowNone は真偽値で指定してください。`);
			if (layer.defaultIndex !== undefined && !Number.isInteger(layer.defaultIndex)) throw new Error(`レイヤー ${index + 1} の defaultIndex は整数で指定してください。`);
			if (layer.files !== undefined && (!Array.isArray(layer.files) || layer.files.some(file => typeof file !== "string" || !file.trim()))) throw new Error(`レイヤー ${index + 1} の files は空でない文字列の配列で指定してください。`);
		}
		this.config = {
			characterName: typeof data.characterName === "string" ? data.characterName : "",
			imagePath: typeof data.imagePath === "string" ? data.imagePath : "",
			...(canvas ? { canvas } : {}),
			layers: data.layers.map((layer) => ({
				id: typeof layer.id === "string" ? layer.id : "",
				name: typeof layer.name === "string" ? layer.name : "",
				allowNone: Boolean(layer.allowNone),
				defaultIndex: Number.isInteger(layer.defaultIndex) ? layer.defaultIndex : (layer.allowNone ? -1 : 0),
				files: Array.isArray(layer.files) ? layer.files.filter((file) => typeof file === "string" && file.trim()) : []
			}))
		};
	}

,    render({ scroll = "preserve" } = {}) {
		this.closeLayerTemplateMenu?.();
		if (scroll !== "preserve" && scroll !== "reset") throw new Error(`不明なスクロール方針: ${scroll}`);
		const areas = [this.editorLayout, this.layerNavigatorList, this.compactLayerNavigatorList];
		const positions = scroll === "preserve"
			? areas.map((element) => ({ element, left: element.scrollLeft, top: element.scrollTop }))
			: null;
		const oldCards = scroll === "preserve" ? [...this.layersList.querySelectorAll(".layer-card")] : [];
		const partPositions = new Map(oldCards.map((card) =>
			[card.dataset.layerKey, card.querySelector(".part-list")?.scrollLeft || 0]));
		const partPositionsByIndex = oldCards.map((card) => card.querySelector(".part-list")?.scrollLeft || 0);
		this.renderContent();
		if (positions) {
			positions.forEach(({ element, left, top }) => {
				element.scrollLeft = left;
				element.scrollTop = top;
			});
			this.layersList.querySelectorAll(".layer-card").forEach((card, index) => {
				const partList = card.querySelector(".part-list");
				// Undo/Redo はレイヤーのオブジェクトを作り直すため、キーが変わったカードは表示位置で引き継ぎます。
				if (partList) partList.scrollLeft = partPositions.get(card.dataset.layerKey) ?? partPositionsByIndex[index] ?? 0;
			});
		} else {
			// キャラクター切替・外部設定の読込では、前の画面の閲覧位置を持ち込みません。
			areas.forEach((element) => {
				element.scrollLeft = 0;
				element.scrollTop = 0;
			});
		}
	}

,    renderContent() {
		this.clearEditorDragState();
		clearTimeout(this.layerNavigatorUpdateTimer);
		this.layerNavigatorUpdateTimer = null;
		document.getElementById("config-character-name").value = this.config.characterName;
		this.renderBasicSettings?.();
		if (!this.getActiveLayer()) this.activeLayerKey = null;
		this.layersList.replaceChildren();
		this.applyLayerCardViewPreferences();
		// 編集UIは一般的なレイヤーUIに合わせて、前面を上に表示しますわ
		this.getVisualLayers().forEach(({ layer, index }, visualIndex) => {
			this.layersList.appendChild(this.createLayerCard(layer, index, visualIndex));
		});
		this.renderLayerNavigator();
		this.updatePartReferenceStatusUI?.();
		this.renderInitialPreview();
		void this.schedulePartReferenceChecks();
		this.validate(true);
		requestAnimationFrame(() => this.updateLayerGridColumns());
	}

	// config.layers は下から上の描画順です。画面では逆順で、上から前面に表示しますわ
});
