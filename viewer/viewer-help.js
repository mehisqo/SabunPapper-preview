"use strict";

/* ビューアー固有の画面・エリア定義と、共通ガイドの接続。 */
(() => {
	const roots = {
		main: () => [...document.querySelectorAll('[data-help-context="main"]')],
		"parts-preset-manager": () => [document.getElementById("parts-preset-manager-dialog")],
		"output-preset-manager": () => [document.getElementById("output-preset-manager-dialog")],
		"image-filename-rules": () => [document.getElementById("image-filename-rules-dialog")],
		"png-batch": () => [document.getElementById("png-batch-dialog")],
		"preview-display-settings": () => [document.getElementById("preview-display-settings-panel")]
	};
	const area = (id, label, selector) => ({ id, label, roots: () => [...document.querySelectorAll(selector)] });
	// 右パネルで見えている代表カードを1枚選ぶ。未選択なら共通側から再確認される。
	function selectPartsCard() {
		const panel = document.querySelector(".right-dock .dock-body");
		if (!panel?.getClientRects().length) return null;
		const r = panel.getBoundingClientRect();
		const view = { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(innerWidth, r.right), bottom: Math.min(innerHeight, r.bottom) };
		if (view.right <= view.left || view.bottom <= view.top) return null;
		const cards = [...panel.querySelectorAll(".category-card")].map(card => {
			const rect = card.getBoundingClientRect();
			return { card, area: Math.max(0, Math.min(rect.right, view.right) - Math.max(rect.left, view.left)) * Math.max(0, Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top)),
				whole: rect.left >= view.left && rect.right <= view.right && rect.top >= view.top && rect.bottom <= view.bottom,
				distance: Math.hypot((rect.left + rect.right - view.left - view.right) / 2, (rect.top + rect.bottom - view.top - view.bottom) / 2) };
		}).filter(item => item.area > 0);
		const whole = cards.filter(item => item.whole);
		return (whole.length ? whole.sort((a, b) => a.distance - b.distance) : cards.sort((a, b) => b.area - a.area || a.distance - b.distance))[0]?.card || null;
	}
	let temporaryGuide;
	const help = window.CharacterOperationGuide.create({
		beforeOpen: () => temporaryGuide?.stop(),
		prefix: "viewer", file: "viewer-help.json", roots: context => roots[context]?.() || [],
		areas: [area("menu", "メインメニュー", ".command-bar, #project-start"), area("output", "出力設定", ".left-dock"),
			area("preview", "合成プレビュー", ".center-panel"), area("parts", "右パネル", ".right-dock")],
		targets: context => {
			return (roots[context]?.() || []).filter(Boolean).flatMap(root => [...root.querySelectorAll("[data-help-key]")])
				.filter(target => context !== "main" || !target.closest(".category-card"));
		},
		representativeTargets: context => {
			const card = context === "main" ? selectPartsCard() : null;
			return card ? [...card.querySelectorAll("[data-help-key]")] : [];
		},
		setStatus: message => { const status = document.getElementById("status"); if (status) status.textContent = message; }
	});
	function temporaryContext() {
		const dialogs = [...document.querySelectorAll("dialog[open]")];
		const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("dialog[open]") || dialogs.at(-1);
		if (top) return Object.keys(roots).filter(key => key !== "main").map(context => ({ context, host: roots[context]()[0] })).find(screen => screen.host === top) || null;
		const panel = document.getElementById("preview-display-settings-panel");
		return !panel.hidden ? { context: "preview-display-settings", host: panel } : { context: "main", host: document.body };
	}
	temporaryGuide = window.CharacterTemporaryGuide.create({
		guide: help, context: temporaryContext,
		targets: context => roots[context]().filter(Boolean).flatMap(root => [...root.querySelectorAll("[data-help-key]")])
			.filter(target => !target.closest("[data-help-context]") || target.closest("[data-help-context]").dataset.helpContext === context),
		canStart: () => {
			const loader = window.characterLoader, viewer = loader?.viewer;
			return !!viewer && !loader.busy && !viewer.imageExportBusy && !viewer.pngBatchJob && !viewer.autoCropBusy
				&& !viewer.imageFilenameTransferBusy && !viewer.settingsTransferBusy && !viewer.previewDisplayBusy && !viewer.previewPanDrag && !viewer.previewPanPending && !viewer.cropDrag && !viewer.endDockResize
				&& !document.querySelector(".viewer-shell[inert]");
		},
		previewSurface: document.getElementById("preview-guide-target").parentElement, previewTarget: document.getElementById("preview-guide-target"),
		setStatus: message => { const status = document.getElementById("status"); if (status) status.textContent = message; }
	});
	window.CharacterViewerTemporaryGuide = temporaryGuide;
	window.addEventListener("DOMContentLoaded", () => {
		for (const [id, context] of [
			["open-main-help", "main"], ["open-parts-preset-manager-help", "parts-preset-manager"],
			["open-output-preset-manager-help", "output-preset-manager"], ["open-image-filename-rules-help", "image-filename-rules"],
			["open-png-batch-help", "png-batch"], ["open-preview-display-settings-help", "preview-display-settings"]
		]) document.getElementById(id)?.addEventListener("click", () => help.openGuide(context));
	});
	window.CharacterViewerHelp = help;
})();
