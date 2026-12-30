"use strict";

/*
 * 画像取込UIから利用する外部画像のコピー処理。
 * getFileHandle({ create: true }) は排他的な新規作成ではありません。
 * 競合時に既存の空ファイルを自分の作成物と区別できないので、失敗後の
 * ファイルをここで自動削除せず、残存状態を呼び出し元へ必ず伝えます。
 */
(function (root) {
	class PartImageCopyError extends Error {
		constructor(code, message, details = {}) {
			super(message);
			this.name = "PartImageCopyError";
			this.code = code;
			Object.assign(this, details);
		}
	}

	function validateFileName(name) {
		if (typeof name !== "string" || !name || name === "." || name === ".." ||
			/[\/:\u0000-\u001f<>"|?*]/.test(name) || /[ .]$/.test(name) ||
			/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
			throw new PartImageCopyError("INVALID_NAME", "コピー先のファイル名が正しくありません。");
		}
		return name;
	}

	async function sameFileData(first, second, chunkSize = 1024 * 1024) {
		if (first.size !== second.size) return false;
		for (let offset = 0; offset < first.size; offset += chunkSize) {
			const length = Math.min(chunkSize, first.size - offset);
			const left = new Uint8Array(await first.slice(offset, offset + length).arrayBuffer());
			const right = new Uint8Array(await second.slice(offset, offset + length).arrayBuffer());
			for (let index = 0; index < length; index++) {
				if (left[index] !== right[index]) return false;
			}
		}
		return true;
	}

	function notFound(error) { return error?.name === "NotFoundError"; }

	async function inspectDestination(directory, name) {
		try {
			const file = await (await directory.getFileHandle(name)).getFile();
			return { state: file.size === 0 ? "empty" : "present", size: file.size };
		} catch (error) {
			return notFound(error) ? { state: "missing" } : { state: "unknown", error: error?.message || String(error) };
		}
	}

	async function copyNewImageFile({ directory, sourceFile, name, isCurrent = () => true }) {
		validateFileName(name);
		if (!directory?.getFileHandle || !sourceFile?.slice || !Number.isSafeInteger(sourceFile.size)) {
			throw new PartImageCopyError("INVALID_INPUT", "コピー元またはコピー先を確認できません。");
		}
		let handle = null;
		let writer = null;
		let entryRequested = false;
		let phase = "preflight";
		const checkCurrent = async () => {
			if (!await isCurrent()) throw new PartImageCopyError("TARGET_CHANGED", "コピー先が変更されました。");
		};
		try {
			await checkCurrent();
			try {
				await directory.getFileHandle(name);
				throw new PartImageCopyError("DESTINATION_EXISTS", "コピー先に同名ファイルがあります。");
			} catch (error) { if (!notFound(error)) throw error; }
			await checkCurrent();
			phase = "create";
			handle = await directory.getFileHandle(name, { create: true });
			entryRequested = true;
			// 事前確認後に別プロセスが非空のファイルを作った場合は書き込まない。
			if ((await handle.getFile()).size !== 0) {
				throw new PartImageCopyError("DESTINATION_APPEARED", "確認後に同名ファイルが現れました。");
			}
			await checkCurrent();
			phase = "write";
			writer = await handle.createWritable({ mode: "exclusive" });
			await writer.write(sourceFile);
			await checkCurrent();
			phase = "close";
			await writer.close();
			writer = null;
			phase = "verify";
			const savedFile = await handle.getFile();
			if (!await sameFileData(sourceFile, savedFile)) {
				throw new PartImageCopyError("VERIFY_FAILED", "コピー後のファイルデータが一致しません。");
			}
			return { name, file: savedFile };
		} catch (error) {
			let abortError = null;
			if (writer) {
				try { await writer.abort(); }
				catch (abortFailure) { abortError = abortFailure?.message || String(abortFailure); }
			}
			const destination = entryRequested ? await inspectDestination(directory, name) : { state: "not_created" };
			throw new PartImageCopyError(error.code || "COPY_FAILED", error.message || String(error), {
				phase, destination, abortError, cause: error
			});
		}
	}

	const api = Object.freeze({ PartImageCopyError, validateFileName, sameFileData, inspectDestination, copyNewImageFile });
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.EditorPartImageCopy = api;
})(globalThis);
