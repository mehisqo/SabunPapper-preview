"use strict";

/* エディター固有の画面定義・代表レイヤー選択と、共通ガイドの接続。 */
(() => {
	const roots = {
		main: () => [document.querySelector(".app-shell")],
		"preview-dialog": () => [document.getElementById("preview-dialog")],
		"preview-display-settings": () => [document.getElementById("editor-preview-display-settings-panel")]
	};
	const area = (id, label, selector) => ({ id, label, roots: () => [...document.querySelectorAll(selector)] });
	function layerViewport() {
		const panel = document.getElementById("editor-layout");
		if (!panel || !panel.getClientRects().length) return null;
		const r = panel.getBoundingClientRect();
		return { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(innerWidth, r.right), bottom: Math.min(innerHeight, r.bottom) };
	}
	function visibleArea(r, view) {
		return Math.max(0, Math.min(r.right, view.right) - Math.max(r.left, view.left))
			* Math.max(0, Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top));
	}
	function selectLayerCard(view) {
		if (!view) return null;
		const cards = [...document.querySelectorAll("#layers-list .layer-card")].map(card => {
			const r = card.getBoundingClientRect();
			return { card, area: visibleArea(r, view), whole: r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom,
				distance: Math.hypot((r.left + r.right - view.left - view.right) / 2, (r.top + r.bottom - view.top - view.bottom) / 2) };
		}).filter(item => item.area > 0);
		const whole = cards.filter(item => item.whole);
		return (whole.length ? whole.sort((a, b) => a.distance - b.distance) : cards.sort((a, b) => b.area - a.area))[0]?.card || null;
	}
	let temporaryGuide;
	const help = window.CharacterOperationGuide.create({
		beforeOpen: () => temporaryGuide?.stop(),
		prefix: "editor", file: "editor-help.json",
		roots: context => roots[context]?.() || [],
		areas: [area("menu", "メインメニュー", ".command-bar, #editor-project-start"), area("settings", "キャラクター設定", "#settings-panel"),
			area("layers", "レイヤー設定", "#editor-layout"), area("navigator", "レイヤーリスト", "#layer-navigator")],
		targets: context => {
			return (roots[context]?.() || []).filter(Boolean).flatMap(root => [...root.querySelectorAll("[data-help-key]")])
				.filter(target => !target.closest(".layer-card"));
		},
		representativeTargets: context => {
			const view = context === "main" ? layerViewport() : null, card = selectLayerCard(view);
			if (!card) return [];
			const parts = [...card.querySelectorAll(".part-item")];
			const part = parts.find(item => window.CharacterOperationGuide.getVisibleBounds(item)) || parts[0];
			return [...card.querySelectorAll("[data-help-key]")].filter(target => {
				const item = target.closest(".part-item");
				return !item || item === part;
			});
		},
		setStatus: message => { const status = document.getElementById("validation-message"); if (status) status.textContent = message; }
	});
	function temporaryContext() {
		const dialogs = [...document.querySelectorAll("dialog[open]")];
		const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("dialog[open]") || dialogs.at(-1);
		const preview = document.getElementById("preview-dialog"), panel = document.getElementById("editor-preview-display-settings-panel");
		if (top && top !== preview) return null;
		if (!panel.hidden && panel.getClientRects().length && (!top || top.contains(panel))) return { context: "preview-display-settings", host: panel };
		return top ? { context: "preview-dialog", host: preview } : { context: "main", host: document.body };
	}
	temporaryGuide = window.CharacterTemporaryGuide.create({
		guide: help, context: temporaryContext,
		targets: context => roots[context]().filter(Boolean).flatMap(root => [...root.querySelectorAll("[data-help-key]")])
			.filter(target => !target.closest("[data-help-context]") || target.closest("[data-help-context]").dataset.helpContext === context),
		canStart: () => {
			const editor = window.configEditor;
			return !!editor && editor.editorProjectScreenState !== "loading"
				&& !editor.projectBusy && !editor.projectFileBusy && !editor.isLoadingCharacterFolder && !editor.characterChangePending
				&& !editor.partImageImportBusy && !editor.partLinkAuditBusy && !editor.editorPreviewDisplayBusy
				&& !editor.editorPreviewPanDrag && !editor.editorPreviewPanPending && !editor.endDockResize && editor.draggedCentralLayerIndex === undefined && editor.draggedLayerIndex === undefined && !editor.draggedPart;
		},
		previewSurface: document.querySelector(".preview-dialog-view"), previewTarget: document.getElementById("editor-preview-guide-target"),
		setStatus: message => { const status = document.getElementById("validation-message"); if (status) status.textContent = message; }
	});
	window.CharacterEditorTemporaryGuide = temporaryGuide;
	window.addEventListener("DOMContentLoaded", () => {
		document.getElementById("open-editor-help")?.addEventListener("click", () => help.openGuide("main"));
		document.getElementById("open-editor-preview-help")?.addEventListener("click", () => help.openGuide("preview-dialog"));
		document.getElementById("open-editor-preview-display-settings-help")?.addEventListener("click", () => help.openGuide("preview-display-settings"));
		document.getElementById("preview-dialog")?.addEventListener("close", () => {
			if (document.querySelector("#preview-dialog .editor-help-overlay")) help.closeGuide();
		});
	});
	window.CharacterEditorHelp = help;
})();
