"use strict";

/*
 * sabunPepper Editor
 * レイヤー画面・パーツ操作をまとめた機能です。
 * 表示、追加、並べ替え、ドックとの連携を一か所で保守できるようにしています。
 */

Object.assign(window.ConfigEditor.prototype, {
	createLayerCard(layer, index, visualIndex) {
		const card = this.layerTemplate.content.firstElementChild.cloneNode(true);
		card.id = `layer-card-${index}`;
		card.draggable = true;
		card.dataset.layerKey = this.getLayerKey(layer);
		card.classList.toggle("is-active", this.getLayerKey(layer) === this.activeLayerKey);
		const orderBadge = card.querySelector(".layer-order");
		orderBadge.textContent = this.formatLayerNumber(visualIndex);
		orderBadge.title = `レイヤー ${this.formatLayerNumber(visualIndex)}をアクティブにする`;
		orderBadge.setAttribute("aria-label", orderBadge.title);
		orderBadge.addEventListener("click", () => this.setActiveLayer(layer));
		const cardTitle = card.querySelector(".layer-card-title");
		const updateCardTitle = () => {
			const title = layer.name || "（名称未設定）";
			cardTitle.textContent = title;
			cardTitle.title = title;
		};
		updateCardTitle();
		const nameInput = card.querySelector(".layer-name");
		const idInput = card.querySelector(".layer-id");
		const templateButton = card.querySelector('.layer-template-button');
		templateButton.disabled = this.layerTemplates.length === 0;
		templateButton.addEventListener('click', () => this.toggleLayerTemplateMenu(templateButton, layer));
		const allowNone = card.querySelector(".layer-allow-none");
		const defaultSelect = card.querySelector(".layer-default");
		// パーツ数は設定JSONから算出するだけの補助情報です。編集対象にはしませんわ
		card.querySelectorAll(".layer-part-count").forEach((count) => {
			count.textContent = `パーツ数：${layer.files.length}`;
		});
		nameInput.value = layer.name;
		idInput.value = layer.id;
		allowNone.checked = layer.allowNone;
		this.fillDefaultOptions(defaultSelect, layer);

		// 中央の入力欄は再描画せず、一覧だけを少し遅らせて同期しますわ。これにより入力中のカーソルやスクロール位置を維持できますの
		nameInput.addEventListener("focus", () => this.beginTextHistoryEdit());
		idInput.addEventListener("focus", () => this.beginTextHistoryEdit());
		nameInput.addEventListener("input", () => {
			layer.name = nameInput.value;
			updateCardTitle();
			// 定義済みの表示名を選んだ時だけ、空のID欄へ対応するIDを補いますわ。既存のIDは上書きしないため、テンプレートを起点にした個別調整も安全ですの
			const template = this.findLayerTemplate("name", nameInput.value);
			if (template && !idInput.value.trim()) {
				idInput.value = template.id;
				layer.id = template.id;
			}
			this.validate(true);
			this.scheduleLayerNavigatorUpdate();
		});
		idInput.addEventListener("input", () => {
			layer.id = idInput.value.trim();
			// ID側の候補選択では、空の表示名欄だけを対応する日本語名で補いますわ
			const template = this.findLayerTemplate("id", idInput.value);
			if (template && !nameInput.value.trim()) {
				nameInput.value = template.name;
				layer.name = template.name;
				updateCardTitle();
			}
			this.validate(true);
			this.scheduleLayerNavigatorUpdate();
		});
		// 別の項目へ移ったときは、待ち時間を設けず確定表示にしますわ
		nameInput.addEventListener("blur", () => {
			this.flushLayerNavigatorUpdate();
			this.finishTextHistoryEdit();
		});
		idInput.addEventListener("blur", () => {
			this.flushLayerNavigatorUpdate();
			this.finishTextHistoryEdit();
		});
		allowNone.addEventListener("change", () => {
			layer.allowNone = allowNone.checked;
			if (!layer.allowNone && layer.defaultIndex === -1) layer.defaultIndex = 0;
			this.render({ scroll: "preserve" });
		});
		defaultSelect.addEventListener("change", () => {
			layer.defaultIndex = Number(defaultSelect.value);
			this.renderInitialPreview();
			this.updateDocumentState();
		});
		// 親カードは draggable ですが、フォーム操作中は文字選択・横方向の確認を優先しますわ。pointerdown 中だけ親のドラッグを止めることで、入力欄からレイヤー移動が始まりませんの
		card.querySelectorAll("input, select, textarea").forEach((control) => {
			const restoreCardDrag = () => {
				card.draggable = true;
				window.removeEventListener("pointerup", restoreCardDrag);
				window.removeEventListener("pointercancel", restoreCardDrag);
				window.removeEventListener("blur", restoreCardDrag);
			};
			control.addEventListener("pointerdown", () => {
				card.draggable = false;
				window.addEventListener("pointerup", restoreCardDrag);
				window.addEventListener("pointercancel", restoreCardDrag);
				window.addEventListener("blur", restoreCardDrag);
			});
			control.addEventListener("dragstart", (event) => {
				event.preventDefault();
				event.stopPropagation();
			});
		});
		const moveUp = card.querySelector(".move-layer-up");
		const moveDown = card.querySelector(".move-layer-down");
		moveUp.disabled = index === this.config.layers.length - 1;
		moveDown.disabled = index === 0;
		moveUp.addEventListener("click", () => this.moveLayer(index, -1));
		moveDown.addEventListener("click", () => this.moveLayer(index, 1));
		card.querySelector(".remove-layer").addEventListener("click", () => this.deleteLayer(layer));
		const workspace = card.querySelector(".part-workspace");
		this.bindPartWorkspace(workspace, layer);
		const parts = card.querySelector(".part-list");
		layer.files.forEach((file, fileIndex) => {
			parts.appendChild(this.createPartItem(layer, file, fileIndex));
		});
		const additions = document.createElement("div");
		additions.className = "help-target-group layer-image-additions";
		additions.append(this.createAddPartTile(layer, layer.files.length === 0), this.createAddPartFolderTile(layer));
		parts.appendChild(additions);
		this.bindCentralLayerCardDrag(card, index);
		return card;
	}

,    fillDefaultOptions(select, layer) {
		select.replaceChildren();
		if (layer.allowNone) select.appendChild(new Option("なし", "-1"));
		layer.files.forEach((file, index) => select.appendChild(new Option(file, String(index))));
		const validMinimum = layer.allowNone ? -1 : 0;
		if (layer.defaultIndex < validMinimum || layer.defaultIndex >= layer.files.length) layer.defaultIndex = validMinimum;
		select.value = String(layer.defaultIndex);
	}

,    isFileDrag(event) {
		return Boolean(event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files"));
	}

	// MIME type は OS やブラウザによって空になることがあるため、ここでは拡張子を正としますわ。エディターとビューアーで同じ PNG / WebP だけを扱う方針ですの
,    isSupportedImageName(fileName) {
		return typeof fileName === "string" && /\.(png|webp)$/i.test(fileName.trim());
	}

,    getSupportedPartFiles(files) {
		return files.filter((file) => this.isSupportedImageName(file.name));
	}

	// ファイル選択とドロップのどちらでも、対象外形式を黙って無視しないようにしますわ
,    showUnsupportedPartFileMessage(files, supportedFiles) {
		const unsupportedCount = files.length - supportedFiles.length;
		if (files.length === 0 || unsupportedCount === 0) return;
		const message = "パーツ画像は PNG または WebP のみ追加できます。";
		this.showMessage(supportedFiles.length > 0 ? `${message} 対象外の${unsupportedCount}件は追加しませんでした。` : message, "error");
	}

,    bindPartWorkspace(workspace, layer) {
		workspace.addEventListener("dragenter", (event) => {
			if (this.isFileDrag(event)) {
				event.preventDefault();
				workspace.classList.add("is-file-dragover");
			} else if (this.draggedPart) {
				event.preventDefault();
				workspace.classList.add("is-part-dragover");
			}
		});
		workspace.addEventListener("dragover", (event) => {
			if (this.isFileDrag(event)) {
				event.preventDefault();
				workspace.classList.add("is-file-dragover");
				event.dataTransfer.dropEffect = "copy";
			} else if (this.draggedPart) {
				event.preventDefault();
				workspace.classList.add("is-part-dragover");
				event.dataTransfer.dropEffect = "move";
				// タイル以外の余白・追加タイル上では、末尾へ入る細いスロットを見せますわ
				if (!event.target.closest(".part-item")) {
					this.showPartDropSlot(layer, layer.files.length, workspace.querySelector(".part-list"));
				}
			}
		});
		workspace.addEventListener("dragleave", (event) => {
			if (!workspace.contains(event.relatedTarget)) workspace.classList.remove("is-file-dragover", "is-part-dragover");
		});
		workspace.addEventListener("drop", (event) => {
			event.preventDefault();
			workspace.classList.remove("is-file-dragover", "is-part-dragover");
			const partTarget = this.partDropTarget;
			this.clearPartDropSlot();
			if (this.isFileDrag(event)) {
				const folders = this.getDroppedPartFolderEntries(event.dataTransfer);
				if (folders.length) {
					if (folders.length !== 1 || [...event.dataTransfer.items].some(item => {
						const entry = item.kind === "file" ? item.webkitGetAsEntry?.() : null;
						return entry && !entry.isDirectory;
					})) {
						this.showMessage("フォルダは一度に1つだけ、画像ファイルと分けてドロップしてください。", "error");
						return;
					}
					void this.openDroppedPartFolder(layer, folders[0]);
					return;
				}
				const files = [...event.dataTransfer.files];
				const supportedFiles = this.getSupportedPartFiles(files);
				if (supportedFiles.length === 0) {
					this.showMessage("パーツ画像は PNG または WebP のみ追加できます。", "error");
					return;
				}
				this.addPartFiles(layer, supportedFiles);
				this.showUnsupportedPartFileMessage(files, supportedFiles);
				return;
			}
			// スロット位置があればその場所へ、なければ移動先レイヤーの末尾へ追加しますわ
			if (this.draggedPart) {
				const targetIndex = partTarget?.layer === layer ? partTarget.index : layer.files.length;
				this.movePartToLayer(this.draggedPart.layer, this.draggedPart.index, layer, targetIndex);
			}
		});
	}

,    clearPartDropSlot() {
		this.partDropPlaceholder.remove();
		this.partDropTarget = null;
	}

	// タイルとタイルの間を示すため、細いスロットだけを実体として挿入しますわ
,    showPartDropSlot(layer, targetIndex, partList, referenceNode = null) {
		if (!partList) return;
		this.partDropTarget = { layer, index: targetIndex };
		const addTile = partList.querySelector(".layer-image-additions");
		partList.insertBefore(this.partDropPlaceholder, referenceNode || addTile || null);
	}

,    addPartFiles(layer, files) {
		if (this.projectSource?.kind === "directory") {
			void this.startPartImageImport(layer, this.getSupportedPartFiles(files));
			return;
		}
		// 呼び出し元が増えても制限をすり抜けないよう、ここでも絞り込みますわ
		this.getSupportedPartFiles(files).forEach((file) => {
			if (!layer.files.includes(file.name)) layer.files.push(file.name);
			const oldUrl = this.previewUrls.get(file.name);
			if (oldUrl) {
				this.initialPreviewImageCache.delete(oldUrl);
				URL.revokeObjectURL(oldUrl);
			}
			this.previewUrls.set(file.name, URL.createObjectURL(file));
			this.selectedPartFiles.set(file.name, file);
		});
		this.partReferenceCheckSignature = null;
		this.render({ scroll: "preserve" });
	}

,    createAddPartTile(layer, isEmpty) {
		const tile = document.createElement("button");
		tile.type = "button";
		tile.className = "add-part-tile";
		tile.dataset.helpKey = "layer-help-add";
		tile.classList.toggle("is-empty", isEmpty);
		const title = document.createElement("strong");
		title.textContent = "＋ 画像を追加";
		const help = document.createElement("span");
		help.textContent = "画像をここ、または一覧内へドロップ";
		tile.append(title, help);
		tile.addEventListener("click", () => this.openPartFilePicker(layer));
		return tile;
	}

,    createAddPartFolderTile(layer) {
		const tile = document.createElement("button");
		tile.type = "button";
		tile.className = "add-part-tile add-part-folder-tile";
		tile.dataset.helpKey = "layer-help-add-reference";
		tile.append(Object.assign(document.createElement("strong"), { textContent: "＋ 他キャラの画像" }),
			Object.assign(document.createElement("span"), { textContent: "登録済み画像を相対参照（コピーなし）" }));
		tile.addEventListener("click", () => this.openOtherCharacterPartsDialog(layer));
		return tile;
	}

	// ドロップと同じ addPartFiles を使うため、登録・プレビューの挙動が一致しますわ
,    openPartFilePicker(layer) {
		this.pendingPartLayer = layer;
		this.partImageInput.click();
	}

,    createPartItem(layer, file, index) {
		const item = document.createElement("div");
		item.className = "part-item";
		item.draggable = true;
		item.dataset.partIndex = String(index);
		const preview = document.createElement("div");
		preview.className = "help-target-group";
		preview.dataset.helpKey = "layer-help-parts";
		const image = document.createElement("img");
		image.alt = file;
		// 画像自身の標準ドラッグではなく、親のパーツタイルをドラッグ対象にしますわ。画像を確認したい場合は右クリックから別タブで開けますの
		image.draggable = false;
		this.setEditorImageSource(image, file);
		image.addEventListener("error", () => {
			image.replaceWith(Object.assign(document.createElement("div"), {
				className: "part-preview-placeholder missing-note",
				textContent: "未検出"
			}));
		}, { once: true });
		const filename = document.createElement("span");
		filename.className = "part-filename";
		filename.title = file;
		filename.textContent = file;
		preview.append(image, filename);
		item.appendChild(preview);
		const controls = document.createElement("div");
		controls.className = "part-controls";
		const moveLeft = document.createElement("button");
		moveLeft.type = "button";
		moveLeft.className = "secondary-button";
		moveLeft.dataset.helpKey = "layer-help-part-left";
		moveLeft.title = "左へ移動";
		moveLeft.setAttribute("aria-label", "左へ移動");
		moveLeft.appendChild(this.createIcon("chevron-left"));
		moveLeft.disabled = index === 0;
		moveLeft.addEventListener("click", () => this.movePart(layer, index, index - 1));
		controls.appendChild(moveLeft);
		const remove = document.createElement("button");
		remove.type = "button";
		remove.className = "danger-button";
		remove.dataset.helpKey = "layer-help-part-delete";
		remove.title = "パーツを削除";
		remove.setAttribute("aria-label", "パーツを削除");
		remove.appendChild(this.createIcon("trash-2"));
		remove.addEventListener("click", () => {
			layer.files.splice(index, 1);
			if (layer.defaultIndex >= layer.files.length) layer.defaultIndex = layer.allowNone ? -1 : 0;
			this.render({ scroll: "preserve" });
		});
		controls.appendChild(remove);
		const moveRight = document.createElement("button");
		moveRight.type = "button";
		moveRight.className = "secondary-button";
		moveRight.dataset.helpKey = "layer-help-part-right";
		moveRight.title = "右へ移動";
		moveRight.setAttribute("aria-label", "右へ移動");
		moveRight.appendChild(this.createIcon("chevron-right"));
		moveRight.disabled = index === layer.files.length - 1;
		moveRight.addEventListener("click", () => this.movePart(layer, index, index + 1));
		controls.appendChild(moveRight);
		item.appendChild(controls);
		const editReference = document.createElement("button");
		editReference.type = "button";
		editReference.className = "secondary-button part-reference-edit-button";
		editReference.dataset.helpKey = "layer-help-part-reference";
		editReference.textContent = "参照先を変更";
		editReference.title = `「${file}」の参照先を変更`;
		editReference.addEventListener("click", () => this.openPartReferenceDialog(layer, index));
		item.appendChild(editReference);
		this.bindPartDrag(item, layer, index);
		return item;
	}

	// UIの上は前面です。内部の描画順では配列番号が大きくなる方向ですわ
,    moveLayer(index, difference) {
		const target = index - difference;
		if (target < 0 || target >= this.config.layers.length) return;
		[this.config.layers[index], this.config.layers[target]] = [this.config.layers[target], this.config.layers[index]];
		this.render({ scroll: "preserve" });
	}

,    movePart(layer, from, to) {
		if (to < 0 || to >= layer.files.length || from === to) return;
		// defaultIndex は並べ替え後も同じファイルを指すように更新しますわ
		const defaultFile = layer.defaultIndex >= 0 ? layer.files[layer.defaultIndex] : null;
		const [file] = layer.files.splice(from, 1);
		layer.files.splice(to, 0, file);
		layer.defaultIndex = defaultFile === null ? -1 : layer.files.indexOf(defaultFile);
		this.render({ scroll: "preserve" });
	}

	// レイヤー間の移動では初期パーツが指すファイル名を先に保持し、配列の変化後に再計算しますわ。これにより、並び替えや挿入で defaultIndex がずれませんの
,    movePartToLayer(sourceLayer, sourceIndex, targetLayer, targetIndex) {
		const file = sourceLayer.files[sourceIndex];
		if (!file) return;

		if (sourceLayer === targetLayer) {
			let destination = Math.max(0, Math.min(targetIndex, sourceLayer.files.length));
			if (sourceIndex < destination) destination -= 1;
			this.movePart(sourceLayer, sourceIndex, destination);
			return;
		}

		// 同名画像を同じレイヤーへ二重登録すると初期パーツ選択で区別できないため、防止しますわ
		if (targetLayer.files.includes(file)) {
			this.showMessage(`「${file}」は移動先レイヤーにすでに登録されています。`, "error");
			return;
		}

		const sourceDefaultFile = sourceLayer.defaultIndex >= 0 ? sourceLayer.files[sourceLayer.defaultIndex] : null;
		const targetDefaultFile = targetLayer.defaultIndex >= 0 ? targetLayer.files[targetLayer.defaultIndex] : null;
		sourceLayer.files.splice(sourceIndex, 1);
		targetLayer.files.splice(Math.max(0, Math.min(targetIndex, targetLayer.files.length)), 0, file);

		if (sourceDefaultFile && sourceDefaultFile !== file) {
			sourceLayer.defaultIndex = sourceLayer.files.indexOf(sourceDefaultFile);
		} else if (sourceDefaultFile === file) {
			sourceLayer.defaultIndex = sourceLayer.allowNone ? -1 : (sourceLayer.files.length > 0 ? 0 : -1);
		}

		if (targetDefaultFile) {
			targetLayer.defaultIndex = targetLayer.files.indexOf(targetDefaultFile);
		} else if (!targetLayer.allowNone) {
			// 初期パーツが必須の空レイヤーへ移した場合は、移動画像を自動選択しますわ
			targetLayer.defaultIndex = targetLayer.files.indexOf(file);
		}

		this.render({ scroll: "preserve" });
	}

,    clearEditorDragState() {
		// dragend前に元要素が再生成された場合も、ドラッグ参照と仮表示を残しません。
		this.draggedPart = null;
		this.draggedLayerIndex = undefined;
		this.draggedCentralLayerIndex = undefined;
		this.clearPartDropSlot();
		this.clearCentralLayerDropFeedback();
		document.querySelectorAll(".part-item, .part-workspace, .layer-card, .layer-navigator-item, .compact-layer-navigator-item")
			.forEach(element => element.classList.remove("is-dragging", "is-drop-target", "is-layer-drop-before", "is-layer-drop-after", "is-part-drag-target", "is-part-dragover", "is-file-dragover"));
	}

,    bindPartDrag(item, layer, index) {
		item.addEventListener("dragstart", (event) => {
			this.draggedPart = { layer, index };
			item.classList.add("is-dragging");
			document.querySelectorAll(".part-workspace").forEach((workspace) => workspace.classList.add("is-part-drag-target"));
			event.dataTransfer.effectAllowed = "move";
		});
		item.addEventListener("dragend", () => {
			this.draggedPart = null;
			this.clearPartDropSlot();
			document.querySelectorAll(".part-item").forEach((element) => element.classList.remove("is-dragging", "is-drop-target"));
			document.querySelectorAll(".part-workspace").forEach((workspace) => workspace.classList.remove("is-part-drag-target", "is-part-dragover"));
		});
		item.addEventListener("dragover", (event) => {
			if (!this.draggedPart) return;
			event.preventDefault();
			event.stopPropagation();
			const before = event.clientX < item.getBoundingClientRect().left + item.getBoundingClientRect().width / 2;
			const partList = item.parentElement;
			this.showPartDropSlot(layer, index + (before ? 0 : 1), partList, before ? item : item.nextSibling);
			event.dataTransfer.dropEffect = "move";
		});
	}

,    toggleLayerNavigator() {
		this.setLayerNavigatorCollapsed(!this.layerNavigator.classList.contains("is-collapsed"));
	}

,    setLayerNavigatorCollapsed(collapsed, shouldSave = true) {
		const opening = !collapsed;
		this.layerNavigatorCollapsed = collapsed;
		this.layerNavigator.classList.toggle("is-collapsed", collapsed);
		this.editorShell.classList.toggle("with-navigator", opening);
		this.updateDockWidths();
		// 展開中は閉じる、最小化中は開く状態が分かるLucideアイコンにしますわ
		this.toggleNavigatorButton.replaceChildren(this.createIcon(opening ? "panel-right-close" : "panel-right-open"));
		this.toggleNavigatorButton.setAttribute("aria-expanded", String(opening));
		this.toggleNavigatorButton.setAttribute("aria-label", opening ? "レイヤー一覧を隠す" : "レイヤー一覧を表示");
		this.toggleNavigatorButton.title = opening ? "レイヤー一覧を隠す" : "レイヤー一覧を表示";
		// 最小化へ切り替わった直後に、表示領域の高さを基に矢印状態を更新しますわ
		if (!opening) requestAnimationFrame(() => {
			this.scrollCompactLayerIntoView(this.getActiveLayer());
			this.updateCompactLayerScrollButtons();
			this.updateLayerGridColumns();
		});
		if (opening) requestAnimationFrame(() => this.updateLayerGridColumns());
		if (shouldSave) this.saveEditorViewPreferences();
	}

	// 左ドックは設定を隠しても、縮小した合成プレビューだけを残しますわ
,    toggleSettingsPanel() {
		this.setSettingsPanelCollapsed(!this.settingsPanel.classList.contains("is-collapsed"));
	}

,    setSettingsPanelCollapsed(collapsed, shouldSave = true) {
		const opening = !collapsed;
		this.settingsDockCollapsed = collapsed;
		this.settingsPanel.classList.toggle("is-collapsed", collapsed);
		this.editorShell.classList.toggle("with-settings-dock", opening);
		this.updateDockWidths();
		this.toggleSettingsButton.replaceChildren(this.createIcon(opening ? "panel-left-close" : "panel-left-open"));
		this.toggleSettingsButton.setAttribute("aria-expanded", String(opening));
		this.toggleSettingsButton.setAttribute("aria-label", opening ? "設定パネルを隠す" : "設定パネルを表示");
		this.toggleSettingsButton.title = opening ? "設定パネルを隠す" : "設定パネルを表示";
		// 展開後は、幅が確定してから大きな合成プレビューを描き直しますわ
		if (opening) requestAnimationFrame(() => this.renderPreviewCanvases());
		requestAnimationFrame(() => this.updateLayerGridColumns());
		if (shouldSave) this.saveEditorViewPreferences();
	}

	// 文字入力のたびに一覧を作り直さず、入力が止まった時だけ同期しますわ
,    scheduleLayerNavigatorUpdate() {
		clearTimeout(this.layerNavigatorUpdateTimer);
		this.layerNavigatorUpdateTimer = setTimeout(() => {
			this.layerNavigatorUpdateTimer = null;
			this.renderLayerNavigator();
		}, 350);
	}

,    flushLayerNavigatorUpdate() {
		if (!this.layerNavigatorUpdateTimer) return;
		clearTimeout(this.layerNavigatorUpdateTimer);
		this.layerNavigatorUpdateTimer = null;
		this.renderLayerNavigator();
	}

,    renderLayerNavigator() {
		const previousNavigatorScrollTop = this.layerNavigatorList.scrollTop;
		const previousCompactScrollTop = this.compactLayerNavigatorList.scrollTop;
		this.layerNavigatorList.replaceChildren();
		this.compactLayerNavigatorList.replaceChildren();
		this.getVisualLayers().forEach(({ layer, index }, visualIndex) => {
			const item = document.createElement("li");
			item.className = "layer-navigator-item";
			item.classList.toggle("is-active", this.getLayerKey(layer) === this.activeLayerKey);
			item.draggable = true;
			item.dataset.layerIndex = String(index);
			const number = document.createElement("span");
			number.className = "layer-number";
			number.textContent = this.formatLayerNumber(visualIndex);
			item.appendChild(number);
			// 最小化時のサムネイルレールと同じく、プレビューをクリックした時だけ中央へ移動しますわ
			const thumbnailButton = document.createElement("button");
			thumbnailButton.className = "layer-navigator-thumbnail-button";
			thumbnailButton.type = "button";
			thumbnailButton.title = "このレイヤーへ移動";
			thumbnailButton.setAttribute("aria-label", thumbnailButton.title);
			thumbnailButton.draggable = false;
			thumbnailButton.appendChild(this.createLayerThumbnail(layer));
			thumbnailButton.addEventListener("pointerdown", (event) => event.stopPropagation());
			thumbnailButton.addEventListener("dragstart", (event) => event.preventDefault());
			thumbnailButton.addEventListener("click", (event) => {
				event.stopPropagation();
				this.setActiveLayer(layer, true);
			});
			item.appendChild(thumbnailButton);
			const name = document.createElement("span");
			name.className = "layer-navigator-name";
			name.textContent = layer.name || "（名称未設定）";
			name.title = "ダブルクリックでレイヤー名を変更";
			item.appendChild(name);
			const id = document.createElement("span");
			id.className = "layer-navigator-id";
			id.textContent = layer.id || "ID未設定";
			id.title = layer.id || "ID未設定";
			item.appendChild(id);
			item.title = "ドラッグで順番を変更／クリックでアクティブ化";
			item.addEventListener("click", () => this.setActiveLayer(layer, false));
			// 名前だけは画面を動かさず選択状態を変え、ダブルクリックで直接編集しますわ
			name.addEventListener("click", (event) => {
				event.stopPropagation();
				this.setActiveLayer(layer, false);
			});
			name.addEventListener("dblclick", (event) => {
				event.preventDefault();
				event.stopPropagation();
				this.startLayerRename(layer, item, name);
			});
			this.bindLayerDrag(item, index);
			this.layerNavigatorList.appendChild(item);

			// 簡易モードでは初期パーツだけを見せ、名称・IDはツールチップで補いますわ
			this.compactLayerNavigatorList.appendChild(this.createCompactLayerNavigatorItem(layer, index, visualIndex));
		});
		this.layerNavigatorList.scrollTop = previousNavigatorScrollTop;
		this.compactLayerNavigatorList.scrollTop = previousCompactScrollTop;
		this.updatePartReferenceStatusUI?.();
		requestAnimationFrame(() => this.updateCompactLayerScrollButtons());
		document.getElementById("delete-active-layer").disabled = !this.getActiveLayer();
	}

	// 小さな矢印は並べ替えではなく、簡易サムネイル列を一〜二枚分だけ閲覧する操作ですわ
,    scrollCompactLayerNavigator(direction) {
		const rowHeight = 42;
		this.compactLayerNavigatorList.scrollBy({ top: direction * rowHeight * 2, behavior: "smooth" });
	}

,    updateCompactLayerScrollButtons() {
		const list = this.compactLayerNavigatorList;
		const maximum = Math.max(0, list.scrollHeight - list.clientHeight);
		this.compactLayerScrollUpButton.disabled = list.scrollTop <= 1;
		this.compactLayerScrollDownButton.disabled = list.scrollTop >= maximum - 1;
	}

,    scrollCompactLayerIntoView(layer) {
		if (!this.layerNavigator.classList.contains("is-collapsed")) return;
		const item = this.compactLayerNavigatorList.querySelector(`[data-layer-index="${this.config.layers.indexOf(layer)}"]`);
		if (!item) return;
		const list = this.compactLayerNavigatorList;
		const itemTop = item.offsetTop;
		const itemBottom = itemTop + item.offsetHeight;
		if (itemTop < list.scrollTop) list.scrollTop = itemTop;
		if (itemBottom > list.scrollTop + list.clientHeight) list.scrollTop = itemBottom - list.clientHeight;
		this.updateCompactLayerScrollButtons();
	}

,    createCompactLayerNavigatorItem(layer, index, visualIndex) {
		const item = document.createElement("li");
		item.className = "compact-layer-navigator-item";
		item.classList.toggle("is-active", this.getLayerKey(layer) === this.activeLayerKey);
		item.draggable = true;
		item.dataset.layerIndex = String(index);
		const number = this.formatLayerNumber(visualIndex);
		const name = layer.name || "名称未設定";
		const id = layer.id || "ID未設定";
		item.title = `${number}：${name} / ${id}（ドラッグで順番を変更／クリックでこのレイヤーへ移動）`;
		item.setAttribute("aria-label", `${number}：${name}、${id}`);
		item.appendChild(this.createCompactLayerThumbnail(layer));
		item.addEventListener("click", () => this.setActiveLayer(layer, true));
		this.bindLayerDrag(item, index);
		return item;
	}

,    createLayerThumbnail(layer) {
		const file = layer.files[0];
		if (!file) {
			const placeholder = document.createElement("div");
			placeholder.className = "layer-thumbnail-placeholder";
			placeholder.textContent = "画像なし";
			return placeholder;
		}
		const image = document.createElement("img");
		image.className = "layer-thumbnail";
		image.alt = "";
		this.setEditorImageSource(image, file);
		image.addEventListener("error", () => {
			image.replaceWith(Object.assign(document.createElement("div"), {
				className: "layer-thumbnail-placeholder",
				textContent: "未検出"
			}));
		}, { once: true });
		return image;
	}

,    createCompactLayerThumbnail(layer) {
		// 簡易モードは初期パーツを表示します。初期状態がなしなら市松模様ですわ
		const file = layer.defaultIndex >= 0 ? layer.files[layer.defaultIndex] : null;
		if (!file) {
			const placeholder = document.createElement("div");
			placeholder.className = "compact-layer-thumbnail-placeholder";
			placeholder.setAttribute("aria-hidden", "true");
			return placeholder;
		}
		const image = document.createElement("img");
		image.className = "compact-layer-thumbnail";
		image.alt = "";
		this.setEditorImageSource(image, file);
		image.addEventListener("error", () => {
			image.replaceWith(Object.assign(document.createElement("div"), {
				className: "compact-layer-thumbnail-placeholder"
			}));
		}, { once: true });
		return image;
	}

,    setActiveLayer(layer, scrollToCard = false) {
		this.activeLayerKey = this.getLayerKey(layer);
		// アクティブ表示だけのために大きなカード群を再構築すると、可変レイアウトでブラウザのスクロール位置補正が発生しやすくなりますわ。必要な要素だけ更新しますの
		this.updateActiveLayerUI();
		this.scrollCompactLayerIntoView(layer);
		if (scrollToCard) requestAnimationFrame(() => this.focusActiveLayerCard());
	}

,    updateActiveLayerUI() {
		const activeIndex = this.config.layers.findIndex((layer) => this.getLayerKey(layer) === this.activeLayerKey);
		const activeKey = this.activeLayerKey;
		this.layersList.querySelectorAll(".layer-card").forEach((card) => {
			card.classList.toggle("is-active", card.dataset.layerKey === activeKey);
		});
		document.querySelectorAll(".layer-navigator-item, .compact-layer-navigator-item").forEach((item) => {
			item.classList.toggle("is-active", Number(item.dataset.layerIndex) === activeIndex);
		});
		document.getElementById("delete-active-layer").disabled = activeIndex === -1;
	}

,    focusActiveLayerCard() {
		const index = this.config.layers.findIndex((layer) => this.getLayerKey(layer) === this.activeLayerKey);
		const card = document.getElementById(`layer-card-${index}`);
		if (!card) return;
		// 画面全体ではなく中央の編集領域だけをスクロールしますわ
		const layoutRect = this.editorLayout.getBoundingClientRect();
		const cardRect = card.getBoundingClientRect();
		const destination = this.editorLayout.scrollTop + cardRect.top - layoutRect.top - 12;
		const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
		this.editorLayout.scrollTo({ top: Math.max(0, destination), behavior });
		card.classList.add("is-scroll-target");
		setTimeout(() => card.classList.remove("is-scroll-target"), 1000);
	}

,    startLayerRename(layer, item, nameElement) {
		item.draggable = false;
		const input = document.createElement("input");
		input.className = "layer-navigator-name-input";
		input.type = "text";
		input.value = layer.name;
		this.beginTextHistoryEdit();
		nameElement.replaceWith(input);
		input.focus();
		input.select();
		let finished = false;
		const finish = (save) => {
			if (finished) return;
			finished = true;
			if (save) layer.name = input.value.trim();
			this.finishTextHistoryEdit();
			this.render({ scroll: "preserve" });
		};
		input.addEventListener("keydown", (event) => {
			if (event.key === "Enter") finish(true);
			if (event.key === "Escape") finish(false);
		});
		input.addEventListener("blur", () => finish(true));
	}

,    addLayerAboveActive() {
		const activeIndex = this.config.layers.findIndex((layer) => this.getLayerKey(layer) === this.activeLayerKey);
		const layer = this.createLayer();
		// 内部配列は背面から前面です。アクティブの直上である前面側へ差し込みますわ
		this.config.layers.splice(activeIndex === -1 ? this.config.layers.length : activeIndex + 1, 0, layer);
		this.activeLayerKey = this.getLayerKey(layer);
		// 右ドックから連続追加する場合も、閲覧中の位置を動かしません。
		this.render({ scroll: "preserve" });
	}

,    requestDeleteActiveLayer() {
		const layer = this.getActiveLayer();
		if (layer) this.deleteLayer(layer);
	}

,    deleteLayer(layer) {
		const visual = this.getVisualLayers();
		const position = visual.findIndex((entry) => entry.layer === layer);
		const nextActive = visual[position + 1]?.layer || visual[position - 1]?.layer || null;
		const index = this.config.layers.indexOf(layer);
		if (index === -1) return;
		this.finishTextHistoryEdit();
		this.config.layers.splice(index, 1);
		this.activeLayerKey = nextActive ? this.getLayerKey(nextActive) : null;
		this.render({ scroll: "preserve" });
	}

,    getCentralLayerCards() {
		return [...this.layersList.children].filter((element) => element.classList.contains("layer-card"));
	}

,    getActualCentralLayerColumnCount() {
		const columns = getComputedStyle(this.layersList).gridTemplateColumns.trim();
		return columns ? columns.split(/\s+/).length : 1;
	}

,    clearCentralLayerDropFeedback() {
		this.getCentralLayerCards().forEach((card) => card.classList.remove("is-layer-drop-before", "is-layer-drop-after"));
		this.centralLayerDropPlaceholder.remove();
		this.centralLayerDropTargetIndex = undefined;
	}

	// パーツ操作・入力操作は優先し、カードの余白や設定欄のラベルからだけ並べ替えを開始しますわ
,    bindCentralLayerCardDrag(card, index) {
		card.addEventListener("dragstart", (event) => {
			if (event.target.closest(".part-workspace")) {
				// 子要素のドラッグ、とくにパーツ移動をカード並べ替えへ奪わないよう、そのまま通しますわ
				return;
			}
			if (event.target.closest("input, select, textarea, button")) {
				// フォームやボタンからは中央レイヤーの並べ替えを開始しませんわ
				event.preventDefault();
				return;
			}
			this.draggedCentralLayerIndex = index;
			card.classList.add("is-dragging");
			event.dataTransfer.effectAllowed = "move";
			event.dataTransfer.setData("text/plain", "layer-card");
		});
		card.addEventListener("dragend", () => {
			this.draggedCentralLayerIndex = undefined;
			this.getCentralLayerCards().forEach((element) => element.classList.remove("is-dragging"));
			this.clearCentralLayerDropFeedback();
		});
		card.addEventListener("dragover", (event) => {
			if (this.draggedCentralLayerIndex === undefined || this.draggedCentralLayerIndex === index) return;
			event.preventDefault();
			const box = card.getBoundingClientRect();
			const before = event.clientY < box.top + box.height / 2;
			this.clearCentralLayerDropFeedback();
			this.centralLayerDropTargetIndex = index;
			this.centralLayerDropBefore = before;
			if (this.getActualCentralLayerColumnCount() === 1) {
				// 1列ではカード間を押し分け、ここへ移動を直接示しますわ
				this.layersList.insertBefore(this.centralLayerDropPlaceholder, before ? card : card.nextSibling);
			} else {
				// 複数列ではカード位置を動かさず、対象の前後を半透明で示しますわ
				card.classList.toggle("is-layer-drop-before", before);
				card.classList.toggle("is-layer-drop-after", !before);
			}
			event.dataTransfer.dropEffect = "move";
		});
	}

,    dropCentralLayerCard(event) {
		if (this.draggedCentralLayerIndex === undefined || this.centralLayerDropTargetIndex === undefined) return;
		event.preventDefault();
		const sourceIndex = this.draggedCentralLayerIndex;
		const targetIndex = this.centralLayerDropTargetIndex;
		const before = this.centralLayerDropBefore;
		this.clearCentralLayerDropFeedback();
		this.moveLayerByVisualPosition(sourceIndex, targetIndex, before);
	}

,    isLayerDropBefore(item, clientY) {
		const box = item.getBoundingClientRect();
		return clientY < box.top + box.height / 2;
	}

,    clearLayerNavigatorDropFeedback() {
		document.querySelectorAll(".layer-navigator-item, .compact-layer-navigator-item")
			.forEach(element => element.classList.remove("is-layer-drop-before", "is-layer-drop-after"));
	}

,    bindLayerDrag(item, index) {
		item.addEventListener("dragstart", (event) => {
			this.draggedLayerIndex = index;
			item.classList.add("is-dragging");
			event.dataTransfer.effectAllowed = "move";
		});
		item.addEventListener("dragend", () => {
			this.draggedLayerIndex = undefined;
			document.querySelectorAll(".layer-navigator-item, .compact-layer-navigator-item")
				.forEach((element) => element.classList.remove("is-dragging", "is-layer-drop-before", "is-layer-drop-after"));
		});
		item.addEventListener("dragover", (event) => {
			if (this.draggedLayerIndex === undefined || this.draggedLayerIndex === index) return;
			event.preventDefault();
			const before = this.isLayerDropBefore(item, event.clientY);
			this.clearLayerNavigatorDropFeedback();
			item.classList.add(before ? "is-layer-drop-before" : "is-layer-drop-after");
			event.dataTransfer.dropEffect = "move";
		});
		item.addEventListener("dragleave", () => item.classList.remove("is-layer-drop-before", "is-layer-drop-after"));
		item.addEventListener("drop", (event) => {
			event.preventDefault();
			if (this.draggedLayerIndex === undefined || this.draggedLayerIndex === index) return;
			const before = this.isLayerDropBefore(item, event.clientY);
			this.clearLayerNavigatorDropFeedback();
			this.moveLayerByVisualPosition(this.draggedLayerIndex, index, before);
		});
	}

,    moveLayerByVisualPosition(sourceIndex, targetIndex, before) {
		const visual = this.getVisualLayers();
		const source = visual.find((entry) => entry.index === sourceIndex);
		const target = visual.find((entry) => entry.index === targetIndex);
		const sourcePosition = visual.indexOf(source);
		visual.splice(sourcePosition, 1);
		const targetPosition = visual.findIndex((entry) => entry.index === target.index);
		visual.splice(targetPosition + (before ? 0 : 1), 0, source);
		// 表示順である前面から背面を、保存用の描画順である背面から前面へ戻しますわ
		this.config.layers = visual.map((entry) => entry.layer).reverse();
		this.render({ scroll: "preserve" });
	}
});
