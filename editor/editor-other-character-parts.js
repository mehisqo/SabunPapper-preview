"use strict";

/* 保存済みの別キャラクター設定から、実際に参照できる画像だけを選んで追加します。 */
Object.assign(window.ConfigEditor.prototype, {
	initializeOtherCharacterPartsUI() {
		this.otherCharacterPartsDialog = document.getElementById("other-character-parts-dialog");
		this.otherCharacterPartsCharacter = document.getElementById("other-character-parts-character");
		this.otherCharacterPartsSearch = document.getElementById("other-character-parts-search");
		this.otherCharacterPartsLayers = document.getElementById("other-character-parts-layers");
		this.otherCharacterPartsList = document.getElementById("other-character-parts-list");
		this.otherCharacterPartsCount = document.getElementById("other-character-parts-count");
		this.otherCharacterPartsStatus = document.getElementById("other-character-parts-status");
		this.otherCharacterPartsSelection = document.getElementById("other-character-parts-selection");
		this.otherCharacterPartsAddButton = document.getElementById("other-character-parts-add");
		this.otherCharacterPartsToken = 0;
		this.otherCharacterPartsRows = [];
		this.otherCharacterPartsGroups = [];
		this.otherCharacterPartsSelectedPaths = new Set();
		this.otherCharacterPartsView = "";
		this.otherCharacterPartsThumbnailToken = 0;
		this.otherCharacterPartsThumbnailUrls = new Map();
		this.otherCharacterPartsCharacter.addEventListener("change", () => { void this.loadOtherCharacterParts(); });
		this.otherCharacterPartsSearch.addEventListener("input", () => this.renderOtherCharacterPartsList());
		this.otherCharacterPartsLayers.addEventListener("click", event => {
			const button = event.target.closest("button[data-view]");
			if (!button || !this.otherCharacterPartsLayers.contains(button)) return;
			this.otherCharacterPartsView = button.dataset.view;
			this.otherCharacterPartsList.scrollTop = 0;
			this.renderOtherCharacterPartsList();
		});
		this.otherCharacterPartsList.addEventListener("change", event => {
			const checkbox = event.target.closest("input[data-path]");
			if (!checkbox || checkbox.disabled) return;
			if (checkbox.checked) this.otherCharacterPartsSelectedPaths.add(checkbox.dataset.path);
			else this.otherCharacterPartsSelectedPaths.delete(checkbox.dataset.path);
			this.updateOtherCharacterPartsSelection();
			if (this.otherCharacterPartsView === "selected") this.renderOtherCharacterPartsList();
		});
		document.getElementById("other-character-parts-select-all").addEventListener("click", () => {
			this.setVisibleOtherCharacterPartsSelected(true);
		});
		document.getElementById("other-character-parts-clear-visible").addEventListener("click", () => {
			this.setVisibleOtherCharacterPartsSelected(false);
		});
		document.getElementById("other-character-parts-cancel").addEventListener("click", () => this.otherCharacterPartsDialog.close());
		document.getElementById("other-character-parts-form").addEventListener("submit", event => {
			event.preventDefault();
			this.addSelectedOtherCharacterParts();
		});
		this.otherCharacterPartsDialog.addEventListener("close", () => {
			// closeイベントより先に再度開かれた場合、新しい画面の状態は消さない。
			if (this.otherCharacterPartsDialog.open) return;
			this.otherCharacterPartsToken++;
			this.releaseOtherCharacterPartsThumbnails();
			this.otherCharacterPartsTarget = null;
			this.otherCharacterPartsRows = [];
			this.otherCharacterPartsGroups = [];
			this.otherCharacterPartsSelectedPaths.clear();
		});
	},

	openOtherCharacterPartsDialog(layer) {
		if (!this.isPartFolderLayerCurrent(layer)) return;
		this.otherCharacterPartsTarget = {
			layer, config: this.config, folder: this.currentFolder,
			source: this.projectSource, project: this.project
		};
		document.getElementById("other-character-parts-target").textContent =
			`追加先：レイヤー「${layer.name || "（名称未設定）"}」`;
		const choices = this.project.characters.filter(entry => entry.folder !== this.currentFolder && entry.config);
		this.otherCharacterPartsCharacter.replaceChildren(...choices.map(entry =>
			new Option(`${entry.config.characterName?.trim() || "未設定"} / ${entry.folder}`, entry.folder)));
		this.otherCharacterPartsList.replaceChildren();
		this.otherCharacterPartsLayers.replaceChildren();
		this.otherCharacterPartsRows = [];
		this.otherCharacterPartsGroups = [];
		this.otherCharacterPartsSelectedPaths.clear();
		this.otherCharacterPartsView = "";
		this.otherCharacterPartsSearch.value = "";
		this.otherCharacterPartsCount.textContent = "";
		this.otherCharacterPartsAddButton.disabled = true;
		this.otherCharacterPartsSelection.textContent = "0件を選択中";
		this.otherCharacterPartsCharacter.disabled = choices.length === 0;
		this.otherCharacterPartsStatus.textContent = choices.length
			? "登録済み画像を読み込んでいます…"
			: "参照できる別キャラクターがありません。config.json未作成のキャラクターは選べません。";
		this.otherCharacterPartsDialog.showModal();
		if (choices.length) void this.loadOtherCharacterParts();
	},

	isOtherCharacterPartsTargetCurrent(target, token) {
		return Boolean(target && target === this.otherCharacterPartsTarget &&
			token === this.otherCharacterPartsToken && this.otherCharacterPartsDialog.open &&
			target.config === this.config && target.folder === this.currentFolder &&
			target.source === this.projectSource && target.project === this.project &&
			this.config.layers.includes(target.layer));
	},

	async loadOtherCharacterParts() {
		const target = this.otherCharacterPartsTarget;
		const token = ++this.otherCharacterPartsToken;
		const folder = this.otherCharacterPartsCharacter.value;
		this.releaseOtherCharacterPartsThumbnails();
		this.otherCharacterPartsRows = [];
		this.otherCharacterPartsGroups = [];
		this.otherCharacterPartsSelectedPaths.clear();
		this.otherCharacterPartsView = "";
		this.otherCharacterPartsSearch.value = "";
		this.otherCharacterPartsLayers.replaceChildren();
		this.otherCharacterPartsList.replaceChildren();
		this.otherCharacterPartsCount.textContent = "";
		this.otherCharacterPartsAddButton.disabled = true;
		this.otherCharacterPartsSelection.textContent = "0件を選択中";
		this.otherCharacterPartsStatus.textContent = "保存済み設定を確認しています…";
		if (!this.isOtherCharacterPartsTargetCurrent(target, token)) return;
		if (!target.project.characters.some(entry => entry.folder === folder && entry.config) || folder === target.folder) return;
		const access = window.CharacterProjectAccess;
		try {
			// プロジェクト読込時のキャッシュや編集中の下書きではなく、保存済みconfig.jsonを読み直します。
			const saved = JSON.parse(await target.source.readText(access.resolvePath("config.json", folder)));
			access.validateConfig(saved, folder);
			if (!this.isOtherCharacterPartsTargetCurrent(target, token)) return;
			const base = access.resolvePath(saved.imagePath || "", folder);
			const targetBase = access.resolvePath(target.config.imagePath || "", target.folder);
			const existing = new Set(target.layer.files.map(file => {
				try { return access.resolvePath(file, targetBase); } catch { return null; }
			}).filter(Boolean));
			const candidates = new Map();
			const groups = saved.layers.map((layer, index) => ({ id: String(index), name: layer.name || layer.id, paths: new Set() }));
			for (const [index, layer] of saved.layers.entries()) {
				for (const file of layer.files) {
					if (!this.isSupportedImageName(file)) continue;
					const path = access.resolvePath(file, base);
					groups[index].paths.add(path);
					let candidate = candidates.get(path);
					if (!candidate) {
						candidate = { path, file, origins: new Set(), relative: null };
						candidates.set(path, candidate);
					}
					candidate.origins.add(layer.name || layer.id);
				}
			}
			const rows = [...candidates.values()].map(candidate => ({ ...candidate, result: null, checkbox: null, status: null, thumbnail: null }));
			this.otherCharacterPartsRows = rows;
			this.otherCharacterPartsGroups = groups.reverse(); // エディターのレイヤー一覧と同じく前面を上に置きます。
			this.otherCharacterPartsView = this.otherCharacterPartsGroups.find(group => group.paths.size)?.id
				|| this.otherCharacterPartsGroups[0]?.id || "all";
			this.renderOtherCharacterPartsList();
			if (!rows.length) {
				this.otherCharacterPartsStatus.textContent = "このキャラクターの設定にPNG／WebP画像は登録されていません。";
				return;
			}
			this.otherCharacterPartsStatus.textContent = `${rows.length}件の参照先を確認中…`;
			let next = 0;
			let completed = 0;
			const worker = async () => {
				while (next < rows.length && this.isOtherCharacterPartsTargetCurrent(target, token)) {
					const row = rows[next++];
					try {
						row.relative = this.relativePartReferencePath(row.path, target.folder, target.config.imagePath || "");
						if (existing.has(row.path)) row.result = "already";
						else {
							await target.source.readFile(row.path);
							row.result = "ready";
						}
					} catch (error) {
						row.result = error?.code === "NOT_FOUND" ? "missing" : "unverified";
					}
					if (!this.isOtherCharacterPartsTargetCurrent(target, token)) return;
					completed++;
					this.otherCharacterPartsStatus.textContent = `参照先を確認中… ${completed}/${rows.length}件`;
					if (row.status && row.checkbox) {
						this.updateOtherCharacterPartRow(row);
						if (row.result === "ready" && row.thumbnail) this.observeOtherCharacterPartThumbnail(row);
					}
				}
			};
			await Promise.all(Array.from({ length: Math.min(3, rows.length) }, () => worker()));
			if (!this.isOtherCharacterPartsTargetCurrent(target, token)) return;
			this.otherCharacterPartsStatus.textContent = `参照可能 ${rows.filter(row => row.result === "ready").length}件／全${rows.length}件。読込確認は画像のデコードを保証しません。`;
			this.updateOtherCharacterPartsSelection();
		} catch (error) {
			if (!this.isOtherCharacterPartsTargetCurrent(target, token)) return;
			this.otherCharacterPartsStatus.textContent = `参照元の保存済み設定を読み込めませんでした：${window.CharacterProjectAccess.describeError(error)}`;
		}
	},

	getVisibleOtherCharacterParts() {
		const query = this.otherCharacterPartsSearch.value.trim().toLocaleLowerCase();
		const group = this.otherCharacterPartsGroups.find(item => item.id === this.otherCharacterPartsView);
		return this.otherCharacterPartsRows.filter(row => {
			if (query && !row.file.toLocaleLowerCase().includes(query)) return false;
			if (this.otherCharacterPartsView === "all") return true;
			if (this.otherCharacterPartsView === "selected") return this.otherCharacterPartsSelectedPaths.has(row.path);
			return Boolean(group?.paths.has(row.path));
		});
	},

	setVisibleOtherCharacterPartsSelected(selected) {
		for (const row of this.getVisibleOtherCharacterParts()) {
			if (selected && row.result !== "ready") continue;
			if (selected) this.otherCharacterPartsSelectedPaths.add(row.path);
			else this.otherCharacterPartsSelectedPaths.delete(row.path);
			if (row.checkbox) row.checkbox.checked = selected;
		}
		if (this.otherCharacterPartsView === "selected") this.renderOtherCharacterPartsList();
		else this.updateOtherCharacterPartsSelection();
	},

	renderOtherCharacterPartsList() {
		this.releaseOtherCharacterPartsThumbnails();
		for (const row of this.otherCharacterPartsRows) {
			row.checkbox = null;
			row.status = null;
			row.thumbnail = null;
			row.thumbnailHost = null;
			row.thumbnailPlaceholder = null;
		}
		const layerButtons = this.otherCharacterPartsGroups.map(group => {
			const button = document.createElement("button");
			button.type = "button";
			button.className = "secondary-button";
			button.dataset.view = group.id;
			button.setAttribute("aria-pressed", String(this.otherCharacterPartsView === group.id));
			button.textContent = `${group.name}（${group.paths.size}）`;
			return button;
		});
		const separator = document.createElement("div");
		separator.className = "other-character-parts-layer-separator";
		separator.setAttribute("aria-hidden", "true");
		const selectedButton = document.createElement("button");
		selectedButton.type = "button";
		selectedButton.className = "secondary-button is-special";
		selectedButton.dataset.view = "selected";
		selectedButton.setAttribute("aria-pressed", String(this.otherCharacterPartsView === "selected"));
		selectedButton.textContent = `選択中（${this.otherCharacterPartsSelectedPaths.size}）`;
		const allButton = document.createElement("button");
		allButton.type = "button";
		allButton.className = "secondary-button is-special";
		allButton.dataset.view = "all";
		allButton.setAttribute("aria-pressed", String(this.otherCharacterPartsView === "all"));
		allButton.textContent = "すべて";
		this.otherCharacterPartsLayers.replaceChildren(...layerButtons, separator, selectedButton, allButton);

		const visible = this.getVisibleOtherCharacterParts();
		const viewLabel = this.otherCharacterPartsView === "all" ? "すべて"
			: this.otherCharacterPartsView === "selected" ? "選択中"
			: this.otherCharacterPartsGroups.find(group => group.id === this.otherCharacterPartsView)?.name || "レイヤー";
		this.otherCharacterPartsCount.textContent = `${viewLabel}：${visible.length}件を表示／全${this.otherCharacterPartsRows.length}件`;
		const items = visible.map(row => {
			const label = document.createElement("label");
			label.className = "other-character-parts-row";
			const checkbox = document.createElement("input");
			checkbox.type = "checkbox";
			checkbox.dataset.path = row.path;
			checkbox.checked = this.otherCharacterPartsSelectedPaths.has(row.path);
			checkbox.disabled = row.result !== "ready";
			const thumbnail = document.createElement("span");
			thumbnail.className = "other-character-parts-thumbnail";
			const placeholder = document.createElement("span");
			placeholder.textContent = "画像";
			const image = document.createElement("img");
			image.alt = "";
			// 表示範囲の監視でsrcを遅延設定するため、非表示のimgにnative lazy loadingを重ねない。
			image.addEventListener("load", () => {
				if (!image.getAttribute("src") || !this.otherCharacterPartsThumbnailState?.visible.has(row.path)) return;
				placeholder.hidden = true;
				image.classList.add("is-loaded");
			});
			image.addEventListener("error", () => { image.classList.remove("is-loaded"); placeholder.hidden = false; placeholder.textContent = "表示不可"; });
			thumbnail.append(placeholder, image);
			const details = document.createElement("span");
			details.className = "other-character-parts-row-details";
			const filename = document.createElement("strong");
			filename.textContent = row.file;
			const origin = document.createElement("span");
			origin.className = "other-character-parts-row-origin";
			origin.textContent = `元レイヤー：${[...row.origins].join("、")}／参照先：${row.path}`;
			const status = document.createElement("span");
			status.className = "part-folder-row-status";
			details.append(filename, origin, status);
			label.append(checkbox, thumbnail, details);
			row.checkbox = checkbox;
			row.status = status;
			row.thumbnail = image;
			row.thumbnailHost = thumbnail;
			row.thumbnailPlaceholder = placeholder;
			this.updateOtherCharacterPartRow(row);
			return label;
		});
		if (!items.length) {
			const empty = document.createElement("div");
			empty.className = "other-character-parts-empty";
			empty.textContent = "該当する画像はありません。";
			items.push(empty);
		}
		this.otherCharacterPartsList.replaceChildren(...items);
		this.startOtherCharacterPartsThumbnailObservation(visible);
		this.updateOtherCharacterPartsSelection();
	},

	updateOtherCharacterPartRow(row) {
		if (!row.status || !row.checkbox) return;
		const labels = {
			ready: ["参照可能", "is-ready"], already: ["このレイヤーに登録済み", ""],
			missing: ["リンク切れ（追加不可）", "is-error"],
			unverified: ["参照先を確認できません（追加不可）", "is-warning"]
		};
		const [message, style] = labels[row.result] || ["確認中…", ""];
		row.status.textContent = message;
		row.status.className = `part-folder-row-status ${style}`;
		row.checkbox.disabled = row.result !== "ready";
	},

	releaseOtherCharacterPartsThumbnails() {
		this.otherCharacterPartsThumbnailToken++;
		this.otherCharacterPartsThumbnailObserver?.disconnect();
		this.otherCharacterPartsThumbnailObserver = null;
		this.otherCharacterPartsThumbnailState = null;
		this.otherCharacterPartsThumbnailUrls?.forEach(url => URL.revokeObjectURL(url));
		this.otherCharacterPartsThumbnailUrls = new Map();
	},

	startOtherCharacterPartsThumbnailObservation(rows) {
		if (typeof IntersectionObserver !== "function") return;
		const state = {
			token: this.otherCharacterPartsThumbnailToken, source: this.projectSource,
			visible: new Set(), queued: new Set(), loading: new Set(), loaded: new Set(), queue: [], active: 0
		};
		this.otherCharacterPartsThumbnailState = state;
		this.otherCharacterPartsThumbnailObserver = new IntersectionObserver(entries => {
			if (this.otherCharacterPartsThumbnailState !== state) return;
			for (const entry of entries) {
				const row = entry.target.otherCharacterPartRow;
				if (!row) continue;
				if (entry.isIntersecting) {
					state.visible.add(row.path);
					this.queueOtherCharacterPartThumbnail(row, state);
				} else {
					state.visible.delete(row.path);
					state.loaded.delete(row.path);
					const url = this.otherCharacterPartsThumbnailUrls.get(row.path);
					if (url) {
						URL.revokeObjectURL(url);
						this.otherCharacterPartsThumbnailUrls.delete(row.path);
					}
					row.thumbnail.removeAttribute("src");
					row.thumbnail.classList.remove("is-loaded");
					row.thumbnailPlaceholder.hidden = false;
				}
			}
		}, { root: this.otherCharacterPartsList, rootMargin: "64px" });
		for (const row of rows) if (row.result === "ready") this.observeOtherCharacterPartThumbnail(row);
	},

	observeOtherCharacterPartThumbnail(row) {
		if (!this.otherCharacterPartsThumbnailObserver || !row.thumbnailHost) return;
		row.thumbnailHost.otherCharacterPartRow = row;
		this.otherCharacterPartsThumbnailObserver.observe(row.thumbnailHost);
	},

	queueOtherCharacterPartThumbnail(row, state) {
		if (row.result !== "ready" || !state.visible.has(row.path) || state.loaded.has(row.path) ||
			state.queued.has(row.path) || state.loading.has(row.path)) return;
		state.queue.push(row);
		state.queued.add(row.path);
		this.pumpOtherCharacterPartThumbnails(state);
	},

	pumpOtherCharacterPartThumbnails(state) {
		while (state === this.otherCharacterPartsThumbnailState && state.active < 3 && state.queue.length) {
			const row = state.queue.shift();
			state.queued.delete(row.path);
			if (!state.visible.has(row.path) || !row.thumbnail?.isConnected) continue;
			state.active++;
			state.loading.add(row.path);
			const load = async () => {
				let url;
				if (state.source.kind === "directory") {
					const file = await state.source.readFile(row.path);
					if (state !== this.otherCharacterPartsThumbnailState || !state.visible.has(row.path)) return;
					url = URL.createObjectURL(file);
					this.otherCharacterPartsThumbnailUrls.set(row.path, url);
				} else {
					url = new URL(row.path.split("/").map(encodeURIComponent).join("/"), state.source.rootURL).href;
				}
				if (state !== this.otherCharacterPartsThumbnailState || !state.visible.has(row.path)) {
					if (state.source.kind === "directory" && url) URL.revokeObjectURL(url);
					return;
				}
				row.thumbnail.src = url;
				state.loaded.add(row.path);
			};
			void load().catch(() => {
				if (state === this.otherCharacterPartsThumbnailState) row.thumbnailPlaceholder.textContent = "表示不可";
			}).finally(() => {
				state.active--;
				state.loading.delete(row.path);
				this.pumpOtherCharacterPartThumbnails(state);
			});
		}
	},

	updateOtherCharacterPartsSelection() {
		// 画面に見えているチェック操作だけを採用し、別レイヤーで選んだ画像は保持します。
		for (const row of this.getVisibleOtherCharacterParts()) {
			if (!row.checkbox) continue;
			if (row.checkbox.checked && !row.checkbox.disabled) this.otherCharacterPartsSelectedPaths.add(row.path);
			else if (!row.checkbox.checked) this.otherCharacterPartsSelectedPaths.delete(row.path);
		}
		this.otherCharacterPartsSelection.textContent = `${this.otherCharacterPartsSelectedPaths.size}件を選択中`;
		this.otherCharacterPartsAddButton.disabled = this.otherCharacterPartsSelectedPaths.size === 0;
		const selectedButton = this.otherCharacterPartsLayers.querySelector('button[data-view="selected"]');
		if (selectedButton) selectedButton.textContent = `選択中（${this.otherCharacterPartsSelectedPaths.size}）`;
	},

	addSelectedOtherCharacterParts() {
		const target = this.otherCharacterPartsTarget;
		if (!this.isOtherCharacterPartsTargetCurrent(target, this.otherCharacterPartsToken)) {
			this.otherCharacterPartsDialog.close();
			this.showMessage("追加先が変わったため、画像参照の追加を中止しました。", "error");
			return;
		}
		const access = window.CharacterProjectAccess;
		const base = access.resolvePath(target.config.imagePath || "", target.folder);
		const existing = new Set(target.layer.files.map(file => {
			try { return access.resolvePath(file, base); } catch { return null; }
		}).filter(Boolean));
		let added = 0;
		for (const row of this.otherCharacterPartsRows) {
			if (!this.otherCharacterPartsSelectedPaths.has(row.path) || row.result !== "ready" || existing.has(row.path)) continue;
			target.layer.files.push(row.relative);
			existing.add(row.path);
			added++;
		}
		this.otherCharacterPartsDialog.close();
		if (!added) return;
		this.render({ scroll: "preserve" });
		this.showMessage(`${added}件の画像参照を追加しました。画像ファイルはコピーしていません。`, "success");
	}
});
