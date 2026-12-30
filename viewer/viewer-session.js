"use strict";

/*
 * sabunPepper Viewer
 * このファイルは、二重起動検知に使う生存記録を担当します。
 * プリセット本体とは別の一時情報として localStorage に保持します。
 */

Object.assign(window.CharacterViewer.prototype, {
	getViewerSessionStorageKey(folder) {
		return `${this.viewerSessionKeyPrefix}${folder}:${this.viewerInstanceId}`;
	},

	// 出力プリセットはプロジェクト内のキャラクター間で共有するため、
	// 開いているキャラクターに関わらず、同じプロジェクトの別画面を数えますわ
	// 異常終了で残った記録は期限切れとして自然に掃除しますの
	getOtherActiveViewerProjectSessions() {
		const now = Date.now();
		const activeSessions = [];
		const staleKeys = [];
		try {
			for (let index = 0; index < window.localStorage.length; index += 1) {
				const key = window.localStorage.key(index);
				if (!key?.startsWith(this.viewerSessionKeyPrefix)) continue;
				try {
					const session = JSON.parse(window.localStorage.getItem(key));
					if (!session?.id || typeof session.updatedAt !== "number" || now - session.updatedAt > this.viewerSessionExpiration) {
						staleKeys.push(key);
					} else if (session.id !== this.viewerInstanceId) {
						activeSessions.push(session);
					}
				} catch {
					staleKeys.push(key);
				}
			}
			staleKeys.forEach((key) => window.localStorage.removeItem(key));
		} catch (error) {
			// localStorageが無効な環境では検知できないだけで、ビューアーは継続しますわ
			console.info("二重起動の確認は利用できません。", error);
		}
		return activeSessions;
	},

	updateConcurrentViewerWarning() {
		if (!this.concurrentViewerWarningElement) return;
		const sessions = this.getOtherActiveViewerProjectSessions();
		const visible = sessions.length > 0;
		this.concurrentViewerWarningElement.hidden = !visible;
		if (!visible) {
			this.concurrentViewerWarningElement.textContent = "";
			return;
		}
		const count = sessions.length;
		const filenameConflict = this.hasImageFilenameRuleConflict?.();
		this.concurrentViewerWarningElement.textContent = filenameConflict
			? `⚠ このプロジェクトは別ウィンドウでも開かれています（${count}件）。命名規則の編集中内容と別画面の変更が競合しています。`
			: `⚠ このプロジェクトは別ウィンドウでも開かれています（${count}件）。出力プリセット・命名規則・下書き・書き出しの競合に注意してください。`;
		this.concurrentViewerWarningElement.title = filenameConflict
			? "命名規則画面を開き、別画面の設定を読み込むか、この画面の編集を反映するか選択してください。"
			: "別ウィンドウでの操作はブロックしません。プロジェクト共通の設定を変更する際は内容をご確認ください。";
	},

	refreshViewerSession() {
		const folder = this.activeViewerSessionFolder;
		if (!folder) return;
		try {
			window.localStorage.setItem(this.getViewerSessionStorageKey(folder), JSON.stringify({
				id: this.viewerInstanceId,
				draftSessionId: this.imageFilenameRuleDraftSessionId || "",
				updatedAt: Date.now()
			}));
		} catch (error) {
			console.info("二重起動の生存記録を更新できませんでした。", error);
		}
		this.updateConcurrentViewerWarning();
	},

	activateViewerSession(folder) {
		if (!folder) return;
		if (this.activeViewerSessionFolder && this.activeViewerSessionFolder !== folder) {
			this.releaseViewerSession();
		}
		this.activeViewerSessionFolder = folder;
		this.refreshViewerSession();
		if (this.viewerSessionHeartbeatTimer !== null) return;
		this.viewerSessionHeartbeatTimer = window.setInterval(() => this.refreshViewerSession(), this.viewerSessionHeartbeatInterval);
	},

	releaseViewerSession() {
		const folder = this.activeViewerSessionFolder;
		if (this.viewerSessionHeartbeatTimer !== null) {
			window.clearInterval(this.viewerSessionHeartbeatTimer);
			this.viewerSessionHeartbeatTimer = null;
		}
		this.activeViewerSessionFolder = "";
		if (!folder) return;
		try {
			window.localStorage.removeItem(this.getViewerSessionStorageKey(folder));
		} catch (error) {
			console.info("二重起動の生存記録を削除できませんでした。", error);
		}
	},

	initializeViewerSessionWarning() {
		window.addEventListener("pagehide", () => this.releaseViewerSession());
		window.addEventListener("pageshow", () => this.activateViewerSession(this.characterFolder));
		window.addEventListener("storage", (event) => {
			if (event.key?.startsWith(this.viewerSessionKeyPrefix)) this.updateConcurrentViewerWarning();
		});
	}
});
