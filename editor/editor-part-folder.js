"use strict";

/* フォルダの収集だけを担当します。参照・コピーは共通の追加画面で確定します。 */
Object.assign(window.ConfigEditor.prototype, {
	initializePartFolderUI() { this.partFolderScanToken = 0; },
	getDroppedPartFolderEntries(dataTransfer) {
		if (!dataTransfer?.items) return [];
		return [...dataTransfer.items].filter(item => item.kind === "file")
			.map(item => item.webkitGetAsEntry?.()).filter(entry => entry?.isDirectory);
	},
	async openDroppedPartFolder(layer, directoryEntry) {
		if (!directoryEntry?.isDirectory || !this.isPartFolderLayerCurrent(layer)) return;
		await this.startPartImageImport(layer, [], { folderEntry: directoryEntry });
	},
	isPartFolderLayerCurrent(layer) {
		return Boolean(this.projectSource && this.currentFolder && this.config?.layers?.includes(layer));
	},
	async collectDroppedPartFolderFiles(root, token) {
		const files = [];
		let visited = 0;
		const visit = async (directory, prefix) => {
			const reader = directory.createReader();
			while (true) {
				if (token !== this.partFolderScanToken) return;
				const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
				if (token !== this.partFolderScanToken) return;
				if (!batch.length) break;
				for (const entry of batch) {
					if (++visited > 5000) throw new Error("フォルダ内の項目が5000件を超えています。小さなフォルダに分けてください。");
					const relativePath = prefix + entry.name;
					if (entry.isDirectory) await visit(entry, relativePath + "/");
					else if (entry.isFile && this.isSupportedImageName(entry.name)) {
						if (files.length >= 1000) throw new Error("画像が1000件を超えています。小さなフォルダに分けてください。");
						const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
						if (token !== this.partFolderScanToken) return;
						files.push({ file, relativePath });
					}
					if (visited % 100 === 0 && token === this.partFolderScanToken) {
						this.partImageImportStatus.textContent = visited + "項目を確認しました…";
						await new Promise(resolve => setTimeout(resolve, 0));
					}
					if (token !== this.partFolderScanToken) return;
				}
			}
		};
		await visit(root, "");
		return files;
	}
});
