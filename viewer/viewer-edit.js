"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、トリミングなど合成状態を調整する表示編集を担当します。
 * 数値入力とドラッグ操作を、同じトリミング状態へ反映します。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeAutoCropPreferences() {
		this.autoCropAlphaThresholdStorageKey = "character-viewer:auto-crop-alpha-threshold:v1";
		this.autoCropAlphaThreshold = 0;
		this.autoCropBusy = false;
		try {
			const saved = window.localStorage.getItem(this.autoCropAlphaThresholdStorageKey);
			if (saved !== null && this.parseAutoCropAlphaThreshold(saved) !== null) {
				this.autoCropAlphaThreshold = Number(saved);
			}
		} catch (error) {
			console.warn("自動トリミングのしきい値を復元できませんでした。", error);
		}
		window.addEventListener("storage", (event) => {
			if (event.key !== this.autoCropAlphaThresholdStorageKey || event.newValue === null) return;
			const value = this.parseAutoCropAlphaThreshold(event.newValue);
			if (value === null) return;
			this.autoCropAlphaThreshold = value;
			if (this.autoCropAlphaThresholdInput) this.autoCropAlphaThresholdInput.value = value;
		});
	},

	parseAutoCropAlphaThreshold(value) {
		const text = String(value).trim();
		if (!/^\d+$/.test(text)) return null;
		const number = Number(text);
		return Number.isInteger(number) && number >= 0 && number <= 255 ? number : null;
	},

	commitAutoCropAlphaThreshold() {
		const value = this.parseAutoCropAlphaThreshold(this.autoCropAlphaThresholdInput.value);
		if (value === null) {
			this.autoCropAlphaThresholdInput.value = this.autoCropAlphaThreshold;
			this.setStatus("アルファしきい値は0から255の整数で入力してください。", "error");
			return null;
		}
		this.autoCropAlphaThreshold = value;
		this.autoCropAlphaThresholdInput.value = value;
		try {
			window.localStorage.setItem(this.autoCropAlphaThresholdStorageKey, String(value));
		} catch (error) {
			console.warn("自動トリミングのしきい値を保存できませんでした。", error);
			this.setStatus("しきい値は使用できますが、ブラウザーへ保存できませんでした。", "error");
		}
		return value;
	},

	initializeCropSettings() {
		if (!this.cropSettingsInitialized) {
			this.cropEditToggle = document.getElementById("crop-edit-toggle");
			this.cropEditToggle.addEventListener("click", () => this.setCropEditing(true));
			this.previewPanToggle = document.getElementById("preview-pan-toggle");
			this.previewPanToggle.addEventListener("click", () => this.setCropEditing(false));
			this.cropSelection = document.getElementById("crop-selection");
			this.cropInputs = {
				left: document.getElementById("crop-left"),
				right: document.getElementById("crop-right"),
				top: document.getElementById("crop-top"),
				bottom: document.getElementById("crop-bottom")
			};
			this.cropRectInputs = {
				x: document.getElementById("crop-x"),
				y: document.getElementById("crop-y"),
				width: document.getElementById("crop-width"),
				height: document.getElementById("crop-height")
			};
			this.cropMarginPanel = document.getElementById("crop-margin-inputs");
			this.cropRectPanel = document.getElementById("crop-rect-inputs");
			this.cropInputModeButtons = [...document.querySelectorAll("[data-crop-input-mode]")];
			this.autoCropAlphaThresholdInput = document.getElementById("auto-crop-alpha-threshold");
			this.autoCropButton = document.getElementById("auto-crop-btn");
			Object.values(this.cropInputs).forEach((input) => input.addEventListener("change", () => this.setCropFromInputs()));
			Object.values(this.cropRectInputs).forEach((input) => input.addEventListener("change", () => this.setCropFromRectInputs()));
			this.cropInputModeButtons.forEach((button) => button.addEventListener("click", () => this.setCropInputMode(button.dataset.cropInputMode, true)));
			this.autoCropAlphaThresholdInput.addEventListener("change", () => this.commitAutoCropAlphaThreshold());
			this.autoCropButton.addEventListener("click", () => { void this.runAutoCrop(); });
			document.getElementById("reset-crop-btn").addEventListener("click", () => {
				this.resetCrop();
				this.recordViewerHistory();
				this.setStatus("トリミングを解除しました。");
			});
			this.viewer.addEventListener("pointerdown", (event) => this.startCropDrag(event));
			this.viewer.addEventListener("pointermove", (event) => this.moveCropDrag(event));
			this.viewer.addEventListener("pointerup", (event) => this.endCropDrag(event));
			this.viewer.addEventListener("pointercancel", (event) => this.endCropDrag(event));
			this.viewer.addEventListener("lostpointercapture", (event) => this.endCropDrag(event));
			window.addEventListener("blur", () => this.endCropDrag());
			// 修飾キーをドラッグ中に押し直しても、その場でトリミング枠へ反映しますわ
			window.addEventListener("keydown", (event) => this.refreshCropDragModifiers(event));
			window.addEventListener("keyup", (event) => this.refreshCropDragModifiers(event));
			this.cropSettingsInitialized = true;
		}
		this.setCropEditing(false);
		this.autoCropAlphaThresholdInput.value = this.autoCropAlphaThreshold;
		this.setCropInputMode(this.cropInputMode, false);
		this.resetCrop();
	},

	isSameCropRect(first, second) {
		return ["x", "y", "width", "height"].every((key) => first?.[key] === second?.[key]);
	},

	isFullImageCropRect(rect) {
		return rect?.x === 0 && rect?.y === 0
			&& rect?.width === this.originalSize?.width
			&& rect?.height === this.originalSize?.height;
	},

	async runAutoCrop() {
		const controller = window.characterLoader;
		if (!this.config || this.autoCropBusy || controller?.busy) return false;
		const alphaThreshold = this.commitAutoCropAlphaThreshold();
		if (alphaThreshold === null) return false;

		let operationSignature;
		try {
			operationSignature = this.createCompositeSourceSnapshot().signature;
		} catch (error) {
			this.setStatus(`自動トリミングを開始できません: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			return false;
		}

		this.autoCropBusy = true;
		try {
			controller?.setBusy(true);
			this.setStatus("不透明部分を確認しています…");
			const result = await this.getCompositeAlphaBounds(alphaThreshold);
			let currentSignature;
			try {
				currentSignature = this.createCompositeSourceSnapshot().signature;
			} catch (_error) {
				currentSignature = "";
			}
			if (result.signature !== operationSignature || currentSignature !== operationSignature) {
				this.setStatus("合成内容が変わったため、自動トリミングの結果を適用しませんでした。", "error");
				return false;
			}

			if (!result.bounds) {
				this.setStatus("指定したしきい値より大きいアルファ値の画素が見つからないため、トリミング範囲は変更しませんでした。");
				return false;
			}
			if (this.isFullImageCropRect(result.bounds)) {
				if (!this.isSameCropRect(this.crop, result.bounds)) {
					this.setCropRect(result.bounds);
					this.recordViewerHistory();
				}
				this.setStatus("指定したしきい値より大きいアルファ値の画素は画像全体にあります。");
				return true;
			}
			if (this.isSameCropRect(this.crop, result.bounds)) {
				this.setStatus("トリミング範囲はすでに指定した不透明度の範囲に合っています。");
				return true;
			}

			this.setCropRect(result.bounds);
			this.recordViewerHistory();
			const { x, y, width, height } = result.bounds;
			this.setStatus(`不透明部分に合わせてトリミングしました: X ${x}、Y ${y}、幅 ${width}、高さ ${height}`);
			return true;
		} catch (error) {
			console.error(error);
			if (error?.name === "SecurityError") {
				this.setStatus("自動トリミングには「起動用.bat」から開いてください（file:// の画像保護による制約です）。", "error");
			} else {
				this.setStatus(`自動トリミングに失敗しました: ${window.CharacterProjectAccess.describeError(error)}`, "error");
			}
			return false;
		} finally {
			this.autoCropBusy = false;
			controller?.setBusy(false);
		}
	},

	getCropSize() { return { width: this.crop.width, height: this.crop.height }; },

	resetCrop() {
		this.setCropRect({ x: 0, y: 0, width: this.originalSize.width, height: this.originalSize.height });
	},

	// 枠を画像の内側に収め、最低でも1×1pxを確保しますわ
	setCropRect(rect) {
		const image = this.originalSize;
		const left = this.clamp(Math.round(rect.x), 0, image.width - 1);
		const top = this.clamp(Math.round(rect.y), 0, image.height - 1);
		const right = this.clamp(Math.round(rect.x + rect.width), left + 1, image.width);
		const bottom = this.clamp(Math.round(rect.y + rect.height), top + 1, image.height);
		this.crop = { x: left, y: top, width: right - left, height: bottom - top };
		this.updateCropUI();
	},

	updateCropUI() {
		const { x, y, width, height } = this.crop;
		const image = this.originalSize;
		this.cropSelection.style.left = `${x / image.width * 100}%`;
		this.cropSelection.style.top = `${y / image.height * 100}%`;
		this.cropSelection.style.width = `${width / image.width * 100}%`;
		this.cropSelection.style.height = `${height / image.height * 100}%`;
		this.cropInputs.left.value = x;
		this.cropInputs.right.value = image.width - x - width;
		this.cropInputs.top.value = y;
		this.cropInputs.bottom.value = image.height - y - height;
		this.cropRectInputs.x.value = x;
		this.cropRectInputs.y.value = y;
		this.cropRectInputs.width.value = width;
		this.cropRectInputs.height.value = height;
		this.updatePercentPreview();
		this.handleOutputPresetChange();
	},

	setCropFromInputs() {
		const margins = Object.fromEntries(Object.entries(this.cropInputs).map(([name, input]) => [name, Number(input.value)]));
		if (Object.values(margins).some((value) => !Number.isInteger(value) || value < 0)) {
			this.setStatus("切り取りpxは0以上の整数で入力してください。");
			this.updateCropUI();
			return;
		}
		const width = this.originalSize.width - margins.left - margins.right;
		const height = this.originalSize.height - margins.top - margins.bottom;
		if (width < 1 || height < 1) {
			this.setStatus("トリミング後の幅と高さは1px以上にしてください。");
			this.updateCropUI();
			return;
		}
		this.setCropRect({ x: margins.left, y: margins.top, width, height });
		this.recordViewerHistory();
	},

	setCropFromRectInputs() {
		const rect = Object.fromEntries(Object.entries(this.cropRectInputs).map(([name, input]) => [name, Number(input.value)]));
		if (!Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.width) || !Number.isInteger(rect.height) || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1) {
			this.setStatus("範囲はX・Yを0以上、幅・高さを1以上の整数で入力してください。");
			this.updateCropUI();
			return;
		}
		this.setCropRect(rect);
		this.recordViewerHistory();
	},

	setCropInputMode(mode, shouldSave = false) {
		if (!["rect", "margins"].includes(mode)) return;
		this.cropInputMode = mode;
		const isRect = mode === "rect";
		this.cropRectPanel.classList.toggle("is-hidden", !isRect);
		this.cropMarginPanel.classList.toggle("is-hidden", isRect);
		this.cropInputModeButtons.forEach((button) => {
			const isActive = button.dataset.cropInputMode === mode;
			button.classList.toggle("is-active", isActive);
			button.setAttribute("aria-pressed", String(isActive));
		});
		if (shouldSave) this.saveCropInputModePreference();
	},

	pointToOriginal(event) {
		const bounds = this.viewer.getBoundingClientRect();
		return {
			x: this.clamp((event.clientX - bounds.left) / bounds.width * this.originalSize.width, 0, this.originalSize.width),
			y: this.clamp((event.clientY - bounds.top) / bounds.height * this.originalSize.height, 0, this.originalSize.height)
		};
	},

	setCropEditing(enabled) {
		// 編集モードは保存範囲・プリセット・履歴とは独立し、キャラクター読込ごとにオフ。
		if (!enabled) this.endCropDrag();
		this.endPreviewPan?.();
		this.cropEditing = Boolean(enabled);
		this.viewer.classList.toggle("is-crop-editing", this.cropEditing);
		this.cropEditToggle?.setAttribute("aria-pressed", String(this.cropEditing));
		this.cropEditToggle?.classList.toggle("is-active", this.cropEditing);
		this.previewPanToggle?.setAttribute("aria-pressed", String(!this.cropEditing));
		this.previewPanToggle?.classList.toggle("is-active", !this.cropEditing);
		this.updatePreviewPanCursor?.();
		if (this.previewPartHit) this.previewPartHit.bridgeClicks = [];
	},

	startCropDrag(event) {
		if (!this.cropEditing || event.button !== 0 || this.cropDrag) return;
		const handle = event.target.closest("[data-crop-action]");
		const action = handle ? handle.dataset.cropAction : "draw";
		const point = this.pointToOriginal(event);
		this.viewer.setPointerCapture(event.pointerId);
		this.cropDrag = { action, point, lastPoint: point, rect: { ...this.crop }, moveAxis: null, pointerId: event.pointerId };
		event.preventDefault();
	},

	moveCropDrag(event) {
		if (!this.cropDrag || event.pointerId !== this.cropDrag.pointerId) return;
		const point = this.pointToOriginal(event);
		this.cropDrag.lastPoint = point;
		this.applyCropDrag(point, event.shiftKey, event.altKey);
	},

	// Shift / Alt の押下・解除だけでも、現在位置のまま枠を描き直しますわ
	refreshCropDragModifiers(event) {
		if (!this.cropDrag || !["Shift", "Alt"].includes(event.key)) return;
		event.preventDefault();
		this.applyCropDrag(this.cropDrag.lastPoint, event.shiftKey, event.altKey);
	},

	applyCropDrag(point, shiftKey, altKey) {
		if (!this.cropDrag) return;
		const { action, point: start, rect } = this.cropDrag;
		if (action === "draw") {
			this.setCropRect(this.getDrawCropRect(start, point, shiftKey, altKey));
			return;
		}
		if (action === "move") {
			let deltaX = point.x - start.x;
			let deltaY = point.y - start.y;
			// 移動を開始した向きは、このドラッグ中ずっと覚えておきますわ
			if (!this.cropDrag.moveAxis && (deltaX !== 0 || deltaY !== 0)) {
				this.cropDrag.moveAxis = Math.abs(deltaX) >= Math.abs(deltaY) ? "x" : "y";
			}
			if (shiftKey && this.cropDrag.moveAxis === "x") deltaY = 0;
			if (shiftKey && this.cropDrag.moveAxis === "y") deltaX = 0;
			const x = this.clamp(rect.x + deltaX, 0, this.originalSize.width - rect.width);
			const y = this.clamp(rect.y + deltaY, 0, this.originalSize.height - rect.height);
			this.setCropRect({ x, y, width: rect.width, height: rect.height });
			return;
		}
		if (shiftKey || altKey) {
			this.setCropRect(this.getModifiedResizeCropRect(action, point, rect, shiftKey, altKey));
			return;
		}
		let left = rect.x;
		let right = rect.x + rect.width;
		let top = rect.y;
		let bottom = rect.y + rect.height;
		if (action.includes("w")) left = this.clamp(point.x, 0, right - 1);
		if (action.includes("e")) right = this.clamp(point.x, left + 1, this.originalSize.width);
		if (action.includes("n")) top = this.clamp(point.y, 0, bottom - 1);
		if (action.includes("s")) bottom = this.clamp(point.y, top + 1, this.originalSize.height);
		this.setCropRect({ x: left, y: top, width: right - left, height: bottom - top });
	},

	// 新規範囲：Shift は正方形、Alt は開始点を中心にした対称な範囲を作りますわ
	getDrawCropRect(start, point, shiftKey, altKey) {
		const image = this.originalSize;
		const directionX = point.x >= start.x ? 1 : -1;
		const directionY = point.y >= start.y ? 1 : -1;
		let distanceX = Math.abs(point.x - start.x);
		let distanceY = Math.abs(point.y - start.y);

		if (shiftKey) {
			let side = Math.max(distanceX, distanceY);
			const maxX = altKey ? Math.min(start.x, image.width - start.x) : (directionX > 0 ? image.width - start.x : start.x);
			const maxY = altKey ? Math.min(start.y, image.height - start.y) : (directionY > 0 ? image.height - start.y : start.y);
			side = Math.min(side, altKey ? Math.min(maxX, maxY) : Math.min(maxX, maxY));
			distanceX = side;
			distanceY = side;
		}

		if (altKey) {
			distanceX = Math.min(distanceX, Math.min(start.x, image.width - start.x));
			distanceY = Math.min(distanceY, Math.min(start.y, image.height - start.y));
			return { x: start.x - distanceX, y: start.y - distanceY, width: distanceX * 2, height: distanceY * 2 };
		}
		return {
			x: directionX > 0 ? start.x : start.x - distanceX,
			y: directionY > 0 ? start.y : start.y - distanceY,
			width: distanceX,
			height: distanceY
		};
	},

	// Shift / Alt を使う既存範囲のサイズ変更を、開始時の矩形を基準に計算しますわ
	getModifiedResizeCropRect(action, point, rect, shiftKey, altKey) {
		const image = this.originalSize;
		const isCorner = action.length === 2;
		const directionX = action.includes("w") ? -1 : action.includes("e") ? 1 : 0;
		const directionY = action.includes("n") ? -1 : action.includes("s") ? 1 : 0;
		const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };

		if (isCorner) {
			const anchor = altKey
				? center
				: { x: directionX < 0 ? rect.x + rect.width : rect.x, y: directionY < 0 ? rect.y + rect.height : rect.y };
			const distanceX = Math.max(0, directionX * (point.x - anchor.x));
			const distanceY = Math.max(0, directionY * (point.y - anchor.y));
			let width = altKey ? distanceX * 2 : distanceX;
			let height = altKey ? distanceY * 2 : distanceY;
			const maxWidth = altKey ? Math.min(anchor.x, image.width - anchor.x) * 2 : (directionX > 0 ? image.width - anchor.x : anchor.x);
			const maxHeight = altKey ? Math.min(anchor.y, image.height - anchor.y) * 2 : (directionY > 0 ? image.height - anchor.y : anchor.y);

			if (shiftKey) {
				const scale = Math.min(
					Math.max(width / rect.width, height / rect.height),
					maxWidth / rect.width,
					maxHeight / rect.height
				);
				width = rect.width * scale;
				height = rect.height * scale;
			} else {
				width = Math.min(width, maxWidth);
				height = Math.min(height, maxHeight);
			}
			return altKey
				? { x: anchor.x - width / 2, y: anchor.y - height / 2, width, height }
				: { x: directionX > 0 ? anchor.x : anchor.x - width, y: directionY > 0 ? anchor.y : anchor.y - height, width, height };
		}

		const isHorizontal = directionX !== 0;
		const anchor = altKey
			? center
			: isHorizontal
				? { x: directionX < 0 ? rect.x + rect.width : rect.x, y: center.y }
				: { x: center.x, y: directionY < 0 ? rect.y + rect.height : rect.y };
		const distance = isHorizontal
			? Math.max(0, directionX * (point.x - anchor.x))
			: Math.max(0, directionY * (point.y - anchor.y));
		let width = isHorizontal ? (altKey ? distance * 2 : distance) : rect.width;
		let height = isHorizontal ? rect.height : (altKey ? distance * 2 : distance);
		const maxWidth = altKey || !isHorizontal
			? Math.min(anchor.x, image.width - anchor.x) * 2
			: (directionX > 0 ? image.width - anchor.x : anchor.x);
		const maxHeight = altKey || isHorizontal
			? Math.min(anchor.y, image.height - anchor.y) * 2
			: (directionY > 0 ? image.height - anchor.y : anchor.y);

		if (shiftKey) {
			const scale = Math.min(
				(isHorizontal ? width : height) / (isHorizontal ? rect.width : rect.height),
				maxWidth / rect.width,
				maxHeight / rect.height
			);
			width = rect.width * scale;
			height = rect.height * scale;
		} else {
			width = Math.min(width, maxWidth);
			height = Math.min(height, maxHeight);
		}
		if (altKey) return { x: anchor.x - width / 2, y: anchor.y - height / 2, width, height };
		if (isHorizontal) return { x: directionX > 0 ? anchor.x : anchor.x - width, y: anchor.y - height / 2, width, height };
		return { x: anchor.x - width / 2, y: directionY > 0 ? anchor.y : anchor.y - height, width, height };
	},

	endCropDrag(event) {
		if (!this.cropDrag) return;
		const pointerId = this.cropDrag.pointerId;
		if (event?.pointerId !== undefined && event.pointerId !== pointerId) return;
		this.cropDrag = null;
		if (this.viewer.hasPointerCapture(pointerId)) this.viewer.releasePointerCapture(pointerId);
		this.recordViewerHistory();
	}
});
