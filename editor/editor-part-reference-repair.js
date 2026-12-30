"use strict";

/* パーツの保存予定参照先だけを変更する画面。候補と手入力は同じ検査を通します。 */
Object.assign(window.ConfigEditor.prototype, {
	initializePartReferenceRepairUI() {
		const dialog = this.partReferenceDialog;
		if (!dialog) return;
		this.partReferenceForm = document.getElementById("part-reference-form");
		this.partReferenceCharacter = document.getElementById("part-reference-character");
		this.partReferenceCandidate = document.getElementById("part-reference-candidate");
		this.partReferencePath = document.getElementById("part-reference-path");
		this.partReferenceStatus = document.getElementById("part-reference-status");
		this.partReferenceApply = document.getElementById("part-reference-apply");
		this.partReferenceCharacter.addEventListener("change", () => this.populatePartReferenceCandidates());
		this.partReferenceCandidate.addEventListener("change", () => {
			if (!this.partReferenceCandidate.value) return;
			this.partReferencePath.value = this.partReferenceCandidate.value;
			void this.checkPartReferenceRepairInput();
		});
		this.partReferencePath.addEventListener("input", () => {
			// 候補選択後に手入力した内容を、候補に選ばれた値と誤認しません。
			if (this.partReferenceCandidate.value !== this.partReferencePath.value) this.partReferenceCandidate.value = "";
			void this.checkPartReferenceRepairInput();
		});
		this.partReferenceForm.addEventListener("submit", event => {
			event.preventDefault();
			void this.applyPartReferenceRepair();
		});
		document.getElementById("part-reference-cancel").addEventListener("click", () => dialog.close());
		dialog.addEventListener("close", () => {
			this.partReferenceRepairTarget = null;
			this.partReferenceRepairCheckToken++;
		});
		this.partReferenceRepairCheckToken = 0;
	},

	relativePartReferencePath(targetPath, currentFolder = this.currentFolder, imagePath = this.config.imagePath || "") {
		const access = window.CharacterProjectAccess;
		const base = access.resolvePath(imagePath, currentFolder);
		const target = access.resolvePath(targetPath);
		const from = base ? base.split("/") : [];
		const to = target ? target.split("/") : [];
		let common = 0;
		while (common < from.length && common < to.length && from[common] === to[common]) common++;
		const relative = [...Array(from.length - common).fill(".."), ...to.slice(common)].join("/");
		if (!relative || access.resolvePath(relative, base) !== target) throw new Error("参照先を相対パスに変換できません。");
		return relative;
	},

	getPartReferenceRepairCandidates(folder) {
		const entry = this.project?.characters?.find(character => character.folder === folder);
		if (!entry) return [];
		const access = window.CharacterProjectAccess;
		const config = folder === this.currentFolder ? this.config : entry.config;
		const base = access.resolvePath(config.imagePath || "", folder);
		const seen = new Set();
		const candidates = [];
		for (const layer of config.layers || []) {
			for (const file of layer.files || []) {
				try {
					const path = access.resolvePath(file, base);
					if (!path || seen.has(path)) continue;
					const relative = this.relativePartReferencePath(path);
					seen.add(path);
					candidates.push({ path, relative, label: `${file}（${layer.name || layer.id || folder}）` });
				} catch { /* 不正な登録参照を候補には出さず、直接入力で修正できるようにします。 */ }
			}
		}
		return candidates;
	},

	populatePartReferenceCandidates() {
		const select = this.partReferenceCandidate;
		select.replaceChildren(new Option("候補を選択（または下欄へ直接入力）", ""));
		for (const candidate of this.getPartReferenceRepairCandidates(this.partReferenceCharacter.value)) {
			select.add(new Option(candidate.label, candidate.relative));
		}
	},

	openPartReferenceDialog(layer, index) {
		if (!this.projectSource || !this.currentFolder || !layer?.files?.[index]) return;
		const dialog = this.partReferenceDialog;
		if (!dialog || typeof dialog.showModal !== "function") {
			this.showMessage("このブラウザでは参照先変更画面を開けません。", "error");
			return;
		}
		this.partReferenceRepairTarget = {
			layer, index, file: layer.files[index], folder: this.currentFolder, source: this.projectSource
		};
		document.getElementById("part-reference-current").textContent = `現在：${layer.files[index]}`;
		this.partReferenceCharacter.replaceChildren(...this.project.characters.map(entry => new Option(entry.folder, entry.folder)));
		this.partReferenceCharacter.value = this.currentFolder;
		this.populatePartReferenceCandidates();
		this.partReferencePath.value = layer.files[index];
		this.partReferenceCandidate.value = "";
		this.partReferenceStatus.textContent = "";
		dialog.showModal();
		void this.checkPartReferenceRepairInput();
	},

	isPartReferenceRepairTargetCurrent(target) {
		return Boolean(target && this.partReferenceRepairTarget === target &&
			this.projectSource === target.source && this.currentFolder === target.folder &&
			this.config.layers.includes(target.layer) && target.layer.files[target.index] === target.file);
	},

	async checkPartReferenceRepairInput() {
		const target = this.partReferenceRepairTarget;
		const token = ++this.partReferenceRepairCheckToken;
		const reference = this.partReferencePath.value.trim();
		this.partReferenceApply.disabled = true;
		if (!target || !reference) {
			this.partReferenceStatus.textContent = "相対パスを入力してください。";
			this.partReferenceStatus.className = "part-reference-status is-error";
			return null;
		}
		this.partReferenceStatus.textContent = "参照先を確認中…";
		this.partReferenceStatus.className = "part-reference-status";
		const result = await window.CharacterPartReferenceCheck.checkPartReference({
			source: target.source, currentFolder: target.folder,
			imagePath: this.config.imagePath || "", reference
		});
		if (token !== this.partReferenceRepairCheckToken || !this.isPartReferenceRepairTargetCurrent(target)) return null;
		const duplicate = target.layer.files.some((file, index) => index !== target.index && file === reference);
		const invalid = ["INVALID_PATH", "OUTSIDE_PROJECT"].includes(result.code) || !this.isSupportedImageName(reference);
		const same = reference === target.file;
		let text = result.reason;
		if (duplicate) text = "同じレイヤーに同じ参照先がすでに登録されています。";
		else if (!this.isSupportedImageName(reference)) text = "参照先には PNG または WebP 画像を指定してください。";
		else if (same) text = "現在と同じ参照先です。";
		this.partReferenceStatus.textContent = text;
		this.partReferenceStatus.className = `part-reference-status is-${duplicate || invalid ? "error" :
			result.status === "missing" || result.status === "unverified" ? "warning" : "success"}`;
		this.partReferenceApply.disabled = duplicate || invalid || same;
		return result;
	},

	async applyPartReferenceRepair() {
		const target = this.partReferenceRepairTarget;
		if (!this.isPartReferenceRepairTargetCurrent(target)) {
			this.partReferenceDialog.close();
			this.showMessage("編集中のパーツが変わったため、参照先の変更を中止しました。", "error");
			return;
		}
		const reference = this.partReferencePath.value.trim();
		const result = await this.checkPartReferenceRepairInput();
		if (!result || this.partReferenceApply.disabled || !this.isPartReferenceRepairTargetCurrent(target) ||
			this.partReferencePath.value.trim() !== reference) return;
		const oldFile = target.file;
		target.layer.files[target.index] = reference;
		// 旧参照の一時画像は、別のパーツが同じ名前を使っていない場合のみ破棄します。
		if (!this.config.layers.some(layer => layer.files.includes(oldFile))) {
			const oldUrl = this.previewUrls.get(oldFile);
			if (oldUrl) {
				this.previewUrls.delete(oldFile);
				this.initialPreviewImageCache.delete(oldUrl);
				URL.revokeObjectURL(oldUrl);
			}
			this.selectedPartFiles.delete(oldFile);
		}
		this.partReferenceDialog.close();
		this.render({ scroll: "preserve" });
		this.showMessage(result.status === "missing" || result.status === "unverified"
			? `参照先を変更しましたが、${result.reason} 保存前に確認してください。`
			: `参照先を「${reference}」へ変更しました。`,
		result.status === "missing" || result.status === "unverified" ? "error" : "success");
	}
});
