"use strict";

/* ファイル選択とドロップを同じ照合・追加経路へ通します。実ファイル名を表示名にも使います。 */
Object.assign(window.ConfigEditor.prototype, {
	initializePartImageImportUI() {
		this.partImageImportDialog = document.getElementById("part-image-import-dialog");
		this.partImageImportList = document.getElementById("part-image-import-list");
		this.partImageImportStatus = document.getElementById("part-image-import-status");
		this.partImageImportCount = document.getElementById("part-image-import-count");
		this.partImageImportConfirm = document.getElementById("part-image-import-confirm");
		this.partImageImportCancel = document.getElementById("part-image-import-cancel");
		this.partImageImportToken = 0;
		this.partImageImportTarget = null;
		this.partImageImportBusy = false;
		this.partImageImportFolderSettings = document.getElementById("part-image-import-folder-settings");
		this.partImageImportSearch = document.getElementById("part-image-import-search");
		this.partImageImportSearch.addEventListener("input", () => {
			if (this.partImageImportTarget && !this.partImageImportBusy && !this.partImageImportTarget.checking) this.renderPartImageImportRows(this.partImageImportTarget);
		});
		this.partImageImportFolderSettings.addEventListener("change", event => {
			const target = this.partImageImportTarget;
			if (!target?.folderImport || this.partImageImportBusy || target.checking) return;
			target.recursive = document.getElementById("part-image-import-recursive").checked;
			target.layout = document.querySelector('input[name="part-image-import-layout"]:checked').value;
			target.folderName = document.getElementById("part-image-import-folder-name").value.trim();
			document.getElementById("part-image-import-folder-name").disabled = target.layout !== "wrapped";
			if (event.target.id === "part-image-import-recursive") this.renderPartImageImportRows(target);
			else void this.inspectPartImageImportRows(target);
		});
		document.getElementById("part-image-import-folder-name").addEventListener("input", event => {
			const target = this.partImageImportTarget;
			if (!target?.folderImport || this.partImageImportBusy) return;
			target.folderName = event.target.value.trim();
			target.destinationDirty = true;
			this.partImageImportConfirm.disabled = true;
			this.partImageImportStatus.textContent = "コピー先フォルダ名を編集中です。入力を終えると再照合します。";
		});
		for (const [id, action] of [["part-image-import-copy-visible", "copy"], ["part-image-import-skip-visible", "skip"]]) {
			document.getElementById(id).addEventListener("click", () => {
				const target = this.partImageImportTarget;
				if (!target || target.checking || this.partImageImportBusy) return;
				for (const row of this.getVisiblePartImageImportRows(target)) {
					if (action === "skip" || (target.source.kind === "directory" && row.match?.local.status === "missing")) row.action = action;
				}
				this.renderPartImageImportRows(target);
			});
		}
		this.partImageImportCancel.addEventListener("click", () => this.partImageImportDialog.close());
		this.partImageImportDialog.addEventListener("cancel", event => {
			if (this.partImageImportBusy) event.preventDefault();
		});
		this.partImageImportDialog.addEventListener("close", () => {
			this.partImageImportToken++;
			this.partFolderScanToken++;
			this.partImageImportTarget = null;
		});
		document.getElementById("part-image-import-form").addEventListener("submit", event => {
			event.preventDefault();
			void this.commitPartImageImport();
		});
	},

	isPartImageImportCurrent(target, token) {
		return Boolean(target && target === this.partImageImportTarget && token === this.partImageImportToken &&
			target.config === this.config && target.folder === this.currentFolder &&
			target.source === this.projectSource && target.project === this.project &&
			target.imagePath === (this.config.imagePath || "") &&
			this.config.layers.includes(target.layer));
	},

	async startPartImageImport(layer, files, options = {}) {
		if (this.partImageImportDialog.open || this.partImageImportBusy) {
			this.showMessage("画像の追加処理が終わってから、次の画像を追加してください。", "error");
			return;
		}
		if (!this.isPartFolderLayerCurrent(layer) || (!options.folderEntry && this.projectSource.kind !== "directory")) return;
		if (files.length > 1000) {
			this.showMessage("画像は一度に1000件以下で追加してください。", "error");
			return;
		}
		const names = new Set();
		for (const file of files) {
			const key = file.name.toLowerCase();
			if (names.has(key)) {
				this.showMessage(`「${file.name}」が複数あります。同名の画像は一度に1つずつ追加してください。`, "error");
				return;
			}
			names.add(key);
		}
		const target = { layer, config: this.config, folder: this.currentFolder, imagePath: this.config.imagePath || "",
			source: this.projectSource, project: this.project, rows: [], folderImport: Boolean(options.folderEntry),
			folderName: options.folderEntry?.name || "", layout: options.folderEntry ? "wrapped" : "internal", recursive: true };
		this.partImageImportTarget = target;
		const token = ++this.partImageImportToken;
		this.partImageImportSearch.value = "";
		this.partImageImportFolderSettings.hidden = !target.folderImport;
		document.getElementById("part-image-import-filter").hidden = !target.folderImport;
		document.getElementById("part-image-import-recursive").checked = true;
		document.querySelector('input[name="part-image-import-layout"][value="wrapped"]').checked = true;
		document.getElementById("part-image-import-folder-name").value = target.folderName;
		document.getElementById("part-image-import-folder-name").disabled = false;
		document.getElementById("part-image-import-target").textContent = `追加先レイヤー：${layer.name || "（名称未設定）"}`;
		document.getElementById("part-image-import-hint").textContent = target.folderImport
			? "同名の登録画像と、各キャラクターの画像フォルダ内の同じ内部パスを照合します。別名画像は検索対象外です。"
			: "他キャラは保存済み設定に登録された同名画像だけを照合します。別名で登録された画像は検索対象外です。";
		if (target.folderImport) {
			this.partImageImportList.replaceChildren();
			this.partImageImportConfirm.disabled = true;
			this.partImageImportStatus.textContent = "フォルダを読み込んでいます…";
			this.partImageImportDialog.showModal();
			target.checking = true;
			this.setPartImageImportControls(target);
			try {
				const scanToken = ++this.partFolderScanToken;
				const entries = await this.collectDroppedPartFolderFiles(options.folderEntry, scanToken);
				if (!this.isPartImageImportCurrent(target, token)) return;
				const paths = new Set();
				target.rows = entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath, "ja")).map(entry => {
					window.EditorPartImagePlan.validateRelativeImagePath(entry.relativePath);
					const key = entry.relativePath.toLowerCase();
					if (paths.has(key)) throw new Error(`内部パス「${entry.relativePath}」が重複しています。`);
					paths.add(key);
					return { ...entry, match: null, error: null, action: "skip" };
				});
				await this.inspectPartImageImportRows(target);
			} catch (error) {
				if (!this.isPartImageImportCurrent(target, this.partImageImportToken)) return;
				target.checking = false;
				target.rows = [];
				this.setPartImageImportControls(target);
				this.partImageImportStatus.textContent = `フォルダを読み込めませんでした：${window.CharacterProjectAccess.describeError(error)}`;
				this.updatePartImageImportCount(target);
			}
			return;
		}
		this.showMessage(`${files.length}件の画像をプロジェクト内と照合しています…`);
		// フォルダ追加と同じく、この操作内だけ保存済み設定の読込を共有します。
		const characterCache = new Map();
		for (const file of files) {
			if (!this.isPartImageImportCurrent(target, token)) return;
			const row = { file, relativePath: file.name, match: null, error: null, action: "skip" };
			target.rows.push(row);
			try {
				const bitmap = await createImageBitmap(file);
				bitmap.close();
				if (!this.isPartImageImportCurrent(target, token)) return;
				row.match = await window.EditorPartImageMatch.inspectPartImage({
					source: target.source, currentFolder: target.folder, currentConfig: target.config,
					characters: target.project.characters, file, characterCache,
					isCurrent: () => this.isPartImageImportCurrent(target, token)
				});
				row.action = row.match.local.status === "same" ? "reuse" :
					row.match.matches.length ? "relative" :
					row.match.local.status === "missing" ? "copy" : "rename";
			} catch (error) {
				if (!this.isPartImageImportCurrent(target, token)) return;
				row.error = window.CharacterProjectAccess.describeError(error);
			}
		}
		if (!this.isPartImageImportCurrent(target, token)) return;
		if (target.rows.every(row => row.action === "reuse")) {
			let added = 0;
			for (const row of target.rows) added += this.registerPartImageImportReference(target, row.file.name);
			this.partImageImportTarget = null;
			if (added) this.render({ scroll: "preserve" });
			this.showMessage(added ? `${added}件の既存画像を再利用して追加しました。コピーはしていません。`
				: "選択した画像はすでにこのレイヤーに登録されています。", added ? "success" : "error");
			return;
		}
		this.renderPartImageImportRows(target);
		this.partImageImportDialog.showModal();
	},

	getPartImageImportReference(target, row, rename = false) {
		return window.EditorPartImagePlan.getCopyReference({ relativePath: row.relativePath,
			layout: target.layout, folderName: target.folderName,
			stem: rename ? (row.renameInput?.value ?? row.stem ?? "").trim() : null });
	},

	setPartImageImportControls(target) {
		this.partImageImportSearch.disabled = this.partImageImportBusy || target.checking;
		for (const input of this.partImageImportList.querySelectorAll("input, select")) input.disabled = this.partImageImportBusy || target.checking;
		for (const input of this.partImageImportFolderSettings.querySelectorAll("input")) {
			input.disabled = this.partImageImportBusy || target.checking ||
				(input.id === "part-image-import-folder-name" && target.layout !== "wrapped");
		}
		for (const button of document.getElementById("part-image-import-filter").querySelectorAll("button")) {
			button.disabled = this.partImageImportBusy || target.checking;
		}
	},

	async inspectPartImageImportRows(target) {
		const token = ++this.partImageImportToken;
		target.checking = true;
		target.destinationDirty = false;
		this.setPartImageImportControls(target);
		this.partImageImportConfirm.disabled = true;
		this.partImageImportStatus.textContent = `${target.rows.length}件の画像を照合しています…`;
		const characterCache = new Map();
		for (const row of target.rows) {
			if (!this.isPartImageImportCurrent(target, token)) return;
			try {
				let reference;
				row.pathError = null;
				try { reference = this.getPartImageImportReference(target, row); }
				catch (error) { row.pathError = window.CharacterProjectAccess.describeError(error); reference = row.relativePath; }
				if (!row.decoded) { const bitmap = await createImageBitmap(row.file); bitmap.close(); row.decoded = true; }
				row.match = await window.EditorPartImageMatch.inspectPartImage({ source: target.source,
					currentFolder: target.folder, currentConfig: target.config, characters: target.project.characters,
					file: row.file, localReference: reference, folderRelativePath: row.relativePath, characterCache,
					isCurrent: () => this.isPartImageImportCurrent(target, token) });
				// コピー名の不正は相対参照まで妨げません。仮の照合先を再利用先にはしません。
				if (row.pathError) row.match.local = { path: null, status: "unverified" };
				row.error = null;
				if (!row.initialized) {
					row.action = row.match.local.status === "same" ? "reuse" : row.match.matches.length ? "relative" :
						target.source.kind !== "directory" ? "skip" : row.match.local.status === "missing" ? "copy" : "rename";
					row.initialized = true;
				}
			} catch (error) {
				if (!this.isPartImageImportCurrent(target, token)) return;
				row.error = window.CharacterProjectAccess.describeError(error);
				row.match = null;
			}
		}
		if (!this.isPartImageImportCurrent(target, token)) return;
		target.checking = false;
		this.setPartImageImportControls(target);
		this.renderPartImageImportRows(target);
	},

	getIncludedPartImageImportRows(target) {
		return target.rows.filter(row => !target.folderImport || target.recursive || !row.relativePath.includes("/"));
	},

	getVisiblePartImageImportRows(target) {
		const search = this.partImageImportSearch.value.trim().toLocaleLowerCase();
		return this.getIncludedPartImageImportRows(target).filter(row => row.relativePath.toLocaleLowerCase().includes(search));
	},

	registerPartImageImportReference(target, reference) {
		const access = window.CharacterProjectAccess;
		const base = access.resolvePath(target.config.imagePath || "", target.folder);
		const path = access.resolvePath(reference, base);
		if (target.layer.files.some(file => {
			try { return access.resolvePath(file, base) === path; } catch { return false; }
		})) return 0;
		target.layer.files.push(reference);
		return 1;
	},

	renderPartImageImportRows(target) {
		const access = window.CharacterProjectAccess;
		const base = access.resolvePath(target.imagePath, target.folder);
		document.getElementById("part-image-import-copy-path").textContent =
			`コピー先フォルダ：${base}${target.layout === "wrapped" ? `/${target.folderName}` : ""}`;
		const create = (tag, className, value) => {
			const element = document.createElement(tag);
			if (className) element.className = className;
			if (value !== undefined) element.textContent = value;
			return element;
		};
		const rows = this.getVisiblePartImageImportRows(target).map(row => {
			const index = target.rows.indexOf(row);
			const item = create("div", "part-image-import-row");
			const info = create("div", "part-image-import-info");
			info.append(create("strong", "", row.relativePath));
			const local = row.match?.local.status;
			if (local === "missing" && !row.error) {
				info.append(create("small", "", "コピー先に同名画像なし"));
				if (!row.match.matches.length) info.append(create("small", "",
					row.match.issues.length ? "他キャラは確認できた範囲で一致候補なし" : "他キャラに同名・同データの一致候補なし"));
			} else {
				const status = row.error ? `画像を確認できません：${row.error}` :
					({ same: "コピー先に同じデータの画像があります", different: "コピー先の同名画像とデータが異なります",
						unverified: "コピー先を確認できません" })[local];
				info.append(create("small", "", status));
			}
			if (row.match?.issues.length) info.append(create("small", "", `他キャラクターの候補 ${row.match.issues.length}件を確認できませんでした。`));
			if (row.pathError) info.append(create("small", "", row.pathError));
			if (row.match?.matches.length) info.append(create("small", "", `同名・同データの参照候補：${row.match.matches.length}件`));
			if (row.match?.differences?.length) {
				const details = create("details");
				details.append(create("summary", "", `同名・別データ ${row.match.differences.length}件（参照不可）`));
				for (const difference of row.match.differences) details.append(create("small", "", difference.path));
				info.append(details);
			}
			if (target.source.kind !== "directory") info.append(create("small", "", "同梱モードではコピーできません。参照で追加できます。"));
			const options = create("div", "part-image-import-options");
			const choices = create("div", "part-image-import-choices");
			options.append(choices);
			const preview = create("small", "part-image-import-preview");
			const updatePreview = () => {
				try {
					const access = window.CharacterProjectAccess;
					const base = access.resolvePath(target.config.imagePath || "", target.folder);
					if (row.action === "skip") { preview.textContent = "追加なし"; return; }
					if (row.action === "relative") {
						const path = row.sourceSelect?.value;
						preview.textContent = `参照先：${path} ／ config参照：${this.relativePartReferencePath(path, target.folder, target.config.imagePath || "")}`;
						return;
					}
					const name = this.getPartImageImportReference(target, row, row.action === "rename");
					const path = access.resolvePath(name, base);
					preview.textContent = `${row.action === "reuse" ? "再利用する画像" : "コピー先"}：${path} ／ config参照：${name}`;
				} catch { preview.textContent = "保存名を確認してください。"; }
			};
			const addChoice = (value, label) => {
				const wrapper = create("label");
				const input = document.createElement("input");
				input.type = "radio";
				input.name = `part-image-import-${index}`;
				input.value = value;
				input.checked = row.action === value;
				input.addEventListener("change", () => {
					row.action = value;
					if (row.renameInput) row.renameInput.disabled = value !== "rename";
					if (row.sourceSelect) row.sourceSelect.disabled = value !== "relative";
					updatePreview();
					this.updatePartImageImportCount(target);
				});
				wrapper.append(input, create("span", "", label));
				choices.append(wrapper);
			};
			if (local === "same" || row.action === "reuse") addChoice("reuse", "既存画像を使う");
			if (row.match?.matches.length) {
				addChoice("relative", "相対参照で追加");
				const select = create("select", "part-image-import-source");
				select.setAttribute("aria-label", `${row.file.name} の参照先キャラクター`);
				select.replaceChildren(...row.match.matches.map(match =>
					new Option(`${match.characterName || "（名称未設定）"} / ${match.folder}：${match.reference}${match.registered === false ? "（設定未登録）" : ""}`, match.path)));
				if (row.selectedPath && row.match.matches.some(match => match.path === row.selectedPath)) select.value = row.selectedPath;
				row.selectedPath = select.value;
				select.disabled = row.action !== "relative";
				select.addEventListener("change", () => { row.selectedPath = select.value; updatePreview(); });
				row.sourceSelect = select;
				options.append(select);
			}
			if (target.source.kind === "directory" && (local === "missing" || row.action === "copy")) addChoice("copy", "コピーして追加");
			if (target.source.kind === "directory" && row.match) {
				addChoice("rename", "別名でコピーして追加");
				const extension = row.file.name.match(/\.(png|webp)$/i)[0];
				const wrap = create("div", "part-image-import-rename-wrap");
				const input = create("input", "part-image-import-rename");
				input.type = "text";
				input.maxLength = 200;
				input.value = row.stem ?? `${row.file.name.slice(0, -extension.length)}-2`;
				row.stem = input.value;
				input.setAttribute("aria-label", `${row.file.name} のコピー先名（拡張子を除く）`);
				input.disabled = row.action !== "rename";
				input.addEventListener("input", () => { row.stem = input.value; updatePreview(); this.updatePartImageImportCount(target); });
				row.renameInput = input;
				wrap.append(create("span", "", "保存名"), input, create("span", "", extension));
				options.append(wrap);
			}
			addChoice("skip", "追加しない");
			options.append(preview);
			updatePreview();
			item.append(info, options);
			return item;
		});
		this.partImageImportList.replaceChildren(...rows);
		this.partImageImportStatus.textContent = target.rows.length ? "画像ごとに追加方法を選んでください。コピー後の実ファイル名がパーツ名になります。" : "PNG／WebP画像が見つかりませんでした。";
		document.getElementById("part-image-import-visible-count").textContent = `${rows.length}件を表示／対象${this.getIncludedPartImageImportRows(target).length}件（収集${target.rows.length}件）`;
		this.updatePartImageImportCount(target);
	},

	updatePartImageImportCount(target) {
		const chosen = this.getIncludedPartImageImportRows(target).filter(row => row.action !== "skip");
		const copies = chosen.filter(row => row.action === "copy" || row.action === "rename");
		this.partImageImportCount.textContent = `${chosen.length}件を追加予定（うちコピー${copies.length}件）`;
		let invalid = false;
		try {
			this.getPartImageImportPlan(target);
			if (target.planError) this.partImageImportStatus.textContent = "画像ごとに追加方法を選んでください。コピー後の実ファイル名がパーツ名になります。";
			target.planError = null;
		}
		catch (error) { invalid = true; target.planError = window.CharacterProjectAccess.describeError(error); this.partImageImportStatus.textContent = window.CharacterProjectAccess.describeError(error); }
		this.partImageImportConfirm.disabled = !chosen.length || this.partImageImportBusy || target.checking || invalid;
	},

	getPartImageImportPlan(target) {
		if (target.destinationDirty || target.checking) throw new Error("コピー先の再照合が終わってから追加してください。");
		const plan = this.getIncludedPartImageImportRows(target).filter(row => row.action !== "skip").map(row => {
			if (!row.match) throw new Error(`「${row.file.name}」の照合結果がありません。`);
			const name = row.action === "relative" ? row.relativePath : this.getPartImageImportReference(target, row, row.action === "rename");
			if (row.action === "reuse" && row.match.local.status !== "same") throw new Error(`「${row.relativePath}」の再利用先を確認してください。`);
			if (row.action === "copy" && row.match.local.status !== "missing") throw new Error(`「${row.relativePath}」のコピー先に既存画像があります。別名でコピーを選んでください。`);
			if (row.action === "copy" || row.action === "rename") {
				if (target.source.kind !== "directory") throw new Error("同梱モードではコピーできません。");
			}
			const path = row.action === "relative" ? row.selectedPath || row.sourceSelect?.value : row.match.local.path;
			if (row.action === "relative" && !row.match.matches.some(match => match.path === path)) {
				throw new Error(`「${row.file.name}」の参照先を選び直してください。`);
			}
			return { row, action: row.action, name, path };
		});
		window.EditorPartImagePlan.validateCopyReferences(plan.filter(item => item.action === "copy" || item.action === "rename").map(item => item.name));
		return plan;
	},

	async getPartImageImportDirectory(target) {
		const access = window.CharacterProjectAccess;
		const base = access.resolvePath(target.config.imagePath || "", target.folder);
		let directory = target.source.handle;
		for (const segment of base.split("/").filter(Boolean)) directory = await directory.getDirectoryHandle(segment);
		return directory;
	},

	async commitPartImageImport() {
		const target = this.partImageImportTarget;
		const token = this.partImageImportToken;
		if (!this.partImageImportDialog.open || this.partImageImportBusy || !this.isPartImageImportCurrent(target, token)) return;
		let plan;
		try { plan = this.getPartImageImportPlan(target); }
		catch (error) { this.partImageImportStatus.textContent = window.CharacterProjectAccess.describeError(error); return; }
		if (!plan.length) return;
		this.partImageImportBusy = true;
		this.partImageImportConfirm.disabled = true;
		this.partImageImportCancel.disabled = true;
		this.setPartImageImportControls(target);
		this.partImageImportSearch.disabled = true;
		for (const control of this.partImageImportList.querySelectorAll("input, select")) control.disabled = true;
		const copying = plan.some(item => item.action === "copy" || item.action === "rename");
		// 権限要求は確定クリックから直接開始します。非同期の画像照合を先に挟みません。
		let permission;
		try {
			permission = copying && typeof target.source.handle.requestPermission === "function"
				? target.source.handle.requestPermission({ mode: "readwrite" }) : null;
		} catch (error) { permission = Promise.reject(error); }
		let added = 0;
		let copied = 0;
		const failures = [];
		try {
			if (permission && await permission !== "granted") throw new Error("プロジェクトフォルダへの書き込みが許可されませんでした。");
			const directory = copying ? await this.getPartImageImportDirectory(target) : null;
			const access = window.CharacterProjectAccess;
			const base = access.resolvePath(target.config.imagePath || "", target.folder);
			for (const item of plan) {
				if (!this.isPartImageImportCurrent(target, token)) throw new Error("追加先が変更されました。");
				const { row, action, name } = item;
				let completedCopy = false;
				let createdPaths = [];
				try {
					let reference = name;
					if (action === "reuse" || action === "relative") {
						const projectFile = await target.source.readFile(item.path);
						if (!await window.EditorPartImageCopy.sameFileData(row.file, projectFile)) {
							throw new Error("確認後に参照先の画像データが変わりました。再度追加してください。");
						}
						if (action === "relative") reference = this.relativePartReferencePath(item.path, target.folder, target.config.imagePath || "");
					} else {
						const resolved = await window.EditorPartImagePlan.resolveCopyDirectory({ directory, reference: name, create: true,
							isCurrent: () => this.isPartImageImportCurrent(target, token) });
						createdPaths = resolved.createdPaths;
						const result = await window.EditorPartImageCopy.copyNewImageFile({ directory: resolved.directory, sourceFile: row.file,
							name: resolved.name, isCurrent: () => this.isPartImageImportCurrent(target, token) });
						copied++;
						completedCopy = true;
						const path = access.resolvePath(name, base);
						const oldUrl = this.projectImageURLs.get(path);
						this.projectImageURLs.set(path, URL.createObjectURL(result.file));
						if (oldUrl) URL.revokeObjectURL(oldUrl);
					}
					if (!this.isPartImageImportCurrent(target, token)) throw new Error("追加先が変更されました。");
					added += this.registerPartImageImportReference(target, reference);
				} catch (error) {
					const path = (action === "copy" || action === "rename") ? access.resolvePath(name, base) : item.path;
					const leftover = error.destination && error.destination.state !== "not_created"
						? ` 保存先「${path}」の状態：${({empty:"空のファイル",present:"ファイルあり",missing:"ファイルが見つからない",unknown:"確認できない",not_created:"未作成"})[error.destination.state] || "確認できない"}${error.destination.size !== undefined ? `（${error.destination.size}バイト）` : ""}。自動削除はしていません。` : "";
					const directories = error.createdPaths || createdPaths;
					failures.push(`「${row.relativePath}」：${window.CharacterProjectAccess.describeError(error)} 対象：${path}。${leftover || (completedCopy ? "コピー済みのファイルは残っています。" : "")}${directories.length ? ` 作成したフォルダは残っています：${directories.map(value => access.resolvePath(value, base)).join("、")}` : ""}`);
				}
				this.partImageImportStatus.textContent = `${added}件を登録、${copied}件をコピー、${failures.length}件失敗。`;
			}
		} catch (error) { failures.push(window.CharacterProjectAccess.describeError(error)); }
		finally {
			this.partImageImportBusy = false;
			this.partImageImportSearch.disabled = false;
			this.partImageImportCancel.disabled = false;
			if (this.isPartImageImportCurrent(target, token)) this.partImageImportDialog.close();
			if (added && target.config === this.config && target.layer && this.config.layers.includes(target.layer)) {
				this.partReferenceCheckSignature = null;
				this.render({ scroll: "preserve" });
			}
			if (failures.length) {
				const message = `画像の追加は一部または全部失敗しました。成功：${added}件、失敗：${failures.length}件。\n${failures.join("\n")}`;
				this.showMessage(message, "error");
				window.alert(message);
			} else this.showMessage(`${added}件を追加しました（コピー${copied}件）。`, "success");
		}
	}
});
