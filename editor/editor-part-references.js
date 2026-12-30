"use strict";

/*
 * パーツ参照先の非同期精査。診断結果と一時選択ファイルは画面内だけで保持し、
 * config.json・下書き・履歴には混ぜません。
 */
Object.assign(window.ConfigEditor.prototype, {
	clearTemporaryPartPreviews() {
		this.previewUrls.forEach(url => {
			this.initialPreviewImageCache.delete(url);
			URL.revokeObjectURL(url);
		});
		this.previewUrls.clear();
		this.selectedPartFiles.clear();
		this.partReferenceCheckSignature = null;
	},

	getPartReferenceResult(file) {
		return this.partReferenceResults.get(file) || null;
	},

	getPartReferenceMarkers(file) {
		const result = this.getPartReferenceResult(file);
		if (!result) return this.partReferenceChecking ? [{ id: "checking", label: "確認中", detail: "参照先を確認中です。" }] : [];
		const markers = [];
		if (result.status === "external") markers.push({ id: "external", label: "外部参照", detail: result.reason });
		if (result.status === "missing") markers.push({ id: "missing", label: "リンク切れ", detail: result.reason });
		if (result.status === "unverified") markers.push({ id: "unverified", label: "確認不能", detail: result.reason });
		if (result.selectedContent === "different") markers.push({ id: "different", label: "データ相違", detail: "選択したファイルと、設定が参照する同名ファイルのデータが異なります。" });
		if (result.selectedContent === "unknown") markers.push({ id: "unknown", label: "画像未照合", detail: "選択画像と保存予定の参照先画像の同一性を確認できません。" });
		return markers;
	},

	getLayerReferenceSummary(layer) {
		const counts = new Map();
		for (const file of layer.files) {
			for (const marker of this.getPartReferenceMarkers(file)) {
				const entry = counts.get(marker.id) || { ...marker, count: 0 };
				entry.count++;
				counts.set(marker.id, entry);
			}
		}
		const priority = ["missing", "unverified", "different", "unknown", "external", "checking"];
		return priority.map(id => counts.get(id)).filter(Boolean);
	},

	createPartReferenceBadge(marker, count = 0, compact = false) {
		const badge = document.createElement("span");
		badge.className = `part-reference-badge is-${marker.id}${compact ? " is-compact" : ""}`;
		badge.textContent = compact
			? ({ missing: "×", unverified: "?", different: "!", unknown: "?", external: "外", checking: "…" })[marker.id]
			: `${marker.label}${count ? ` ${count}` : ""}`;
		badge.title = count ? `${marker.label}：${count}件。${marker.detail}` : marker.detail;
		if (compact) badge.setAttribute("aria-hidden", "true");
		return badge;
	},

	updatePartReferenceStatusUI() {
		if (!this.layersList || !this.layerNavigatorList || !this.compactLayerNavigatorList || !this.config) return;
		this.layersList.querySelectorAll(".part-item[data-part-index]").forEach(item => {
			const card = item.closest(".layer-card");
			const layer = this.config.layers.find(candidate => this.getLayerKey(candidate) === card?.dataset.layerKey);
			const file = layer?.files[Number(item.dataset.partIndex)];
			const markers = file === undefined ? [] : this.getPartReferenceMarkers(file);
			let container = item.querySelector(".part-reference-badges");
			if (!markers.length) { container?.remove(); return; }
			if (!container) {
				container = document.createElement("div");
				container.className = "part-reference-badges";
				item.querySelector(".part-filename")?.after(container);
			}
			container.replaceChildren(...markers.map(marker => this.createPartReferenceBadge(marker)));
		});
		for (const list of [this.layerNavigatorList, this.compactLayerNavigatorList]) {
			list.querySelectorAll("[data-layer-index]").forEach(item => {
				const layer = this.config.layers[Number(item.dataset.layerIndex)];
				const summary = layer ? this.getLayerReferenceSummary(layer) : [];
				const compact = item.classList.contains("compact-layer-navigator-item");
				let container = item.querySelector(".layer-reference-badges");
				if (!item.dataset.referenceBaseTitle) item.dataset.referenceBaseTitle = item.title;
				if (!item.dataset.referenceBaseLabel) item.dataset.referenceBaseLabel = item.getAttribute("aria-label") || "";
				const explanation = summary.map(marker => `${marker.label} ${marker.count}件`).join("、");
				item.title = explanation ? `${item.dataset.referenceBaseTitle}\n${explanation}` : item.dataset.referenceBaseTitle;
				if (compact) item.setAttribute("aria-label", explanation
					? `${item.dataset.referenceBaseLabel}、${explanation}` : item.dataset.referenceBaseLabel);
				if (!summary.length) { container?.remove(); return; }
				if (!container) {
					container = document.createElement("span");
					container.className = "layer-reference-badges";
					item.appendChild(container);
				}
				container.replaceChildren(...(compact
					? [this.createPartReferenceBadge(summary[0], summary[0].count, true)]
					: summary.map(marker => this.createPartReferenceBadge(marker, marker.count))));
			});
		}
	},

	async compareSelectedPartFile(selectedFile, projectFile) {
		if (selectedFile.size !== projectFile.size) return "different";
		// 大きな素材を丸ごと二重展開しない。比較不能なら同一と推測しません。
		if (selectedFile.size > 32 * 1024 * 1024 ||
			typeof selectedFile.arrayBuffer !== "function" || typeof projectFile.arrayBuffer !== "function") return "unknown";
		try {
			const [selectedBytes, projectBytes] = await Promise.all([
				selectedFile.arrayBuffer(), projectFile.arrayBuffer()
			]);
			const left = new Uint8Array(selectedBytes), right = new Uint8Array(projectBytes);
			for (let index = 0; index < left.length; index++) {
				if (left[index] !== right[index]) return "different";
			}
			return "same";
		} catch { return "unknown"; }
	},

	schedulePartReferenceChecks() {
		const source = this.projectSource, folder = this.currentFolder, config = this.config;
		if (!source || !folder || !config) {
			this.partReferenceCheckToken++;
			this.partReferenceChecking = false;
			this.partReferenceResults = new Map();
			this.partReferenceCheckSignature = null;
			this.partReferenceCheckSource = source;
			this.updatePartReferenceStatusUI?.();
			return Promise.resolve(this.partReferenceResults);
		}
		const files = [...new Set(config.layers.flatMap(layer => layer.files))].sort();
		const signature = JSON.stringify([folder, config.imagePath || "", files]);
		if (signature === this.partReferenceCheckSignature && source === this.partReferenceCheckSource) {
			return this.partReferenceCheckPromise || Promise.resolve(this.partReferenceResults);
		}
		const token = ++this.partReferenceCheckToken;
		this.partReferenceCheckSignature = signature;
		this.partReferenceCheckSource = source;
		this.partReferenceResults = new Map();
		this.partReferenceChecking = true;
		this.updatePartReferenceStatusUI?.();
		const selectedFiles = new Map(this.selectedPartFiles);
		const previewUrls = this.previewUrls;
		const stillCurrent = () => token === this.partReferenceCheckToken &&
			this.projectSource === source && this.currentFolder === folder && this.config === config &&
			this.previewUrls === previewUrls;
		const results = new Map();
		const projectFiles = new Map();
		let nextIndex = 0;
		const worker = async () => {
			while (nextIndex < files.length) {
				const file = files[nextIndex++];
				const result = await window.CharacterPartReferenceCheck.checkPartReference({
					source, currentFolder: folder, imagePath: config.imagePath || "", reference: file
				});
				if (!stillCurrent()) return;
				const selected = selectedFiles.get(file);
				if (selected && (result.status === "local" || result.status === "external")) {
					try {
						const projectFile = await source.readFile(result.path);
						if (!stillCurrent()) return;
						result.selectedContent = await this.compareSelectedPartFile(selected, projectFile);
						projectFiles.set(file, projectFile);
					} catch (error) {
						result.status = "unverified";
						result.code = error.code || "READ_FAILED";
						result.reason = "選択画像と保存予定の参照先を照合できません。";
					}
				}
				results.set(file, result);
			}
		};
		const scan = Promise.all(Array.from({ length: Math.min(3, files.length) }, () => worker())).then(() => {
			if (!stillCurrent()) return this.partReferenceResults;
			this.partReferenceResults = results;
			this.partReferenceChecking = false;
			const warnings = [];
			const refreshedPaths = new Set();
			for (const [file, selected] of selectedFiles) {
				if (!config.layers.some(layer => layer.files.includes(file)) || this.selectedPartFiles.get(file) !== selected) continue;
				const result = results.get(file);
				if (!result) continue;
				if (result.status === "missing") warnings.push(`「${file}」の保存予定参照先が見つかりません。`);
				else if (result.status === "unverified") warnings.push(`「${file}」の保存予定参照先を確認できません。`);
				else {
					if (result.selectedContent === "different") warnings.push(`「${file}」は選択したファイルと設定が参照する同名ファイルのデータが異なります。プレビューには参照先の画像を表示します。`);
					else if (result.selectedContent === "unknown") warnings.push(`「${file}」は選択した画像と保存予定参照先の同一性を確認できません。保存予定の画像を表示します。`);
					if (source.kind === "directory" && !refreshedPaths.has(result.path)) {
						const previousUrl = this.projectImageURLs.get(result.path);
						this.projectImageURLs.set(result.path, URL.createObjectURL(projectFiles.get(file)));
						if (previousUrl) {
							this.initialPreviewImageCache.delete(previousUrl);
							URL.revokeObjectURL(previousUrl);
						}
						refreshedPaths.add(result.path);
					}
					const temporaryUrl = previewUrls.get(file);
					if (temporaryUrl) {
						previewUrls.delete(file);
						this.initialPreviewImageCache.delete(temporaryUrl);
						URL.revokeObjectURL(temporaryUrl);
						this.refreshEditorProjectImages(result.path);
					}
					this.selectedPartFiles.delete(file);
				}
			}
			this.updatePartReferenceStatusUI?.();
			this.renderInitialPreview();
			if (warnings.length) this.showMessage(warnings.join(" "), "error");
			return results;
		});
		this.partReferenceCheckPromise = scan;
		return scan;
	}
});
