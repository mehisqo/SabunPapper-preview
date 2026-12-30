"use strict";
/* カーソル位置の逆引き。オン／オフだけアプリ別保存。マスクと移動はJSON・出力画像に含めません。 */
Object.assign(window.ConfigEditor.prototype, {
	initializePreviewPartHit() {
		this.previewPartHit = { enabled: false, ctrlHeld: false, generation: 0, cache: new Map(), entries: [], bytes: 0 };
		const toggle = document.getElementById("editor-preview-part-hit-toggle");
		const status = document.getElementById("editor-preview-part-hit-status");
		const tip = document.createElement("div"); tip.className = "editor-preview-part-hit-tip"; tip.hidden = true; this.previewDialog.append(tip);
		Object.assign(this.previewPartHit, { status, tip, toggle });
		this.previewPartHitStorageKey = "character-editor:preview-part-hit-enabled:v1";
		try { this.previewPartHit.enabled = localStorage.getItem(this.previewPartHitStorageKey) === "true"; }
		catch (error) { console.warn("パーツ名表示の設定を復元できませんでした。", error); }
		toggle.setAttribute("aria-pressed", String(this.previewPartHit.enabled)); status.hidden = !this.previewPartHit.enabled;
		this.updatePreviewPartHitButton("idle");
		if (this.previewPartHit.enabled) this.setPreviewPartHitStatus("パーツ名：待機中", "拡大プレビューを開くと準備します。");
		toggle.addEventListener("click", () => {
			const enabled = !this.previewPartHit.enabled;
			this.resetPreviewPartHit(); this.previewPartHit.enabled = enabled;
			try { localStorage.setItem(this.previewPartHitStorageKey, String(enabled)); }
			catch (error) { this.showMessage("パーツ名表示は切り替えましたが、設定を保存できませんでした。", "error"); }
			toggle.setAttribute("aria-pressed", String(enabled)); status.hidden = !enabled;
			this.updatePreviewPartHitButton("idle");
			if (enabled) {
				this.setPreviewPartHitStatus("パーツ名：待機中", "キャラクター読込後に準備します。");
				this.schedulePreviewPartHitRefresh();
			}
			else { status.textContent = ""; status.removeAttribute("title"); }
		});
		this.editorPreviewWorkspace.addEventListener("pointermove", event => {
			this.previewPartHit.ctrlHeld = event.ctrlKey;
			this.previewPartHit.pointer = event.buttons ? null : { x: event.clientX, y: event.clientY }; this.schedulePreviewPartHitPointer();
		});
		this.editorPreviewWorkspace.addEventListener("pointerleave", () => this.hidePreviewPartHit());
		// 両クリックにドラッグ・パン等が混ざったら、dblclickが届いても移動しません。
		this.editorPreviewWorkspace.addEventListener("pointerdown", event => {
			const state = this.previewPartHit;
			state.bridgeDown = { x: event.clientX, y: event.clientY, id: event.pointerId,
				valid: event.button === 0 && this.canNavigatePreviewPartHit(event) };
		}, true);
		this.editorPreviewWorkspace.addEventListener("pointermove", event => {
			const down = this.previewPartHit.bridgeDown;
			if (down && (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4 ||
				!this.canNavigatePreviewPartHit(event))) down.valid = false;
		});
		this.editorPreviewWorkspace.addEventListener("pointerup", event => {
			const state = this.previewPartHit, down = state.bridgeDown;
			if (down?.id !== event.pointerId) return;
			state.bridgeClicks = [...(state.bridgeClicks || []), down.valid && this.canNavigatePreviewPartHit(event) &&
				Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 4].slice(-2);
			state.bridgeDown = null;
		});
		this.editorPreviewWorkspace.addEventListener("pointercancel", () => { this.previewPartHit.bridgeDown = null; this.previewPartHit.bridgeClicks = []; });
		this.editorPreviewZoomSurface.addEventListener("dblclick", event => this.navigatePreviewPartHit(event));
		document.addEventListener("pointerdown", () => this.hidePreviewPartHit(), true);
		document.addEventListener("keydown", event => {
			if (event.key === "Control") {
				this.previewPartHit.ctrlHeld = true; this.previewPartHit.tip.hidden = true;
			} else this.hidePreviewPartHit();
			this.previewPartHit.bridgeClicks = [];
			if (this.previewPartHit.bridgeDown) this.previewPartHit.bridgeDown.valid = false;
		}, true);
		document.addEventListener("keyup", event => {
			if (event.key !== "Control") return;
			this.previewPartHit.ctrlHeld = event.ctrlKey;
			this.schedulePreviewPartHitPointer();
		}, true);
		window.addEventListener("blur", () => {
			this.previewPartHit.ctrlHeld = false; this.hidePreviewPartHit();
			this.previewPartHit.bridgeClicks = []; this.previewPartHit.bridgeDown = null;
		});
		document.addEventListener("visibilitychange", () => {
			if (document.hidden) { this.previewPartHit.ctrlHeld = false; this.hidePreviewPartHit(); }
		});
		window.addEventListener("scroll", () => this.schedulePreviewPartHitPointer(), true);
		this.previewDialog.addEventListener("close", () => { if (!this.previewDialog.open) this.suspendPreviewPartHit(); });
		window.addEventListener("pagehide", () => {
			this.resetPreviewPartHit(); this.previewPartHit.enabled = false; this.previewPartHit.ctrlHeld = false;
			toggle.setAttribute("aria-pressed", "false"); status.hidden = true;
			this.updatePreviewPartHitButton("idle");
		});
	},
	getPreviewPartHitSize() {
		const source = this.initialPreviewSourceCanvas;
		return this.editorPreviewHasCanvas ? { width:source.width, height:source.height } : null;
	},
	invalidatePreviewPartHit() {
		const state = this.previewPartHit; if (!state) return;
		state.generation++; clearTimeout(state.timer); state.ready = false;
		state.entries = []; state.signature = ""; state.lastPoint = ""; state.lastHit = null;
		this.editorPreviewPartHitSources = [];
		this.hidePreviewPartHit();
	},
	prunePreviewPartHitCache() {
		const state = this.previewPartHit, size = this.getPreviewPartHitSize(); if (!state) return;
		const wanted = new Set((this.editorPreviewPartHitSources || []).map(entry => entry.image));
		for (const [image, cached] of state.cache) {
			if (!wanted.has(image) || cached.width !== size?.width || cached.height !== size?.height) state.cache.delete(image);
		}
		state.bytes = [...state.cache.values()].reduce((sum, cached) => sum + cached.bits.byteLength, 0);
	},
	suspendPreviewPartHit() {
		const state = this.previewPartHit; if (!state) return;
		state.generation++; clearTimeout(state.timer);
		this.hidePreviewPartHit(); state.bridgeClicks = []; state.bridgeDown = null;
		this.setPreviewPartHitStatus("パーツ名：待機中", "完成したマスクは保持し、再表示で再利用します。", "idle");
	},
	canNavigatePreviewPartHit(event) {
		const state = this.previewPartHit;
		return Boolean(this.previewDialog.open && state?.enabled && state.ready && !state.ctrlHeld && 
			!(this.isLoadingCharacterFolder || this.editorPreviewDisplaySourceUpdatePending) && !this.editorPreviewPanDrag && !this.editorPreviewPanKeyActive &&
			!event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
			this.editorPreviewZoomSurface.contains(event.target) &&
			!event.target.closest("button,input,select,textarea,.editor-preview-display-hud") &&
			!document.querySelector("dialog[open]:not(#preview-dialog), .editor-help-overlay, #editor-preview-display-settings-panel:not([hidden]), #app-more-menu-popover.is-open, #editor-project-menu:not([hidden]), #config-save-menu:not([hidden])"));
	},
	navigatePreviewPartHit(event) {
		const state = this.previewPartHit;
		if (event.button !== 0 || !this.canNavigatePreviewPartHit(event) || state.bridgeClicks?.length !== 2 ||
			!state.bridgeClicks.every(Boolean)) return;
		state.bridgeClicks = [];
		const point = window.CharacterPreviewPartHit.point(this.editorPreviewZoomSurface.getBoundingClientRect(), this.getPreviewPartHitSize().width,
			this.getPreviewPartHitSize().height, event.clientX, event.clientY);
		if (!point) return;
		const hit = window.CharacterPreviewPartHit.find(state.entries, this.getPreviewPartHitSize().width, point.x, point.y);
		if (!hit || !this.config.layers.includes(hit.layer)) return;
		const index = hit.index, layer = hit.layer;
		this.previewDialog.close();
		this.setActiveLayer(layer, true);
		requestAnimationFrame(() => {
			if (!this.config.layers.includes(layer)) return;
			const layerIndex = this.config.layers.indexOf(layer);
			const card = document.getElementById(`layer-card-${layerIndex}`);
			const part = card?.querySelectorAll(".part-item")[index];
			if (!part) return;
			const list = part.parentElement;
			const bounds = part.getBoundingClientRect(), viewport = list.getBoundingClientRect();
			list.scrollLeft += bounds.left < viewport.left ? bounds.left - viewport.left - 8
				: bounds.right > viewport.right ? bounds.right - viewport.right + 8 : 0;
			clearTimeout(state.highlightTimer);
			state.highlight?.forEach(item => item.classList.remove("is-part-hit-target"));
			state.highlight = [part]; part.classList.add("is-part-hit-target");
			state.highlightTimer = setTimeout(() => part.classList.remove("is-part-hit-target"), 1000);
			this.showMessage(`${layer.name || layer.id}レイヤーへ移動しました。`);
		});
	},
	updatePreviewPartHitButton(phase) {
		const state = this.previewPartHit; if (!state) return;
		const loading = state.enabled && phase === "loading", failed = state.enabled && phase === "failed";
		const icon = document.getElementById("editor-preview-part-hit-icon");
		icon.setAttribute("href", !state.enabled ? "#icon-message-square-off" : loading ? "#icon-loader-circle" : "#icon-message-square");
		icon.closest("svg").classList.toggle("ui-loading-icon", loading);
		state.toggle.classList.toggle("is-failed", failed);
		state.toggle.setAttribute("aria-busy", String(loading));
		state.toggle.title = "カーソル位置のレイヤー名・パーツ名を表示。Ctrl中は一時非表示。画像をダブルクリックすると拡大プレビューを閉じてレイヤーへ移動。オン／オフは保存されます。";
		state.toggle.setAttribute("aria-label", !state.enabled ? "カーソル位置のパーツ名を表示" : loading ? "パーツ名の判定を準備中（クリックでオフ）" : failed ? "パーツ名の判定停止（クリックでオフ）" : "カーソル位置のパーツ名を非表示");
	},
	setPreviewPartHitStatus(label, detail, phase = "ready") {
		const status = this.previewPartHit?.status;
		if (!status) return;
		// 操作結果・保存失敗の通知欄は上書きせず、詳細はホバーで確認できます。
		status.textContent = label; status.title = detail || label;
		this.updatePreviewPartHitButton(phase);
	},
	hidePreviewPartHit() {
		if (!this.previewPartHit) return;
		this.previewPartHit.pointer = null; this.previewPartHit.tip.hidden = true;
	},
	resetPreviewPartHit() {
		const state = this.previewPartHit; if (!state) return;
		state.generation++; clearTimeout(state.timer); state.cache.clear(); state.entries = []; state.bytes = 0; state.signature = "";
		state.bridgeDown = null; state.bridgeClicks = [];
		clearTimeout(state.highlightTimer); state.highlight?.forEach(item => item.classList.remove("is-part-hit-target")); state.highlight = null;
		state.ready = false; state.lastPoint = ""; state.lastHit = null; this.hidePreviewPartHit();
		this.updatePreviewPartHitButton("idle");
	},
	schedulePreviewPartHitRefresh() {
		const state = this.previewPartHit; if (!state?.enabled || !this.previewDialog.open || (this.isLoadingCharacterFolder || this.editorPreviewDisplaySourceUpdatePending)) return;
		if (!this.getPreviewPartHitSize()) return;
		if (state.ready && state.sourceToken === this.initialPreviewToken) {
			this.setPreviewPartHitStatus("パーツ名：有効", state.preparationDetail);
			this.schedulePreviewPartHitPointer(); return;
		}
		state.ready = false; state.tip.hidden = true; clearTimeout(state.timer);
		this.setPreviewPartHitStatus("パーツ名：準備中", "判定用マスクを準備しています。プレビュー操作は継続できます。", "loading");
		// 複数レイヤーを変える操作をまとめ、旧判定は直ちに隠します。
		state.generation++;
		state.timer = setTimeout(() => void this.refreshPreviewPartHit(), 0);
	},
	async refreshPreviewPartHit() {
		const state = this.previewPartHit;
		if (!state?.enabled || !this.previewDialog.open || !this.config || !this.getPreviewPartHitSize()) return;
		const { width, height } = this.getPreviewPartHitSize();
		const entries = this.editorPreviewPartHitSources || [];
		const signature = JSON.stringify([this.currentFolder, width, height, entries.map(e => [this.getLayerKey(e.layer), e.file, e.index, e.image.src])]);
		if (state.signature === signature && state.entries.length === entries.length && state.entries.every((entry, index) => entry.image === entries[index].image && entry.layer === entries[index].layer && entry.index === entries[index].index)) {
			state.ready = true; state.sourceToken = this.initialPreviewToken;
			this.setPreviewPartHitStatus("パーツ名：有効", state.preparationDetail); this.schedulePreviewPartHitPointer(); return;
		}
		const generation = ++state.generation, current = () => state.enabled && this.previewDialog.open && generation === state.generation;
		const wanted = new Set(entries.map(e => e.image));
		for (const [image, cached] of state.cache) if (!wanted.has(image) || cached.width !== width || cached.height !== height) state.cache.delete(image);
		const bytes = Math.ceil(width * height / 8) * wanted.size;
		state.entries = []; state.signature = ""; state.lastPoint = ""; state.lastHit = null;
		if (bytes > 32 * 1024 * 1024 || !Number.isSafeInteger(width * height)) {
			state.cache.clear(); state.bytes = 0; this.setPreviewPartHitStatus("パーツ名：上限超過", "画像が大きいため、パーツ名表示を準備できません。プレビュー操作は続けられます。", "failed"); return;
		}
		const start = performance.now(); let prepared = 0;
		try {
			for (const image of wanted) {
				if (!current()) return;
				this.setPreviewPartHitStatus("パーツ名：準備中", `判定準備中 ${prepared}/${wanted.size}枚…（プレビューは操作できます）`, "loading");
				if (!state.cache.has(image)) {
					const bits = await window.CharacterPreviewPartHit.mask(image, width, height, current);
					if (!bits || !current()) return;
					state.cache.set(image, { bits, width, height });
				}
				prepared++;
			}
			if (!current()) return;
			state.entries = entries.map(entry => ({ ...entry, bits: state.cache.get(entry.image).bits }));
			state.bytes = bytes; state.signature = signature; state.ready = true;
			state.sourceToken = this.initialPreviewToken;
			state.preparationDetail = `準備完了 ${(performance.now() - start).toFixed(1)}ms・${wanted.size}枚・マスク ${(bytes / 1048576).toFixed(2)}MiB`;
			this.setPreviewPartHitStatus("パーツ名：有効", state.preparationDetail);
			this.schedulePreviewPartHitPointer();
		} catch (error) {
			if (!current()) return;
			state.cache.clear(); state.entries = []; state.bytes = 0; state.ready = false;
			this.setPreviewPartHitStatus("パーツ名：読取不可", "画像を読み取れないため、パーツ名表示を準備できません。プレビュー操作は続けられます。", "failed");
			console.warn("[previewPartHit]", error);
		}
	},
	schedulePreviewPartHitPointer() {
		const state = this.previewPartHit; if (!state || state.frame) return;
		state.frame = requestAnimationFrame(() => { state.frame = 0; this.renderPreviewPartHitPointer(); });
	},
	renderPreviewPartHitPointer() {
		const state = this.previewPartHit; if (!state) return;
		state.tip.hidden = true;
		if (!this.previewDialog.open || !state.enabled || state.ctrlHeld || !state.ready || !state.pointer || !this.getPreviewPartHitSize() || (this.isLoadingCharacterFolder || this.editorPreviewDisplaySourceUpdatePending) ||
			this.editorPreviewPanDrag || this.editorPreviewPanKeyActive ||
			document.querySelector("dialog[open]:not(#preview-dialog), .editor-help-overlay, #editor-preview-display-settings-panel:not([hidden]), #app-more-menu-popover.is-open, #editor-project-menu:not([hidden]), #config-save-menu:not([hidden])")) return;
		const { x, y } = state.pointer, area = this.editorPreviewWorkspace.getBoundingClientRect();
		if (x < area.left || y < area.top || x >= area.right || y >= area.bottom) return;
		const point = window.CharacterPreviewPartHit.point(this.editorPreviewZoomSurface.getBoundingClientRect(), this.getPreviewPartHitSize().width, this.getPreviewPartHitSize().height, x, y);
		if (!point) return;
		const key = `${state.signature}|${point.x},${point.y}`;
		if (key !== state.lastPoint) {
			state.lastPoint = key; state.lastHit = window.CharacterPreviewPartHit.find(state.entries, this.getPreviewPartHitSize().width, point.x, point.y);
		}
		const hit = state.lastHit; if (!hit) return;
		state.tip.textContent = `${hit.layer.name || hit.layer.id} / ${hit.file}`; state.tip.hidden = false;
		const rect = state.tip.getBoundingClientRect();
		const left = x + 14 + rect.width > innerWidth - 8 ? x - rect.width - 14 : x + 14;
		const top = y + 18 + rect.height > innerHeight - 8 ? y - rect.height - 12 : y + 18;
		state.tip.style.left = `${Math.max(8, Math.min(left, innerWidth - rect.width - 8))}px`;
		state.tip.style.top = `${Math.max(8, Math.min(top, innerHeight - rect.height - 8))}px`;
	}
});
