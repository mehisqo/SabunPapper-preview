"use strict";

/* 操作ガイド共通基盤：文章はJSON、画面・エリア・対象の定義は各アプリが担当。 */
(() => {
	// ルートだけでなく、body自身に出るスクロールバーも表示範囲から除く。
	function getGuideViewport() {
		const root = document.documentElement, body = document.body;
		let width = root.clientWidth, height = root.clientHeight;
		if (body) {
			const rect = body.getBoundingClientRect(), style = getComputedStyle(body);
			const borderX = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
			const borderY = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
			if (body.offsetWidth - body.clientWidth > borderX + .5) width = Math.min(width, rect.left + body.clientLeft + body.clientWidth);
			if (body.offsetHeight - body.clientHeight > borderY + .5) height = Math.min(height, rect.top + body.clientTop + body.clientHeight);
		}
		return { width, height };
	}
	function getScrollbarRects(target) {
		if (!(target instanceof HTMLElement)) return [];
		const rect = target.getBoundingClientRect(), style = getComputedStyle(target);
		// inline要素のclientWidth=0を、スクロールバーと取り違えない。
		const vertical = /auto|scroll/.test(style.overflowY), horizontal = /auto|scroll/.test(style.overflowX);
		if (!vertical && !horizontal) return [];
		const left = rect.left + target.clientLeft, top = rect.top + target.clientTop;
		const right = rect.right - parseFloat(style.borderRightWidth), bottom = rect.bottom - parseFloat(style.borderBottomWidth);
		const contentRight = left + target.clientWidth, contentBottom = top + target.clientHeight;
		const bars = [];
		if (vertical && right - contentRight > .5) bars.push({ left: contentRight, top, right, bottom });
		if (horizontal && bottom - contentBottom > .5) bars.push({ left, top: contentBottom, right, bottom });
		return bars;
	}

	function getTargetBounds(target) {
		const direct = [...target.getClientRects()].filter(r => r.width > 0 && r.height > 0);
		const rects = direct.length ? direct : [...target.children].map(getTargetBounds).filter(Boolean);
		if (!rects.length) return null;
		const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top));
		const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom));
		return { left, top, right, bottom, width: right - left, height: bottom - top };
	}

	function stagedTargetBounds(target) {
		const { width: viewportWidth, height: viewportHeight } = getGuideViewport();
		const raw = getTargetBounds(target); if (!raw) return null;
		const rect = { left: Math.max(0, raw.left), top: Math.max(0, raw.top), right: Math.min(viewportWidth, raw.right), bottom: Math.min(viewportHeight, raw.bottom) };
		for (let parent = getComputedStyle(target).position === "fixed" ? null : target.parentElement; parent; parent = parent.parentElement) {
			const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
			if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) { rect.left = Math.max(rect.left, box.left); rect.right = Math.min(rect.right, box.right); }
			if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) { rect.top = Math.max(rect.top, box.top); rect.bottom = Math.min(rect.bottom, box.bottom); }
			// fixedの設定パネルは、外側のドックやツールバーのクリップを受けない。
			if (style.position === "fixed") break;
		}
		return rect.right > rect.left && rect.bottom > rect.top ? rect : null;
	}

	function appendDetailContent(callout, item) {
		const title = document.createElement("strong"); title.textContent = item.title; callout.append(title);
		if (item.description) { const text = document.createElement("p"); text.textContent = item.description; callout.append(text); }
		if (item.bullets.length) {
			const list = document.createElement("ul");
			item.bullets.forEach(text => { const row = document.createElement("li"); row.textContent = text; list.append(row); });
			callout.append(list);
		}
	}

	// 対象と予約領域を除いた空きに収める。狭い場合は本文だけをスクロールする。
	function placeDetailOutside(detail, target, anchor, reserved = []) {
		const { width, height } = getGuideViewport(), gap = 6;
		let spaces = [{ left: 8, top: 8, right: width - 8, bottom: height - 8 }];
		for (const obstacle of [target, ...reserved]) {
			const r = { left: obstacle.left - gap, top: obstacle.top - gap, right: obstacle.right + gap, bottom: obstacle.bottom + gap };
			spaces = spaces.flatMap(box => {
				if (r.left >= box.right || r.right <= box.left || r.top >= box.bottom || r.bottom <= box.top) return [box];
				return [{ ...box, right: Math.min(box.right, r.left) }, { ...box, left: Math.max(box.left, r.right) },
					{ ...box, bottom: Math.min(box.bottom, r.top) }, { ...box, top: Math.max(box.top, r.bottom) }];
			}).filter(box => box.right - box.left >= Math.min(160, width - 16) && box.bottom - box.top >= 32);
			spaces = spaces.filter((box, i, all) => !all.some((other, j) => j !== i && other.left <= box.left && other.top <= box.top && other.right >= box.right && other.bottom >= box.bottom && (j < i || other.left < box.left || other.top < box.top || other.right > box.right || other.bottom > box.bottom)));
		}
		const candidates = spaces.map(box => {
			detail.style.width = `${Math.min(240, box.right - box.left)}px`;
			detail.style.maxHeight = `${Math.floor(box.bottom - box.top)}px`;
			const size = detail.getBoundingClientRect();
			const left = Math.max(box.left, Math.min(anchor.left, box.right - size.width));
			const top = Math.max(box.top, Math.min(anchor.top, box.bottom - size.height));
			const clipped = Math.max(0, detail.scrollHeight - detail.clientHeight);
			return { left, top, width: size.width, maxHeight: Math.floor(box.bottom - box.top),
				score: clipped * 4 + Math.abs(left - anchor.left) + Math.abs(top - anchor.top) + (size.width < 200 ? 200 : 0) };
		}).sort((a, b) => a.score - b.score);
		const best = candidates[0];
		if (!best) return false;
		Object.assign(detail.style, { left: `${best.left}px`, top: `${best.top}px`, width: `${best.width}px`, maxHeight: `${best.maxHeight}px` });
		return true;
	}

	function create(options) {
		let helpItems = null, helpLoadPromise = null, activeGuide = null, requestId = 0, opening = false;
		const cls = suffix => `operation-guide-${suffix}`;
		const node = (tag, suffix) => {
			const element = document.createElement(tag);
			element.className = `${cls(suffix)} ${options.prefix}-help-${suffix}`;
			return element;
		};
		const status = message => options.setStatus(message);
		function fitGuideViewport() {
			const size = getGuideViewport(), root = document.documentElement;
			activeGuide.overlay.style.setProperty("--guide-viewport-width", `${size.width}px`);
			activeGuide.overlay.style.setProperty("--guide-viewport-height", `${size.height}px`);
			activeGuide.overlay.style.setProperty("--guide-inset-right", `${root.clientWidth - size.width}px`);
			activeGuide.overlay.style.setProperty("--guide-inset-bottom", `${root.clientHeight - size.height}px`);
			if (activeGuide.toolbar) {
				const { toolbar, toolbarTitle, areaStrip, closeButton } = activeGuide;
				toolbarTitle.hidden = false;
				const gap = parseFloat(getComputedStyle(toolbar).columnGap) || 0;
				const required = toolbarTitle.offsetWidth + (parseFloat(getComputedStyle(toolbarTitle).marginRight) || 0) + areaStrip.scrollWidth + closeButton.offsetWidth + gap * 2;
				toolbarTitle.hidden = required > toolbar.clientWidth + .5;
			}
			return size;
		}
		const isScrollbar = event => {
			const { width, height } = getGuideViewport();
			if (event.clientX >= width || event.clientY >= height) return true;
			// ボーダーは除き、モーダル本文など要素自身のネイティブバーも操作に残す。
			return getScrollbarRects(event.target).some(r => event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom);
		};
		function loadItems() {
			if (helpItems) return Promise.resolve(helpItems);
			if (helpLoadPromise) return helpLoadPromise;
			helpLoadPromise = new Promise((resolve, reject) => {
				const xhr = new XMLHttpRequest();
				xhr.open("GET", options.file, true); xhr.timeout = 15000;
				xhr.onerror = () => reject(Error("ガイドファイルを読み込めませんでした。"));
				xhr.ontimeout = () => reject(Error("ガイドファイルの読み込みがタイムアウトしました。"));
				xhr.onabort = () => reject(Error("ガイドファイルの読み込みを中断しました。"));
				xhr.onload = () => {
					try {
						if (!((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText))) throw Error("ガイドファイルを読み込めませんでした。");
						const parsed = JSON.parse(xhr.responseText);
						if (parsed?.version !== 1 || !parsed.items || typeof parsed.items !== "object" || Array.isArray(parsed.items)) throw Error("ガイドファイルの形式が正しくありません。");
						const items = Object.create(null);
						Object.entries(parsed.items).forEach(([key, item]) => {
							if (!/^[a-z0-9-]+$/i.test(key) || !item || typeof item.title !== "string" || typeof item.description !== "string") throw Error("ガイド項目の形式が正しくありません。");
							if (item.bullets !== undefined && (!Array.isArray(item.bullets) || item.bullets.some(line => typeof line !== "string" || !line.trim()))) throw Error("ガイドの箇条書きの形式が正しくありません。");
							items[key] = { title: item.title.trim(), description: item.description.trim(), bullets: (item.bullets || []).map(line => line.trim()), placement: ["top", "right", "bottom", "left"].includes(item.placement) ? item.placement : "bottom" };
						});
						helpItems = items; resolve(items);
					} catch (error) { reject(error); }
				};
				xhr.send();
			}).catch(error => { helpLoadPromise = null; throw error; });
			return helpLoadPromise;
		}

		function targets(context, elements) {
			const roots = options.roots(context).filter(Boolean);
			elements ||= options.targets ? options.targets(context) : roots.flatMap(root => [...root.querySelectorAll("[data-help-key]")]);
			return [...new Set(elements)].filter(target => {
				if (target.closest(".operation-guide-overlay")) return false;
				const owner = target.closest("[data-help-context]");
				if (owner && owner.dataset.helpContext !== context) return false;
				const closed = target.closest("details:not([open])");
				return !closed || target === closed || closed.querySelector(":scope > summary")?.contains(target);
			}).map(target => ({ target, item: helpItems[target.dataset.helpKey], bounds: getTargetBounds(target) }))
				.filter(entry => entry.item && entry.bounds);
		}

		function createGuide(context) {
			const host = context === "main" ? document.body : options.roots(context).find(Boolean);
			if (!host) return false;
			const overlay = node("div", "overlay");
			overlay.setAttribute("role", "dialog"); overlay.setAttribute("aria-modal", "true"); overlay.setAttribute("aria-label", "操作ガイド"); overlay.tabIndex = -1;
			const backdrop = node("div", "backdrop"), frames = node("div", "frames"), callouts = node("div", "callouts"), hint = node("div", "hint");
			const connectors = document.createElementNS("http://www.w3.org/2000/svg", "svg");
			connectors.classList.add(cls("connectors"), `${options.prefix}-help-connectors`); connectors.setAttribute("aria-hidden", "true");
			overlay.append(backdrop, frames, connectors, callouts, hint);
			const areas = context === "main" ? options.areas.map(area => ({ ...area, elements: area.roots().filter(Boolean) })).filter(area => area.elements.some(getTargetBounds)) : [];
			const guide = { context, overlay, backdrop, frames, connectors, callouts, hint, areas, entries: [], area: "all", lastFocusedElement: document.activeElement };
			hint.textContent = "見出し・対象にマウスを重ねて説明 ／ 余白クリック・Escで終了";
			guide.scrollbarParents = new Set();
			overlay.classList.add("is-staged");
			guide.labels = node("div", "labels");
			guide.labels.setAttribute("role", "group");
			guide.labels.setAttribute("aria-label", "説明を選ぶ見出し");
			overlay.append(guide.labels);
			if (context === "main") {
				const toolbar = node("div", "toolbar"); toolbar.setAttribute("role", "toolbar"); toolbar.setAttribute("aria-label", "ガイドの表示エリア");
				const label = document.createElement("strong"); label.textContent = "操作ガイド"; toolbar.append(label);
				const areaStrip = node("div", "area-buttons"); toolbar.append(areaStrip);
				[{ id: "all", label: "すべて" }, ...areas].forEach(area => {
					const button = document.createElement("button"); button.type = "button"; button.className = "command-button"; button.textContent = area.label; button.dataset.guideArea = area.id;
					button.addEventListener("click", () => selectArea(area.id)); areaStrip.append(button);
					button.addEventListener("focus", () => {
						const r = button.getBoundingClientRect(), view = areaStrip.getBoundingClientRect();
						if (r.left < view.left) areaStrip.scrollLeft += r.left - view.left;
						else if (r.right > view.right) areaStrip.scrollLeft += r.right - view.right;
					});
				});
				areaStrip.addEventListener("wheel", event => {
					if (event.ctrlKey || event.metaKey || areaStrip.scrollWidth <= areaStrip.clientWidth) return;
					const delta = event.deltaX || event.deltaY;
					if (!delta) return;
					const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? areaStrip.clientWidth : 1;
					event.preventDefault(); event.stopPropagation(); areaStrip.scrollLeft += delta * unit;
				}, { passive: false });
				const close = node("button", "close"); close.type = "button"; close.classList.add("command-button"); close.textContent = "閉じる"; close.addEventListener("click", closeGuide); toolbar.append(close);
				guide.toolbar = toolbar;
				guide.toolbarTitle = label; guide.areaStrip = areaStrip; guide.closeButton = close;
				guide.controls = node("div", "controls");
				hint.textContent = "見出し・対象にマウスを重ねて説明 ／ エリアを選んで絞り込み ／ 余白クリック・Escで終了";
				guide.controls.append(toolbar, hint); overlay.append(guide.controls);
			}

			host.append(overlay);
			// 浮動バーはレイアウトに影響しないため、現在の表示領域から対象を選ぶ。
			const sources = targets(context);
			if (!sources.length) {
				overlay.remove(); return false;
			}
			const entries = guide.entries;
			guide.addEntries = sources => {
				entries.push(...sources.map(({ target, item }) => {
					if (context !== "main") for (let parent = target; parent; parent = parent.parentElement) {
						guide.scrollbarParents.add(parent);
						if (parent === host) break;
					}
					const frame = node("div", "frame"), callout = node("div", "callout");
					const area = areas.find(area => area.elements.some(root => root === target || root.contains(target)))?.id || "other";
					frame.dataset.helpKey = callout.dataset.helpKey = target.dataset.helpKey;
					callout.dataset.guideArea = area;
					appendDetailContent(callout, item);
					frames.append(frame); callouts.append(callout);
					const entry = { target, item, frame, callout, area };
					const label = node("button", "label");
					label.type = "button"; label.textContent = item.title;
					label.dataset.helpKey = target.dataset.helpKey; label.dataset.guideArea = area;
					callout.id = `operation-guide-${options.prefix}-detail-${guide.labels.children.length}`;
					label.setAttribute("aria-controls", callout.id); label.setAttribute("aria-expanded", "false");
					callout.tabIndex = -1; callout.setAttribute("aria-hidden", "true");
					guide.labels.append(label); entry.label = label;
					label.addEventListener("focus", () => setActiveEntry(entry));
					entry.activate = () => { if (!callout.hidden) setActiveEntry(entry); };
					entry.deactivate = event => {
						if (event.target === entry.label) return;
						scheduleStagedClose();
					};
					target.addEventListener("pointerleave", entry.deactivate);
					callout.addEventListener("pointerenter", entry.activate);
					callout.addEventListener("pointerleave", entry.deactivate);
					entry.label.addEventListener("pointerleave", entry.deactivate);
					callout.addEventListener("focus", entry.activate);
					return entry;
				}));
				guide.toolbar?.querySelectorAll("[data-guide-area]").forEach(button => {
					button.disabled = button.dataset.guideArea !== "all" && !entries.some(entry => entry.area === button.dataset.guideArea);
				});
			};
			guide.addEntries(sources);
			// 暗幕は描画だけ。入力はキャプチャで消費し、背後のUIを判定できるようにする。
			guide.pointerMoveHandler = event => {
				if (!activeGuide || event.pointerType === "touch") return;
				const element = event.target instanceof Element ? event.target : null;
				if (element?.closest(`.${cls("controls")}`)) { setActiveEntry(null); return; }
				const callout = element?.closest(`.${cls("callout")}`);
				if (callout && activeGuide.activeEntry?.callout === callout) { clearTimeout(guide.leaveTimer); guide.leaveTimer = null; return; }
				if (activeGuide.activeEntry) {
					const r = activeGuide.activeEntry.label.getBoundingClientRect();
					if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) { clearTimeout(guide.leaveTimer); guide.leaveTimer = null; return; }
				}
				const label = element?.closest(`.${cls("label")}`);
				const visible = entries.filter(entry => !entry.callout.hidden);
				const hit = label ? visible.find(entry => entry.label === label) : visible.find(entry => entry.target === element || entry.target.contains(element));
				if (hit) setActiveEntry(hit); else scheduleStagedClose();
			};
			guide.pointerDownHandler = event => {
				if (isScrollbar(event)) return;
				if (event.target.closest?.(`.${cls("callout")}, .${cls("controls")}, .${cls("labels")}`)) return;
				event.preventDefault(); event.stopPropagation();
			};
			guide.clickHandler = event => {
				if (isScrollbar(event)) return;
				if (event.target.closest?.(`.${cls("controls")}`)) return;
				if (event.target.closest?.(`.${cls("callout")}`)) return;
				if (event.target === guide.labels) return;
				event.preventDefault(); event.stopImmediatePropagation();
				const label = event.target.closest?.(`.${cls("label")}`);
				const entry = entries.find(entry => !entry.callout.hidden && (entry.label === label || entry.target === event.target || entry.target.contains(event.target)));
				if (entry) { setActiveEntry(entry); return; }
				closeGuide();
			};
			guide.focusHandler = event => {
				if (!overlay.contains(event.target)) overlay.focus({ preventScroll: true });
				else if (guide.toolbar?.contains(event.target)) setActiveEntry(null);
			};
			activeGuide = guide;
			if (guide.toolbar) {
				guide.controlsObserver = new ResizeObserver(() => { if (activeGuide === guide) updateGuideGeometry(); });
				guide.controlsObserver.observe(guide.controls);
			}
			document.addEventListener("pointermove", guide.pointerMoveHandler, true);
			document.addEventListener("pointerdown", guide.pointerDownHandler, true);
			document.addEventListener("click", guide.clickHandler, true);
			document.addEventListener("focusin", guide.focusHandler, true);
			selectArea("all"); overlay.focus({ preventScroll: true });
			return true;
		}

		function selectArea(id) {
			if (!activeGuide) return;
			activeGuide.area = id; setActiveEntry(null);
			activeGuide.entries.forEach(entry => { entry.frame.hidden = entry.callout.hidden = id !== "all" && entry.area !== id; });
			activeGuide.toolbar?.querySelectorAll("[data-guide-area]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.guideArea === id)));
			updateGuideGeometry();
		}

		function drawBackdrop() {
			const { width: viewportWidth, height: viewportHeight } = getGuideViewport();
			const guide = activeGuide; guide.backdrop.replaceChildren();
			// 分割した暗幕の共有境界を物理ピクセルへ揃え、倍率による継ぎ目を防ぐ。
			const scale = window.devicePixelRatio || 1;
			Object.assign(guide.backdrop.style, { right: "auto", bottom: "auto", width: `${viewportWidth * scale}px`, height: `${viewportHeight * scale}px`, willChange: "transform", transformOrigin: "top left", transform: `scale(${1 / scale})` });
			const snapBounds = rect => Object.fromEntries(["left", "top", "right", "bottom"].map(key => [key, Math.round(rect[key] * scale) / scale]));
			const viewport = [{ left: 0, top: 0, right: viewportWidth, bottom: viewportHeight }];
			const holes = guide.context === "main" ? guide.areas.filter(area => guide.area === "all" || area.id === guide.area).flatMap(area => area.elements.map(getTargetBounds)).filter(Boolean)
				: options.roots(guide.context).map(getTargetBounds).filter(Boolean);
			const subtract = (regions, holes) => {
				let pieces = regions;
				holes.forEach(hole => {
					pieces = pieces.flatMap(rect => {
						const l = Math.max(rect.left, hole.left), t = Math.max(rect.top, hole.top), r = Math.min(rect.right, hole.right), b = Math.min(rect.bottom, hole.bottom);
						if (r <= l || b <= t) return [rect];
						return [{ left: rect.left, top: rect.top, right: rect.right, bottom: t }, { left: rect.left, top: b, right: rect.right, bottom: rect.bottom }, { left: rect.left, top: t, right: l, bottom: b }, { left: r, top: t, right: rect.right, bottom: b }].filter(piece => piece.right > piece.left && piece.bottom > piece.top);
					});
				});
				return pieces;
			};
			const dark = subtract(viewport, holes.map(snapBounds));
			const targets = guide.entries.filter(entry => !entry.callout.hidden).map(entry => getTargetBounds(entry.target)).filter(Boolean).map(snapBounds);
			// 対象そのものは明るく残す。エリア外の濃い暗幕とは重ねない。
			const idle = subtract(subtract(viewport, targets), dark);
			const append = (rect, faint) => {
				const shade = node("div", "shade");
				if (faint) shade.classList.add(cls("shade-idle"));
				Object.assign(shade.style, { left: `${Math.round(rect.left * scale)}px`, top: `${Math.round(rect.top * scale)}px`, width: `${Math.round(rect.right * scale) - Math.round(rect.left * scale)}px`, height: `${Math.round(rect.bottom * scale) - Math.round(rect.top * scale)}px` });
				guide.backdrop.append(shade);
			};
			dark.forEach(rect => append(rect, false));
			idle.forEach(rect => append(rect, true));
		}

		const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
		function updateGuideGeometry(event) {
			if (!activeGuide) return;
			if (event?.target instanceof Element && (activeGuide.labels.contains(event.target) || activeGuide.callouts.contains(event.target))) return;
			fitGuideViewport();
			// 代表がまだ見えていない場合だけ再確認。一度登録したら終了まで固定する。
			if (!activeGuide.representativeSelected && options.representativeTargets) {
				const sources = targets(activeGuide.context, options.representativeTargets(activeGuide.context));
				if (sources.length) {
					activeGuide.representativeSelected = true;
					activeGuide.addEntries(sources);
				}
			}
			updateStagedGeometry();
		}

		// 段階表示と代表カードは、スクロールによるクリップも含めて表示範囲を求める。

		// 短い見出しは対象近傍と画面端の候補を評価する。
		function placeStagedBox(element, rect, placement, reserved, occupied, maxHeight) {
			const { width: viewportWidth, height: viewportHeight } = getGuideViewport();
			element.style.maxHeight = `${Math.max(30, Math.floor(maxHeight))}px`;
			const size = element.getBoundingClientRect(), w = Math.ceil(size.width), h = Math.ceil(size.height);
			const candidates = [placement, ...["bottom", "top", "right", "left"].filter(side => side !== placement)].flatMap(side => [0, 32, -32, 96, -96, 200, -200].map(offset => {
				let left = rect.left, top = rect.bottom + 8;
				if (side === "top") top = rect.top - h - 8;
				if (side === "right") { left = rect.right + 8; top = rect.top; }
				if (side === "left") { left = rect.left - w - 8; top = rect.top; }
				if (side === "top" || side === "bottom") left += offset; else top += offset;
				left = Math.max(8, Math.min(left, viewportWidth - w - 8)); top = Math.max(8, Math.min(top, viewportHeight - h - 8));
				return { left, top, right: left + w, bottom: top + h };
			}));
			for (const top of [8, ...reserved.map(r => r.bottom + 8)]) for (const left of [8, viewportWidth - w - 8]) candidates.push({ left, top, right: left + w, bottom: top + h });
			const allowed = c => c.left >= 8 && c.top >= 8 && c.right <= viewportWidth - 8 && c.bottom <= viewportHeight - 8 && reserved.every(r => overlap(c, r) === 0);
			const preferred = candidates[0];
			const proximity = c => (Math.abs(c.left - preferred.left) + Math.abs(c.top - preferred.top)) / 2 + overlap(c, rect) / (w * h) * 24;
			let best = candidates.filter(allowed)
				.map((c, i) => ({ ...c, score: occupied.reduce((sum, other) => sum + overlap(c, other), 0) * 10 + proximity(c) + i / 1000 }))
				.sort((a, b) => a.score - b.score)[0];
			// 混雑箇所だけ、既存の見出しの周囲に空きを探す。全体の一覧化はしない。
			if (!best || occupied.some(other => overlap(best, other) > 0)) {
				const nearby = occupied.flatMap(other => {
					const xs = [rect.left, rect.right - w, other.left, other.right - w, other.left - w - 6, other.right + 6];
					const ys = [rect.top - h - 8, rect.bottom + 8, other.top - h - 6, other.bottom + 6];
					return xs.flatMap(x => ys.map(y => {
						const left = Math.max(8, Math.min(x, viewportWidth - w - 8)), top = Math.max(8, Math.min(y, viewportHeight - h - 8));
						return { left, top, right: left + w, bottom: top + h };
					}));
				});
				const free = [...candidates, ...nearby].filter(c => allowed(c) && occupied.every(other => overlap(c, other) === 0));
				best = free.map((c, i) => ({ ...c, score: proximity(c) + i / 1000 })).sort((a, b) => a.score - b.score)[0] || best;
			}
			if (best) Object.assign(element.style, { left: `${best.left}px`, top: `${best.top}px` });
			return best;
		}

		// 詳細は対象の外側へ置き、操作欄を避ける。見出しの配置は維持する。
		function expandStagedCallout(entry, reserved) {
			const placed = placeDetailOutside(entry.callout, entry.bounds, entry.label.getBoundingClientRect(), reserved);
			entry.callout.style.visibility = placed ? "" : "hidden";
		}

		function updateStagedGeometry() {
			const guide = activeGuide; if (!guide) return;
			fitGuideViewport();
			const controls = (guide.controls || guide.hint).getBoundingClientRect();
			const reserved = [{ left: controls.left - 8, top: controls.top - 8, right: controls.right + 8, bottom: controls.bottom + 8 }];
			for (const parent of guide.scrollbarParents) for (const bar of getScrollbarRects(parent)) {
				reserved.push({ left: bar.left - 4, top: bar.top - 4, right: bar.right + 4, bottom: bar.bottom + 4 });
			}
			guide.reserved = reserved;
			guide.entries.forEach(entry => {
				entry.bounds = stagedTargetBounds(entry.target);
				entry.frame.hidden = entry.callout.hidden = entry.label.hidden = !entry.bounds || (guide.area !== "all" && entry.area !== guide.area);
				if (entry.bounds) Object.assign(entry.frame.style, { left: `${entry.bounds.left - 2}px`, top: `${entry.bounds.top - 2}px`, width: `${entry.bounds.right - entry.bounds.left + 4}px`, height: `${entry.bounds.bottom - entry.bounds.top + 4}px` });
			});
			if (guide.activeEntry?.callout.hidden) { setActiveEntry(null); return; }
			const shown = guide.entries.filter(entry => !entry.label.hidden), placed = [];
			const available = Math.max(60, reserved[0].top - 16);
			for (const entry of shown) {
				const best = placeStagedBox(entry.label, entry.bounds, entry.item.placement, reserved, placed, available);
				if (best) placed.push(best);
			}
			const entry = guide.activeEntry;
			if (entry) expandStagedCallout(entry, reserved);
			drawBackdrop(); drawConnector();
		}

		function drawConnector() {
			const { width: viewportWidth, height: viewportHeight } = getGuideViewport();
			if (!activeGuide) return;
			activeGuide.connectors.replaceChildren();
			const entry = activeGuide.activeEntry;
			if (!entry) return;
			const rect = getTargetBounds(entry.target); if (!rect) return;
			const bubble = entry.callout.getBoundingClientRect();
			const x = (Math.max(0, rect.left) + Math.min(viewportWidth, rect.right)) / 2, y = (Math.max(0, rect.top) + Math.min(viewportHeight, rect.bottom)) / 2;
			// 接続線が予約領域を通る場合も、操作の文字や枠を横切らせない。
			const svg = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
			const defs = svg("defs"), mask = svg("mask"), background = svg("rect"), lines = svg("g");
			mask.id = `operation-guide-${options.prefix}-connector-mask`;
			mask.setAttribute("maskUnits", "userSpaceOnUse");
			mask.setAttribute("x", "0"); mask.setAttribute("y", "0");
			mask.setAttribute("width", String(viewportWidth)); mask.setAttribute("height", String(viewportHeight));
			background.setAttribute("width", String(viewportWidth)); background.setAttribute("height", String(viewportHeight)); background.setAttribute("fill", "white"); mask.append(background);
			(activeGuide.reserved || []).forEach(r => {
				const hole = svg("rect");
				for (const [key, value] of Object.entries({ x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, fill: "black" })) hole.setAttribute(key, String(value));
				mask.append(hole);
			});
			defs.append(mask); lines.setAttribute("mask", `url(#${mask.id})`); activeGuide.connectors.append(defs, lines);
			for (const [suffix, tag] of [["connector-outline-line", "line"], ["connector-outline-dot", "circle"], ["connector-line", "line"], ["connector-dot", "circle"]]) {
				const element = document.createElementNS("http://www.w3.org/2000/svg", tag); element.classList.add(cls(suffix));
				const values = tag === "line" ? { x1: x, y1: y, x2: Math.max(bubble.left, Math.min(x, bubble.right)), y2: Math.max(bubble.top, Math.min(y, bubble.bottom)) } : { cx: x, cy: y };
				Object.entries(values).forEach(([key, value]) => element.setAttribute(key, String(value))); lines.append(element);
			}
		}

		function scheduleStagedClose() {
			const guide = activeGuide;
			if (!guide || guide.leaveTimer) return;
			guide.leaveTimer = setTimeout(() => {
				guide.leaveTimer = null;
				if (activeGuide === guide) setActiveEntry(null);
			}, 100);
		}

		function setActiveEntry(entry) {
			if (!activeGuide) return;
			clearTimeout(activeGuide.leaveTimer); activeGuide.leaveTimer = null;
			if (activeGuide.activeEntry === entry) return;
			activeGuide.activeEntry?.callout.classList.remove("is-active"); activeGuide.activeEntry?.frame.classList.remove("is-active");
			activeGuide.activeEntry = entry; activeGuide.overlay.classList.toggle("has-active-callout", !!entry);
			entry?.callout.classList.add("is-active"); entry?.frame.classList.add("is-active");
			activeGuide.entries.forEach(item => {
				item.callout.setAttribute("aria-hidden", String(item !== entry));
				item.callout.tabIndex = item === entry ? 0 : -1;
				item.label.setAttribute("aria-expanded", String(item === entry));
			});
			updateStagedGeometry();
		}
		function closeGuide() {
			requestId++; opening = false;
			if (!activeGuide) return;
			const guide = activeGuide; activeGuide = null;
			clearTimeout(guide.leaveTimer);
			for (const [type, handler] of [["pointermove", guide.pointerMoveHandler], ["pointerdown", guide.pointerDownHandler], ["click", guide.clickHandler], ["focusin", guide.focusHandler]]) document.removeEventListener(type, handler, true);
			guide.entries.forEach(entry => { entry.target.removeEventListener("pointerleave", entry.deactivate); });
			guide.controlsObserver?.disconnect();
			guide.overlay.remove();
			guide.lastFocusedElement?.focus?.({ preventScroll: true });
		}
		async function openGuide(context = "main") {
			options.beforeOpen?.();
			closeGuide(); const token = ++requestId; opening = true;
			try {
				await loadItems(); if (token !== requestId) return;
				opening = false;
				if (!createGuide(context)) status("この画面の操作ガイドは準備中です。");
			} catch (error) {
				if (token !== requestId) return;
				closeGuide(); console.warn("操作ガイドを読み込めませんでした。", error); status("操作ガイドを読み込めませんでした。通常の起動用バッチから開き直すか、ツール一式がそろっているか確認してください。");
			}
		}
		window.addEventListener("resize", updateGuideGeometry); window.addEventListener("scroll", updateGuideGeometry, true);
		window.addEventListener("keydown", event => {
			if (!activeGuide) return;
			event.stopImmediatePropagation();
			if (event.key === "Escape") { event.preventDefault(); closeGuide(); return; }
			if (event.key === "Tab") {
				event.preventDefault();
				const controls = [...activeGuide.entries.filter(entry => !entry.callout.hidden).map(entry => entry.label),
					...activeGuide.activeEntry ? [activeGuide.activeEntry.callout] : [],
					...activeGuide.toolbar?.querySelectorAll("button:not(:disabled)") || []];
				const index = controls.indexOf(document.activeElement), next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
				controls[next]?.focus({ preventScroll: true });
			} else if ((event.ctrlKey || event.metaKey) && ["s", "o", "z", "y"].includes(event.key.toLowerCase())) event.preventDefault();
		}, true);
		return { openGuide, closeGuide, loadItems, isOpen: () => opening || !!activeGuide };
	}
	window.CharacterOperationGuide = { create, getTargetBounds, getGuideViewport, getScrollbarRects, getVisibleBounds: stagedTargetBounds, appendDetailContent, placeDetailOutside };
})();
