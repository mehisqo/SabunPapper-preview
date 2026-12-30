"use strict";

/* 階層画像のコピー予定を計算・検証します。計画の作成では実ファイルを書きません。 */
(function (root) {
	function dependencies() {
		if (root.EditorPartImageCopy) return root.EditorPartImageCopy;
		if (typeof module !== "undefined" && module.exports) return require("./editor-part-image-copy.js");
		throw new Error("画像コピーの準備ができていません。");
	}

	function validateRelativeImagePath(path) {
		if (typeof path !== "string" || !path || path.includes("\\")) {
			throw new Error("画像の内部相対パスが正しくありません。");
		}
		const parts = path.split("/");
		for (const part of parts) dependencies().validateFileName(part);
		if (!/\.(png|webp)$/i.test(parts.at(-1))) throw new Error("画像はPNGまたはWebPを指定してください。");
		return path;
	}

	function getCopyReference({ relativePath, layout = "internal", folderName = "", stem = null }) {
		validateRelativeImagePath(relativePath);
		const parts = relativePath.split("/");
		if (stem !== null) {
			if (typeof stem !== "string" || /\.(png|webp)$/i.test(stem)) {
				throw new Error("保存名は拡張子を除いて入力してください。");
			}
			const extension = parts.at(-1).match(/\.(png|webp)$/i)[0];
			dependencies().validateFileName(stem);
			parts[parts.length - 1] = dependencies().validateFileName(stem + extension);
		}
		if (layout === "wrapped") parts.unshift(dependencies().validateFileName(folderName));
		else if (layout !== "internal") throw new Error("コピーの格納方式が正しくありません。");
		return parts.join("/");
	}

	// 相対参照はコピー予定ではありません。呼び出し側はコピー行のみ渡します。
	function validateCopyReferences(references) {
		const seen = new Set();
		for (const reference of references) {
			validateRelativeImagePath(reference);
			const key = reference.toLowerCase();
			if (seen.has(key)) throw new Error(`コピー先「${reference}」が重複しています。`);
			seen.add(key);
		}
		for (const reference of references) {
			const parts = reference.toLowerCase().split("/");
			parts.pop();
			while (parts.length) {
				if (seen.has(parts.join("/"))) throw new Error(`コピー先「${reference}」の親階層が画像ファイルと重複しています。`);
				parts.pop();
			}
		}
	}

	// 存在確認だけの場合はcreate:false。作成する場合も1要素ずつ検証します。
	async function resolveCopyDirectory({ directory, reference, create = false, isCurrent = () => true }) {
		validateRelativeImagePath(reference);
		if (!directory?.getDirectoryHandle) throw new Error("コピー先フォルダを確認できません。");
		const parts = reference.split("/");
		const name = parts.pop();
		const createdPaths = [];
		let prefix = "";
		const checkCurrent = async () => {
			if (!await isCurrent()) throw new Error("コピー先が変更されました。");
		};
		try {
			for (const part of parts) {
				await checkCurrent();
				prefix = prefix ? `${prefix}/${part}` : part;
				try { directory = await directory.getDirectoryHandle(part); }
				catch (error) {
					if (!create || error.name !== "NotFoundError") throw error;
					await checkCurrent();
					directory = await directory.getDirectoryHandle(part, { create: true });
					// 外部操作との競合があるため、自分だけが作成したとは保証しません。
					createdPaths.push(prefix);
				}
			}
			await checkCurrent();
			return { directory, name, createdPaths };
		} catch (error) {
			error.createdPaths = createdPaths;
			error.directoryPath = prefix;
			throw error;
		}
	}

	const api = Object.freeze({ validateRelativeImagePath, getCopyReference, validateCopyReferences, resolveCopyDirectory });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.EditorPartImagePlan = api;
})(globalThis);
