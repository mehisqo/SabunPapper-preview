"use strict";

/* 拡大表示は各パーツを画像要素で重ねます。原寸Canvasは解析・保存と代替表示用です。 */
Object.assign(window.ConfigEditor.prototype, {
	initializeEditorPreviewImages() {
		this.editorPreviewImagesGeneration = 0;
		this.previewDialog.addEventListener("close", () => {
			if (!this.previewDialog.open) this.clearEditorPreviewImages();
		});
		window.addEventListener("pagehide", () => this.clearEditorPreviewImages());
	},

	getEditorPreviewImagesSignature() {
		return `${this.initialPreviewToken}|${this.initialPreviewSourceCanvas.width}x${this.initialPreviewSourceCanvas.height}`;
	},

	async prepareEditorPreviewImages() {
		const signature = this.getEditorPreviewImagesSignature();
		if (this.editorPreviewImagesPrepared?.signature === signature) return true;
		if (this.editorPreviewImagesPending?.signature === signature &&
			this.editorPreviewImagesPending.generation === this.editorPreviewImagesGeneration) return this.editorPreviewImagesPending.promise;
		const generation = ++this.editorPreviewImagesGeneration;
		const promise = (async () => {
			try {
				const element = document.createElement("span");
				element.className = "editor-preview-images";
				element.hidden = true;
				await Promise.all((this.editorPreviewImageSources || []).map(async source => {
					const image = new Image();
					image.alt = ""; image.draggable = false; image.src = source;
					element.append(image); // デコード完了順ではなく背面→前面順を維持します。
					await image.decode();
					// 素材の原寸比率で配置し、表示全体のズームだけを適用します。
					image.style.width = `${image.naturalWidth / this.initialPreviewSourceCanvas.width * 100}%`;
					image.style.height = `${image.naturalHeight / this.initialPreviewSourceCanvas.height * 100}%`;
				}));
				if (generation !== this.editorPreviewImagesGeneration || signature !== this.getEditorPreviewImagesSignature()) return false;
				this.editorPreviewImagesPrepared = { signature, element };
				return true;
			} catch (error) {
				if (generation === this.editorPreviewImagesGeneration) {
					// 画像要素だけの準備失敗なら、合成済みCanvasで表示を続けます。
					this.editorPreviewImagesPrepared = null;
					console.warn("拡大プレビューの画像表示を準備できないためCanvasで表示します。", error);
				}
				return false;
			} finally {
				if (this.editorPreviewImagesPending?.generation === generation) this.editorPreviewImagesPending = null;
			}
		})();
		this.editorPreviewImagesPending = { signature, generation, promise };
		return promise;
	},

	syncEditorPreviewImages() {
		const prepared = this.editorPreviewImagesPrepared;
		const useImages = prepared?.signature === this.getEditorPreviewImagesSignature();
		if (useImages && prepared !== this.editorPreviewImagesVisible) {
			this.editorPreviewImagesVisible?.element.remove();
			this.previewDialogCanvas.after(prepared.element);
			this.editorPreviewImagesVisible = prepared;
		}
		if (this.editorPreviewImagesVisible) this.editorPreviewImagesVisible.element.hidden = !useImages;
		this.previewDialogCanvas.classList.toggle("is-image-preview", Boolean(useImages));
	},

	clearEditorPreviewImages() {
		this.editorPreviewImagesGeneration++;
		this.editorPreviewImagesVisible?.element.remove();
		this.editorPreviewImagesPrepared = this.editorPreviewImagesVisible = this.editorPreviewImagesPending = null;
		this.previewDialogCanvas.classList.remove("is-image-preview");
	}
});
