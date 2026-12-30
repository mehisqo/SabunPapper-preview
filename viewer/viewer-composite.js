"use strict";

const COMPOSITE_ALPHA_SINGLE_READ_PIXEL_LIMIT = 4 * 1024 * 1024;
const COMPOSITE_ALPHA_SCAN_STRIP_HEIGHT = 256;
const COMPOSITE_ALPHA_SCAN_YIELD_INTERVAL_MS = 16;

/*
 * sabunPepper Viewer
 * 現在の選択パーツを、元解像度で合成する共通処理を担当します。
 * PNG保存と画素検査が、同じ描画順と「なし」の扱いを共用します。
 */

Object.assign(window.CharacterViewer.prototype, {
	getMissingCompositeImages() {
		if (!this.config) return [];
		const missing = [];
		const check = (file, label) => {
			if (file && !this.imageCache.has(file)) missing.push({ file, label, state: this.imageStates?.get(file) || null });
		};
		this.config.layers.forEach(layer => {
			const index = this.selected[layer.id];
			if (index !== -1 && Number.isInteger(index)) check(layer.files[index], layer.name);
		});
		return missing;
	},

	createCompositeSourceSnapshot() {
		if (!this.config || !Array.isArray(this.config.layers)) {
			throw new Error("合成するキャラクター設定がありません。");
		}
		const width = this.originalSize?.width;
		const height = this.originalSize?.height;
		if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
			throw new Error("合成元画像のサイズが正しくありません。");
		}

		const sourceImages = [];
		const sourceFiles = [];
		const appendImage = (file) => {
			const image = this.imageCache.get(file);
			if (!image) return;
			sourceFiles.push(file);
			sourceImages.push(image);
		};

		this.config.layers.forEach((layer) => {
			const index = this.selected[layer.id];
			if (index === -1) return;
			if (!Number.isInteger(index) || !layer.files[index]) {
				throw new Error(`${layer.name}の選択状態が正しくありません。`);
			}
			appendImage(layer.files[index]);
		});

		const originalSize = { width, height };
		const signature = JSON.stringify({
			project: this.projectStorageScope || "",
			character: this.characterFolder || "",
			originalSize,
			layers: this.config.layers.map((layer) => ({
				id: layer.id,
				selectedIndex: this.selected[layer.id],
				selectedFile: this.selected[layer.id] === -1 ? null : (layer.files[this.selected[layer.id]] || null)
			})),
			missing: this.getMissingCompositeImages().map(item => [item.file, item.state?.status, item.state?.code])
		});

		return {
			originalSize,
			sourceImages,
			sourceFiles,
			missingImages: this.getMissingCompositeImages(),
			signature
		};
	},

	createCompositeCanvas(snapshot, options = {}) {
		const width = snapshot?.originalSize?.width;
		const height = snapshot?.originalSize?.height;
		if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
			|| !Array.isArray(snapshot?.sourceImages)) {
			throw new Error("合成用の画像情報が正しくありません。");
		}

		const reusableCanvas = options.canvas || null;
		const canvas = reusableCanvas || document.createElement("canvas");
		try {
			const sizeChanged = canvas.width !== width || canvas.height !== height;
			if (sizeChanged) {
				canvas.width = width;
				canvas.height = height;
			}
			const contextOptions = options.willReadFrequently ? { willReadFrequently: true } : undefined;
			const context = canvas.getContext("2d", contextOptions);
			if (!context) throw new Error("画像合成用Canvasを利用できません。");
			if (!sizeChanged && reusableCanvas) context.clearRect(0, 0, width, height);
			snapshot.sourceImages.forEach((image) => this.drawImageTo(context, image));
			return canvas;
		} catch (error) {
			this.releaseCompositeCanvas(canvas);
			throw error;
		}
	},

	releaseCompositeCanvas(canvas) {
		if (!canvas) return;
		canvas.width = 1;
		canvas.height = 1;
	},

	clearCompositeAlphaBoundsCache() {
		this.compositeAlphaBoundsCache = null;
	},

	async yieldCompositeAlphaScan() {
		await new Promise((resolve) => {
			if (typeof requestAnimationFrame === "function") {
				requestAnimationFrame(() => resolve());
				return;
			}
			setTimeout(resolve, 0);
		});
	},

	createEmptyAlphaBoundsAccumulator(width, height) {
		const minX = new Int32Array(256);
		const minY = new Int32Array(256);
		const maxX = new Int32Array(256);
		const maxY = new Int32Array(256);
		minX.fill(width);
		minY.fill(height);
		maxX.fill(-1);
		maxY.fill(-1);
		return { minX, minY, maxX, maxY };
	},

	accumulateAlphaBounds(imageData, startY, width, accumulator) {
		const data = imageData?.data;
		const height = imageData?.height;
		if (!data || !Number.isInteger(height) || data.length !== width * height * 4) {
			throw new Error("合成画像の画素情報を読み取れませんでした。");
		}

		const { minX, minY, maxX, maxY } = accumulator;
		let offset = 3;
		for (let localY = 0; localY < height; localY += 1) {
			const y = startY + localY;
			for (let x = 0; x < width; x += 1, offset += 4) {
				const alpha = data[offset];
				if (alpha === 0) continue;
				if (x < minX[alpha]) minX[alpha] = x;
				if (y < minY[alpha]) minY[alpha] = y;
				if (x > maxX[alpha]) maxX[alpha] = x;
				if (y > maxY[alpha]) maxY[alpha] = y;
			}
		}
	},

	buildCumulativeAlphaBounds(accumulator) {
		const boundsByThreshold = new Array(256).fill(null);
		let minX = Number.POSITIVE_INFINITY;
		let minY = Number.POSITIVE_INFINITY;
		let maxX = -1;
		let maxY = -1;

		for (let threshold = 254; threshold >= 0; threshold -= 1) {
			const alpha = threshold + 1;
			if (accumulator.maxX[alpha] >= 0) {
				minX = Math.min(minX, accumulator.minX[alpha]);
				minY = Math.min(minY, accumulator.minY[alpha]);
				maxX = Math.max(maxX, accumulator.maxX[alpha]);
				maxY = Math.max(maxY, accumulator.maxY[alpha]);
			}
			if (maxX >= 0) {
				boundsByThreshold[threshold] = {
					x: minX,
					y: minY,
					width: maxX - minX + 1,
					height: maxY - minY + 1
				};
			}
		}
		return boundsByThreshold;
	},

	async createCompositeAlphaBoundsTable(canvas, options = {}) {
		const width = canvas?.width;
		const height = canvas?.height;
		if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
			throw new Error("画素を確認する合成画像のサイズが正しくありません。");
		}
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) throw new Error("合成画像の画素を読み取るCanvasを利用できません。");

		const singleReadPixelLimit = options.singleReadPixelLimit ?? COMPOSITE_ALPHA_SINGLE_READ_PIXEL_LIMIT;
		const stripHeight = options.stripHeight ?? COMPOSITE_ALPHA_SCAN_STRIP_HEIGHT;
		const yieldIntervalMs = options.yieldIntervalMs ?? COMPOSITE_ALPHA_SCAN_YIELD_INTERVAL_MS;
		if (!Number.isInteger(singleReadPixelLimit) || singleReadPixelLimit < 1
			|| !Number.isInteger(stripHeight) || stripHeight < 1
			|| typeof yieldIntervalMs !== "number" || yieldIntervalMs < 0) {
			throw new Error("画素走査の設定が正しくありません。");
		}

		const accumulator = this.createEmptyAlphaBoundsAccumulator(width, height);
		if (width * height <= singleReadPixelLimit) {
			this.accumulateAlphaBounds(context.getImageData(0, 0, width, height), 0, width, accumulator);
			return this.buildCumulativeAlphaBounds(accumulator);
		}

		const now = options.now || (() => performance.now());
		const yieldToBrowser = options.yieldToBrowser || (() => this.yieldCompositeAlphaScan());
		let lastYieldTime = now();
		for (let y = 0; y < height; y += stripHeight) {
			const currentHeight = Math.min(stripHeight, height - y);
			this.accumulateAlphaBounds(context.getImageData(0, y, width, currentHeight), y, width, accumulator);
			if (y + currentHeight < height && now() - lastYieldTime >= yieldIntervalMs) {
				await yieldToBrowser();
				lastYieldTime = now();
			}
		}
		return this.buildCumulativeAlphaBounds(accumulator);
	},

	async getCompositeAlphaBounds(alphaThreshold, options = {}) {
		if (!Number.isInteger(alphaThreshold) || alphaThreshold < 0 || alphaThreshold > 255) {
			throw new Error("アルファしきい値は0から255の整数で指定してください。");
		}

		const snapshot = this.createCompositeSourceSnapshot();
		if (this.compositeAlphaBoundsCache?.signature === snapshot.signature) {
			const cached = this.compositeAlphaBoundsCache.boundsByThreshold[alphaThreshold];
			return { bounds: cached ? { ...cached } : null, cacheHit: true, signature: snapshot.signature };
		}

		let canvas = null;
		try {
			canvas = this.createCompositeCanvas(snapshot, { willReadFrequently: true });
			const boundsByThreshold = await this.createCompositeAlphaBoundsTable(canvas, options);
			this.compositeAlphaBoundsCache = { signature: snapshot.signature, boundsByThreshold };
			const bounds = boundsByThreshold[alphaThreshold];
			return { bounds: bounds ? { ...bounds } : null, cacheHit: false, signature: snapshot.signature };
		} finally {
			this.releaseCompositeCanvas(canvas);
		}
	}
});
