"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、右ドックのパーツ選択カードとサムネイル表示を担当します。
 * サムネイルでは透明余白を除き、小さな差分でも見分けやすくしています。
 */

Object.assign(window.CharacterViewer.prototype, {
	// ロックはプリセットや履歴とは別に、キャラクター単位で保持します。
	getLayerLocksStorageKey() {
		return `character-viewer:layer-locks:v1:${this.projectStorageScope}:${encodeURIComponent(this.characterFolder || "")}`;
	},

	restoreLayerLocks() {
		this.lockedLayerIds = new Set();
		try {
			const ids = JSON.parse(localStorage.getItem(this.getLayerLocksStorageKey()) || "[]");
			if (Array.isArray(ids)) this.config.layers.forEach(layer => {
				if (ids.includes(layer.id)) this.lockedLayerIds.add(layer.id);
			});
		} catch (error) { console.warn("レイヤーロックを復元できませんでした。", error); }
	},

	isLayerLocked(id) { return this.lockedLayerIds?.has(id) || false; },

	setLayerLocked(id, locked) {
		if (!this.config.layers.some(layer => layer.id === id)) return;
		const previous = new Set(this.lockedLayerIds);
		if (locked) this.lockedLayerIds.add(id);
		else this.lockedLayerIds.delete(id);
		try {
			localStorage.setItem(this.getLayerLocksStorageKey(), JSON.stringify([...this.lockedLayerIds]));
		} catch (error) {
			this.lockedLayerIds = previous;
			this.setStatus("レイヤーロックをブラウザへ保存できませんでした。");
			this.renderLayerLocks();
			return;
		}
		this.renderLayerLocks();
		this.setStatus(locked ? "レイヤーをロックしました。プリセットの読み込みは適用できます。" : "レイヤーのロックを解除しました。");
	},

	renderLayerLocks() {
		this.menu.querySelectorAll(".category-card").forEach(card => {
			const locked = this.isLayerLocked(card.dataset.layerId);
			card.classList.toggle("is-locked", locked);
			const button = card.querySelector(".layer-lock-button");
			button.setAttribute("aria-pressed", String(locked));
			button.title = locked ? "レイヤーのロックを解除" : "レイヤーをロック";
			button.setAttribute("aria-label", `${card.querySelector(".layer-card-name").textContent}：${button.title}`);
			button.querySelector("use").setAttribute("href", locked ? "#icon-layer-lock" : "#icon-layer-unlock");
			card.querySelectorAll(".part-thumbnail").forEach(part => { part.disabled = locked; });
		});
		this.renderImageFilenameTargetLayers();
	},

	createMenu() {
		this.menu.replaceChildren();
		this.imageFilenameTargetLayerInputs = new Map();
		// JSONと合成の下→上の順序は保ち、右パネルだけ前面レイヤーから並べます。
		[...this.config.layers].reverse().forEach((layer) => {
			const card = document.createElement("section");
			card.className = "category-card";
			card.dataset.layerId = layer.id;
			const heading = document.createElement("h2");
			const name = document.createElement("span");
			name.className = "layer-card-name";
			name.textContent = layer.name;
			const filenameControls = this.createImageFilenameTargetLayerControl(layer);
			const count = document.createElement("small");
			count.textContent = `${layer.files.length}個`;
			filenameControls.append(count);
			const lock = document.createElement("button");
			lock.type = "button";
			lock.className = "layer-lock-button";
			lock.dataset.helpKey = "main-parts-layer-lock";
			const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
			icon.classList.add("icon");
			icon.setAttribute("aria-hidden", "true");
			icon.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "use"));
			lock.append(icon);
			lock.addEventListener("click", () => this.setLayerLocked(layer.id, !this.isLayerLocked(layer.id)));
			filenameControls.append(lock);
			heading.append(name, filenameControls);
			card.appendChild(heading);

			const grid = document.createElement("div");
			grid.className = "parts-grid";
			grid.dataset.helpKey = "main-parts-selection";
			card.appendChild(grid);
			this.thumbnailElements[layer.id] = [];
			if (layer.allowNone) grid.appendChild(this.createThumbnail(layer, -1, "なし"));
			layer.files.forEach((file, index) => grid.appendChild(this.createThumbnail(layer, index, file)));
			this.menu.appendChild(card);
		});
		this.renderLayerLocks();
		this.updatePartColumns();
	},

	createImageFilenameTargetLayerControl(layer) {
		const controls = document.createElement("span");
		controls.className = "image-filename-layer-controls";
		const label = document.createElement("label");
		label.className = "image-filename-layer-toggle";
		label.dataset.helpKey = "main-parts-filename-target";
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.dataset.imageFilenameLayerId = layer.id;
		checkbox.setAttribute("aria-label", `${layer.name}レイヤーを通常PNGのparts表記と、一括保存の組み合わせ対象の初期選択に使う`);
		const text = document.createElement("span");
		text.textContent = "<parts>";
		label.append(checkbox, text);
		controls.append(label);
		this.imageFilenameTargetLayerInputs.set(layer.id, { checkbox, label, layer });
		checkbox.addEventListener("change", () => this.changeImageFilenameTargetLayer(layer, checkbox.checked));
		window.CheckboxPaint.bind(checkbox,{group:"main-parts",key:layer.id,onPaint:checked=>this.changeImageFilenameTargetLayer(layer,checked)});
		return controls;
	},

	changeImageFilenameTargetLayer(layer, checked) {
		if (this.isLayerLocked(layer.id)) {
			this.renderImageFilenameTargetLayers();
			return;
		}
		const wasChecked = this.imageFilenameTargetLayerIds.has(layer.id);
		if (checked) this.imageFilenameTargetLayerIds.add(layer.id);
		else this.imageFilenameTargetLayerIds.delete(layer.id);
		if (!this.saveImageFilenameTargetLayers()) {
			if (wasChecked) this.imageFilenameTargetLayerIds.add(layer.id);
			else this.imageFilenameTargetLayerIds.delete(layer.id);
			this.renderImageFilenameTargetLayers();
			return;
		}
		this.renderImageFilenameTargetLayers();
		this.handlePartsPresetSelectionChange();
		this.recordViewerHistory();
		if (this.imageFilenameRulesDialog?.open) this.renderImageFilenameRulePreview();
		this.setStatus(`${layer.name}レイヤーを通常PNGの<parts>表記と、一括保存の組み合わせ対象の初期選択に${checked ? "含めます" : "含めません"}。`);
	},

	renderImageFilenameTargetLayers() {
		if (!this.imageFilenameTargetLayerInputs) return;
		const enabled = this.isImageFilenameTargetLayerSelectionEnabled();
		this.imageFilenameTargetLayerInputs.forEach(({ checkbox, label, layer }, layerId) => {
			const locked = this.isLayerLocked(layerId);
			checkbox.checked = this.imageFilenameTargetLayerIds.has(layerId);
			checkbox.disabled = !enabled || locked;
			label.classList.toggle("is-disabled", !enabled || locked);
			label.title = locked ? "ロック中は変更できません。プリセットの読み込みは適用できます。" : enabled
				? `${layer.name}レイヤーを通常PNGの<parts>表記と、一括保存の組み合わせ対象の初期選択に使う。通常PNGで<parts>を使わない場合、その保存名は変わりません。`
				: "キャラクターを開くと設定できます";
		});
	},

	createThumbnail(layer, index, label) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = `part-thumbnail${this.partDisplayMode === "filename" ? " filename-choice" : ""}`;
		const state = index === -1 ? null : this.imageStates?.get(label);
		button.title = state ? `${label}\n${state.path}: ${state.reason}` : label;
		button.setAttribute("aria-label", `${layer.name}: ${label}`);
		button.dataset.index = String(index);
		button.addEventListener("click", () => this.selectPart(layer, index));
		if (index === -1) {
			button.classList.add("none-thumbnail");
			button.textContent = "なし";
		} else {
			const name = document.createElement("span");
			name.textContent = this.getPartDisplayName(label);
			if (this.partDisplayMode === "thumbnail") {
				if (state && !this.imageCache.has(label)) {
					const placeholder = document.createElement("span");
					placeholder.className = "part-image-placeholder";
					placeholder.textContent = "画像なし";
					button.appendChild(placeholder);
				} else button.appendChild(this.createTrimmedThumbnail(label));
			}
			button.appendChild(name);
			const statusLabel = { external: "外部参照", missing: "リンク切れ", unverified: "確認不能" }[state?.status];
			if (statusLabel) {
				const badge = document.createElement("span");
				badge.className = `part-reference-badge is-${state.status}`;
				badge.textContent = statusLabel;
				button.appendChild(badge);
				button.classList.add("has-reference-status");
			}
		}
		this.thumbnailElements[layer.id].push(button);
		const active = this.selected[layer.id] === index;
		button.classList.toggle("selected", active);
		button.setAttribute("aria-pressed", String(active));
		return button;
	},

	// 一覧は見通しを優先して拡張子を省き、正確なファイル名はツールチップへ残しますわ
	getPartDisplayName(fileName) {
		return String(fileName).replace(/\.[^./\\]+$/, "");
	},

	createTrimmedThumbnail(file) {
		const image = this.imageCache.get(file);
		if (!image) return this.createOriginalThumbnail(file);
		try {
			const bounds = this.getOpaqueBounds(file, image);
			const canvas = document.createElement("canvas");
			const size = 120;
			canvas.width = size;
			canvas.height = size;
			const context = canvas.getContext("2d");
			const padding = 10;
			const scale = Math.min((size - padding * 2) / bounds.width, (size - padding * 2) / bounds.height);
			const width = bounds.width * scale;
			const height = bounds.height * scale;
			context.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, (size - width) / 2, (size - height) / 2, width, height);
			canvas.className = "thumbnail-canvas";
			return canvas;
		} catch (error) {
			// 起動用バッチを使わないfile://では、画素取得を拒否される場合がありますわ
			return this.createOriginalThumbnail(file);
		}
	},

	createOriginalThumbnail(file) {
		const image = document.createElement("img");
		image.src = this.imageUrl(file);
		image.alt = "";
		return image;
	},

	getOpaqueBounds(file, image) {
		if (this.thumbnailBoundsCache.has(file)) return this.thumbnailBoundsCache.get(file);
		const sample = document.createElement("canvas");
		const maximum = 320;
		const scale = Math.min(1, maximum / Math.max(image.naturalWidth, image.naturalHeight));
		const width = Math.max(1, Math.round(image.naturalWidth * scale));
		const height = Math.max(1, Math.round(image.naturalHeight * scale));
		sample.width = width;
		sample.height = height;
		const context = sample.getContext("2d", { willReadFrequently: true });
		context.drawImage(image, 0, 0, width, height);
		const pixels = context.getImageData(0, 0, width, height).data;
		let left = width;
		let top = height;
		let right = -1;
		let bottom = -1;
		for (let y = 0; y < height; y += 1) {
			for (let x = 0; x < width; x += 1) {
				if (pixels[(y * width + x) * 4 + 3] > 8) {
					left = Math.min(left, x);
					top = Math.min(top, y);
					right = Math.max(right, x);
					bottom = Math.max(bottom, y);
				}
			}
		}
		const bounds = right < left
			? { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight }
			: {
				x: Math.max(0, Math.floor(left / scale) - 2),
				y: Math.max(0, Math.floor(top / scale) - 2),
				width: Math.min(image.naturalWidth, Math.ceil((right - left + 1) / scale) + 4),
				height: Math.min(image.naturalHeight, Math.ceil((bottom - top + 1) / scale) + 4)
			};
		this.thumbnailBoundsCache.set(file, bounds);
		return bounds;
	},

	applyPreviewLayerSource(layerId, source, original) {
		const previous = this.layerElements[layerId];
		if (!previous) return;
		// 読込済み画像を複製し、寸法を揃えてから置換。旧画像を新寸法に変形させません。
		const image = original ? original.cloneNode(false) : document.createElement("img");
		image.className = previous.className;
		image.id = previous.id;
		image.alt = "";
		image.style.width = `${(original?.naturalWidth || 1) / (this.originalSize?.width || 1) * 100}%`;
		image.style.height = `${(original?.naturalHeight || 1) / (this.originalSize?.height || 1) * 100}%`;
		if (!original) image.src = source;
		previous.replaceWith(image);
		this.layerElements[layerId] = image;
	},

	selectPart(layer, index, { ignoreLock = false } = {}) {
		if (!ignoreLock && this.isLayerLocked(layer.id)) return;
		const previousIndex = this.selected[layer.id];
		const file = index === -1 ? null : layer.files[index];
		const source = file && this.imageCache.has(file) ? this.imageUrl(file) : "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
		const original = file ? this.imageCache.get(file) : null;
		// 境界表示中は、画像と新しい境界を同じ描画タイミングで差し替えます。
		if (!this.stagePreviewLayerSource?.(layer.id, source, original)) this.applyPreviewLayerSource(layer.id, source, original);
		this.selected[layer.id] = index;
		// 選択表示が変わる2件だけを更新します。「なし」がある場合は配列の先頭です。
		const buttons = this.thumbnailElements[layer.id];
		const offset = layer.allowNone ? 1 : 0;
		new Set([previousIndex, index]).forEach((partIndex) => {
			if (!Number.isInteger(partIndex)) return;
			const button = buttons[partIndex + offset];
			if (!button) return;
			const active = partIndex === index;
			button.classList.toggle("selected", active);
			button.setAttribute("aria-pressed", String(active));
		});
		this.handlePartsPresetSelectionChange();
		this.recordViewerHistory();
		this.schedulePreviewDisplaySourceRefresh?.();
		this.schedulePreviewPartHitRefresh?.();
		this.updateImageReferenceWarnings();
	},

	updateImageReferenceWarnings() {
		const summary = document.getElementById("image-reference-warning");
		if (!summary) return;
		if (!this.config) { summary.hidden = true; summary.textContent = ""; return; }
		const problems = [];
		const statusName = { missing: "リンク切れ", unverified: "確認不能" };
		const include = (file, label) => {
			const state = this.imageStates?.get(file);
			if (statusName[state?.status]) problems.push({ file, label, state });
		};
		this.config.layers.forEach(layer => layer.files.forEach(file => include(file, `${layer.name} / `)));
		const selectedMissing = this.getMissingCompositeImages?.() || [];
		summary.hidden = Boolean(this.originalSize) && problems.length === 0;
		if (summary.hidden) { summary.textContent = ""; return; }
		const currentMessage = !this.originalSize
			? "画像サイズを特定できません。画像を配置して再読込してください。"
			: selectedMissing.length
				? `現在の合成で描画できない画像：${selectedMissing.map(item => `${item.label}「${item.file}」`).join("、")}。`
				: "現在の合成には、参照に問題のある画像を使用していません。";
		const detail = problems.map(({ file, label, state }) =>
			`${label}「${file}」: ${statusName[state.status]}（${state.path}）`).join(" ／ ");
		summary.textContent = problems.length
			? `${currentMessage} 参照に問題のある画像は${problems.length}件です。${detail}`
			: currentMessage;
	},

	setDefaults(options) { this.config.layers.forEach((layer) => this.selectPart(layer, layer.defaultIndex, options)); },

	setRandomParts() {
		this.runWithoutViewerHistory(() => {
			this.config.layers.forEach((layer) => {
				if (this.isLayerLocked(layer.id)) return;
				// allowNoneがtrueのときだけ、-1（なし）も候補になりますわ
				const first = layer.allowNone ? -1 : 0;
				const index = first + Math.floor(Math.random() * (layer.files.length - first));
				this.selectPart(layer, index);
			});
		});
		this.recordViewerHistory();
		this.setStatus("ランダムにパーツを選択しました。");
	}
});
