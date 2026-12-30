"use strict";

/*
 * sabunPepper Editor
 * このファイルは、二重起動検知に使う生存記録を担当します。
 * 下書き保存とは別の補助情報として、安全に扱います。
 */

Object.assign(window.ConfigEditor.prototype, {

	getEditorSessionStorageKey(folder) {
		return `${this.editorSessionKeyPrefix}${folder}:${this.editorInstanceId}`;
	}

	// 同じプロジェクト・同じキャラクターフォルダを開いている画面だけを数えますわ。古い記録は異常終了などで残ります。期限切れならここで自然に掃除しますわ
,    getOtherActiveEditorSessions(folder) {
		if (!folder) return [];
		const now = Date.now();
		const folderPrefix = `${this.editorSessionKeyPrefix}${folder}:`;
		const activeSessions = [];
		const staleKeys = [];
		try {
			for (let index = 0; index < window.localStorage.length; index += 1) {
				const key = window.localStorage.key(index);
				if (!key?.startsWith(folderPrefix)) continue;
				try {
					const session = JSON.parse(window.localStorage.getItem(key));
					if (!session?.id || typeof session.updatedAt !== "number" || now - session.updatedAt > this.editorSessionExpiration) {
						staleKeys.push(key);
					} else if (session.id !== this.editorInstanceId) {
						activeSessions.push(session);
					}
				} catch {
					staleKeys.push(key);
				}
			}
			staleKeys.forEach((key) => window.localStorage.removeItem(key));
		} catch (error) {
			// localStorageが無効な環境では検知できないだけで、編集自体は継続しますわ
			console.info("二重起動の確認は利用できません。", error);
		}
		return activeSessions;
	}

,    updateConcurrentEditorWarning() {
		if (!this.concurrentEditorWarningElement) return;
		const sessions = this.getOtherActiveEditorSessions(this.currentFolder);
		const visible = sessions.length > 0;
		this.concurrentEditorWarningElement.hidden = !visible;
		if (!visible) {
			this.concurrentEditorWarningElement.textContent = "";
			return;
		}
		const count = sessions.length;
		this.concurrentEditorWarningElement.textContent = `⚠ ${this.currentFolder} は別ウィンドウでも編集中です（${count}件）。下書き・書き出しの競合に注意してください。`;
		this.concurrentEditorWarningElement.title = "別ウィンドウの編集はブロックしません。書き出し前に内容をご確認ください。";
	}

,    refreshEditorSession() {
		const folder = this.activeEditorSessionFolder;
		if (!folder) return;
		try {
			window.localStorage.setItem(this.getEditorSessionStorageKey(folder), JSON.stringify({
				id: this.editorInstanceId,
				updatedAt: Date.now()
			}));
		} catch (error) {
			console.info("二重起動の生存記録を更新できませんでした。", error);
		}
		this.updateConcurrentEditorWarning();
	}

,    activateEditorSession(folder) {
		if (!folder) return;
		if (this.activeEditorSessionFolder && this.activeEditorSessionFolder !== folder) {
			this.releaseEditorSession();
		}
		this.activeEditorSessionFolder = folder;
		this.refreshEditorSession();
		if (this.editorSessionHeartbeatTimer !== null) return;
		this.editorSessionHeartbeatTimer = window.setInterval(() => this.refreshEditorSession(), this.editorSessionHeartbeatInterval);
	}

,    releaseEditorSession() {
		const folder = this.activeEditorSessionFolder;
		if (this.editorSessionHeartbeatTimer !== null) {
			window.clearInterval(this.editorSessionHeartbeatTimer);
			this.editorSessionHeartbeatTimer = null;
		}
		this.activeEditorSessionFolder = "";
		if (!folder) return;
		try {
			window.localStorage.removeItem(this.getEditorSessionStorageKey(folder));
		} catch (error) {
			console.info("二重起動の生存記録を削除できませんでした。", error);
		}
	}



});
