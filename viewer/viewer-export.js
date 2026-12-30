"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、PNG保存サイズの指定とCanvasへの合成・書き出しを担当します。
 * DOMの見た目ではなく、プリロード済み素材をCanvasへ直接描画しています。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeExportSettings() {
		if (!this.exportSettingsInitialized) {
			this.exportModeInputs = document.querySelectorAll('input[name="export-size-mode"]');
			this.widthInput = document.getElementById("export-width");
			this.heightInput = document.getElementById("export-height");
			this.singleSizeInput = document.getElementById("export-single-size");
			this.percentInput = document.getElementById("export-percent");
			this.noUpscaleInput = document.getElementById("export-no-upscale");
			this.percentPreview = document.getElementById("percent-size-preview");
			this.widthHeightRow = document.getElementById("export-width-height-row");
			this.singleSizeRow = document.getElementById("export-single-size-row");
			this.singleSizeLabel = document.getElementById("export-single-size-label");
			this.percentRow = document.getElementById("export-percent-row");
			this.exportSizeHelp = document.getElementById("export-size-help");
			this.exportModeInputs.forEach((input) => input.addEventListener("change", () => {
				this.updateExportSettings();
				this.recordViewerHistory();
			}));
			[this.widthInput, this.heightInput, this.singleSizeInput, this.percentInput].forEach((input) => {
				input.addEventListener("input", () => this.updateExportSettings());
				input.addEventListener("change", () => this.recordViewerHistory());
			});
			this.noUpscaleInput.addEventListener("change", () => {
				this.updateExportSettings();
				this.recordViewerHistory();
			});
			this.exportSettingsInitialized = true;
		}
		this.widthInput.value = this.originalSize.width;
		this.heightInput.value = this.originalSize.height;
		this.singleSizeInput.value = Math.max(this.originalSize.width, this.originalSize.height);
		this.percentInput.value = 100;
		this.noUpscaleInput.checked = false;
		this.updateExportSettings();
	},

	getExportMode() {
		return [...this.exportModeInputs].find((input) => input.checked).value;
	},

	updateExportSettings() {
		const mode = this.getExportMode();
		const usesWidthHeight = ["contain", "exact"].includes(mode);
		const usesSingleSize = ["width", "height", "long-edge", "short-edge"].includes(mode);
		// 非選択の入力欄も残し、どの指定方法で使う欄かを一目で分かるようにしますわ
		this.widthHeightRow.classList.toggle("is-hidden", !usesWidthHeight);
		this.singleSizeRow.classList.toggle("is-hidden", !usesSingleSize);
		this.percentRow.classList.toggle("is-hidden", mode !== "percent");
		this.widthInput.disabled = !usesWidthHeight;
		this.heightInput.disabled = !usesWidthHeight;
		this.singleSizeInput.disabled = !usesSingleSize;
		this.percentInput.disabled = mode !== "percent";
		const labels = { width: "幅", height: "高さ", "long-edge": "長辺", "short-edge": "短辺" };
		if (labels[mode]) this.singleSizeLabel.firstChild.textContent = `${labels[mode]} `;
		const helpByMode = {
			original: "合成画像を、トリミング後の範囲・元のピクセルサイズのまま保存します",
			width: "幅を基準に、トリミング後の縦横比を保って出力します",
			height: "高さを基準に、トリミング後の縦横比を保って出力します",
			"long-edge": "長い辺を基準に、トリミング後の縦横比を保って出力します",
			"short-edge": "短い辺を基準に、トリミング後の縦横比を保って出力します",
			contain: "指定した幅・高さの枠内へ、トリミング後の縦横比を保って収めます",
			exact: "指定した幅・高さで、トリミング後の縦横比を保たずに出力します",
			percent: "トリミング後のサイズへ指定した倍率を適用します"
		};
		const noUpscaleHelp = mode === "exact"
			? "。拡大しない設定では、各辺を元の大きさまでに制限します"
			: "。拡大しない設定では等倍を上限にします";
		this.exportSizeHelp.textContent = `${helpByMode[mode]}${this.noUpscaleInput.checked && mode !== "original" ? noUpscaleHelp : ""}`;
		this.updatePercentPreview();
		this.handleOutputPresetChange();
	},

	// 既存のトリミング処理からも呼ぶため、名称はそのままにして出力表示全体を更新しますわ
	updatePercentPreview() {
		try {
			const size = this.getExportSize();
			this.percentPreview.textContent = `出力: ${size.width} × ${size.height}px`;
		} catch (error) {
			this.percentPreview.textContent = window.CharacterProjectAccess.describeError(error);
		}
	},

	getExportSourceSize() {
		// 初期化中はまだcropがないため、元画像全体を基準にしますわ
		return this.crop ? this.getCropSize() : this.originalSize;
	},

	getPositiveInteger(input, label) {
		const value = Number(input.value);
		if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label}は1以上の安全な整数で入力してください。`);
		return value;
	},

	getExportScale(source) {
		const mode = this.getExportMode();
		if (mode === "original") return 1;
		if (mode === "percent") {
			const percent = Number(this.percentInput.value);
			if (!Number.isFinite(percent) || percent < 1 || percent > 1000) throw new Error("倍率は1〜1000%の範囲で入力してください。");
			return percent / 100;
		}
		if (mode === "width") return this.getPositiveInteger(this.singleSizeInput, "幅") / source.width;
		if (mode === "height") return this.getPositiveInteger(this.singleSizeInput, "高さ") / source.height;
		if (mode === "long-edge") return this.getPositiveInteger(this.singleSizeInput, "長辺") / Math.max(source.width, source.height);
		if (mode === "short-edge") return this.getPositiveInteger(this.singleSizeInput, "短辺") / Math.min(source.width, source.height);
		if (mode === "contain") {
			const width = this.getPositiveInteger(this.widthInput, "幅");
			const height = this.getPositiveInteger(this.heightInput, "高さ");
			return Math.min(width / source.width, height / source.height);
		}
		throw new Error("保存サイズの指定方法が不明です。");
	},

	validatePngExportSize(size) {
		try {
			// キャラクター用キャンバスと同じ上限を使い、保存経路で基準を分けません。
			return window.CharacterCanvasSize.validate(size);
		} catch (error) {
			throw new Error(`PNGの出力サイズを見直してください。${window.CharacterProjectAccess.describeError(error)}`);
		}
	},

	getExportSize() {
		const source = this.getExportSourceSize();
		if (this.getExportMode() === "exact") {
			const requestedWidth = this.getPositiveInteger(this.widthInput, "幅");
			const requestedHeight = this.getPositiveInteger(this.heightInput, "高さ");
			return this.validatePngExportSize({
				width: this.noUpscaleInput.checked ? Math.min(requestedWidth, source.width) : requestedWidth,
				height: this.noUpscaleInput.checked ? Math.min(requestedHeight, source.height) : requestedHeight
			});
		}
		let scale = this.getExportScale(source);
		if (this.noUpscaleInput.checked) scale = Math.min(scale, 1);
		return this.validatePngExportSize({
			width: Math.max(1, Math.round(source.width * scale)),
			height: Math.max(1, Math.round(source.height * scale))
		});
	},

	createPngExportSnapshot(settings) {
		const normalizedSettings = this.normalizeImageFilenameRuleSettings(settings);
		const size = this.validatePngExportSize(this.getExportSize());
		const date = new Date();
		const context = this.createImageFilenameVariableContext({ settings: normalizedSettings, size, date });
		const filenameResult = this.validateImageFilenameRule(normalizedSettings, { context, size, date });
		if (!filenameResult.ok) {
			const error = new Error(filenameResult.errors.join(" "));
			error.isImageFilenameRuleError = true;
			throw error;
		}
		const composite = this.createCompositeSourceSnapshot();
		return {
			settings: typeof structuredClone === "function"
				? structuredClone(normalizedSettings)
				: JSON.parse(JSON.stringify(normalizedSettings)),
			template: normalizedSettings.template,
			filenameResult,
			presetEdits: { ...context.presetEdits },
			presetEditMessage: context.presetEditMessage,
			size: { ...size },
			crop: { ...this.crop },
			originalSize: composite.originalSize,
			sourceImages: composite.sourceImages,
			missingImages: composite.missingImages,
			compositeSignature: composite.signature
		};
	},

	showIncompletePngWarning(snapshot, settings, options) {
		const dialog = document.getElementById("incomplete-png-dialog");
		const message = document.getElementById("incomplete-png-message");
		const names = snapshot.missingImages.map(item => {
			const state = item.state?.status === "missing" ? "リンク切れ" : "確認不能";
			return `${item.label}「${item.file}」（${state}）`;
		});
		message.textContent = `${names.join("、")}を描画できません。欠けた部分は透明のままPNGを保存します。`;
		this.pendingIncompletePngExport = { settings, options, signature: snapshot.compositeSignature };
		if (!this.incompletePngDialogBound) {
			document.getElementById("incomplete-png-cancel").addEventListener("click", () => dialog.close());
			document.getElementById("incomplete-png-confirm").addEventListener("click", () => {
				const pending = this.pendingIncompletePngExport;
				dialog.close();
				if (pending) void this.exportPng(pending.settings, { ...pending.options, confirmedIncompleteSignature: pending.signature });
			});
			dialog.addEventListener("close", () => { this.pendingIncompletePngExport = null; });
			this.incompletePngDialogBound = true;
		}
		dialog.showModal();
	},

	createPngBlob(snapshot) {
		this.validatePngExportSize(snapshot.size);
		let sourceCanvas = null;
		try {
			// まず共通処理で元解像度の合成画像を作り、その後にトリミング・拡大縮小しますわ
			sourceCanvas = this.createCompositeCanvas(snapshot);
			this.exportCanvas.width = snapshot.size.width;
			this.exportCanvas.height = snapshot.size.height;
			this.ctx.clearRect(0, 0, snapshot.size.width, snapshot.size.height);
			const crop = snapshot.crop;
			this.ctx.drawImage(sourceCanvas, crop.x, crop.y, crop.width, crop.height, 0, 0, snapshot.size.width, snapshot.size.height);
			return new Promise((resolve, reject) => {
				try {
					this.exportCanvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG画像を生成できませんでした。")), "image/png");
				} catch (error) {
					reject(error);
				}
			}).finally(() => {
				this.releaseCompositeCanvas(sourceCanvas);
				this.exportCanvas.width = 1;
				this.exportCanvas.height = 1;
			});
		} catch (error) {
			this.releaseCompositeCanvas(sourceCanvas);
			this.exportCanvas.width = 1;
			this.exportCanvas.height = 1;
			throw error;
		}
	},

	startPngSavePicker(filename) {
		if (typeof window.showSaveFilePicker !== "function") return { promise: null, fallbackMessage: "名前を付けて保存に対応していないため、ダウンロードへ切り替えました。" };
		const options = {
			id: this.imageSavePickerId,
			suggestedName: filename,
			types: [{ description: "PNG 画像", accept: { "image/png": [".png"] } }]
		};
		if (this.lastImageSaveHandle) options.startIn = this.lastImageSaveHandle;
		try {
			// ユーザー操作が必要なAPIなので、最初のawaitより前に呼び出します。
			return { promise: window.showSaveFilePicker(options), fallbackMessage: "" };
		} catch (error) {
			console.warn("名前を付けて保存を開始できなかったため、ダウンロードへ切り替えます。", error);
			return { promise: null, fallbackMessage: "名前を付けて保存を開始できなかったため、ダウンロードへ切り替えました。" };
		}
	},

	async writePngFile(handle, blob) {
		const writable = await handle.createWritable();
		try {
			await writable.write(blob);
			await writable.close();
		} catch (error) {
			try { await writable.abort(); } catch { /* 既に終了している場合は元のエラーを優先します。 */ }
			throw error;
		}
	},

	downloadPngBlob(blob, filename) {
		const link = document.createElement("a");
		const url = URL.createObjectURL(blob);
		link.download = filename;
		link.href = url;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 0);
	},

	setPngExportFeedback(message) {
		this.setStatus(message);
		if (this.imageFilenameRulesDialog?.open) this.setImageFilenameRuleDialogStatus(message);
	},

	async exportPng(settings = this.imageFilenameRuleApplied, options = {}) {
		const controller = window.characterLoader;
		if (!this.config || this.imageExportBusy || controller?.busy) return false;
		let snapshot;
		try {
			snapshot = this.createPngExportSnapshot(settings);
		} catch (error) {
			this.setPngExportFeedback(`PNG保存に進めません: ${window.CharacterProjectAccess.describeError(error)}`);
			if (options.source === "dialog" && error.isImageFilenameRuleError) this.imageFilenameRuleInput.focus();
			return false;
		}

		// 将来ここで保存時の全件リンク精査を行いたい。ただし非同期精査を挟むと
		// showSaveFilePicker のユーザー操作が失効し得る。先に保存先を選んでから確認すると
		// キャンセル時に空の0KBファイルが残る危険があるため、今は読込時の結果だけを同期判定する。
		if (options.confirmedIncompleteSignature && options.confirmedIncompleteSignature !== snapshot.compositeSignature) {
			this.setPngExportFeedback("画像や選択状態が変わりました。もう一度PNG保存を実行してください。");
			return false;
		}
		if (snapshot.missingImages.length && !options.confirmedIncompleteSignature) {
			this.showIncompletePngWarning(snapshot, settings, options);
			return false;
		}

		this.imageExportBusy = true;
		let picker = { promise: null, fallbackMessage: "" };
		let fileHandle = null;
		let fileWriteFinished = false;
		let downloadRequested = false;
		try {
			this.updateImageFilenameRuleAvailability();
			controller?.setBusy(true);
			// 同期通知だけに留め、保存先選択に必要なユーザー操作を維持します。
			if (snapshot.presetEditMessage) this.setPngExportFeedback(snapshot.presetEditMessage);
			if (this.getEffectiveImageSaveMethod() === "save-as") picker = this.startPngSavePicker(snapshot.filenameResult.filename);

			if (picker.promise) {
				try {
					fileHandle = await picker.promise;
				} catch (error) {
					if (error?.name === "AbortError") {
						this.setPngExportFeedback("PNG保存をキャンセルしました。");
						return false;
					}
					console.warn("名前を付けて保存を利用できなかったため、ダウンロードへ切り替えます。", error);
					picker.fallbackMessage = "名前を付けて保存を利用できなかったため、ダウンロードへ切り替えました。";
				}
			}

			const blob = await this.createPngBlob(snapshot);
			if (fileHandle) {
				await this.writePngFile(fileHandle, blob);
				fileWriteFinished = true;
				await this.rememberViewerImageSaveHandle(fileHandle);
			} else {
				this.downloadPngBlob(blob, snapshot.filenameResult.filename);
				downloadRequested = true;
			}

			const historyResult = await this.recordImageFilenameRuleHistory(snapshot.template);
			if (this.imageFilenameRulesDialog?.open) this.renderImageFilenameHistory();
			const notes = [...snapshot.filenameResult.warnings];
			if (snapshot.missingImages?.length) notes.unshift(fileWriteFinished ? "欠けた画像を除いて保存しました。" : "欠けた画像を除いて生成しました。");
			if (picker.fallbackMessage) notes.unshift(picker.fallbackMessage);
			if (!historyResult.ok) notes.push(fileWriteFinished ? "画像は保存しましたが、命名規則の履歴を保存できませんでした。" : "命名規則の履歴を保存できませんでした。");
			const message = `${fileWriteFinished ? "PNGを保存しました" : "PNGのダウンロードを要求しました"}: ${snapshot.filenameResult.filename}（${snapshot.size.width} × ${snapshot.size.height}px）${notes.length ? ` ${notes.join(" ")}` : ""}`;
			this.setPngExportFeedback(message);
			return true;
		} catch (error) {
			if (fileWriteFinished || downloadRequested) {
				console.error(error);
				this.setPngExportFeedback(`${fileWriteFinished ? "PNGは保存しましたが、保存後の処理を完了できませんでした。画像を再保存する前に、保存先を確認してください。" : "PNGのダウンロードは要求しましたが、その後の処理を完了できませんでした。ブラウザーのダウンロード一覧を確認してください。"} ${window.CharacterProjectAccess.describeError(error)}`);
				return true;
			}
			if (fileHandle && !fileWriteFinished) {
				const warning = "PNGの保存に失敗しました。選択したファイルが空（0KB）になっている可能性があります。画面を閉じずに別名で保存し直し、元のファイルを確認してください。";
				console.error(error);
				this.setPngExportFeedback(`${warning} 詳細: ${window.CharacterProjectAccess.describeError(error)}`);
				window.alert(warning);
				return false;
			}
			// Chromiumは通常のfile://起動時、ローカル画像をCanvasへ描画すると安全でないCanvasと判定しますわ
			if (error.name === "SecurityError") {
				this.setPngExportFeedback("PNG保存には「起動用.bat」から開いてください（file:// の画像保護による制約です）。");
				return false;
			}
			console.error(error);
			this.setPngExportFeedback(`PNG保存に失敗しました: ${window.CharacterProjectAccess.describeError(error)}`);
			return false;
		} finally {
			this.imageExportBusy = false;
			controller?.setBusy(false);
			this.updateImageFilenameRuleAvailability();
		}
	}
});
