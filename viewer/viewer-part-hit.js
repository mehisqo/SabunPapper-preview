"use strict";
/* カーソル位置の逆引き。オン／オフだけアプリ別保存。マスクと移動はJSON・出力画像に含めません。 */
Object.assign(window.CharacterViewer.prototype, {
	initializePreviewPartHit() {
		this.previewPartHit = { enabled: false, ctrlHeld: false, generation: 0, cache: new Map(), entries: [], bytes: 0 };
		const toggle = document.getElementById("preview-part-hit-toggle");
		const status = document.getElementById("preview-part-hit-status");
		const tip = document.createElement("div"); tip.className = "preview-part-hit-tip"; tip.hidden = true; document.body.append(tip);
		Object.assign(this.previewPartHit, { status, tip, toggle });
		this.previewPartHitStorageKey = "character-viewer:preview-part-hit-enabled:v1";
		try { this.previewPartHit.enabled = localStorage.getItem(this.previewPartHitStorageKey) === "true"; }
		catch (error) { console.warn("パーツ名表示の設定を復元できませんでした。", error); }
		toggle.setAttribute("aria-pressed", String(this.previewPartHit.enabled)); status.hidden = !this.previewPartHit.enabled;
		this.updatePreviewPartHitButton("idle");
		if (this.previewPartHit.enabled) this.setPreviewPartHitStatus("パーツ名：待機中", "キャラクター読込後に準備します。");
		toggle.addEventListener("click", () => {
			const enabled = !this.previewPartHit.enabled;
			this.resetPreviewPartHit(); this.previewPartHit.enabled = enabled;
			try { localStorage.setItem(this.previewPartHitStorageKey, String(enabled)); }
			catch (error) { this.setStatus("パーツ名表示は切り替えましたが、設定を保存できませんでした。", "error"); }
			toggle.setAttribute("aria-pressed", String(enabled)); status.hidden = !enabled;
			this.updatePreviewPartHitButton("idle");
			if (enabled) {
				this.setPreviewPartHitStatus("パーツ名：待機中", "キャラクター読込後に準備します。");
				this.schedulePreviewPartHitRefresh();
			}
			else { status.textContent = ""; status.removeAttribute("title"); }
		});
		this.previewWorkspace.addEventListener("pointermove", event => {
			this.previewPartHit.ctrlHeld = event.ctrlKey;
			this.previewPartHit.pointer = event.buttons ? null : { x: event.clientX, y: event.clientY }; this.schedulePreviewPartHitPointer();
		});
		this.previewWorkspace.addEventListener("pointerleave", () => this.hidePreviewPartHit());
		// 両クリックにドラッグ・パン等が混ざったら、dblclickが届いても移動しません。
		this.previewWorkspace.addEventListener("pointerdown", event => {
			const state = this.previewPartHit;
			state.bridgeDown = { x: event.clientX, y: event.clientY, id: event.pointerId,
				valid: event.button === 0 && this.canNavigatePreviewPartHit(event) };
		}, true);
		this.previewWorkspace.addEventListener("pointermove", event => {
			const down = this.previewPartHit.bridgeDown;
			if (down && (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4 ||
				!this.canNavigatePreviewPartHit(event))) down.valid = false;
		});
		this.previewWorkspace.addEventListener("pointerup", event => {
			const state = this.previewPartHit, down = state.bridgeDown;
			if (down?.id !== event.pointerId) return;
			state.bridgeClicks = [...(state.bridgeClicks || []), down.valid && this.canNavigatePreviewPartHit(event) &&
				Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 4].slice(-2);
			state.bridgeDown = null;
		});
		this.previewWorkspace.addEventListener("pointercancel", () => { this.previewPartHit.bridgeDown = null; this.previewPartHit.bridgeClicks = []; });
		this.viewer.addEventListener("dblclick", event => this.navigatePreviewPartHit(event));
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
		window.addEventListener("pagehide", () => {
			this.resetPreviewPartHit(); this.previewPartHit.enabled = false; this.previewPartHit.ctrlHeld = false;
			toggle.setAttribute("aria-pressed", "false"); status.hidden = true;
			this.updatePreviewPartHitButton("idle");
		});
	},
	canNavigatePreviewPartHit(event) {
		const state = this.previewPartHit;
		return Boolean(state?.enabled && state.ready && !state.ctrlHeld && !this.cropEditing &&
			!this.isInitializingCharacter && !this.previewPanDrag && !this.previewPanKeyActive && !this.cropDrag &&
			!this.previewDisplayPendingLayerSources?.size && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
			this.viewer.contains(event.target) &&
			!event.target.closest("button,input,select,textarea,.preview-display-hud") &&
			!document.querySelector("dialog[open], #more-menu-popover.is-open, #project-menu:not([hidden]), #preview-display-settings-panel:not([hidden]), #png-save-popover.is-open, #settings-export-popover.is-open"));
	},
	navigatePreviewPartHit(event) {
		const state = this.previewPartHit;
		if (event.button !== 0 || !this.canNavigatePreviewPartHit(event) || state.bridgeClicks?.length !== 2 ||
			!state.bridgeClicks.every(Boolean)) return;
		state.bridgeClicks = [];
		const point = window.CharacterPreviewPartHit.point(this.viewer.getBoundingClientRect(), this.originalSize.width,
			this.originalSize.height, event.clientX, event.clientY);
		if (!point) return;
		const hit = window.CharacterPreviewPartHit.find(state.entries, this.originalSize.width, point.x, point.y);
		if (!hit || !this.config.layers.includes(hit.layer)) return;
		const index = this.selected[hit.layer.id], button = this.thumbnailElements[hit.layer.id]?.find(item => Number(item.dataset.index) === index);
		const card = button?.closest(".category-card"); if (!card) return;
		this.setRightDockTab("parts");
		if (this.shell.classList.contains("right-dock-closed")) this.toggleDock("right");
		requestAnimationFrame(() => {
			if (!card.isConnected || !this.config?.layers.includes(hit.layer)) return;
			// 右パネルだけを動かし、画像と選択状態・判定マスクは一切更新しません。
			// カード一覧自体ではなく、スクロールバーを持つ外側のdock-bodyを動かします。
			const scrollArea = card.closest(".dock-body");
			if (!scrollArea) return;
			const top = scrollArea.scrollTop + card.getBoundingClientRect().top
				- scrollArea.getBoundingClientRect().top - scrollArea.clientTop - 8;
			const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
			scrollArea.scrollTo({ top: Math.max(0, top), behavior });
			state.highlight?.forEach(item => item.classList.remove("is-part-hit-target")); clearTimeout(state.highlightTimer);
			state.highlight = [card, button]; state.highlight.forEach(item => item.classList.add("is-part-hit-target"));
			state.highlightTimer = setTimeout(() => state.highlight?.forEach(item => item.classList.remove("is-part-hit-target")), 1000);
			this.setStatus(`${hit.layer.name || hit.layer.id}レイヤーへ移動しました。`);
		});
	},
	updatePreviewPartHitButton(phase) {
		const state = this.previewPartHit; if (!state) return;
		const loading = state.enabled && phase === "loading", failed = state.enabled && phase === "failed";
		const icon = document.getElementById("preview-part-hit-icon");
		icon.setAttribute("href", !state.enabled ? "#icon-message-square-off" : loading ? "#icon-loader-circle" : "#icon-message-square");
		icon.closest("svg").classList.toggle("ui-loading-icon", loading);
		state.toggle.classList.toggle("is-failed", failed);
		state.toggle.setAttribute("aria-busy", String(loading));
		state.toggle.title = "カーソル位置のレイヤー名・パーツ名を表示。Ctrl中は一時非表示。トリミング編集オフ時は画像をダブルクリックでレイヤーへ移動。オン／オフは保存されます。";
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
		const state = this.previewPartHit; if (!state?.enabled || this.isInitializingCharacter) return;
		state.ready = false; state.tip.hidden = true; clearTimeout(state.timer);
		this.setPreviewPartHitStatus("パーツ名：準備中", "判定用マスクを準備しています。プレビュー操作は継続できます。", "loading");
		// 複数レイヤーを変える操作をまとめ、旧判定は直ちに隠します。
		state.generation++;
		state.timer = setTimeout(() => void this.refreshPreviewPartHit(), 0);
	},
	async refreshPreviewPartHit() {
		const state = this.previewPartHit;
		if (!state?.enabled || !this.config || !this.originalSize) return;
		const { width, height } = this.originalSize;
		const entries = this.config.layers.flatMap(layer => {
			const file = layer.files[this.selected[layer.id]], image = this.imageCache.get(file);
			return image ? [{ file, image, layer }] : [];
		});
		const signature = JSON.stringify([this.characterFolder, width, height, entries.map(e => [e.layer.id, e.file, e.image.src])]);
		if (state.signature === signature && state.entries.length === entries.length) {
			state.ready = true; this.setPreviewPartHitStatus("パーツ名：有効", state.preparationDetail); this.schedulePreviewPartHitPointer(); return;
		}
		const generation = ++state.generation, current = () => state.enabled && generation === state.generation;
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
		if (!state.enabled || state.ctrlHeld || !state.ready || !state.pointer || !this.originalSize || this.isInitializingCharacter ||
			this.previewPanDrag || this.previewPanKeyActive || this.cropDrag || this.previewDisplayPendingLayerSources?.size ||
			document.querySelector("dialog[open], #more-menu-popover.is-open, #project-menu:not([hidden]), #preview-display-settings-panel:not([hidden]), #png-save-popover.is-open, #settings-export-popover.is-open")) return;
		const { x, y } = state.pointer, area = this.previewWorkspace.getBoundingClientRect();
		if (x < area.left || y < area.top || x >= area.right || y >= area.bottom) return;
		const point = window.CharacterPreviewPartHit.point(this.viewer.getBoundingClientRect(), this.originalSize.width, this.originalSize.height, x, y);
		if (!point) return;
		const key = `${state.signature}|${point.x},${point.y}`;
		if (key !== state.lastPoint) {
			state.lastPoint = key; state.lastHit = window.CharacterPreviewPartHit.find(state.entries, this.originalSize.width, point.x, point.y);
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
