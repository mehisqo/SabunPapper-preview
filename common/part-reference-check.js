"use strict";

/*
 * エディター・ビューアー共通のパーツ参照先診断。
 * 表示状態や編集状態は保持せず、保存予定の参照文字列だけを検査します。
 * 読込成功はファイルへのアクセス成功を意味し、画像デコード成功は保証しません。
 */
(function (root) {
	const projectAccess = typeof module !== "undefined" && module.exports
		? require("./project-access.js") : root.CharacterProjectAccess;

	const STATUS = Object.freeze({
		LOCAL: "local",
		EXTERNAL: "external",
		MISSING: "missing",
		UNVERIFIED: "unverified"
	});

	function result(status, path, code, reason) {
		return { status, path, code, reason };
	}

	// currentFolder 自身とその子階層だけが「現キャラ内」。接頭辞が同じ別フォルダは含めません。
	function isWithinFolder(path, folder) {
		return path === folder || path.startsWith(`${folder}/`);
	}

	async function checkPartReference({ source, currentFolder, imagePath = "", reference } = {}) {
		let path = "";
		let folder;
		try {
			if (typeof currentFolder !== "string" || !currentFolder.trim()) {
				throw new projectAccess.ProjectError("INVALID_PATH", "キャラクターフォルダを指定してください。");
			}
			folder = projectAccess.resolvePath(currentFolder);
			if (!folder || typeof reference !== "string" || !reference.trim()) {
				throw new projectAccess.ProjectError("INVALID_PATH", "パーツの参照先を指定してください。");
			}
			const base = projectAccess.resolvePath(imagePath, folder);
			path = projectAccess.resolvePath(reference, base);
			if (!path) throw new projectAccess.ProjectError("INVALID_PATH", "パーツの参照先を指定してください。");
		} catch (error) {
			return result(STATUS.MISSING, path, error.code || "INVALID_PATH", error.message);
		}

		if (!source || typeof source.readFile !== "function") {
			return result(STATUS.UNVERIFIED, path, "SOURCE_UNAVAILABLE", "プロジェクトの読込元がないため参照先を確認できません。");
		}
		try {
			await source.readFile(path);
			return isWithinFolder(path, folder)
				? result(STATUS.LOCAL, path, "OK", "現在のキャラクターフォルダ内で参照できます。")
				: result(STATUS.EXTERNAL, path, "OK", "別のフォルダから参照できます。");
		} catch (error) {
			if (error && error.code === "NOT_FOUND") {
				return result(STATUS.MISSING, path, "NOT_FOUND", "参照先のファイルが見つかりません。");
			}
			// file:// の READ_FAILED は欠落と拒否を区別できないため、リンク切れと断定しません。
			return result(STATUS.UNVERIFIED, path, error && error.code || "READ_FAILED",
				"参照先を確認できません。読込権限や接続状態を確認してください。");
		}
	}

	const api = Object.freeze({ STATUS, isWithinFolder, checkPartReference });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterPartReferenceCheck = api;
})(globalThis);
