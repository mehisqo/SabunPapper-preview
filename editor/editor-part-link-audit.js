"use strict";

/* 手動操作で参照画像を、画面の診断キャッシュに頼らず再確認します。 */
Object.assign(window.ConfigEditor.prototype, {
	initializePartLinkAuditUI() {
		this.partLinkAuditButton = document.getElementById("check-all-part-links");
		this.partLinkAuditDialog = document.getElementById("part-link-audit-dialog");
		this.partLinkAuditButton.addEventListener("click", () => { void this.runManualPartLinkAudit(); });
		document.getElementById("part-link-audit-cancel").addEventListener("click", () => this.partLinkAuditDialog.close());
		this.partLinkAuditDialog.addEventListener("close", () => {
			const pending = this.partLinkAuditPending;
			this.partLinkAuditPending = null;
			pending?.resolve(false);
		});
		this.partLinkAuditRunId = 0;
		this.partLinkAuditBusy = false;
	},

	createPartLinkAuditSnapshot() {
		if (!this.projectSource || !this.currentFolder || !this.config) return null;
		return {
			source: this.projectSource,
			folder: this.currentFolder,
			config: this.config,
			signature: JSON.stringify(this.config)
		};
	},

	isPartLinkAuditSnapshotCurrent(snapshot) {
		return Boolean(snapshot && this.projectSource === snapshot.source && this.currentFolder === snapshot.folder &&
			this.config === snapshot.config && JSON.stringify(this.config) === snapshot.signature);
	},

	async scanAllPartLinks(snapshot = this.createPartLinkAuditSnapshot()) {
		if (!snapshot) return null;
		const runId = ++this.partLinkAuditRunId;
		const access = window.CharacterProjectAccess;
		const checker = window.CharacterPartReferenceCheck;
		const occurrences = [];
		occurrences.push(...this.getVisualLayers().flatMap(({ layer }, visualIndex) =>
			layer.files.map(reference => ({
				kind: "part",
				layer: `レイヤー ${this.formatLayerNumber(visualIndex)}「${layer.name || "（名称未設定）"}」`,
				reference
			}))));
		const base = (() => {
			try { return access.resolvePath(snapshot.config.imagePath || "", snapshot.folder); }
			catch { return null; }
		})();
		const keyFor = reference => {
			try { return base === null ? `invalid:${reference}` : access.resolvePath(reference, base); }
			catch { return `invalid:${reference}`; }
		};
		const unique = new Map();
		for (const occurrence of occurrences) {
			occurrence.key = keyFor(occurrence.reference);
			if (!unique.has(occurrence.key)) unique.set(occurrence.key, occurrence.reference);
		}
		const paths = [...unique];
		const results = new Map();
		// リンク確認で読んだ画像を再利用し、表示更新のために全件を読み直さない。
		const imageFiles = new Map();
		const checkingSource = { readFile: async path => {
			const file = await snapshot.source.readFile(path);
			imageFiles.set(path, file);
			return file;
		} };
		let next = 0;
		const stillCurrent = () => runId === this.partLinkAuditRunId && this.projectSource === snapshot.source &&
			this.currentFolder === snapshot.folder && this.config === snapshot.config;
		const worker = async () => {
			while (next < paths.length && stillCurrent()) {
				const [key, reference] = paths[next++];
				const result = await checker.checkPartReference({
					source: checkingSource, currentFolder: snapshot.folder,
					imagePath: snapshot.config.imagePath || "", reference
				});
				if (!stillCurrent()) return;
				results.set(key, result);
			}
		};
		await Promise.all(Array.from({ length: Math.min(3, paths.length) }, () => worker()));
		if (!stillCurrent() || !this.isPartLinkAuditSnapshotCurrent(snapshot)) return null;
		const items = occurrences.map(occurrence => ({ ...occurrence, result: results.get(occurrence.key) }));
		const counts = { local: 0, external: 0, missing: 0, unverified: 0 };
		for (const item of items) counts[item.result.status]++;
		return { snapshot, items, counts, uniquePathCount: paths.length, imageFiles };
	},

	refreshPartLinkAuditImages(report) {
		if (!this.isPartLinkAuditSnapshotCurrent(report.snapshot)) return false;
		const replacements = new Map();
		try {
			for (const { result } of report.items) {
				if (!result.path || replacements.has(result.path)) continue;
				const file = report.imageFiles.get(result.path);
				replacements.set(result.path, file && ["local", "external"].includes(result.status)
					? URL.createObjectURL(file) : "");
			}
		} catch (error) {
			replacements.forEach(url => { if (url) URL.revokeObjectURL(url); });
			throw error;
		}
		if (!this.isPartLinkAuditSnapshotCurrent(report.snapshot)) {
			replacements.forEach(url => { if (url) URL.revokeObjectURL(url); });
			return false;
		}
		const previousUrls = new Set();
		for (const [path, url] of replacements) {
			const previous = this.projectImageURLs.get(path);
			if (previous) previousUrls.add(previous);
			this.projectImageURLs.set(path, url);
		}
		// 状態ラベルが同じ画像差し替えもあるため、既存の一括描画入口を一度だけ呼びます。
		this.initialPreviewImageCache.clear();
		this.initialPreviewSignature = "";
		this.render({ scroll: "preserve" });
		previousUrls.forEach(url => URL.revokeObjectURL(url));
		return true;
	},

	applyPartLinkAuditResults(report) {
		if (!this.isPartLinkAuditSnapshotCurrent(report.snapshot)) return false;
		// 通常の非同期診断が後から古い結果で上書きしないようにします。
		this.partReferenceCheckToken++;
		const previous = this.partReferenceResults;
		const results = new Map();
		for (const item of report.items) {
			if (item.kind !== "part") continue;
			const result = { ...item.result };
			const old = previous.get(item.reference);
			if (old?.selectedContent && old.path === result.path && ["local", "external"].includes(result.status)) {
				result.selectedContent = old.selectedContent;
			}
			results.set(item.reference, result);
		}
		this.partReferenceResults = results;
		this.partReferenceChecking = false;
		this.partReferenceCheckSignature = JSON.stringify([
			report.snapshot.folder, report.snapshot.config.imagePath || "",
			[...new Set(report.snapshot.config.layers.flatMap(layer => layer.files))].sort()
		]);
		this.partReferenceCheckSource = report.snapshot.source;
		this.partReferenceCheckPromise = Promise.resolve(results);
		if (!this.refreshPartLinkAuditImages(report)) return false;
		// 一時ファイルとのデータ照合が途中なら、通常の診断経路へ処理を引き継ぎます。
		if (this.selectedPartFiles?.size) {
			this.partReferenceCheckSignature = null;
			void this.schedulePartReferenceChecks();
		}
		return true;
	},

	renderPartLinkAuditReport(report) {
		const { counts, items, uniquePathCount } = report;
		document.getElementById("part-link-audit-title").textContent = "全画像のリンク確認";
		const partCount = items.filter(item => item.kind === "part").length;
		document.getElementById("part-link-audit-summary").textContent =
			`レイヤーパーツ ${partCount}件（参照先 ${uniquePathCount}件）：確認済み ${counts.local}件、外部参照 ${counts.external}件、リンク切れ ${counts.missing}件、確認不能 ${counts.unverified}件。`;
		const details = document.getElementById("part-link-audit-details");
		details.replaceChildren();
		for (const [status, title] of [["missing", "リンク切れ"], ["unverified", "確認不能"], ["external", "確認済みの外部参照"]]) {
			const entries = items.filter(item => item.result.status === status);
			if (!entries.length) continue;
			const section = document.createElement("section");
			section.className = `is-${status}`;
			const heading = document.createElement("h3");
			heading.textContent = `${title}（${entries.length}件）`;
			const list = document.createElement("ul");
			for (const item of entries) {
				const row = document.createElement("li");
				row.textContent = `${item.layer}：${item.reference} — ${item.result.reason}`;
				list.appendChild(row);
			}
			section.append(heading, list);
			details.appendChild(section);
		}
		if (!details.childElementCount) {
			const note = document.createElement("p");
			note.textContent = "参照画像にリンク切れや確認不能な参照はありません。";
			details.appendChild(note);
		}
	},

	presentPartLinkAuditReport(report) {
		if (!this.isPartLinkAuditSnapshotCurrent(report.snapshot)) return Promise.resolve(false);
		this.renderPartLinkAuditReport(report);
		return new Promise(resolve => {
			this.partLinkAuditPending = { resolve };
			this.partLinkAuditDialog.showModal();
		});
	},

	async runManualPartLinkAudit() {
		if (this.partLinkAuditBusy || this.projectFileBusy) return;
		const snapshot = this.createPartLinkAuditSnapshot();
		if (!snapshot) return;
		this.partLinkAuditBusy = true;
		this.partLinkAuditButton.disabled = true;
		this.showMessage("全画像のリンクを確認しています…");
		try {
			const report = await this.scanAllPartLinks(snapshot);
			if (!report) {
				this.showMessage("編集中のプロジェクトが変わったため、リンク確認を中止しました。", "error");
				return;
			}
			if (!this.applyPartLinkAuditResults(report)) {
				this.showMessage("編集中のプロジェクトが変わったため、リンク確認を中止しました。", "error");
				return;
			}
			this.showMessage(`リンク確認が完了しました。リンク切れ ${report.counts.missing}件、確認不能 ${report.counts.unverified}件。`,
				report.counts.missing || report.counts.unverified ? "error" : "success");
			await this.presentPartLinkAuditReport(report);
		} catch (error) {
			this.showMessage(`リンクを確認できませんでした：${window.CharacterProjectAccess.describeError(error)}`, "error");
		} finally {
			this.partLinkAuditBusy = false;
			this.partLinkAuditButton.disabled = false;
		}
	}
});
