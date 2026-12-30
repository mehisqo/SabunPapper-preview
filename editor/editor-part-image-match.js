"use strict";

/* 画像取込UIで使用する、外部画像と保存済みプロジェクト画像のデータ照合。 */
(function (root) {
	class PartImageMatchError extends Error {
		constructor(code, message) {
			super(message);
			this.name = "PartImageMatchError";
			this.code = code;
		}
	}

	function getDependencies() {
		if (root.CharacterProjectAccess && root.EditorPartImageCopy) {
			return { access: root.CharacterProjectAccess, sameFileData: root.EditorPartImageCopy.sameFileData };
		}
		if (typeof module !== "undefined" && module.exports) {
			return { access: require("../common/project-access.js"),
				sameFileData: require("./editor-part-image-copy.js").sameFileData };
		}
		throw new PartImageMatchError("UNAVAILABLE", "画像照合の準備ができていません。");
	}

	async function inspectPartImage({ source, currentFolder, currentConfig, characters, file,
		localReference = file?.name, folderRelativePath = null, characterCache = null, isCurrent = () => true }) {
		if (!source?.readFile || !source?.readText || !currentFolder || !currentConfig ||
			!Array.isArray(characters) || !file?.slice || !Number.isSafeInteger(file.size) ||
			!/\.(png|webp)$/i.test(file.name || "")) {
			throw new PartImageMatchError("INVALID_INPUT", "照合する画像またはプロジェクトが正しくありません。");
		}
		const { access, sameFileData } = getDependencies();
		if (folderRelativePath !== null) {
			const plan = root.EditorPartImagePlan || (typeof module !== "undefined" && module.exports
				? require("./editor-part-image-plan.js") : null);
			if (!plan) throw new PartImageMatchError("UNAVAILABLE", "階層画像の照合の準備ができていません。");
			plan.validateRelativeImagePath(folderRelativePath);
			plan.validateRelativeImagePath(localReference);
		}
		const checkCurrent = async () => {
			if (!await isCurrent()) throw new PartImageMatchError("TARGET_CHANGED", "照合中に追加先が変更されました。");
		};
		const inspectPath = async path => {
			try {
				const projectFile = await source.readFile(path);
				await checkCurrent();
				return { path, status: await sameFileData(file, projectFile) ? "same" : "different" };
			} catch (error) {
				if (error.code === "TARGET_CHANGED") throw error;
				return { path, status: error.code === "NOT_FOUND" ? "missing" : "unverified",
					reason: error.message || String(error) };
			}
		};
		await checkCurrent();
		const currentBase = access.resolvePath(currentConfig.imagePath || "", currentFolder);
		const local = await inspectPath(access.resolvePath(localReference, currentBase));
		await checkCurrent();
		const matches = [];
		const issues = [];
		const differences = [];
		// 単体画像の既存経路は維持。フォルダ画像は行ごとの全候補を集めます。
		if (local.status === "same" && folderRelativePath === null) return { local, matches, issues, differences };
		const seenPaths = new Set([local.path]);
		for (const entry of characters) {
			if (!entry?.config || (entry.folder === currentFolder && folderRelativePath === null)) continue;
			await checkCurrent();
			let saved;
			try {
				if (entry.folder === currentFolder) saved = currentConfig;
				else {
					const readConfig = async () => {
						const config = JSON.parse(await source.readText(access.resolvePath("config.json", entry.folder)));
						access.validateConfig(config, entry.folder);
						return config;
					};
					// キャッシュは1回の追加操作内だけ。追加を開き直すと保存済み設定を再読込します。
					if (characterCache) {
						if (!characterCache.has(entry.folder)) characterCache.set(entry.folder, readConfig());
						saved = await characterCache.get(entry.folder);
					} else saved = await readConfig();
				}
			} catch (error) {
				await checkCurrent();
				issues.push({ folder: entry.folder, reason: error.message || String(error) });
				continue;
			}
			await checkCurrent();
			const imageBase = access.resolvePath(saved.imagePath || "", entry.folder);
			const registeredPaths = new Set();
			const candidates = [];
			for (const layer of saved.layers) {
				for (const reference of layer.files) {
					if (reference.split("/").pop().toLowerCase() !== file.name.toLowerCase()) continue;
					const path = access.resolvePath(reference, imageBase);
					registeredPaths.add(path);
					candidates.push({ path, reference, registered: true });
				}
			}
			if (folderRelativePath !== null) {
				const path = access.resolvePath(folderRelativePath, imageBase);
				candidates.push({ path, reference: folderRelativePath, registered: registeredPaths.has(path) });
			}
			for (const candidate of candidates) {
				if (seenPaths.has(candidate.path)) continue;
				seenPaths.add(candidate.path);
				const result = await inspectPath(candidate.path);
				await checkCurrent();
				const details = { ...candidate, folder: entry.folder, characterName: saved.characterName || entry.folder };
				if (result.status === "same") matches.push(details);
				else if (result.status === "different") differences.push(details);
				else if (result.status === "unverified") issues.push({ folder: entry.folder, path: candidate.path, reason: result.reason });
			}
		}
		return { local, matches, issues, differences };
	}

	const api = Object.freeze({ PartImageMatchError, inspectPartImage });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.EditorPartImageMatch = api;
})(globalThis);
