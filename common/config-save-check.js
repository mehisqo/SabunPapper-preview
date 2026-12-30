"use strict";

/*
 * config.json の保存先と外部変更を、UI・ファイル書き込みから独立して判定する。
 * 呼び出し元はプロジェクト識別子と正規化済みの相対フォルダを渡す。
 */
(function (root) {
	function result(state, reason) { return { state, reason }; }

	function compareSaveDestination({ sourceProjectScope, sourceFolder, targetProjectScope, targetFolder } = {}) {
		if (![sourceProjectScope, sourceFolder, targetProjectScope, targetFolder]
			.every(value => typeof value === "string" && value.length > 0)) {
			return result("unknown", "保存元または保存先のプロジェクト・フォルダを特定できません。");
		}
		if (sourceProjectScope !== targetProjectScope || sourceFolder !== targetFolder) {
			return result("different", "編集中のキャラクターと保存先のプロジェクトまたはフォルダが異なります。");
		}
		return result("same", "現在編集中のキャラクターフォルダです。");
	}

	function isFileState(value) {
		return value && typeof value === "object" && (
			value.kind === "missing" || (value.kind === "present" && typeof value.text === "string")
		);
	}

	function compareExternalFile(baseline, current) {
		if (!isFileState(baseline) || !isFileState(current)) {
			return result("unknown", "保存先ファイルの基準状態または現在の状態を確認できません。");
		}
		if (baseline.kind !== current.kind) {
			return result("changed", baseline.kind === "missing"
				? "未作成だった保存先にファイルが作成されています。"
				: "読み込んだ保存先ファイルが見つかりません。");
		}
		if (baseline.kind === "present" && baseline.text !== current.text) {
			return result("changed", "保存先ファイルの内容が前回の読み込み・保存後に変わりました。");
		}
		return result("unchanged", "保存先ファイルに外部変更はありません。");
	}

	const api = Object.freeze({ compareSaveDestination, compareExternalFile });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterConfigSaveCheck = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
