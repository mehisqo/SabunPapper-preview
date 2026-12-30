"use strict";

/*
 * sabunPepper Editor
 * このファイルは、初期パーツの合成Canvasプレビューを担当します。
 * 元画像は確認用にだけ読み込み、設定JSONへは保存しません。
 */

Object.assign(window.ConfigEditor.prototype, {
	assetUrl(file) {
		if (!this.currentFolder || !this.projectSource) return "";
		try {
			const path = this.resolveProjectImagePath(file);
			// 手動リンク確認で更新した画像URLは、同梱・フォルダ選択の両モードで優先します。
			if (this.projectImageURLs?.has(path)) return this.projectImageURLs.get(path) || "";
			if (this.projectSource.kind === "directory") {
				if (!this.projectImageURLs.has(path)) this.requestEditorProjectImage(path);
				return this.projectImageURLs.get(path) || "";
			}
			return new URL(path.split("/").map(encodeURIComponent).join("/"), this.projectSource.rootURL).href;
		} catch { return ""; } // 編集途中の不正パスは参照せず、検証欄で通知します。
	},

	requestEditorProjectImage(path) {
		// 編集で参照名が変わった画像も取得。失敗した同じパスは連続再試行しません。
		if (this.projectImagePending.has(path)) return;
		const source = this.projectSource, urls = this.projectImageURLs;
		this.projectImagePending.add(path);
		source.readFile(path).then(blob => {
			if (this.projectSource !== source || this.projectImageURLs !== urls) return;
			if (!urls.has(path)) urls.set(path, URL.createObjectURL(blob));
			this.refreshEditorProjectImages(path);
			this.renderInitialPreview();
		}).catch(error => {
			console.info(`画像を確認できません: ${path}`, error);
			if (this.projectSource === source && this.projectImageURLs === urls) {
				if (!urls.has(path)) urls.set(path, "");
				this.refreshEditorProjectImages(path, true);
			}
		});
	},

	setEditorImageSource(image, file) {
		image.dataset.editorImageFile = file;
		const source = this.previewUrls.get(file) || this.assetUrl(file);
		// 読み込み待ちに空のsrcを設定すると、取得完了前にerrorで画像が除去されます。
		if (source) image.src = source;
		else {
			try {
				if (this.projectImageURLs.has(this.resolveProjectImagePath(file))) {
					queueMicrotask(() => image.dispatchEvent(new Event("error")));
				}
			} catch { /* 不正な参照は検証欄で通知します。 */ }
		}
	},

	refreshEditorProjectImages(path, failed = false) {
		// 入力欄やドラッグ対象は再生成せず、現在表示している画像だけを更新します。
		document.querySelectorAll("img[data-editor-image-file]").forEach(image => {
			const file = image.dataset.editorImageFile;
			try {
				if (this.resolveProjectImagePath(file) !== path) return;
				const source = this.previewUrls.get(file) || this.assetUrl(file);
				if (source) image.src = source;
				else if (failed) image.dispatchEvent(new Event("error"));
			} catch { /* 編集途中の参照名は次の通常描画で検証します。 */ }
		});
	},

	async prepareEditorProjectImages() {
		if (this.projectSource?.kind !== "directory") return;
		const source = this.projectSource, urls = this.projectImageURLs;
		const files = new Set(this.config.layers.flatMap(layer => layer.files));
		for (const file of files) {
			try {
				const path = this.resolveProjectImagePath(file);
				if (!urls.has(path)) {
					const blob = await source.readFile(path);
					if (this.projectSource !== source || this.projectImageURLs !== urls) return;
					if (!urls.has(path)) urls.set(path, URL.createObjectURL(blob));
				}
			} catch (error) { console.info(`画像を確認できません: ${file}`, error); }
		}
	},

	// ビューアーと同じ背面→前面順で、初期パーツだけを合成する素材一覧ですわ
	getInitialPreviewSources() {
		const files = [];
		this.config.layers.forEach((layer) => {
			if (layer.defaultIndex >= 0 && layer.files[layer.defaultIndex]) {
				files.push({ file: layer.files[layer.defaultIndex], layer, index: layer.defaultIndex });
			}
		});
		return files.map(({ file, layer, index }) => ({
			file, layer, index,
			// この画面でドロップした画像は、対象フォルダへ未コピーでも確認できますの
			source: this.previewUrls.get(file) || this.assetUrl(file)
		}));
	},

	getInitialPreviewSignature(sources) {
		const size = this.config.canvas ? `${this.config.canvas.width}x${this.config.canvas.height}`
			: JSON.stringify(this.config.layers.flatMap(layer => layer.files).map(file => [file, this.assetUrl(file)]));
		return `${this.currentFolder}|${size}|${sources.map(({ source, layer, index, file }) => `${layer ? this.getLayerKey(layer) : ""}:${index}:${file}:${source}`).join("|")}`;
	},

	loadInitialPreviewImage(source) {
		if (this.initialPreviewImageCache.has(source)) return this.initialPreviewImageCache.get(source);
		const promise = new Promise((resolve, reject) => {
			const image = new Image();
			image.onload = () => resolve(image);
			image.onerror = () => reject(new Error(`画像を読み込めません: ${source}`));
			image.src = source;
		}).catch((error) => {
			// 一時的な失敗はキャッシュせず、次の描画時に再試行いたしますわ
			this.initialPreviewImageCache.delete(source);
			throw error;
		});
		this.initialPreviewImageCache.set(source, promise);
		return promise;
	},

	// 元解像度で一度だけ合成し、各表示用Canvasには縮小コピーいたしますわ
	renderInitialPreview() {
		const signature = this.getInitialPreviewSignature(this.getInitialPreviewSources().filter(({ source }) => source));
		if (signature === this.initialPreviewSignature) return this.initialPreviewRenderPromise;
		const generation = this.initialPreviewToken + 1;
		this.initialPreviewRenderPromise = this.buildInitialPreview().catch(error => {
			if (generation !== this.initialPreviewToken) return;
			this.editorPreviewHasCanvas = false;
			this.clearEditorPreviewImages?.();
			this.initialPreviewSourceCanvas.width = this.initialPreviewSourceCanvas.height = 1;
			this.editorPreviewDisplaySourceUpdatePending = false;
			this.hideEditorPreviewBoundaryOverlays?.();
			this.renderPreviewCanvases();
			this.showMessage(`合成プレビューを作成できません：${window.CharacterProjectAccess.describeError(error)}`, "error");
		});
		return this.initialPreviewRenderPromise;
	},

	async buildInitialPreview() {
		const sources = this.getInitialPreviewSources().filter(({ source }) => source);
		const signature = this.getInitialPreviewSignature(sources);
		this.invalidatePreviewPartHit?.();
		this.beginEditorPreviewDisplaySourceUpdate?.();
		this.initialPreviewSignature = signature;
		const token = ++this.initialPreviewToken;
		const config = this.config;
		// Undoで未設定へ戻った直後は、その状態を勝手に自動取得で置き換えません。
		const inferSize = !this.isApplyingHistory;
		if (!config.canvas && inferSize) {
			try {
				const candidate = await this.getRegisteredCanvasCandidate();
				if (token !== this.initialPreviewToken || config !== this.config) return;
				if (!config.canvas && candidate) {
					config.canvas = { width:candidate.width, height:candidate.height };
					this.syncCanvasSizeFields();
					this.validate(true);
					this.showMessage(`キャンバスサイズを初回設定しました：${candidate.width} × ${candidate.height} px（${candidate.file}）`, "success");
				}
			} catch (error) {
				if (token === this.initialPreviewToken) this.showMessage(`キャンバスサイズを取得できません：${window.CharacterProjectAccess.describeError(error)}`, "error");
			}
		}
		if (token !== this.initialPreviewToken || config !== this.config) return;
		this.initialPreviewSignature = this.getInitialPreviewSignature(sources);

		const results = await Promise.all(sources.map(async (entry) => {
			try {
				return { ...entry, image: await this.loadInitialPreviewImage(entry.source) };
			} catch (error) {
				console.info(error.message);
				return null;
			}
		}));
		// フォルダ切替などで新しい描画要求が来ていれば、古い結果は採用いたしませんわ
		if (token !== this.initialPreviewToken) return;
		const images = results.filter(Boolean);
		this.editorPreviewPartHitSources = images;
		this.editorPreviewImageSources = images.map(({ source }) => source);
		this.editorPreviewHasCanvas = Boolean(config.canvas);
		if (!this.editorPreviewHasCanvas) {
			this.clearEditorPreviewImages?.();
			this.editorPreviewPendingCompositeMs = 0;
			this.initialPreviewSourceCanvas.width = 1;
			this.initialPreviewSourceCanvas.height = 1;
			this.editorPreviewDisplaySourceUpdatePending = false;
			this.hideEditorPreviewBoundaryOverlays?.();
			this.renderPreviewCanvases();
			this.initialPreviewMessage.textContent = "キャンバスサイズが未設定です";
			this.notifyEditorPreviewDisplaySourceUpdated?.();
			return;
		}

		const compositeStartedAt = this.isDebugModeEnabled?.() ? performance.now() : 0;
		const size = window.CharacterCanvasSize.validate(config.canvas);
		this.initialPreviewSourceCanvas.width = size.width;
		this.initialPreviewSourceCanvas.height = size.height;
		this.initialPreviewSourceContext.clearRect(0, 0, size.width, size.height);
		images.forEach(({ image }) => {
			this.initialPreviewSourceContext.drawImage(image, 0, 0);
		});
		this.editorPreviewPendingCompositeMs = compositeStartedAt
			? performance.now() - compositeStartedAt
			: 0;
		if (this.previewDialog.open) {
			await this.prepareEditorPreviewImages();
		}
		if (token !== this.initialPreviewToken) return;
		if (!this.editorPreviewDisplaySourceUpdatePending) this.renderPreviewCanvases();
		const missingCount = sources.length - images.length;
		this.initialPreviewMessage.textContent = !sources.length ? "初期パーツはありません" : missingCount
			? `初期パーツ合成（未検出 ${missingCount}件）`
			: "初期パーツの合成表示";
		this.notifyEditorPreviewDisplaySourceUpdated?.();
	},

	renderPreviewCanvases(renderBoundary = true) {
		// 解析待ちの間は旧画像・旧境界を保持します。falseは解析完了後の同期反映用です。
		if (renderBoundary && this.editorPreviewDisplaySourceUpdatePending) return;
		this.prunePreviewPartHitCache?.();
		// 境界Canvasを重ねるstackは、初回描画前には内側Canvasと同じ1px幅です。
		// 表示可能幅はstackではなく、その外側にある常設プレビューボタンから取得します。
		const largeContainer = this.compositionPreviewCanvas.closest(".composition-preview")
			|| this.compositionPreviewCanvas.parentElement;
		this.drawPreviewCanvas(this.initialPreviewCanvas, 102, 102);
		// 左ドックを閉じた時も、現在の合成結果を最小限の表示で確認できますわ
		this.drawPreviewCanvas(this.compactPreviewCanvas, 32, 32);
		this.drawPreviewCanvas(this.compositionPreviewCanvas, Math.max(1, largeContainer.clientWidth - 2), 400);
		if (this.previewDialog?.open) {
			// 拡大画面の100%は元画像のピクセル等倍。倍率操作ではこのCanvasを再描画しません。
			this.drawPreviewCanvas(this.previewDialogCanvas,
				this.initialPreviewSourceCanvas.width, this.initialPreviewSourceCanvas.height);
			this.syncEditorPreviewImages?.();
			this.updateEditorPreviewZoomLayout?.();
			this.schedulePreviewPartHitRefresh?.();
		}
		if (renderBoundary) void this.editorPreviewDisplayModeHost?.renderViewport();
	},

	drawPreviewCanvas(canvas, maxWidth, maxHeight) {
		const source = this.initialPreviewSourceCanvas;
		const context = canvas.getContext("2d");
		if (!this.editorPreviewHasCanvas) {
			canvas.width = 1;
			canvas.height = 1;
			canvas.classList.remove("is-sharp-preview");
			return;
		}
		const scale = Math.min(maxWidth / source.width, maxHeight / source.height);
		canvas.width = Math.max(1, Math.round(source.width * scale));
		canvas.height = Math.max(1, Math.round(source.height * scale));
		// 常設表示はCSS px / 元画素で判定。非表示のドックでは予定描画寸法を使います。
		// Canvasの寸法変更で描画状態が初期化されるため、補間指定はその後に行います。
		const rect = canvas.getBoundingClientRect();
		const displayScale = Math.min((rect.width || canvas.width) / source.width,
			(rect.height || canvas.height) / source.height);
		const sharp = canvas !== this.previewDialogCanvas
			&& displayScale * 100 >= window.CharacterPreviewZoom.SHARP_ZOOM_THRESHOLD_PERCENT;
		canvas.classList.toggle("is-sharp-preview", sharp);
		context.imageSmoothingEnabled = !sharp;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(source, 0, 0, canvas.width, canvas.height);
	},

	async openPreviewDialog() {
		const source = this.initialPreviewSourceCanvas;
		if (!this.editorPreviewHasCanvas) {
			this.showMessage("拡大表示できる初期パーツ画像がありません。", "error");
			return;
		}
		this.drawPreviewCanvas(this.previewDialogCanvas, source.width, source.height);
		// 表示前に全パーツを準備し、途中のCanvasからの切替を避けます。
		const token = this.initialPreviewToken;
		await this.prepareEditorPreviewImages();
		if (token !== this.initialPreviewToken) return;
		if (typeof this.previewDialog.showModal === "function") this.previewDialog.showModal();
		this.fitEditorPreview();
		void this.editorPreviewDisplayModeHost?.renderViewport();
		if (this.previewDialog.open && !this.editorPreviewDisplaySourceUpdatePending) this.syncEditorPreviewImages?.();
		this.updateEditorPreviewPanCursor();
		this.schedulePreviewPartHitRefresh();
	}
});
