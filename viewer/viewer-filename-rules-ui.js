"use strict";

/*
 * sabunPepper Viewer
 * 画像保存名の設定画面、その入口、下書きと履歴の編集を担当します。
 * PNG生成と設定JSONの移送は、それぞれの専用処理へ接続します。
 */

Object.assign(window.CharacterViewer.prototype, {
	initializeImageFilenameRuleUI() {
		const byId = (id) => document.getElementById(id);
		this.pngSaveMenuButton = byId("png-save-menu-button");
		this.pngSavePopover = byId("png-save-popover");
		this.openImageFilenameRulesForSaveButton = byId("open-image-filename-rules-for-save");
		if (!this.isPngFilenameShortcutSupported()) {
			this.openImageFilenameRulesForSaveButton.title = "命名規則を指定して保存";
			this.openImageFilenameRulesForSaveButton.removeAttribute("aria-keyshortcuts");
		}
		this.imageFilenameRulesDialog = byId("image-filename-rules-dialog");
		this.imageFilenameRuleInput = byId("image-filename-rule-input");
		this.imageFilenameVariableMenu = byId("image-filename-variable-menu");
		this.imageFilenameBuilderAddMenu = byId("image-filename-builder-add-menu");
		this.imageFilenameRuleDialogStatus = byId("image-filename-dialog-status");
		this.imageFilenameExportButton = byId("image-filename-export");
		this.imageFilenameExportMenu = byId("image-filename-export-menu");
		this.imageFilenameImportInput = byId("image-filename-import-input");
		this.imageFilenameImportDialog = byId("image-filename-import-dialog");
		this.imageFilenameImportMessage = byId("image-filename-import-message");
		this.imageFilenameConflictElement = byId("image-filename-conflict");
		this.imageFilenameUseExternalButton = byId("image-filename-use-external");
		this.imageFilenameApplyLocalButton = byId("image-filename-apply-local");
		this.imageFilenameRuleSavedSelection = { start: 0, end: 0 };
		this.imageFilenameRuleOpener = null;
		this.imageFilenameActiveInsertionMarker = null;
		this.imageFilenameInsertionIndex = 0;

		this.pngSaveMenuButton.addEventListener("click", () => this.togglePngSaveMenu());
		this.openImageFilenameRulesForSaveButton.addEventListener("click", () => this.openImageFilenameRulesDialog());
		byId("image-filename-dialog-close-x").addEventListener("click", () => this.closeImageFilenameRulesDialog());
		byId("image-filename-dialog-close").addEventListener("click", () => this.closeImageFilenameRulesDialog());
		byId("image-filename-direct-mode").addEventListener("click", () => this.changeImageFilenameEditorMode("direct"));
		byId("image-filename-builder-mode").addEventListener("click", () => this.changeImageFilenameEditorMode("builder"));
		byId("image-filename-variable-trigger").addEventListener("click", () => this.toggleImageFilenameVariableMenu());
		byId("image-filename-add-history").addEventListener("click", () => this.addCurrentImageFilenameRuleToHistory());
		byId("image-filename-apply").addEventListener("click", () => this.applyImageFilenameRuleDraft());
		byId("image-filename-discard").addEventListener("click", () => this.discardImageFilenameRuleDraft());
		this.imageFilenameUseExternalButton.addEventListener("click", () => this.useExternalImageFilenameRule());
		this.imageFilenameApplyLocalButton.addEventListener("click", () => this.applyImageFilenameRuleDraft());
		byId("image-filename-save-draft").addEventListener("click", () => this.exportPng(this.collectImageFilenameRuleSettings(), { source: "dialog" }));
		byId("image-filename-import").addEventListener("click", () => this.imageFilenameImportInput.click());
		this.imageFilenameImportInput.addEventListener("change", () => {
			const file = this.imageFilenameImportInput.files[0];
			this.imageFilenameImportInput.value = "";
			if (file) this.importImageFilenameRulesFile(file);
		});
		this.imageFilenameExportButton.addEventListener("click", () => {
			if (this.hasImageFilenameRuleDraft()) this.toggleImageFilenameExportMenu();
			else this.exportImageFilenameRules("applied");
		});
		this.imageFilenameExportMenu.querySelectorAll("[data-image-filename-export-source]").forEach((button) => button.addEventListener("click", () => {
			this.closeImageFilenameExportMenu();
			this.exportImageFilenameRules(button.dataset.imageFilenameExportSource);
		}));
		byId("image-filename-import-cancel").addEventListener("click", () => this.cancelImageFilenameRulesImport());
		byId("image-filename-import-history").addEventListener("click", () => this.confirmImageFilenameRulesImport("history"));
		byId("image-filename-import-rule").addEventListener("click", () => this.confirmImageFilenameRulesImport("rule"));
		this.imageFilenameImportDialog.addEventListener("cancel", (event) => { event.preventDefault(); this.cancelImageFilenameRulesImport(); });

		this.imageFilenameRuleInput.addEventListener("input", () => this.handleImageFilenameRuleUIChange());
		["select", "click", "keyup"].forEach((name) => this.imageFilenameRuleInput.addEventListener(name, () => this.rememberImageFilenameRuleSelection()));
		byId("image-filename-builder-separator").addEventListener("change", () => this.handleImageFilenameBuilderChange());
		byId("image-filename-builder-custom-separator").addEventListener("input", () => this.handleImageFilenameBuilderChange());
		["image-filename-name-order", "image-filename-layer-label", "image-filename-layer-number", "image-filename-part-number", "image-filename-identity-separator", "image-filename-identity-custom-input", "image-filename-brackets", "image-filename-opening-bracket", "image-filename-closing-bracket", "image-filename-name-separator", "image-filename-name-custom-input", "image-filename-entry-separator", "image-filename-entry-custom-input", "image-filename-none-label", "image-filename-none-custom-input", "image-filename-omit-none"].forEach((id) => {
			const element = byId(id);
			element.addEventListener(element.tagName === "SELECT" || element.type === "checkbox" ? "change" : "input", () => this.handleImageFilenameRuleUIChange(true));
		});
		document.querySelectorAll("input[name='image-filename-parts-format']").forEach((input) => input.addEventListener("change", () => this.handleImageFilenameRuleUIChange(true)));
		document.querySelectorAll("input[name='image-filename-trim-spaces']").forEach((input) => input.addEventListener("change", () => this.handleImageFilenameRuleUIChange()));
		document.querySelectorAll("input[name='image-filename-save-method']").forEach((input) => input.addEventListener("change", () => {
			this.saveImageSaveMethod(input.value);
			this.syncImageSaveMethodUI();
			this.setImageFilenameRuleDialogStatus("画像の保存方法を変更しました。");
		}));

		document.addEventListener("pointerdown", (event) => {
			if (!event.target.closest("#png-save-menu-wrap")) this.closePngSaveMenu();
			if (!event.target.closest(".image-filename-variable-wrap")) this.closeImageFilenameVariableMenu();
			if (!event.target.closest("#image-filename-builder-add-menu") && !event.target.closest(".image-filename-insertion-marker")) this.closeImageFilenameBuilderMenu();
			if (!event.target.closest("#image-filename-export-wrap")) this.closeImageFilenameExportMenu();
		});
		this.pngSavePopover.addEventListener("keydown", (event) => this.handlePngSaveMenuKeydown(event));
		this.imageFilenameExportMenu.addEventListener("keydown", (event) => this.handleImageFilenameExportMenuKeydown(event));
		document.addEventListener("keydown", (event) => this.handlePngSaveShortcut(event));
		document.addEventListener("keydown", (event) => {
			if (event.key !== "Escape") return;
			if (!this.imageFilenameExportMenu.hidden) {
				event.preventDefault();
				event.stopImmediatePropagation();
				this.closeImageFilenameExportMenu();
				this.imageFilenameExportButton.focus();
				return;
			}
			if (!this.pngSavePopover.classList.contains("is-open")) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			this.closePngSaveMenu();
			this.pngSaveMenuButton.focus();
		}, true);
		this.imageFilenameRulesDialog.addEventListener("close", () => this.imageFilenameRuleOpener?.focus());
		this.populateImageFilenameVariableMenu();
		this.populateImageFilenameBuilderMenu();
		this.initializeImageFilenamePreview();
		this.updateImageFilenameRuleAvailability();
	},

	isPngFilenameShortcutSupported() {
		// EdgeのCtrl+Shift+Sは、ブラウザー標準のスクリーンショットに任せる。
		return !/\bEdg\//.test(navigator.userAgent);
	},

	handlePngSaveShortcut(event) {
		if (event.defaultPrevented || !event.ctrlKey || event.key.toLowerCase() !== "s") return;
		if (event.altKey && !event.shiftKey) return;
		if (event.shiftKey && !event.altKey && !this.isPngFilenameShortcutSupported()) return;
		// 実行できない間も、ブラウザー標準のページ保存へ流さない。
		event.preventDefault();
		if (event.repeat || event.isComposing || event.keyCode === 229
			|| !this.config || !this.originalSize || this.imageExportBusy
			|| this.settingsTransferBusy || this.imageFilenameTransferBusy
			|| window.characterLoader?.busy || document.querySelector("dialog[open]")) return;
		const id = event.shiftKey
			? event.altKey ? "png-batch-open" : "open-image-filename-rules-for-save"
			: "save-btn";
		const button = document.getElementById(id);
		if (!button || button.disabled) return;
		// 数値欄から離れたときの確定を、マウスでボタンを押す場合と揃える。
		document.activeElement?.blur();
		if (!button.disabled && !window.characterLoader?.busy && !document.querySelector("dialog[open]")) button.click();
	},

	updateImageFilenameRuleAvailability() {
		const dialogValidationFailed = this.imageFilenameRulesDialog?.open
			&& (!this.imageFilenameRuleEditingSettings || !this.renderImageFilenameRulePreview().ok);
		document.getElementById("image-filename-save-draft").disabled = !this.config || !this.originalSize || Boolean(this.imageExportBusy) || dialogValidationFailed;
		document.getElementById("save-btn").disabled = !this.config || !this.originalSize || Boolean(this.imageExportBusy);
		document.getElementById("image-filename-import").disabled = !this.config || Boolean(this.imageFilenameTransferBusy);
		document.getElementById("image-filename-export").disabled = !this.config || Boolean(this.imageFilenameTransferBusy);
		this.renderImageFilenameTargetLayers?.();
	},

	syncImageSaveMethodUI() {
		document.querySelectorAll("input[name='image-filename-save-method']").forEach(input => {
			input.disabled = false;
			input.checked = input.value === this.imageSaveMethod;
		});
		const notice = document.getElementById("image-filename-save-method-override");
		if (notice) notice.hidden = false;
	},

	togglePngSaveMenu() {
		const opening = !this.pngSavePopover.classList.contains("is-open");
		if (opening) { this.closeMoreMenu?.(); this.closeSettingsExportMenu?.(); window.characterLoader?.hideMenu?.(); }
		this.pngSavePopover.classList.toggle("is-open", opening);
		this.pngSavePopover.hidden = !opening;
		this.pngSaveMenuButton.setAttribute("aria-expanded", String(opening));
		if (opening) this.pngSavePopover.querySelector("[role='menuitem']:not(:disabled)")?.focus();
	},

	closePngSaveMenu() {
		if (!this.pngSavePopover) return;
		this.pngSavePopover.classList.remove("is-open");
		this.pngSavePopover.hidden = true;
		this.pngSaveMenuButton?.setAttribute("aria-expanded", "false");
	},

	handlePngSaveMenuKeydown(event) {
		const items = [...this.pngSavePopover.querySelectorAll("[role='menuitem']:not(:disabled)")];
		if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
		event.preventDefault();
		const current = items.indexOf(document.activeElement);
		const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
		items[index]?.focus();
	},

	openImageFilenameRulesDialog() {
		if (!this.config) { this.setStatus("プロジェクトを開いてから命名規則を設定してください。"); return; }
		this.imageFilenameRuleOpener = document.activeElement;
		this.closePngSaveMenu();
		this.closeMoreMenu?.();
		this.imageFilenameRuleEditingSettings = this.cloneImageFilenameRuleValue(this.imageFilenameRuleDraft || this.imageFilenameRuleApplied);
		this.renderImageFilenameRules();
		this.setImageFilenameRuleDialogStatus("");
		this.imageFilenameRulesDialog.showModal();
		requestAnimationFrame(() => this.imageFilenameRuleInput.focus());
	},

	closeImageFilenameRulesDialog() {
		if (this.imageFilenameImportDialog?.open) this.cancelImageFilenameRulesImport();
		this.closeImageFilenameVariableMenu();
		this.closeImageFilenameBuilderMenu();
		this.closeImageFilenameExportMenu();
		this.imageFilenameRulesDialog.close();
	},

	cloneImageFilenameRuleValue(value) { return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value)); },
	setImageFilenameRuleDialogStatus(message) {
		this.imageFilenameRuleDialogStatus.textContent = message;
		this.imageFilenameRuleDialogStatus.title = message;
	},

	renderImageFilenameRuleConflict(localRuleIsValid = null) {
		if (!this.imageFilenameConflictElement) return;
		const visible = this.hasImageFilenameRuleConflict();
		const visibilityChanged = this.imageFilenameConflictElement.hidden === visible;
		this.imageFilenameConflictElement.hidden = !visible;
		if (visible && typeof localRuleIsValid === "boolean") this.imageFilenameApplyLocalButton.disabled = !localRuleIsValid;
		else if (!visible) this.imageFilenameApplyLocalButton.disabled = false;
		if (visibilityChanged) this.updateConcurrentViewerWarning?.();
	},

	useExternalImageFilenameRule() {
		if (!this.hasImageFilenameRuleConflict()) return;
		this.imageFilenameRuleApplied = this.cloneImageFilenameRuleValue(this.pendingExternalImageFilenameRuleApplied);
		this.imageFilenameRuleDraft = null;
		this.pendingExternalImageFilenameRuleApplied = null;
		this.imageFilenameBuilderState = this.getDefaultImageFilenameBuilderState();
		this.imageFilenameRuleEditingSettings = this.cloneImageFilenameRuleValue(this.imageFilenameRuleApplied);
		this.saveImageFilenameRuleDraftState();
		this.renderImageFilenameRules();
		this.setImageFilenameRuleDialogStatus("別画面で反映された命名規則を読み込みました。");
	},

	getGroupedImageFilenameItems() {
		const groups = new Map();
		this.getImageFilenameItems().forEach((item) => {
			if (!groups.has(item.category)) groups.set(item.category, []);
			groups.get(item.category).push(item);
		});
		return groups;
	},

	appendImageFilenameItemButtons(host, callback) {
		this.getGroupedImageFilenameItems().forEach((items, category) => {
			const heading = document.createElement("div");
			heading.className = "image-filename-menu-heading";
			heading.textContent = category;
			host.append(heading);
			items.forEach((item) => {
				const button = document.createElement("button");
				button.type = "button";
				button.setAttribute("role", "menuitem");
				const label = document.createElement("span");
				label.textContent = item.label;
				const code = document.createElement("code");
				code.textContent = item.template;
				button.append(label, code);
				button.addEventListener("click", () => callback(item));
				host.append(button);
			});
		});
	},

	populateImageFilenameVariableMenu() {
		this.imageFilenameVariableMenu.replaceChildren();
		this.appendImageFilenameItemButtons(this.imageFilenameVariableMenu, (item) => this.insertImageFilenameRuleText(item.template));
	},

	toggleImageFilenameVariableMenu() {
		const opening = this.imageFilenameVariableMenu.hidden;
		this.closeImageFilenameVariableMenu();
		if (!opening) return;
		this.imageFilenameVariableMenu.hidden = false;
		document.getElementById("image-filename-variable-trigger").setAttribute("aria-expanded", "true");
		this.imageFilenameVariableMenu.querySelector("button")?.focus();
	},

	closeImageFilenameVariableMenu() {
		if (!this.imageFilenameVariableMenu) return;
		this.imageFilenameVariableMenu.hidden = true;
		document.getElementById("image-filename-variable-trigger")?.setAttribute("aria-expanded", "false");
	},

	rememberImageFilenameRuleSelection() {
		this.imageFilenameRuleSavedSelection = { start: this.imageFilenameRuleInput.selectionStart ?? this.imageFilenameRuleInput.value.length, end: this.imageFilenameRuleInput.selectionEnd ?? this.imageFilenameRuleInput.value.length };
		if (document.activeElement === this.imageFilenameRuleInput) this.selectImageFilenameSource();
	},

	insertImageFilenameRuleText(text) {
		const input = this.imageFilenameRuleInput;
		const start = Math.max(0, Math.min(this.imageFilenameRuleSavedSelection.start, input.value.length));
		const end = Math.max(start, Math.min(this.imageFilenameRuleSavedSelection.end, input.value.length));
		this.closeImageFilenameVariableMenu();
		input.focus();
		input.setSelectionRange(start, end);
		let inserted = false;
		try { inserted = document.execCommand("insertText", false, text); }
		catch (error) { console.info("ブラウザ標準の編集履歴へ変数挿入を追加できませんでした。", error); }
		if (!inserted) input.setRangeText(text, start, end, "end");
		this.rememberImageFilenameRuleSelection();
		input.dispatchEvent(new Event("input", { bubbles: true }));
	},

	populateImageFilenameBuilderMenu() {
		const host = this.imageFilenameBuilderAddMenu;
		host.replaceChildren();
		const textBlock = document.createElement("div");
		textBlock.className = "image-filename-builder-text-entry";
		const label = document.createElement("label");
		label.textContent = "任意テキスト";
		const row = document.createElement("div");
		const input = document.createElement("input");
		input.type = "text";
		input.maxLength = 1000;
		const add = document.createElement("button");
		add.type = "button";
		add.textContent = "追加";
		add.addEventListener("click", () => {
			if (!input.value) { input.setCustomValidity("任意テキストを入力してください。"); input.reportValidity(); return; }
			this.insertImageFilenameBuilderItem({ type: "text", value: input.value });
		});
		input.addEventListener("input", () => input.setCustomValidity(""));
		input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); add.click(); } });
		row.append(input, add);
		textBlock.append(label, row);
		host.append(textBlock);
		this.appendImageFilenameItemButtons(host, (item) => this.insertImageFilenameBuilderItem({ type: item.type, key: item.key }));
	},

	createImageFilenameInsertionMarker(index, only = false) {
		const marker = document.createElement("button");
		marker.type = "button";
		marker.className = `image-filename-insertion-marker${only ? " is-only" : ""}`;
		marker.setAttribute("aria-label", index === 0 ? "先頭へ項目を追加" : index === this.imageFilenameBuilderState.items.length ? "末尾へ項目を追加" : `${index}番目の項目の後へ追加`);
		marker.setAttribute("aria-haspopup", "dialog");
		marker.setAttribute("aria-expanded", "false");
		marker.addEventListener("click", () => this.openImageFilenameBuilderMenu(marker, index));
		return marker;
	},

	openImageFilenameBuilderMenu(marker, index) {
		this.closeImageFilenameBuilderMenu();
		this.imageFilenameInsertionIndex = index;
		this.imageFilenameActiveInsertionMarker = marker;
		marker.classList.add("is-active");
		marker.setAttribute("aria-expanded", "true");
		const menu = this.imageFilenameBuilderAddMenu;
		menu.hidden = false;
		const markerRect = marker.getBoundingClientRect();
		const menuRect = menu.getBoundingClientRect();
		menu.style.left = `${Math.max(8, Math.min(markerRect.left, window.innerWidth - menuRect.width - 8))}px`;
		const below = markerRect.bottom + 4;
		menu.style.top = `${below + menuRect.height <= window.innerHeight - 8 ? below : Math.max(8, markerRect.top - menuRect.height - 4)}px`;
		const input = menu.querySelector("input");
		input.value = "";
		input.setCustomValidity("");
		input.focus();
	},

	closeImageFilenameBuilderMenu() {
		if (!this.imageFilenameBuilderAddMenu) return;
		this.imageFilenameBuilderAddMenu.hidden = true;
		if (!this.imageFilenameActiveInsertionMarker) return;
		this.imageFilenameActiveInsertionMarker.classList.remove("is-active");
		this.imageFilenameActiveInsertionMarker.setAttribute("aria-expanded", "false");
		this.imageFilenameActiveInsertionMarker = null;
	},

	insertImageFilenameBuilderItem(item) {
		if (this.imageFilenameBuilderState.items.length >= this.getImageFilenameRuleLimits().builderItems) { this.setImageFilenameRuleDialogStatus("命名項目は100件までです。"); return; }
		this.imageFilenameBuilderState.items.splice(this.imageFilenameInsertionIndex, 0, item);
		this.closeImageFilenameBuilderMenu();
		this.syncImageFilenameRuleFromBuilder();
	},

	moveImageFilenameBuilderItem(index, direction) {
		const destination = index + direction;
		if (destination < 0 || destination >= this.imageFilenameBuilderState.items.length) return;
		[this.imageFilenameBuilderState.items[index], this.imageFilenameBuilderState.items[destination]] = [this.imageFilenameBuilderState.items[destination], this.imageFilenameBuilderState.items[index]];
		this.syncImageFilenameRuleFromBuilder();
	},

	removeImageFilenameBuilderItem(index) { this.imageFilenameBuilderState.items.splice(index, 1); this.syncImageFilenameRuleFromBuilder(); },

	syncImageFilenameRuleFromBuilder(renderBuilder = true) {
		try {
			this.imageFilenameRuleEditingSettings.template = this.buildImageFilenameTemplateFromItems(this.imageFilenameBuilderState);
			this.imageFilenameRuleInput.value = this.imageFilenameRuleEditingSettings.template;
		} catch (error) { this.setImageFilenameRuleDialogStatus(window.CharacterProjectAccess.describeError(error)); }
		if (renderBuilder) this.renderImageFilenameBuilder();
		this.handleImageFilenameRuleUIChange(false, true);
	},

	handleImageFilenameBuilderChange() {
		const select = document.getElementById("image-filename-builder-separator");
		const custom = document.getElementById("image-filename-builder-custom-separator");
		this.imageFilenameBuilderState.separatorType = select.value;
		this.imageFilenameBuilderState.customSeparator = custom.value;
		custom.hidden = select.value !== "custom";
		this.syncImageFilenameRuleFromBuilder();
	},

	changeImageFilenameEditorMode(mode) {
		if (mode === this.imageFilenameBuilderState.editorMode) return;
		if (mode === "builder") {
			const generated = this.buildImageFilenameTemplateFromItems(this.imageFilenameBuilderState);
			const current = this.imageFilenameRuleInput.value;
			const safelyPreserved = !current || current === generated || this.imageFilenameRuleHistory.some((entry) => entry.template === current);
			if (!safelyPreserved && !window.confirm("項目で作成へ切り替えると、現在の直接入力を項目から生成した内容へ置き換えます。続けますか？")) return;
			this.imageFilenameRuleEditingSettings.template = generated;
			this.imageFilenameRuleInput.value = generated;
		}
		this.imageFilenamePreviewSelection = null;
		this.imageFilenameBuilderState.editorMode = mode;
		this.renderImageFilenameEditorMode();
		this.handleImageFilenameRuleUIChange(false, true);
	},

	getImageFilenameBuilderItemDefinition(item) {
		if (item.type === "text") return { label: item.value, template: item.value };
		return this.getImageFilenameItems().find((definition) => definition.type === item.type && definition.key === item.key) || { label: item.key, template: "" };
	},

	renderImageFilenameBuilder() {
		const host = document.getElementById("image-filename-builder-items");
		host.replaceChildren();
		const items = this.imageFilenameBuilderState.items;
		host.append(this.createImageFilenameInsertionMarker(0, items.length === 0));
		items.forEach((item, index) => {
			const definition = this.getImageFilenameBuilderItemDefinition(item);
			const chip = document.createElement("span");
			chip.className = `image-filename-builder-chip${item.type === "text" ? " is-text" : ""}`;
			chip.dataset.filenameBuilderIndex = index;
			chip.title = definition.template;
			let content;
			if (item.type === "text") {
				const input = document.createElement("input");
				input.type = "text";
				input.className = "image-filename-builder-text-input";
				input.value = item.value;
				input.maxLength = this.getImageFilenameRuleLimits().template;
				input.setAttribute("aria-label", "任意テキストを編集");
				const updateSize = () => { input.size = Math.max(4, Math.min(20, Array.from(input.value).length + 1)); };
				updateSize();
				input.addEventListener("input", () => {
					item.value = input.value;
					chip.title = input.value;
					updateSize();
					// 入力欄を作り直さず、カーソルとブラウザ標準の編集履歴を維持しますわ
					this.syncImageFilenameRuleFromBuilder(false);
				});
				content = input;
			} else {
				const label = document.createElement("button");
				label.type = "button";
				label.className = "image-filename-builder-label";
				label.textContent = definition.label;
				content = label;
			}
			const createButton = (iconId, title, disabled, handler, className) => {
				const button = document.createElement("button");
				button.type = "button";
				button.className = className;
				button.title = title;
				button.setAttribute("aria-label", `${item.type === "text" ? "任意テキスト" : definition.label}を${title}`);
				button.disabled = disabled;
				const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
				icon.classList.add("icon");
				icon.setAttribute("aria-hidden", "true");
				const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
				use.setAttribute("href", `#${iconId}`);
				icon.appendChild(use);
				button.appendChild(icon);
				button.addEventListener("click", handler);
				return button;
			};
			chip.append(
				createButton("icon-chevron-left", "左へ移動", index === 0, () => this.moveImageFilenameBuilderItem(index, -1), "image-filename-builder-move"),
				content,
				createButton("icon-x", "削除", false, () => this.removeImageFilenameBuilderItem(index), "image-filename-builder-remove"),
				createButton("icon-chevron-right", "右へ移動", index === items.length - 1, () => this.moveImageFilenameBuilderItem(index, 1), "image-filename-builder-move")
			);
			host.append(chip, this.createImageFilenameInsertionMarker(index + 1));
		});
	},

	renderImageFilenameEditorMode() {
		const mode = this.imageFilenameBuilderState.editorMode;
		document.getElementById("image-filename-direct-mode").setAttribute("aria-pressed", String(mode === "direct"));
		document.getElementById("image-filename-builder-mode").setAttribute("aria-pressed", String(mode === "builder"));
		document.getElementById("image-filename-direct-editor").hidden = mode !== "direct";
		document.getElementById("image-filename-builder-editor").hidden = mode !== "builder";
		if (mode === "builder") this.renderImageFilenameBuilder();
	},

	renderImageFilenamePartsControls() {
		const byId = (id) => document.getElementById(id);
		const format = this.imageFilenameRuleEditingSettings.partsFormat;
		byId("image-filename-name-order").value = format.nameOrder;
		byId("image-filename-layer-label").value = format.layerLabel || "name";
		byId("image-filename-layer-number").checked = Boolean(format.includeLayerNumber);
		byId("image-filename-part-number").checked = Boolean(format.includePartNumber);
		this.setImageFilenameChoice("image-filename-identity-separator", "image-filename-identity-custom-input", format.identitySeparator ?? "_", ["_", "-", ""]);
		byId("image-filename-omit-none").checked = Boolean(format.omitNone);
		document.querySelector(`input[name='image-filename-parts-format'][value='${format.formatType}']`).checked = true;
		const pairs = { round: ["(", ")"], square: ["[", "]"], curly: ["{", "}"], none: ["", ""] };
		byId("image-filename-brackets").value = Object.entries(pairs).find(([, pair]) => pair[0] === format.openingBracket && pair[1] === format.closingBracket)?.[0] || "custom";
		byId("image-filename-opening-bracket").value = format.openingBracket;
		byId("image-filename-closing-bracket").value = format.closingBracket;
		this.setImageFilenameChoice("image-filename-name-separator", "image-filename-name-custom-input", format.nameSeparator, ["_", "-", "@", " ", ""]);
		this.setImageFilenameChoice("image-filename-entry-separator", "image-filename-entry-custom-input", format.entrySeparator, ["-", "_", " ", ""]);
		this.setImageFilenameChoice("image-filename-none-label", "image-filename-none-custom-input", format.noneLabel, ["なし", "none"]);
		this.updateImageFilenameConditionalControls();
	},

	setImageFilenameChoice(selectId, customId, value, presets) {
		document.getElementById(selectId).value = presets.includes(value) ? value : "custom";
		document.getElementById(customId).value = value;
	},

	readImageFilenamePartsFormat() {
		const byId = (id) => document.getElementById(id);
		const pairs = { round: ["(", ")"], square: ["[", "]"], curly: ["{", "}"], none: ["", ""] };
		const bracketChoice = byId("image-filename-brackets").value;
		const pair = pairs[bracketChoice] || [byId("image-filename-opening-bracket").value, byId("image-filename-closing-bracket").value];
		const choice = (selectId, customId) => byId(selectId).value === "custom" ? byId(customId).value : byId(selectId).value;
		return { nameOrder: byId("image-filename-name-order").value, layerLabel: byId("image-filename-layer-label").value, includeLayerNumber: byId("image-filename-layer-number").checked, includePartNumber: byId("image-filename-part-number").checked, identitySeparator: choice("image-filename-identity-separator", "image-filename-identity-custom-input"), omitNone: byId("image-filename-omit-none").checked, formatType: document.querySelector("input[name='image-filename-parts-format']:checked")?.value || "brackets", entrySeparator: choice("image-filename-entry-separator", "image-filename-entry-custom-input"), nameSeparator: choice("image-filename-name-separator", "image-filename-name-custom-input"), openingBracket: pair[0], closingBracket: pair[1], noneLabel: choice("image-filename-none-label", "image-filename-none-custom-input") };
	},

	updateImageFilenameConditionalControls() {
		const byId = (id) => document.getElementById(id);
		const partOnly = byId("image-filename-name-order").value === "part-only";
		const format = document.querySelector("input[name='image-filename-parts-format']:checked")?.value || "brackets";
		byId("image-filename-layer-label").disabled = partOnly;
		byId("image-filename-layer-number").disabled = partOnly;
		const layerLabel = byId("image-filename-layer-label").value;
		const needsIdentitySeparator = byId("image-filename-part-number").checked
			|| (!partOnly && (byId("image-filename-layer-number").checked || layerLabel === "name-id" || layerLabel === "id-name"));
		byId("image-filename-identity-separator").disabled = !needsIdentitySeparator;
		byId("image-filename-identity-custom").hidden = byId("image-filename-identity-separator").value !== "custom";
		byId("image-filename-identity-custom-input").disabled = !needsIdentitySeparator;
		const omitNone = byId("image-filename-omit-none").checked;
		byId("image-filename-none-label").disabled = omitNone;
		byId("image-filename-none-custom-input").disabled = omitNone;
		document.querySelectorAll("input[name='image-filename-parts-format']").forEach((input) => { input.disabled = partOnly; });
		const brackets = !partOnly && format === "brackets";
		const separator = !partOnly && format === "separator";
		byId("image-filename-brackets-row").hidden = !brackets;
		byId("image-filename-bracket-custom").hidden = !(brackets && byId("image-filename-brackets").value === "custom");
		byId("image-filename-name-separator-row").hidden = !separator;
		byId("image-filename-name-custom").hidden = !(separator && byId("image-filename-name-separator").value === "custom");
		byId("image-filename-entry-custom").hidden = byId("image-filename-entry-separator").value !== "custom";
		byId("image-filename-none-custom").hidden = byId("image-filename-none-label").value !== "custom";
	},

	collectImageFilenameRuleSettings() {
		return { template: this.imageFilenameRuleInput.value, trimOuterSpaces: document.querySelector("input[name='image-filename-trim-spaces']:checked")?.value === "remove", partsFormat: this.readImageFilenamePartsFormat() };
	},

	validateImageFilenameRuleUISettings(settings) {
		const byId = (id) => document.getElementById(id);
		const fail = (message, fields) => { const error = new Error(message); error.filenameFields = fields.filter(Boolean); throw error; };
		const emptyTextFields = this.imageFilenameBuilderState.items.flatMap((item, index) => item.type === "text" && !item.value
			? [document.querySelector(`[data-filename-builder-index="${index}"] .image-filename-builder-text-input`)] : []);
		if (this.imageFilenameBuilderState.editorMode === "builder" && emptyTextFields.length) fail("任意テキストを入力するか、空欄の項目を削除してください。", emptyTextFields);
		if (this.imageFilenameBuilderState.editorMode === "builder" && byId("image-filename-builder-separator").value === "custom" && !byId("image-filename-builder-custom-separator").value) fail("カスタム項目間区切りを入力してください。", [byId("image-filename-builder-custom-separator")]);
		if (settings.partsFormat.formatType === "brackets" && settings.partsFormat.nameOrder !== "part-only" && byId("image-filename-brackets").value === "custom" && (!settings.partsFormat.openingBracket || !settings.partsFormat.closingBracket)) fail("カスタムカッコの開始・終了を入力してください。", [!settings.partsFormat.openingBracket && byId("image-filename-opening-bracket"), !settings.partsFormat.closingBracket && byId("image-filename-closing-bracket")]);
		if (settings.partsFormat.formatType === "separator" && settings.partsFormat.nameOrder !== "part-only" && byId("image-filename-name-separator").value === "custom" && !settings.partsFormat.nameSeparator) fail("カスタム名称間区切りを入力してください。", [byId("image-filename-name-custom-input")]);
		if (byId("image-filename-entry-separator").value === "custom" && !settings.partsFormat.entrySeparator) fail("カスタムレイヤー間区切りを入力してください。", [byId("image-filename-entry-custom-input")]);
		if (!byId("image-filename-identity-separator").disabled && byId("image-filename-identity-separator").value === "custom" && !settings.partsFormat.identitySeparator) fail("カスタム番号・ID間区切りを入力してください。", [byId("image-filename-identity-custom-input")]);
		if (!settings.partsFormat.omitNone && byId("image-filename-none-label").value === "custom" && !settings.partsFormat.noneLabel.trim()) fail("カスタムのパーツ「なし」表記を入力してください。", [byId("image-filename-none-custom-input")]);
		try { return this.normalizeImageFilenameRuleSettings(settings); }
		catch (error) {
			// 既存の正規化が拒否した場合だけ同じ検証で原因欄を特定する。
			const fields = [
				["openingBracket", "image-filename-opening-bracket", "開始カッコ"],
				["closingBracket", "image-filename-closing-bracket", "終了カッコ"],
				["entrySeparator", "image-filename-entry-custom-input", "レイヤー間の区切り"],
				["nameSeparator", "image-filename-name-custom-input", "名称間の区切り"],
				["noneLabel", "image-filename-none-custom-input", "パーツ「なし」の表記"],
				["identitySeparator", "image-filename-identity-custom-input", "番号・ID間の区切り"]
			];
			for (const [key, id, label] of fields) {
				const input = byId(id);
				if (input.disabled || input.closest("[hidden]")) continue;
				const allowEmpty = key !== "noneLabel" || settings.partsFormat.omitNone;
				try { this.normalizeImageFilenameCustomText(settings.partsFormat[key], label, { allowEmpty, allowWhitespaceOnly: allowEmpty }); }
				catch (fieldError) { fieldError.filenameFields = [input]; throw fieldError; }
			}
			throw error;
		}
	},

	handleImageFilenameRuleUIChange(updateControls = false) {
		if (document.activeElement === this.imageFilenameRuleInput) this.selectImageFilenameSource();
		if (updateControls) this.updateImageFilenameConditionalControls();
		const settings = this.collectImageFilenameRuleSettings();
		this.imageFilenameRuleEditingSettings = settings;
		this.imageFilenameRuleDraft = this.cloneImageFilenameRuleValue(settings);
		try {
			const normalized = this.validateImageFilenameRuleUISettings(settings);
			this.imageFilenameRuleDraft = JSON.stringify(normalized) === JSON.stringify(this.imageFilenameRuleApplied) ? null : normalized;
			if (!this.imageFilenameRuleDraft) this.pendingExternalImageFilenameRuleApplied = null;
			this.saveImageFilenameRuleDraftState();
		}
		catch { /* 不正な入力途中は画面内に保ち、妥当になった時点でブラウザへ保存します。 */ }
		this.renderImageFilenameRulePreview();
		this.renderImageFilenameDraftButtons();
		this.renderImageFilenameTargetLayers?.();
	},

	renderImageFilenameRulePreview() {
		const error = document.getElementById("image-filename-rule-error");
		const preview = document.getElementById("image-filename-preview");
		const meta = document.getElementById("image-filename-preview-meta");
		const partsPreview = document.getElementById("image-filename-parts-preview");
		const dialog = this.imageFilenameRuleInput.closest("dialog");
		dialog.querySelectorAll("[data-filename-error]").forEach(input => {
			input.setAttribute("aria-invalid", "false");
			const descriptions = (input.getAttribute("aria-describedby") || "").split(/\s+/).filter(id => id && id !== input.dataset.filenameError);
			if (descriptions.length) input.setAttribute("aria-describedby", descriptions.join(" "));
			else input.removeAttribute("aria-describedby");
			delete input.dataset.filenameError;
		});
		dialog.querySelectorAll(".image-filename-local-error").forEach(message => message.remove());
		let errorFields = [];
		let result;
		try {
			const normalized = this.validateImageFilenameRuleUISettings(this.imageFilenameRuleEditingSettings);
			const context = this.createImageFilenameVariableContext({ settings: normalized });
			this.renderImageFilenamePreviewAtoms(partsPreview, this.buildImageFilenamePartsSegments(normalized.partsFormat, []), true);
			result = this.validateImageFilenameRule(normalized, { context });
			if (!result.ok && this.imageFilenameBuilderState.editorMode === "builder") {
				// 構文エラーだけを作成元へ戻す。全体の長さなどは規則全体のエラーに保つ。
				try { this.parseImageFilenameTemplate(normalized.template); }
				catch {
					const sources = this.imageFilenameBuilderState.items.flatMap((item, index) => item.type === "text"
						? [[item.value, dialog.querySelector(`[data-filename-builder-index="${index}"] .image-filename-builder-text-input`)]] : []);
					const separator = document.getElementById("image-filename-builder-custom-separator");
					if (document.getElementById("image-filename-builder-separator").value === "custom") sources.push([separator.value, separator]);
					for (const [value, input] of sources) {
						try { this.parseImageFilenameTemplate(value); }
						catch { if (input) errorFields.push(input); }
					}
				}
			}
			if (result.ok) this.renderImageFilenamePreviewAtoms(preview, this.getImageFilenamePreviewSegments(normalized, result, context));
			else preview.textContent = "—";
		} catch (caught) {
			errorFields = caught.filenameFields || [];
			result = { ok: false, errors: [window.CharacterProjectAccess.describeError(caught)], warnings: [], filename: "", length: 0, usesCurrentTime: false };
			partsPreview.textContent = "—";
			preview.textContent = "—";
		}
		const errorMessage = result.errors.join(" ");
		error.textContent = errorFields.length ? "" : errorMessage;
		this.imageFilenameRuleInput.setAttribute("aria-invalid", String(!result.ok && !errorFields.length));
		const messages = new Map();
		errorFields.forEach(input => {
			const anchor = input.closest(".image-filename-control-row, .image-filename-bracket-custom, .image-filename-builder-items, .image-filename-builder-controls") || input;
			let message = messages.get(anchor);
			if (!message) {
				message = document.createElement("p");
				message.id = `image-filename-local-error-${messages.size}`;
				message.className = "image-filename-field-error image-filename-local-error";
				message.textContent = errorMessage;
				anchor.after(message);
				messages.set(anchor, message);
			}
			input.setAttribute("aria-invalid", "true");
			input.dataset.filenameError = message.id;
			input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), message.id].filter(Boolean).join(" "));
		});
		this.updateImageFilenamePreviewHighlight();
		meta.textContent = result.ok ? `長さ：${result.length} / 255${result.usesCurrentTime ? "　※現在時刻による例" : ""}${result.warnings.length ? `　${result.warnings.join(" ")}` : ""}` : "命名規則を修正してください";
		document.getElementById("image-filename-add-history").disabled = !result.ok;
		document.getElementById("image-filename-apply").disabled = !result.ok || !this.hasImageFilenameRuleDraft();
		this.renderImageFilenameRuleConflict(result.ok);
		return result;
	},

	renderImageFilenameDraftButtons() {
		const dirty = this.hasImageFilenameRuleDraft();
		document.getElementById("image-filename-dirty-mark").hidden = !dirty;
		document.getElementById("image-filename-discard").disabled = !dirty;
		if (!dirty) document.getElementById("image-filename-apply").disabled = true;
	},

	renderImageFilenameRules() {
		if (!this.imageFilenameRulesDialog) return;
		this.imageFilenameRuleEditingSettings = this.cloneImageFilenameRuleValue(this.imageFilenameRuleDraft || this.imageFilenameRuleApplied);
		this.imageFilenameRuleInput.value = this.imageFilenameRuleEditingSettings.template;
		document.querySelector(`input[name='image-filename-trim-spaces'][value='${this.imageFilenameRuleEditingSettings.trimOuterSpaces ? "remove" : "keep"}']`).checked = true;
		this.syncImageSaveMethodUI();
		document.getElementById("image-filename-builder-separator").value = this.imageFilenameBuilderState.separatorType;
		document.getElementById("image-filename-builder-custom-separator").value = this.imageFilenameBuilderState.customSeparator;
		document.getElementById("image-filename-builder-custom-separator").hidden = this.imageFilenameBuilderState.separatorType !== "custom";
		this.renderImageFilenamePartsControls();
		this.renderImageFilenameEditorMode();
		this.renderImageFilenameHistory();
		this.renderImageFilenameRulePreview();
		this.renderImageFilenameDraftButtons();
		this.renderImageFilenameRuleConflict();
		this.updateImageFilenameRuleAvailability();
		this.rememberImageFilenameRuleSelection();
	},

	async addCurrentImageFilenameRuleToHistory() {
		const result = this.renderImageFilenameRulePreview();
		if (!result.ok) return;
		const recorded = await this.recordImageFilenameRuleHistory(result.template);
		if (!recorded.ok) return;
		this.renderImageFilenameHistory();
		const messages = {
			added: "命名規則を履歴へ追加しました。",
			moved: "同じ命名規則を通常履歴の先頭へ移動しました。",
			pinned: "同じ命名規則はすでにピン止めされています。"
		};
		this.setImageFilenameRuleDialogStatus(messages[recorded.outcome]);
	},

	renderImageFilenameHistory() {
		const host = document.getElementById("image-filename-history-list");
		host.replaceChildren();
		const pinnedCount = this.imageFilenameRuleHistory.filter((entry) => entry.pinned).length;
		document.getElementById("image-filename-history-title").textContent = `履歴：${this.imageFilenameRuleHistory.length}件（ピン止め：${pinnedCount}件）`;
		if (!this.imageFilenameRuleHistory.length) {
			const empty = document.createElement("div"); empty.className = "image-filename-history-empty"; empty.textContent = "履歴はまだありません。"; host.append(empty); return;
		}
		this.imageFilenameRuleHistory.forEach((entry) => {
			const row = document.createElement("div");
			row.className = `image-filename-history-row${entry.pinned ? " is-pinned" : ""}`;
			const use = document.createElement("button");
			use.type = "button"; use.className = "image-filename-history-use"; use.textContent = entry.template; use.title = entry.template;
			use.addEventListener("click", () => {
				this.imageFilenameBuilderState.editorMode = "direct";
				this.imageFilenameRuleInput.value = entry.template;
				this.imageFilenameRuleEditingSettings.template = entry.template;
				this.handleImageFilenameRuleUIChange();
				this.renderImageFilenameEditorMode();
				this.setImageFilenameRuleDialogStatus("履歴の命名規則を編集中の内容へ反映しました。");
			});
			const pin = document.createElement("button");
			pin.type = "button"; pin.className = `image-filename-icon-button image-filename-history-pin${entry.pinned ? " is-pinned" : ""}`; pin.title = entry.pinned ? "ピン止めを外す" : "ピン止め"; pin.setAttribute("aria-label", pin.title); pin.setAttribute("aria-pressed", String(entry.pinned));
			pin.innerHTML = `<svg class="icon image-filename-history-pin-state" aria-hidden="true"><use href="#icon-pin"></use></svg>${entry.pinned ? '<svg class="icon image-filename-history-pin-action" aria-hidden="true"><use href="#icon-pin-off"></use></svg>' : ""}`;
			pin.addEventListener("click", () => this.toggleImageFilenameHistoryPin(entry.template));
			const remove = document.createElement("button");
			remove.type = "button"; remove.className = "image-filename-icon-button"; remove.title = "履歴から削除"; remove.setAttribute("aria-label", remove.title);
			remove.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-trash"></use></svg>';
			remove.addEventListener("click", () => this.deleteImageFilenameHistory(entry));
			row.append(use, pin, remove); host.append(row);
		});
	},

	async toggleImageFilenameHistoryPin(template) {
		let message = "";
		const saved = await this.updateImageFilenameRuleCommonState((state) => {
			const index = state.history.findIndex((entry) => entry.template === template);
			if (index < 0) return false;
			const entry = state.history[index];
			if (!entry.pinned && state.history.filter((item) => item.pinned).length >= this.getImageFilenameRuleLimits().pinnedHistory) { message = "ピン止めは30件までです。"; return false; }
			state.history.splice(index, 1);
			entry.pinned = !entry.pinned;
			if (entry.pinned) state.history.unshift(entry);
			else {
				const firstNormal = state.history.findIndex((item) => !item.pinned);
				state.history.splice(firstNormal < 0 ? state.history.length : firstNormal, 0, entry);
				const normal = state.history.filter((item) => !item.pinned);
				if (normal.length > this.getImageFilenameRuleLimits().normalHistory) state.history.splice(state.history.lastIndexOf(normal.at(-1)), 1);
			}
			message = entry.pinned ? "命名規則をピン止めしました。" : "命名規則のピン止めを外しました。";
			return state;
		});
		if (saved) this.renderImageFilenameHistory();
		this.setImageFilenameRuleDialogStatus(message);
	},

	async deleteImageFilenameHistory(entry) {
		if (entry.pinned && !window.confirm("ピン止めした命名規則を履歴から削除しますか？")) return;
		const saved = await this.updateImageFilenameRuleCommonState((state) => {
			const before = state.history.length;
			state.history = state.history.filter((item) => item.template !== entry.template);
			return state.history.length === before ? false : state;
		});
		if (saved) { this.renderImageFilenameHistory(); this.setImageFilenameRuleDialogStatus("命名規則を履歴から削除しました。"); }
	},

	async applyImageFilenameRuleDraft() {
		let normalized;
		try { normalized = this.validateImageFilenameRuleUISettings(this.collectImageFilenameRuleSettings()); }
		catch (error) { this.setImageFilenameRuleDialogStatus(window.CharacterProjectAccess.describeError(error)); this.renderImageFilenameRulePreview(); return; }
		const saved = await this.updateImageFilenameRuleCommonState((state) => { state.applied = normalized; return state; });
		if (!saved) return;
		this.imageFilenameRuleDraft = null;
		this.pendingExternalImageFilenameRuleApplied = null;
		this.imageFilenameRuleEditingSettings = this.cloneImageFilenameRuleValue(normalized);
		this.saveImageFilenameRuleDraftState();
		this.renderImageFilenameRules();
		this.setImageFilenameRuleDialogStatus("命名規則を反映しました。");
	},

	discardImageFilenameRuleDraft() {
		if (!this.hasImageFilenameRuleDraft()) return;
		if (!window.confirm("編集中の命名規則を破棄し、反映済みの設定へ戻しますか？")) return;
		this.imageFilenameRuleDraft = null;
		this.pendingExternalImageFilenameRuleApplied = null;
		this.imageFilenameRuleEditingSettings = this.cloneImageFilenameRuleValue(this.imageFilenameRuleApplied);
		this.saveImageFilenameRuleDraftState();
		this.renderImageFilenameRules();
		this.setImageFilenameRuleDialogStatus("編集内容を破棄しました。");
	}
});
