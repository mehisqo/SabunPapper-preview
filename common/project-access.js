"use strict";

/*
 * ビューアー・エディター共通のプロジェクト読み込み基盤。
 * UI・保存領域の選択には触れず、URL/フォルダハンドルの違いをここで吸収します。
 * パスはプロジェクト内の論理パスです。OSのリンク先を検査する機能ではありません。
 */
(function (root) {
	const canvasSize = root.CharacterCanvasSize || (typeof require === "function" ? require("./character-canvas-size.js") : null);
	class ProjectError extends Error {
		constructor(code, message, path = "", cause) {
			super(message, cause === undefined ? undefined : { cause });
			this.name = "ProjectError";
			this.code = code;
			this.path = path;
		}
	}

	// 原因の判別は例外名で行い、ブラウザー固有の英文には依存しません。
	function describeError(error) {
		const explanations = {
			NotFoundError: "対象のファイルまたはフォルダーが見つかりません。配置と名前を確認してください。",
			NotAllowedError: "この操作に必要なアクセスが許可されていません。対象とブラウザーの権限を確認してください。",
			SecurityError: "ブラウザーがこの操作を制限しています。起動方法とアクセス権限を確認してください。",
			QuotaExceededError: "保存領域の制限により保存できませんでした。画面を閉じず、必要な内容を別の保存先へ退避してください。",
			AbortError: "処理が中断されました。保存先や現在の設定を確認してから、必要ならもう一度実行してください。",
			TypeMismatchError: "ファイルとフォルダーの種類が指定と一致しません。対象を選び直してください。",
			InvalidStateError: "対象のファイルや保存領域を現在利用できません。対象の状態を確認してください。",
			NotReadableError: "対象を読み取れません。他のアプリで使用中でないか、アクセス権限を確認してください。",
			SyntaxError: "JSONの書式が正しくありません。カンマ・引用符・カッコを確認してください。"
		};
		if (Object.hasOwn(explanations, error?.name)) return explanations[error.name];
		const message = typeof error === "string" ? error : error?.message;
		// アプリ自身の具体的な検証・復旧案内はそのまま保持します。
		if (typeof message === "string" && /[ぁ-んァ-ン一-龠]/.test(message)) return message;
		return "原因を特定できません。画面の内容を残して、もう一度試してください。";
	}

	function formatProjectIssue(issue) {
		const message = describeError({ message: issue.message });
		const target = issue.path || (issue.line ? `${issue.line}行目` : "");
		return target && !message.includes(target) ? `${target}：${message}` : message;
	}

	// 入力はURLではなくファイル名。%や#はURL生成時に符号化し、二重解釈しません。
	function resolvePath(path, base = "") {
		if (typeof path !== "string" || typeof base !== "string") {
			throw new ProjectError("INVALID_PATH", "パスは文字列で指定してください。");
		}
		function segments(value) {
			if (/^[\/\\]/.test(value) || /[\\:\u0000-\u001f<>"|?*]/.test(value)) {
				throw new ProjectError("INVALID_PATH", `相対パスとして使用できません: ${value}`, value);
			}
			return value.split("/");
		}
		const result = [];
		for (const segment of [...segments(base), ...segments(path)]) {
			if (!segment || segment === ".") continue;
			if (segment === "..") {
				if (!result.length) throw new ProjectError("OUTSIDE_PROJECT", `プロジェクト外を参照できません: ${path}`, path);
				result.pop();
			} else {
				// Windowsが末尾の空白・点を除去して別名扱いするパスを受け付けません。
				if (/[ .]$/.test(segment) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment)) {
					throw new ProjectError("INVALID_PATH", `使用できないパス要素です: ${segment}`, path);
				}
				result.push(segment);
			}
		}
		return result.join("/");
	}

	function parseSettings(text, fallbackName = "character-viewer") {
		const values = Object.create(null);
		const issues = [];
		const seen = new Set();
		String(text).split(/\r?\n/).forEach((raw, index) => {
			const line = raw.trim();
			if (!line || line.startsWith(";") || line.startsWith("#")) return;
			const equal = line.indexOf("=");
			if (equal < 1) {
				issues.push({ code: "INVALID_SETTING", line: index + 1, message: "項目名 = 値 の形式で記入してください。" });
				return;
			}
			const key = line.slice(0, equal).trim();
			if (!["projectName", "projectCompatibilityKey"].includes(key)) {
				issues.push({ code: "UNKNOWN_SETTING", line: index + 1, message: `未対応の設定項目です: ${key}` });
				return;
			}
			if (seen.has(key)) {
				// 重複した項目は両方とも採用せず、既定値に戻して診断を返します。
				delete values[key];
				issues.push({ code: "DUPLICATE_SETTING", line: index + 1, message: `設定項目が重複しています: ${key}` });
				return;
			}
			seen.add(key);
			values[key] = line.slice(equal + 1).trim();
		});
		return { projectName: values.projectName || fallbackName || "character-viewer",
			projectCompatibilityKey: values.projectCompatibilityKey || "", issues };
	}

	function parseFolderList(text) {
		const folders = [];
		const issues = [];
		const seen = new Set();
		String(text).split(/\r?\n/).forEach((raw, index) => {
			const line = raw.trim();
			if (!line || line.startsWith(";") || line.startsWith("#")) return;
			try {
				const folder = resolvePath(line);
				if (!folder) throw new ProjectError("INVALID_PATH", "キャラクターフォルダにプロジェクトルートは指定できません。");
				if (seen.has(folder)) {
					issues.push({ code: "DUPLICATE_FOLDER", line: index + 1, path: line, message: "重複したフォルダを除外しました。" });
				} else { seen.add(folder); folders.push(folder); }
			} catch (error) {
				issues.push({ code: error.code, line: index + 1, path: line, message: error.message });
			}
		});
		return { folders, issues };
	}

	// 空ファイルは成功として扱います。本文の有無では存在を判定しません。
	function readURL(url) {
		return new Promise((resolve, reject) => {
			const request = new XMLHttpRequest();
			request.open("GET", url, true);
			request.responseType = "blob";
			request.timeout = 15000;
			const fail = code => reject(new ProjectError(code, `ファイルを読み込めません: ${url}`, String(url)));
			request.onload = () => {
				if ((request.status >= 200 && request.status < 300) || request.status === 0) resolve(request.response || new Blob());
				else fail(request.status === 404 ? "NOT_FOUND" : "READ_FAILED");
			};
			request.onerror = () => fail("READ_FAILED");
			request.ontimeout = () => fail("TIMEOUT");
			request.onabort = () => fail("ABORTED");
			request.send();
		});
	}

	function createURLSource(rootURL, read = readURL) {
		const url = new URL(rootURL);
		if (!["file:", "http:", "https:"].includes(url.protocol)) throw new ProjectError("INVALID_ROOT", "未対応のプロジェクトURLです。");
		url.search = "";
		url.hash = "";
		if (!url.pathname.endsWith("/")) throw new ProjectError("INVALID_ROOT", "ルートURLは / で終わる必要があります。");
		const name = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "") || "character-viewer";
		return {
			kind: "bundled", rootURL: url.href, name,
			async readFile(path) {
				const normalized = resolvePath(path);
				if (!normalized) throw new ProjectError("INVALID_PATH", "ファイルを指定してください。");
				return read(new URL(normalized.split("/").map(encodeURIComponent).join("/"), url).href);
			},
			async readText(path) { return (await this.readFile(path)).text(); }
		};
	}

	function createDirectorySource(handle) {
		if (!handle || handle.kind !== "directory") throw new ProjectError("INVALID_ROOT", "プロジェクトフォルダを指定してください。");
		return {
			kind: "directory", handle, name: handle.name,
			async isFileMissing(path) {
				const normalized = resolvePath(path);
				if (!normalized) throw new ProjectError("INVALID_PATH", "ファイルを指定してください。");
				const parts = normalized.split("/");
				const filename = parts.pop();
				let directory = handle;
				// 親フォルダの欠落は「ファイルだけ未作成」とは異なるため、ここでは握りつぶしません。
				for (const part of parts) {
					try { directory = await directory.getDirectoryHandle(part); }
					catch (error) { throw new ProjectError(error.name === "NotFoundError" ? "NOT_FOUND" : "READ_FAILED",
						`${normalized} の親フォルダを確認できません: ${describeError(error)}`, normalized, error); }
				}
				try { await directory.getFileHandle(filename); return false; }
				catch (error) {
					if (error.name === "NotFoundError") return true;
					throw new ProjectError("READ_FAILED", `${normalized} の有無を確認できません: ${describeError(error)}`, normalized, error);
				}
			},
			async readFile(path) {
				const normalized = resolvePath(path);
				if (!normalized) throw new ProjectError("INVALID_PATH", "ファイルを指定してください。");
				const parts = normalized.split("/");
				const filename = parts.pop();
				try {
					let directory = handle;
					for (const part of parts) directory = await directory.getDirectoryHandle(part);
					return await (await directory.getFileHandle(filename)).getFile();
				} catch (error) {
					throw new ProjectError(error.name === "NotFoundError" ? "NOT_FOUND" : "READ_FAILED",
						`${normalized} を読み込めません: ${describeError(error)}`, normalized, error);
				}
			},
			async readText(path) { return (await this.readFile(path)).text(); }
		};
	}

	async function detectMode(appURL, read = readURL) {
		const markerURL = new URL("bundled-mode.txt", appURL).href;
		try {
			await read(markerURL);
			return { mode: "bundled", issues: [] };
		} catch (error) {
			if (!["NOT_FOUND", "READ_FAILED"].includes(error.code)) throw error;
			// file://のXHRは欠落とアクセス拒否を区別できないので、推測を隠さず呼び出し側へ返します。
			return { mode: "directory", issues: error.code === "NOT_FOUND" ? [] : [{
				code: "MODE_MARKER_UNAVAILABLE", path: markerURL,
				message: "同梱モード指定を読み取れません。未配置またはアクセス不可のため、フォルダ選択モードとして扱います。"
			}] };
		}
	}

	// 画像はここでは読み込まない。構造と参照パスを検証し、全画像の先読みを避けます。
	function validateConfig(config, folder) {
		if (!config || typeof config !== "object" || Array.isArray(config) || !Array.isArray(config.layers)) {
			throw new ProjectError("INVALID_CONFIG", "layers配列を含む設定JSONが必要です。");
		}
		if (typeof config.characterName !== "string" || !config.characterName.trim()) {
			throw new ProjectError("INVALID_CONFIG", "キャラクター名（characterName）を空でない文字列で指定してください。");
		}
		if (config.imagePath !== undefined && typeof config.imagePath !== "string") throw new ProjectError("INVALID_CONFIG", "imagePathは文字列で指定してください。");
		if (Object.hasOwn(config, "canvas")) {
			try { canvasSize.validate(config.canvas); }
			catch (error) { throw new ProjectError("INVALID_CONFIG", error.message); }
		}
		const imageBase = resolvePath(config.imagePath || "", folder);
		const ids = new Set();
		for (const layer of config.layers) {
			if (!layer || typeof layer.id !== "string" || !layer.id.trim() || ids.has(layer.id) || !Array.isArray(layer.files)) {
				throw new ProjectError("INVALID_CONFIG", "レイヤーIDの欠落・重複、またはfiles配列の不正があります。");
			}
			ids.add(layer.id);
			for (const file of layer.files) {
				if (typeof file !== "string" || !file.trim()) throw new ProjectError("INVALID_CONFIG", "パーツ名は空でない文字列で指定してください。");
				resolvePath(file, imageBase);
			}
		}
		if (Object.hasOwn(config, "baseImage") || Object.hasOwn(config, "emptyImage")) {
			throw new ProjectError("INVALID_CONFIG", "旧形式の背景画像・透明画像（baseImage / emptyImage）が含まれています。背景はレイヤーへ移し、両項目をconfig.jsonから削除してください。");
		}
		return config;
	}

	async function loadProject(source, { allowMissingConfig = false } = {}) {
		let manifest;
		try { manifest = await source.readText("character-folders.txt"); }
		catch (error) { throw new ProjectError("MANIFEST_UNAVAILABLE", `character-folders.txt を読み込めません: ${describeError(error)}`, "", error); }
		let settingsText = "";
		const issues = [];
		try { settingsText = await source.readText("project-settings.txt"); }
		catch (error) { issues.push({ code: "SETTINGS_UNAVAILABLE", message: "プロジェクト設定を読み取れないため、名前はフォルダ名、互換性キーは未設定として扱います。" }); }
		const settings = parseSettings(settingsText, source.name);
		const listing = parseFolderList(manifest);
		issues.push(...settings.issues, ...listing.issues);
		const characters = [];
		// 有限の一覧を順に検証。1件の失敗で他のキャラクターを巻き込みません。
		for (const folder of listing.folders) {
			const configPath = resolvePath("config.json", folder);
			try {
				const config = JSON.parse(await source.readText(configPath));
				validateConfig(config, folder);
				characters.push({ folder, config });
			} catch (error) {
				if (allowMissingConfig && source.kind === "directory" && error.code === "NOT_FOUND" &&
					typeof source.isFileMissing === "function") {
					try {
						if (await source.isFileMissing(configPath)) {
							characters.push({ folder, config: null, configState: "missing" });
							continue;
						}
					} catch (inspectionError) { error = inspectionError; }
				}
				issues.push({ code: error.code || "INVALID_CONFIG", path: configPath, message: describeError(error) });
			}
		}
		return { source, settings, characters, issues, usable: characters.length > 0 };
	}

	// 開けない保存領域で起動を待ち続けない。遅れて成功した接続も必ず閉じます。
	function openDatabase(name, version, upgrade) {
		return new Promise((resolve, reject) => {
			let settled = false;
			const timer = setTimeout(() => fail(new Error("ブラウザ内ストレージの応答がありません。別画面を閉じて再試行してください。")), 15000);
			function fail(error) {
				if (settled) return;
				settled = true; clearTimeout(timer); reject(error);
			}
			let request;
			try {
				if (!root.indexedDB) throw new Error("この環境ではブラウザ内ストレージを利用できません。");
				request = root.indexedDB.open(name, version);
			}
			catch (error) { fail(error); return; }
			request.onupgradeneeded = () => {
				if (settled) { request.transaction.abort(); return; }
				try { upgrade(request.result); } catch (error) { request.transaction.abort(); fail(error); }
			};
			request.onerror = () => fail(request.error || new Error("ブラウザ内ストレージを開けません。"));
			request.onblocked = () => fail(new Error("ブラウザ内ストレージが別の画面で使用されています。別画面を閉じて再試行してください。"));
			request.onsuccess = () => {
				if (settled) { request.result.close(); return; }
				settled = true; clearTimeout(timer);
				request.result.onversionchange = () => request.result.close();
				resolve(request.result);
			};
		});
	}

	async function useStore(database, storeName, mode, createRequest) {
		try {
			return await new Promise((resolve, reject) => {
				let transaction, result, settled = false;
				const finish = (error) => {
					if (settled) return;
					settled = true; clearTimeout(timer);
					if (error) reject(error); else resolve(result);
				};
				const timer = setTimeout(() => {
					try { transaction?.abort(); } catch { /* 既に終了している場合 */ }
					finish(new Error("ブラウザ内ストレージの処理がタイムアウトしました。"));
				}, 15000);
				try {
					transaction = database.transaction(storeName, mode);
					transaction.oncomplete = () => finish();
					transaction.onabort = () => finish(transaction.error || new Error("ブラウザ内ストレージの更新が中断されました。"));
					const request = createRequest(transaction.objectStore(storeName));
					request.onsuccess = () => { result = request.result; };
					request.onerror = () => {
						try { transaction.abort(); } catch { /* 終了済み */ }
						finish(request.error || new Error("ブラウザ内ストレージを更新できません。"));
					};
				} catch (error) {
					try { transaction?.abort(); } catch { /* 終了済み */ }
					finish(error);
				}
			});
		} finally { database.close(); }
	}

	async function requestDirectoryReadPermission(handle, timeoutMs = 30000) {
		if (!handle || handle.kind !== "directory") throw new Error("プロジェクトフォルダの登録が見つかりません。");
		const options = { mode: "read" };
		let request;
		// 権限要求は履歴項目のクリックから直接開始し、利用者操作が有効な間に呼び出します。
		if (typeof handle.requestPermission === "function") request = handle.requestPermission(options);
		else if (typeof handle.queryPermission === "function") request = handle.queryPermission(options);
		else throw new Error("プロジェクトフォルダの権限を確認できません。");
		let timer;
		try {
			const timeout = new Promise((_, reject) => {
				timer = setTimeout(() => reject(new ProjectError("DIRECTORY_PERMISSION_TIMEOUT",
					"フォルダの権限確認に応答がありません。［プロジェクトフォルダを開く］から同じフォルダを選び直してください。")), timeoutMs);
			});
			if (await Promise.race([request, timeout]) !== "granted") {
				throw new Error("プロジェクトフォルダの読み取りが許可されませんでした。");
			}
		} finally {
			clearTimeout(timer);
		}
	}

	async function writeTextFile(handle, text) {
		const writable = await handle.createWritable();
		try { await writable.write(text); await writable.close(); }
		catch (error) {
			try { await writable.abort(); } catch { /* 既に中断・終了していても元のエラーを報告 */ }
			throw error;
		}
	}

	const api = { ProjectError, describeError, formatProjectIssue, resolvePath, parseSettings, parseFolderList, readURL, openDatabase, useStore, writeTextFile,
		createURLSource, createDirectorySource, requestDirectoryReadPermission, detectMode, validateConfig, loadProject };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterProjectAccess = Object.freeze(api);
})(globalThis);
