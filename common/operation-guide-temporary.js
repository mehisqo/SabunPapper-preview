"use strict";

/* F2で読む間だけ表示する補助ガイド。通常ガイドの文面と外側配置を共有する。 */
(() => {
	function create(options) {
		const engine = window.CharacterOperationGuide;
		let held = false, active = null, pointer = null, buttons = 0, composing = false, generation = 0, leaveTimer = null;
		let blockedPointer = null, trailingClick = false, clickTimer = null;
		const blockedKeys = new Set();
		const consume = event => { event.preventDefault(); event.stopImmediatePropagation(); };
		function stop() {
			generation++;
			clearTimeout(leaveTimer); leaveTimer = null;
			active?.observer.disconnect(); active?.overlay.remove(); active = null;
		}
		function clearDetail() {
			if (!active) return;
			active.target = null; active.detail.replaceChildren(); active.detail.hidden = true;
			active.hint.textContent = "一時ガイド：F2を離すと操作に戻る ／ この位置に説明はありません";
		}
		function update() {
			const state = active; if (!state) return;
			const current = options.context();
			if (!state.host.isConnected || !current || current.host !== state.host || current.context !== state.context || !options.canStart() || options.guide.isOpen()) { stop(); return; }
			const size = engine.getGuideViewport();
			state.overlay.style.setProperty("--guide-viewport-width", `${size.width}px`);
			state.overlay.style.setProperty("--guide-viewport-height", `${size.height}px`);
			state.hint.style.right = `${innerWidth - size.width + 8}px`;
			state.hint.style.bottom = `${innerHeight - size.height + 8}px`;
			if (state.target) {
				const bounds = engine.getVisibleBounds(state.target);
				if (!bounds) clearDetail();
				else {
					const hint = state.hint.getBoundingClientRect(), reserved = [hint];
					for (let parent = state.target; parent; parent = parent.parentElement) {
						reserved.push(...engine.getScrollbarRects(parent));
						if (parent === state.host) break;
					}
					state.detail.style.visibility = engine.placeDetailOutside(state.detail, bounds, bounds, reserved) ? "" : "hidden";
				}
			}
		}
		function selectTarget() {
			const state = active; if (!state) return;
			update(); if (active !== state) return;
			const hit = pointer && document.elementFromPoint(pointer.x, pointer.y);
			if (hit && state.detail.contains(hit) && !state.detail.hidden) { clearTimeout(leaveTimer); leaveTimer = null; return; }
			const candidates = options.targets(state.context);
			const blockedMenu = hit?.closest("[role=menu], .image-filename-popover, .png-batch-popover");
			let target = null;
			for (let element = blockedMenu ? null : hit; element instanceof Element; element = element.parentElement) {
				if (element.matches("[role='menu'], [role='menuitem'], [popover]")) break;
				if (candidates.includes(element) && state.items[element.dataset.helpKey] && engine.getVisibleBounds(element)) { target = element; break; }
			}
			// 通常時pointer-events:noneのプレビュー対象は、実作業面にいる場合だけ矩形でも判定する。
			if (!target && !blockedMenu && hit && options.previewSurface?.contains(hit)) {
				const region = options.previewTarget, r = region && engine.getVisibleBounds(region);
				if (r && candidates.includes(region) && pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom) target = region;
			}
			if (!target) {
				if (!leaveTimer) leaveTimer = setTimeout(() => { leaveTimer = null; clearDetail(); }, 100);
				return;
			}
			clearTimeout(leaveTimer); leaveTimer = null;
			if (state.target === target) return;
			state.target = target; state.detail.replaceChildren();
			engine.appendDetailContent(state.detail, state.items[target.dataset.helpKey]);
			state.detail.dataset.helpKey = target.dataset.helpKey; state.detail.hidden = false; state.detail.scrollTop = 0;
			state.hint.textContent = "一時ガイド：F2を離すと操作に戻る";
			update();
		}
		async function start() {
			const screen = options.context(); if (!screen) return;
			const overlay = document.createElement("div"); overlay.className = "operation-guide-overlay operation-guide-temporary";
			const detail = document.createElement("div"); detail.className = "operation-guide-callout is-active"; detail.hidden = true;
			const hint = document.createElement("div"); hint.className = "operation-guide-hint";
			overlay.append(detail, hint); screen.host.append(overlay);
			const observer = new MutationObserver(() => { update(); });
			active = { ...screen, overlay, detail, hint, observer, items: {}, target: null };
			// アプリ側の画面・可視状態変更だけ監視し、ガイド自身の配置更新は監視しない。
			observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden", "inert"] });
			clearDetail(); update();
			const token = ++generation;
			try {
				const items = await options.guide.loadItems();
				if (token !== generation || !held || !active) return;
				active.items = items; selectTarget();
			} catch (error) {
				if (token !== generation) return;
				stop(); options.setStatus("一時ガイドを読み込めませんでした。F2を離して押し直すと再試行できます。");
				console.warn("一時ガイド読込失敗", error);
			}
		}
		window.addEventListener("keydown", event => {
			if (blockedKeys.has(event.code || event.key)) { consume(event); return; }
			if (event.key !== "F2") {
				if (active) { blockedKeys.add(event.code || event.key); stop(); consume(event); }
				return;
			}
			if (held) { if (active) consume(event); return; }
			held = true;
			if (event.repeat || event.defaultPrevented || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.isComposing || event.keyCode === 229 || composing || buttons || options.guide.isOpen() || !options.canStart()) return;
			if (!options.context()) return;
			consume(event); void start();
		}, true);
		window.addEventListener("keyup", event => {
			blockedKeys.delete(event.code || event.key);
			if (event.key !== "F2" && event.code !== "F2") return;
			const wasActive = !!active; held = false; stop(); if (wasActive) consume(event);
		}, true);
		window.addEventListener("pointermove", event => {
			if (event.pointerType === "touch") return;
			pointer = { x: event.clientX, y: event.clientY }; buttons = event.buttons;
			if (active) { selectTarget(); event.stopImmediatePropagation(); }
		}, true);
		window.addEventListener("pointerout", event => {
			if (!event.relatedTarget) { pointer = null; if (active) selectTarget(); }
		}, true);
		window.addEventListener("pointerdown", event => {
			buttons = event.buttons;
			if (active?.detail.contains(event.target) && engine.getScrollbarRects(event.target).some(r => event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom)) return;
			if (active) { blockedPointer = event.pointerId; consume(event); }
		}, true);
		window.addEventListener("pointerup", event => {
			buttons = event.buttons;
			if (blockedPointer === event.pointerId) {
				blockedPointer = null; trailingClick = true; clearTimeout(clickTimer);
				clickTimer = setTimeout(() => { trailingClick = false; }, 0); consume(event);
			}
		}, true);
		window.addEventListener("pointercancel", () => { buttons = 0; blockedPointer = null; trailingClick = false; }, true);
		for (const type of ["click", "dblclick", "contextmenu", "dragstart"]) window.addEventListener(type, event => {
			if (active || trailingClick) { trailingClick = false; consume(event); }
		}, true);
		window.addEventListener("wheel", event => {
			if (!active || (active.detail.contains(event.target) && !active.detail.hidden)) return;
			consume(event);
		}, { capture: true, passive: false });
		window.addEventListener("wheel", event => {
			if (active?.detail.contains(event.target)) event.stopImmediatePropagation();
		}, { passive: true });
		window.addEventListener("compositionstart", () => { composing = true; stop(); }, true);
		window.addEventListener("compositionend", () => { composing = false; }, true);
		const reset = () => { held = false; pointer = null; buttons = 0; composing = false; blockedKeys.clear(); blockedPointer = null; trailingClick = false; clearTimeout(clickTimer); stop(); };
		window.addEventListener("blur", reset);
		document.addEventListener("visibilitychange", () => { if (document.hidden) reset(); });
		window.addEventListener("resize", update);
		window.addEventListener("scroll", event => { if (active && !active.overlay.contains(event.target)) selectTarget(); }, true);
		return { stop, isOpen: () => !!active };
	}
	window.CharacterTemporaryGuide = { create };
})();
