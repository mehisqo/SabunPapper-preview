"use strict";

/*
 * ビューアー・エディター共通のプロジェクトフォルダ登録基盤。
 * フォルダを識別する内部IDと「最近開いたプロジェクト」の表示情報を分離して管理します。
 */
(function (root) {
	const DATABASE_NAME = "character-project-directory-store";
	const STORE_NAME = "directories";
	const LOCK_NAME = "character-project-directory-store";
	const DIRECTORY_SCOPE_PREFIX = "directory:";
	const DEFAULT_RECENT_LIMIT = 10;

	class ProjectDirectoryStore {
		constructor(options = {}) {
			this.access = options.access || root.CharacterProjectAccess;
			this.locks = options.locks || root.navigator?.locks;
			this.uuid = options.uuid || (() => root.crypto.randomUUID());
			this.now = options.now || (() => Date.now());
			this.recentLimit = options.recentLimit || DEFAULT_RECENT_LIMIT;
			if (!this.access) throw new Error("プロジェクト読み込み基盤が見つかりません。");
		}

		scopeFromId(id) {
			return `${DIRECTORY_SCOPE_PREFIX}${id}`;
		}

		idFromScope(scope) {
			return typeof scope === "string" && scope.startsWith(DIRECTORY_SCOPE_PREFIX)
				? scope.slice(DIRECTORY_SCOPE_PREFIX.length)
				: "";
		}

		openDatabase() {
			return this.access.openDatabase(DATABASE_NAME, 1, database => {
				if (!database.objectStoreNames.contains(STORE_NAME)) {
					database.createObjectStore(STORE_NAME, { keyPath: "id" });
				}
			});
		}

		async readAllRecords() {
			const database = await this.openDatabase();
			return this.access.useStore(database, STORE_NAME, "readonly", store => store.getAll());
		}

		async readRecord(id) {
			if (!id) return null;
			const database = await this.openDatabase();
			return (await this.access.useStore(database, STORE_NAME, "readonly", store => store.get(id))) || null;
		}

		async writeRecords(records) {
			if (!records.length) return;
			const database = await this.openDatabase();
			try {
				await new Promise((resolve, reject) => {
					let transaction;
					let settled = false;
					const finish = error => {
						if (settled) return;
						settled = true;
						clearTimeout(timer);
						if (error) reject(error); else resolve();
					};
					const timer = setTimeout(() => {
						try { transaction?.abort(); } catch { /* 既に終了している場合 */ }
						finish(new Error("プロジェクト履歴の更新がタイムアウトしました。"));
					}, 15000);
					try {
						transaction = database.transaction(STORE_NAME, "readwrite");
						const store = transaction.objectStore(STORE_NAME);
						for (const record of records) store.put(record);
						transaction.oncomplete = () => finish();
						transaction.onabort = () => finish(transaction.error || new Error("プロジェクト履歴の更新が中断されました。"));
						transaction.onerror = () => finish(transaction.error || new Error("プロジェクト履歴を更新できません。"));
					} catch (error) {
						try { transaction?.abort(); } catch { /* 既に終了している場合 */ }
						finish(error);
					}
				});
			} finally {
				database.close();
			}
		}

		async withDirectoryStoreLock(operation) {
			if (!this.locks) throw new Error("安全なフォルダ登録に必要なブラウザ機能が利用できません。");
			return this.locks.request(LOCK_NAME, operation);
		}

		async getOrCreateScope(handle) {
			if (!handle || handle.kind !== "directory" || typeof handle.isSameEntry !== "function") {
				throw new Error("プロジェクトフォルダの情報が不正です。");
			}
			return this.withDirectoryStoreLock(async () => {
				const records = await this.readAllRecords();
				for (const record of records) {
					try {
						if (record.handle && await handle.isSameEntry(record.handle)) return this.scopeFromId(record.id);
					} catch {
						// 利用できなくなった古いハンドルは残し、ほかの登録との比較を続けます。
					}
				}
				const id = this.uuid();
				await this.writeRecords([{ id, handle }]);
				return this.scopeFromId(id);
			});
		}

		getRecord(scope) {
			return this.readRecord(this.idFromScope(scope));
		}

		hasRecentMetadata(record) {
			return Number.isFinite(record?.lastOpenedAt) && record.lastOpenedAt >= 0;
		}

		sortRecentRecords(records) {
			return records
				.filter(record => this.hasRecentMetadata(record))
				.sort((left, right) => right.lastOpenedAt - left.lastOpenedAt || String(left.id).localeCompare(String(right.id)));
		}

		stripRecentMetadata(record) {
			const { projectName, folderName, lastOpenedAt, ...identity } = record;
			return identity;
		}

		async listRecent(limit = this.recentLimit) {
			const safeLimit = Number.isInteger(limit) && limit >= 0 ? limit : this.recentLimit;
			return this.sortRecentRecords(await this.readAllRecords()).slice(0, safeLimit);
		}

		async recordSuccessfulOpen(scope, details = {}) {
			const id = this.idFromScope(scope);
			if (!id) throw new Error("プロジェクトの内部IDが不正です。");
			return this.withDirectoryStoreLock(async () => {
				const records = await this.readAllRecords();
				const index = records.findIndex(record => record.id === id);
				if (index < 0) throw new Error("プロジェクトフォルダの登録が見つかりません。");
				const record = records[index];
				const latest = this.sortRecentRecords(records)[0]?.lastOpenedAt ?? -1;
				records[index] = {
					...record,
					projectName: String(details.projectName || "").trim() || record.handle?.name || "名称未設定",
					folderName: String(details.folderName || record.handle?.name || "").trim() || "フォルダ名不明",
					// 同じミリ秒内の更新でも、最後に開いた項目が必ず先頭になります。
					lastOpenedAt: Math.max(this.now(), latest + 1)
				};
				const recent = this.sortRecentRecords(records);
				const keep = new Set(recent.slice(0, this.recentLimit).map(item => item.id));
				const updates = records.map(item => this.hasRecentMetadata(item) && !keep.has(item.id)
					? this.stripRecentMetadata(item)
					: item);
				await this.writeRecords(updates);
				return updates.find(item => item.id === id);
			});
		}

		async removeFromRecent(scope) {
			const id = this.idFromScope(scope);
			if (!id) return false;
			return this.withDirectoryStoreLock(async () => {
				const record = await this.readRecord(id);
				if (!record || !this.hasRecentMetadata(record)) return false;
				await this.writeRecords([this.stripRecentMetadata(record)]);
				return true;
			});
		}

		async clearRecent() {
			return this.withDirectoryStoreLock(async () => {
				const records = await this.readAllRecords();
				const recent = records.filter(record => this.hasRecentMetadata(record));
				await this.writeRecords(recent.map(record => this.stripRecentMetadata(record)));
				return recent.length;
			});
		}
	}

	const api = { ProjectDirectoryStore, DEFAULT_RECENT_LIMIT };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.CharacterProjectDirectoryStore = Object.freeze(api);
})(globalThis);
