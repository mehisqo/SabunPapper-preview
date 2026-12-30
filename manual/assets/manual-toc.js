/* 目次の幅と固定状態は、開いているページ内で保持する。 */
(() => {
	"use strict";

	const root = document.documentElement;
	const sidebar = document.querySelector(".manual-sidebar");
	const main = document.getElementById("manual-main");
	const narrow = matchMedia("(max-width: 54rem)");
	const minimumWidth = 240;
	const maximumWidth = 480;
	let preferredWidth = 304;
	let pinned = true;
	let opened = false;

	const toggle = document.createElement("button");
	toggle.className = "toc-action toc-toggle";
	toggle.type = "button";
	toggle.setAttribute("aria-controls", sidebar.id);

	const locationBar = document.createElement("div");
	locationBar.className = "manual-location";
	const chapterName = document.createElement("span");
	chapterName.className = "manual-location-chapter";
	const shortChapter = document.createElement("span");
	shortChapter.className = "manual-location-short";
	const separator = document.createElement("span");
	separator.textContent = "›";
	separator.setAttribute("aria-hidden", "true");
	const itemName = document.createElement("span");
	itemName.className = "manual-location-item";
	locationBar.append(toggle, chapterName, shortChapter, separator, itemName);

	const actions = document.createElement("div");
	actions.className = "toc-actions";
	const pin = document.createElement("button");
	pin.className = "toc-action toc-pin";
	pin.type = "button";
	actions.append(pin);

	const resizer = document.createElement("div");
	resizer.className = "toc-resizer";
	resizer.tabIndex = 0;
	resizer.setAttribute("role", "separator");
	resizer.setAttribute("aria-label", "目次の幅");
	resizer.setAttribute("aria-orientation", "vertical");
	resizer.setAttribute("aria-controls", sidebar.id);
	resizer.setAttribute("aria-valuemin", String(minimumWidth));

	const scroll = document.createElement("div");
	scroll.className = "toc-scroll";
	while (sidebar.firstChild) scroll.append(sidebar.firstChild);
	sidebar.append(actions, resizer, scroll);
	main.prepend(locationBar);

	// 現在地の名前と階層は、目次の並びから取得する。
	const entries = [...scroll.querySelectorAll('a[href^="#"]')].map(link => {
		const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
		const heading = document.getElementById(target?.getAttribute("aria-labelledby")) || target;
		const chapter = link.closest(".manual-toc-group")?.querySelector(".manual-toc-title a") || link;
		return { link, target, heading, chapter };
	}).filter(entry => entry.heading);
	let currentEntry;
	let scrollFrame = 0;
	let destinationScrollY = null;

	function revealCurrentLink() {
		if (!currentEntry || sidebar.hidden) return;
		const link = currentEntry.link.getBoundingClientRect();
		const view = scroll.getBoundingClientRect();
		if (link.top < view.top) scroll.scrollTop += link.top - view.top;
		else if (link.bottom > view.bottom) scroll.scrollTop += link.bottom - view.bottom;
	}

	function showLocation(entry) {
		if (entry === currentEntry) return;
		currentEntry?.link.removeAttribute("aria-current");
		currentEntry = entry;
		entry.link.setAttribute("aria-current", "location");
		const chapter = entry.chapter.textContent.trim();
		const item = entry.link !== entry.chapter ? entry.link.textContent.trim() : "";
		const number = chapter.match(/^(\d+)．/)?.[1];
		chapterName.textContent = chapter;
		shortChapter.textContent = number && item ? `${number}章` : chapter;
		separator.hidden = itemName.hidden = !item;
		itemName.textContent = item;
		locationBar.title = item ? `${chapter} › ${item}` : chapter;
		revealCurrentLink();
	}

	function updateLocation() {
		scrollFrame = 0;
		if (destinationScrollY !== null && Math.abs(window.scrollY - destinationScrollY) < 1) return;
		destinationScrollY = null;
		const edge = locationBar.getBoundingClientRect().bottom + 1;
		showLocation(entries.findLast(entry => entry.heading.getBoundingClientRect().top <= edge) || entries[0]);
	}

	function scheduleLocationUpdate() {
		if (!scrollFrame) scrollFrame = requestAnimationFrame(updateLocation);
	}

	function updateLocationFromLink(align = false) {
		const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
		if (!target || !main.contains(target)) {
			destinationScrollY = null;
			scheduleLocationUpdate();
			return;
		}
		if (align) target.scrollIntoView({ block: "start" });
		const top = target.getBoundingClientRect().top;
		const padding = parseFloat(getComputedStyle(root).scrollPaddingTop);
		const margin = parseFloat(getComputedStyle(target).scrollMarginTop);
		const atPageEnd = window.scrollY + window.innerHeight >= root.scrollHeight - 1;
		// 履歴移動でハッシュと表示位置が離れているときは、表示位置を優先する。
		if (!align && Math.abs(top - padding - margin) > 2 && !(atPageEnd && top >= padding && top < innerHeight)) {
			destinationScrollY = null;
			scheduleLocationUpdate();
			return;
		}
		const entry = entries.find(item => item.target === target) || entries.findLast(item =>
			item.heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING);
		// 短い節やページ末尾へのリンクでは、見出しが上端まで届かなくても移動先を表示する。
		destinationScrollY = window.scrollY;
		showLocation(entry || entries[0]);
	}

	function isCollapsed() {
		return narrow.matches || !pinned;
	}

	function widthLimit() {
		return Math.max(minimumWidth, Math.min(maximumWidth, Math.floor(innerWidth * 0.45)));
	}

	function visibleWidth(value) {
		return Math.max(minimumWidth, Math.min(widthLimit(), Math.round(value)));
	}

	function updateWidth() {
		const width = visibleWidth(preferredWidth);
		root.style.setProperty("--toc-width", `${width}px`);
		resizer.setAttribute("aria-valuemax", String(widthLimit()));
		resizer.setAttribute("aria-valuenow", String(width));
	}

	function setWidth(value) {
		preferredWidth = visibleWidth(value);
		updateWidth();
	}

	function updateToc() {
		const collapsed = isCollapsed();
		root.classList.toggle("toc-collapsed", collapsed);
		sidebar.hidden = collapsed && !opened;
		toggle.hidden = !collapsed;
		toggle.setAttribute("aria-expanded", String(collapsed && opened));
		toggle.textContent = opened ? "目次を閉じる" : "目次";
		pin.textContent = narrow.matches ? "閉じる" : collapsed ? "左側に固定" : "目次を畳む";
		resizer.hidden = collapsed;
		revealCurrentLink();
		scheduleLocationUpdate();
	}

	function closeToc(returnFocus) {
		opened = false;
		updateToc();
		if (returnFocus) toggle.focus();
	}

	toggle.addEventListener("click", () => {
		if (opened) {
			closeToc(true);
			return;
		}
		opened = true;
		updateToc();
		pin.focus();
	});

	pin.addEventListener("click", () => {
		if (narrow.matches) {
			closeToc(true);
			return;
		}
		pinned = !pinned;
		opened = false;
		updateToc();
		(pinned ? pin : toggle).focus();
	});

	sidebar.addEventListener("click", event => {
		const link = event.target.closest('a[href^="#"]');
		if (!isCollapsed() || !link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
		const destination = document.getElementById(decodeURIComponent(link.hash.slice(1)));
		closeToc(!destination);
		if (destination) {
			if (!destination.hasAttribute("tabindex")) destination.setAttribute("tabindex", "-1");
			destination.focus({ preventScroll: true });
		}
	});

	document.addEventListener("keydown", event => {
		if (event.key === "Escape" && opened) {
			event.preventDefault();
			closeToc(true);
		}
	});

	document.addEventListener("pointerdown", event => {
		if (opened && !sidebar.contains(event.target) && !toggle.contains(event.target)) {
			closeToc(sidebar.contains(document.activeElement));
		}
	});

	document.addEventListener("focusin", event => {
		if (opened && !sidebar.contains(event.target) && event.target !== toggle) closeToc(false);
	});

	resizer.addEventListener("keydown", event => {
		const width = visibleWidth(preferredWidth);
		switch (event.key) {
			case "Home": setWidth(minimumWidth); break;
			case "End": setWidth(widthLimit()); break;
			case "ArrowLeft": setWidth(width - 16); break;
			case "ArrowRight": setWidth(width + 16); break;
			default: return;
		}
		event.preventDefault();
	});

	resizer.addEventListener("pointerdown", event => {
		if (event.button !== 0 || !event.isPrimary) return;
		resizer.focus();
		resizer.setPointerCapture(event.pointerId);
		root.classList.add("toc-dragging");
		event.preventDefault();
	});
	resizer.addEventListener("pointermove", event => {
		if (!isCollapsed() && resizer.hasPointerCapture(event.pointerId)) setWidth(event.clientX);
	});
	function finishResize() {
		root.classList.remove("toc-dragging");
	}
	resizer.addEventListener("lostpointercapture", finishResize);
	resizer.addEventListener("pointercancel", finishResize);

	narrow.addEventListener("change", () => {
		const focus = document.activeElement;
		opened = false;
		finishResize();
		updateWidth();
		updateToc();
		if (isCollapsed() && sidebar.contains(focus)) toggle.focus();
		else if (!isCollapsed() && focus === toggle) pin.focus();
	});
	window.addEventListener("resize", () => {
		updateWidth();
		scheduleLocationUpdate();
	});
	window.addEventListener("scroll", scheduleLocationUpdate, { passive: true });
	window.addEventListener("hashchange", () => updateLocationFromLink());
	document.addEventListener("click", event => {
		const link = event.target.closest('a[href^="#"]');
		// 同じハッシュへの再移動は hashchange が発生しない。
		if (link && link.hash === window.location.hash && event.button === 0
			&& !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
			requestAnimationFrame(() => updateLocationFromLink());
		}
	});
	root.classList.add("toc-enhanced");
	updateWidth();
	updateToc();
	updateLocationFromLink(true);
})();
