"use strict";

/*
 * 合成Canvasのアルファ値から、透明・不透明の境界を検出して表示用マスクを生成します。
 * DOMやアプリ固有状態を参照せず、ビューアーとエディターで同じ判定を使用します。
 */
(function (root) {
	const DEFAULT_SINGLE_READ_PIXEL_LIMIT = 4_000_000;
	const DEFAULT_STRIP_HEIGHT = 256;
	const DEFAULT_YIELD_INTERVAL_MS = 12;
	const PLACEMENTS = Object.freeze({ OUTSIDE: "outside", CENTER: "center", INSIDE: "inside" });

	function validateDimensions(width, height) {
		if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
			throw new RangeError("画像サイズは1以上の整数で指定してください。");
		}
		if (!Number.isSafeInteger(width * height)) throw new RangeError("画像サイズが大きすぎます。");
	}

	function validateAlphaThreshold(value) {
		if (!Number.isInteger(value) || value < 0 || value > 255) {
			throw new RangeError("アルファしきい値は0から255の整数で指定してください。");
		}
		return value;
	}

	function validatePlacement(value) {
		if (!Object.values(PLACEMENTS).includes(value)) throw new RangeError("境界の表示位置が不正です。");
		return value;
	}

	function validateThickness(value) {
		if (!Number.isInteger(value) || value < 1 || value > 30) {
			throw new RangeError("境界の太さは1から30の整数で指定してください。");
		}
		return value;
	}

	function createAbortError() {
		const error = new Error("境界検出を中断しました。");
		error.name = "AbortError";
		return error;
	}

	function throwIfAborted(options) {
		if (options?.signal?.aborted || options?.shouldAbort?.()) throw createAbortError();
	}

	function addDebugDuration(metrics, key, duration) {
		if (!metrics || !Number.isFinite(duration)) return;
		metrics[key] = (metrics[key] || 0) + Math.max(0, duration);
	}

	function createBoundaryDataFromOpaqueMask(opaqueMask, width, height, options = {}) {
		validateDimensions(width, height);
		if (!(opaqueMask instanceof Uint8Array) || opaqueMask.length !== width * height) {
			throw new TypeError("不透明マスクのサイズが画像サイズと一致しません。");
		}
		const opaqueBoundaryMask = new Uint8Array(opaqueMask.length);
		const transparentBoundaryMask = new Uint8Array(opaqueMask.length);
		let opaqueBoundaryCount = 0;
		let transparentBoundaryCount = 0;

		for (let y = 0; y < height; y += 1) {
			if ((y & 63) === 0) throwIfAborted(options);
			const row = y * width;
			for (let x = 0; x < width; x += 1) {
				const index = row + x;
				const currentOpaque = opaqueMask[index];
				if (x > 0 && opaqueMask[index - 1] !== currentOpaque) {
					const opaqueIndex = currentOpaque ? index : index - 1;
					const transparentIndex = currentOpaque ? index - 1 : index;
					if (!opaqueBoundaryMask[opaqueIndex]) {
						opaqueBoundaryMask[opaqueIndex] = 1;
						opaqueBoundaryCount += 1;
					}
					if (!transparentBoundaryMask[transparentIndex]) {
						transparentBoundaryMask[transparentIndex] = 1;
						transparentBoundaryCount += 1;
					}
				}
				if (y > 0 && opaqueMask[index - width] !== currentOpaque) {
					const opaqueIndex = currentOpaque ? index : index - width;
					const transparentIndex = currentOpaque ? index - width : index;
					if (!opaqueBoundaryMask[opaqueIndex]) {
						opaqueBoundaryMask[opaqueIndex] = 1;
						opaqueBoundaryCount += 1;
					}
					if (!transparentBoundaryMask[transparentIndex]) {
						transparentBoundaryMask[transparentIndex] = 1;
						transparentBoundaryCount += 1;
					}
				}
			}
		}
		throwIfAborted(options);
		return {
			width,
			height,
			opaqueMask,
			opaqueBoundaryMask,
			transparentBoundaryMask,
			opaqueBoundaryCount,
			transparentBoundaryCount
		};
	}

	function createBoundaryDataFromRgba(rgba, width, height, alphaThreshold, options = {}) {
		validateDimensions(width, height);
		validateAlphaThreshold(alphaThreshold);
		if (!rgba || rgba.length !== width * height * 4) {
			throw new TypeError("RGBA画素データのサイズが画像サイズと一致しません。");
		}
		const opaqueMask = new Uint8Array(width * height);
		for (let index = 0; index < opaqueMask.length; index += 1) {
			opaqueMask[index] = rgba[index * 4 + 3] > alphaThreshold ? 1 : 0;
		}
		return createBoundaryDataFromOpaqueMask(opaqueMask, width, height, options);
	}

	async function createBoundaryDataFromOpaqueMaskAsync(opaqueMask, width, height, options) {
		const opaqueBoundaryMask = new Uint8Array(opaqueMask.length);
		const transparentBoundaryMask = new Uint8Array(opaqueMask.length);
		let opaqueBoundaryCount = 0;
		let transparentBoundaryCount = 0;
		let lastYieldAt = options.now();
		const startedAt = options.metrics ? lastYieldAt : 0;
		const initialYieldWaitMs = options.metrics?.yieldWaitMs || 0;

		for (let y = 0; y < height; y += 1) {
			throwIfAborted(options);
			const row = y * width;
			for (let x = 0; x < width; x += 1) {
				const index = row + x;
				const currentOpaque = opaqueMask[index];
				if (x > 0 && opaqueMask[index - 1] !== currentOpaque) {
					const opaqueIndex = currentOpaque ? index : index - 1;
					const transparentIndex = currentOpaque ? index - 1 : index;
					if (!opaqueBoundaryMask[opaqueIndex]) {
						opaqueBoundaryMask[opaqueIndex] = 1;
						opaqueBoundaryCount += 1;
					}
					if (!transparentBoundaryMask[transparentIndex]) {
						transparentBoundaryMask[transparentIndex] = 1;
						transparentBoundaryCount += 1;
					}
				}
				if (y > 0 && opaqueMask[index - width] !== currentOpaque) {
					const opaqueIndex = currentOpaque ? index : index - width;
					const transparentIndex = currentOpaque ? index - width : index;
					if (!opaqueBoundaryMask[opaqueIndex]) {
						opaqueBoundaryMask[opaqueIndex] = 1;
						opaqueBoundaryCount += 1;
					}
					if (!transparentBoundaryMask[transparentIndex]) {
						transparentBoundaryMask[transparentIndex] = 1;
						transparentBoundaryCount += 1;
					}
				}
			}
			if (y + 1 < height && options.now() - lastYieldAt >= options.yieldIntervalMs) {
				await options.yieldToBrowser();
				throwIfAborted(options);
				lastYieldAt = options.now();
			}
		}
		if (options.metrics) {
			addDebugDuration(
				options.metrics,
				"boundaryDetectMs",
				options.now() - startedAt - ((options.metrics.yieldWaitMs || 0) - initialYieldWaitMs)
			);
		}
		return {
			width,
			height,
			opaqueMask,
			opaqueBoundaryMask,
			transparentBoundaryMask,
			opaqueBoundaryCount,
			transparentBoundaryCount
		};
	}

	async function yieldToBrowserDefault() {
		await new Promise(resolve => setTimeout(resolve, 0));
	}

	async function createBoundaryDataFromAlphaPlane(alphaPlane, width, height, alphaThreshold, options = {}) {
		validateDimensions(width, height);
		validateAlphaThreshold(alphaThreshold);
		if (!(alphaPlane instanceof Uint8Array) || alphaPlane.length !== width * height) {
			throw new TypeError("アルファ面のサイズが画像サイズと一致しません。");
		}

		const stripHeight = Number.isInteger(options.stripHeight) && options.stripHeight >= 1
			? options.stripHeight
			: DEFAULT_STRIP_HEIGHT;
		const yieldIntervalMs = Number.isFinite(options.yieldIntervalMs) && options.yieldIntervalMs >= 0
			? options.yieldIntervalMs
			: DEFAULT_YIELD_INTERVAL_MS;
		const now = options.now || (() => performance.now());
		const yieldToBrowser = options.yieldToBrowser || yieldToBrowserDefault;
		const metrics = options.metrics && typeof options.metrics === "object" ? options.metrics : null;
		const opaqueMask = new Uint8Array(alphaPlane.length);
		let lastYieldAt = now();

		const measuredYieldToBrowser = async () => {
			const startedAt = metrics ? now() : 0;
			await yieldToBrowser();
			if (!metrics) return;
			metrics.yieldCount = (metrics.yieldCount || 0) + 1;
			addDebugDuration(metrics, "yieldWaitMs", now() - startedAt);
		};

		for (let startY = 0; startY < height; startY += stripHeight) {
			throwIfAborted(options);
			const end = Math.min(height, startY + stripHeight) * width;
			const classifyStartedAt = metrics ? now() : 0;
			for (let index = startY * width; index < end; index += 1) {
				opaqueMask[index] = alphaPlane[index] > alphaThreshold ? 1 : 0;
			}
			if (metrics) addDebugDuration(metrics, "alphaClassifyMs", now() - classifyStartedAt);
			if (end < alphaPlane.length && now() - lastYieldAt >= yieldIntervalMs) {
				await measuredYieldToBrowser();
				throwIfAborted(options);
				lastYieldAt = now();
			}
		}

		return createBoundaryDataFromOpaqueMaskAsync(opaqueMask, width, height, {
			...options,
			now,
			yieldToBrowser: measuredYieldToBrowser,
			yieldIntervalMs
		});
	}

	async function scanCanvas(canvas, alphaThreshold, options = {}) {
		validateAlphaThreshold(alphaThreshold);
		const width = canvas?.width;
		const height = canvas?.height;
		validateDimensions(width, height);
		const context = canvas.getContext?.("2d", { willReadFrequently: true });
		if (!context || typeof context.getImageData !== "function") {
			throw new Error("合成画像の画素を読み取れません。");
		}

		const pixelCount = width * height;
		const singleReadPixelLimit = Number.isInteger(options.singleReadPixelLimit) && options.singleReadPixelLimit >= 1
			? options.singleReadPixelLimit
			: DEFAULT_SINGLE_READ_PIXEL_LIMIT;
		const stripHeight = Number.isInteger(options.stripHeight) && options.stripHeight >= 1
			? options.stripHeight
			: DEFAULT_STRIP_HEIGHT;
		const yieldIntervalMs = Number.isFinite(options.yieldIntervalMs) && options.yieldIntervalMs >= 0
			? options.yieldIntervalMs
			: DEFAULT_YIELD_INTERVAL_MS;
		const now = options.now || (() => performance.now());
		const yieldToBrowser = options.yieldToBrowser || yieldToBrowserDefault;
		const metrics = options.metrics && typeof options.metrics === "object" ? options.metrics : null;
		const alphaPlane = new Uint8Array(pixelCount);
		const opaqueMask = new Uint8Array(pixelCount);
		let lastYieldAt = now();

		const measuredYieldToBrowser = async () => {
			const startedAt = metrics ? now() : 0;
			await yieldToBrowser();
			if (!metrics) return;
			metrics.yieldCount = (metrics.yieldCount || 0) + 1;
			addDebugDuration(metrics, "yieldWaitMs", now() - startedAt);
		};

		const readRows = (startY, readHeight) => {
			const readStartedAt = metrics ? now() : 0;
			const imageData = context.getImageData(0, startY, width, readHeight);
			if (metrics) addDebugDuration(metrics, "pixelReadMs", now() - readStartedAt);
			const rgba = imageData.data;
			const classifyStartedAt = metrics ? now() : 0;
			let sourceOffset = 3;
			for (let localY = 0; localY < readHeight; localY += 1) {
				const targetRow = (startY + localY) * width;
				for (let x = 0; x < width; x += 1, sourceOffset += 4) {
					const targetIndex = targetRow + x;
					const alpha = rgba[sourceOffset];
					alphaPlane[targetIndex] = alpha;
					opaqueMask[targetIndex] = alpha > alphaThreshold ? 1 : 0;
				}
			}
			if (metrics) addDebugDuration(metrics, "alphaClassifyMs", now() - classifyStartedAt);
		};

		throwIfAborted(options);
		if (pixelCount <= singleReadPixelLimit) {
			readRows(0, height);
		} else {
			for (let startY = 0; startY < height; startY += stripHeight) {
				throwIfAborted(options);
				readRows(startY, Math.min(stripHeight, height - startY));
				if (startY + stripHeight < height && now() - lastYieldAt >= yieldIntervalMs) {
					await measuredYieldToBrowser();
					throwIfAborted(options);
					lastYieldAt = now();
				}
			}
		}
		const boundaryData = await createBoundaryDataFromOpaqueMaskAsync(opaqueMask, width, height, {
			...options,
			now,
			yieldToBrowser: measuredYieldToBrowser,
			yieldIntervalMs
		});
		return { ...boundaryData, alphaPlane };
	}

	function ensureMaskWorkspace(workspace, width, height) {
		const target = workspace && typeof workspace === "object" ? workspace : {};
		const length = width * height;
		if (!(target.horizontalMask instanceof Uint8Array) || target.horizontalMask.length !== length) {
			target.horizontalMask = new Uint8Array(length);
		}
		if (!(target.outputMask instanceof Uint8Array) || target.outputMask.length !== length) {
			target.outputMask = new Uint8Array(length);
		}
		if (!(target.verticalCounts instanceof Int32Array) || target.verticalCounts.length !== width) {
			target.verticalCounts = new Int32Array(width);
		}
		target.width = width;
		target.height = height;
		return target;
	}

	// 横・縦のスライディング窓に分け、太さに比例する近傍ループを画素ごとに行いません。
	// placementMaskを渡した場合は、縦方向の最終走査中に表示位置の抽出も済ませます。
	function dilateMaskInto(mask, width, height, span, output, horizontal, options = {}, placementMask = null, placementValue = 1) {
		validateDimensions(width, height);
		if (!(mask instanceof Uint8Array) || mask.length !== width * height) {
			throw new TypeError("境界マスクのサイズが画像サイズと一致しません。");
		}
		if (!Number.isInteger(span) || span < 1) throw new RangeError("膨張幅は1以上の整数で指定してください。");
		if (!(output instanceof Uint8Array) || output.length !== mask.length
			|| !(horizontal instanceof Uint8Array) || horizontal.length !== mask.length) {
			throw new TypeError("膨張処理の作業領域が画像サイズと一致しません。");
		}
		if (placementMask && (!(placementMask instanceof Uint8Array) || placementMask.length !== mask.length)) {
			throw new TypeError("表示位置マスクのサイズが画像サイズと一致しません。");
		}

		const before = Math.floor((span - 1) / 2);
		const after = span - 1 - before;
		const metrics = options.metrics && typeof options.metrics === "object" ? options.metrics : null;
		const now = options.now || (() => performance.now());
		const horizontalStartedAt = metrics ? now() : 0;

		for (let y = 0; y < height; y += 1) {
			if ((y & 63) === 0) throwIfAborted(options);
			const row = y * width;
			let activeCount = 0;
			for (let x = 0; x <= after && x < width; x += 1) activeCount += mask[row + x];
			for (let x = 0; x < width; x += 1) {
				horizontal[row + x] = activeCount > 0 ? 1 : 0;
				const leavingX = x - before;
				const enteringX = x + after + 1;
				if (leavingX >= 0) activeCount -= mask[row + leavingX];
				if (enteringX < width) activeCount += mask[row + enteringX];
			}
		}
		if (metrics) addDebugDuration(metrics, "maskHorizontalMs", now() - horizontalStartedAt);

		const verticalStartedAt = metrics ? now() : 0;
		const workspace = options.workspace && typeof options.workspace === "object"
			? options.workspace
			: null;
		const verticalCounts = workspace?.verticalCounts instanceof Int32Array
			&& workspace.verticalCounts.length === width
			? workspace.verticalCounts
			: new Int32Array(width);
		verticalCounts.fill(0);
		for (let sourceY = 0; sourceY <= after && sourceY < height; sourceY += 1) {
			const sourceRow = sourceY * width;
			for (let x = 0; x < width; x += 1) verticalCounts[x] += horizontal[sourceRow + x];
		}
		for (let y = 0; y < height; y += 1) {
			if ((y & 63) === 0) throwIfAborted(options);
			const row = y * width;
			const leavingY = y - before;
			const enteringY = y + after + 1;
			const leavingRow = leavingY >= 0 ? leavingY * width : -1;
			const enteringRow = enteringY < height ? enteringY * width : -1;
			for (let x = 0; x < width; x += 1) {
				const index = row + x;
				const visible = verticalCounts[x] > 0
					&& (!placementMask || placementMask[index] === placementValue);
				output[index] = visible ? 1 : 0;
				if (leavingRow >= 0) verticalCounts[x] -= horizontal[leavingRow + x];
				if (enteringRow >= 0) verticalCounts[x] += horizontal[enteringRow + x];
			}
		}
		if (metrics) addDebugDuration(metrics, "maskVerticalAndPlacementMs", now() - verticalStartedAt);
		throwIfAborted(options);
		return output;
	}

	function dilateMask(mask, width, height, span, options = {}) {
		validateDimensions(width, height);
		if (!(mask instanceof Uint8Array) || mask.length !== width * height) {
			throw new TypeError("境界マスクのサイズが画像サイズと一致しません。");
		}
		if (!Number.isInteger(span) || span < 1) throw new RangeError("膨張幅は1以上の整数で指定してください。");
		// 呼び出し側は結果を読取専用で扱うため、膨張不要なら大画像の複製を作りません。
		if (span === 1) return mask;
		const workspace = ensureMaskWorkspace(options.workspace, width, height);
		const workspaceOptions = options.workspace === workspace ? options : { ...options, workspace };
		return dilateMaskInto(mask, width, height, span, workspace.outputMask, workspace.horizontalMask, workspaceOptions);
	}

	function createVisibleBoundaryMask(boundaryData, placement, thickness, options = {}) {
		const { width, height, opaqueMask, opaqueBoundaryMask, transparentBoundaryMask } = boundaryData || {};
		validateDimensions(width, height);
		validatePlacement(placement);
		if (!Number.isInteger(thickness) || thickness < 1) {
			throw new RangeError("表示用の境界幅は1以上の整数で指定してください。");
		}
		const showOpaque = placement === PLACEMENTS.INSIDE;
		const seed = placement === PLACEMENTS.CENTER
			? opaqueBoundaryMask
			: (showOpaque ? opaqueBoundaryMask : transparentBoundaryMask);
		const span = placement === PLACEMENTS.CENTER ? thickness : thickness * 2 - 1;
		// 1pxの各境界種別は、走査時点ですでに目的の側だけに分類されています。
		if (span === 1) return seed;
		const workspace = ensureMaskWorkspace(options.workspace, width, height);
		const workspaceOptions = options.workspace === workspace ? options : { ...options, workspace };
		return dilateMaskInto(
			seed,
			width,
			height,
			span,
			workspace.outputMask,
			workspace.horizontalMask,
			workspaceOptions,
			placement === PLACEMENTS.CENTER ? null : opaqueMask,
			showOpaque ? 1 : 0
		);
	}

	function createScaledMask(mask, sourceWidth, sourceHeight, targetWidth, targetHeight, options = {}) {
		validateDimensions(sourceWidth, sourceHeight);
		validateDimensions(targetWidth, targetHeight);
		if (!(mask instanceof Uint8Array) || mask.length !== sourceWidth * sourceHeight) {
			throw new TypeError("表示元マスクのサイズが画像サイズと一致しません。");
		}
		// 同じ解像度では読取専用マスクをそのまま使い、大画像の不要な複製を避けます。
		if (sourceWidth === targetWidth && sourceHeight === targetHeight) return mask;

		const output = new Uint8Array(targetWidth * targetHeight);
		for (let sourceY = 0; sourceY < sourceHeight; sourceY += 1) {
			if ((sourceY & 63) === 0) throwIfAborted(options);
			const targetYStart = Math.floor(sourceY * targetHeight / sourceHeight);
			const targetYEnd = Math.max(targetYStart + 1, Math.ceil((sourceY + 1) * targetHeight / sourceHeight));
			for (let sourceX = 0; sourceX < sourceWidth; sourceX += 1) {
				if (!mask[sourceY * sourceWidth + sourceX]) continue;
				const targetXStart = Math.floor(sourceX * targetWidth / sourceWidth);
				const targetXEnd = Math.max(targetXStart + 1, Math.ceil((sourceX + 1) * targetWidth / sourceWidth));
				for (let targetY = targetYStart; targetY < targetYEnd && targetY < targetHeight; targetY += 1) {
					const row = targetY * targetWidth;
					for (let targetX = targetXStart; targetX < targetXEnd && targetX < targetWidth; targetX += 1) {
						output[row + targetX] = 1;
					}
				}
			}
		}
		throwIfAborted(options);
		return output;
	}

	function parseHexColor(color) {
		const match = /^#([0-9a-f]{6})$/i.exec(color);
		if (!match) throw new TypeError("境界色は6桁の16進カラーコードで指定してください。");
		return [0, 2, 4].map(offset => Number.parseInt(match[1].slice(offset, offset + 2), 16));
	}

	function drawMaskToCanvas(canvas, mask, width, height, color) {
		validateDimensions(width, height);
		if (!(mask instanceof Uint8Array) || mask.length !== width * height) {
			throw new TypeError("描画マスクのサイズが表示サイズと一致しません。");
		}
		const context = canvas?.getContext?.("2d");
		if (!context || typeof context.createImageData !== "function" || typeof context.putImageData !== "function") {
			throw new Error("境界表示用Canvasを描画できません。");
		}
		const [red, green, blue] = parseHexColor(color);
		canvas.width = width;
		canvas.height = height;
		const imageData = context.createImageData(width, height);
		for (let index = 0; index < mask.length; index += 1) {
			if (!mask[index]) continue;
			const offset = index * 4;
			imageData.data[offset] = red;
			imageData.data[offset + 1] = green;
			imageData.data[offset + 2] = blue;
			imageData.data[offset + 3] = 255;
		}
		context.putImageData(imageData, 0, 0);
	}

	function recolorOverlayCanvas(canvas, color, options = {}) {
		const width = canvas?.width;
		const height = canvas?.height;
		validateDimensions(width, height);
		parseHexColor(color);
		const context = canvas.getContext?.("2d");
		if (!context || typeof context.save !== "function" || typeof context.restore !== "function"
			|| typeof context.fillRect !== "function") {
			throw new Error("境界表示用Canvasの色を変更できません。");
		}
		const metrics = options.metrics && typeof options.metrics === "object" ? options.metrics : null;
		const now = options.now || (() => performance.now());
		const transferStartedAt = metrics ? now() : 0;
		context.save();
		try {
			// 既存のアルファ形状を宛先にし、境界マスクを作り直さず色だけを置き換えます。
			context.globalCompositeOperation = "source-in";
			context.fillStyle = color;
			context.fillRect(0, 0, width, height);
		} finally {
			context.restore();
		}
		if (metrics) addDebugDuration(metrics, "canvasTransferMs", now() - transferStartedAt);
		return true;
	}

	function renderBoundaryOverlay(canvas, boundaryData, settings, options = {}) {
		const metrics = options.metrics && typeof options.metrics === "object" ? options.metrics : null;
		const now = options.now || (() => performance.now());
		const placement = validatePlacement(settings?.boundaryPlacement);
		// 境界の太さは、表示先Canvasの大きさではなく元画像の画素数を基準にします。
		// 表示用Canvasへの縮小・拡大は、この元画像マスクを作った後に行います。
		const sourceThickness = validateThickness(settings?.boundaryThickness);
		const targetWidth = Number.isInteger(options.width) ? options.width : boundaryData.width;
		const targetHeight = Number.isInteger(options.height) ? options.height : boundaryData.height;
		validateDimensions(targetWidth, targetHeight);
		const maskStartedAt = metrics ? now() : 0;
		const sourceMask = createVisibleBoundaryMask(boundaryData, placement, sourceThickness, options);
		const scaleStartedAt = metrics ? now() : 0;
		const displayMask = createScaledMask(
			sourceMask,
			boundaryData.width,
			boundaryData.height,
			targetWidth,
			targetHeight,
			options
		);
		if (metrics) addDebugDuration(metrics, "maskScaleMs", now() - scaleStartedAt);
		if (metrics) addDebugDuration(metrics, "maskRenderMs", now() - maskStartedAt);
		const transferStartedAt = metrics ? now() : 0;
		drawMaskToCanvas(canvas, displayMask, targetWidth, targetHeight, settings.color);
		if (metrics) addDebugDuration(metrics, "canvasTransferMs", now() - transferStartedAt);
		return { sourceThickness, displayMask };
	}

	function clearOverlayCanvas(canvas) {
		if (!canvas) return;
		canvas.width = 1;
		canvas.height = 1;
	}

	const api = Object.freeze({
		DEFAULT_SINGLE_READ_PIXEL_LIMIT,
		DEFAULT_STRIP_HEIGHT,
		DEFAULT_YIELD_INTERVAL_MS,
		PLACEMENTS,
		validateAlphaThreshold,
		validatePlacement,
		validateThickness,
		createAbortError,
		createBoundaryDataFromOpaqueMask,
		createBoundaryDataFromRgba,
		createBoundaryDataFromAlphaPlane,
		scanCanvas,
		ensureMaskWorkspace,
		dilateMaskInto,
		dilateMask,
		createVisibleBoundaryMask,
		createScaledMask,
		parseHexColor,
		drawMaskToCanvas,
		recolorOverlayCanvas,
		renderBoundaryOverlay,
		clearOverlayCanvas
	});

	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterTransparencyBoundary = api;
})(globalThis);
