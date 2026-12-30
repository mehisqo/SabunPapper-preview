"use strict";

// 通常のchangeを保ち、マウス左ドラッグだけをグループ単位の塗る操作にする。
(() => {
	const bindings = new WeakMap();
	let gesture = null, suppressClick = false;
	function resolve(target) {
		const input = target.closest?.('input[type="checkbox"]') || target.closest?.("label")?.querySelector('input[type="checkbox"]');
		if (!input || input.disabled || input.closest("[inert]") || !input.getClientRects().length) return null;
		const binding = bindings.get(input);
		return binding ? {input, binding} : null;
	}
	function finish(event) {
		if (!gesture || (event?.pointerId !== undefined && event.pointerId !== gesture.id)) return;
		const completed = gesture; gesture = null;
		if (event?.type === "pointerup" && !completed.dragged && completed.value) completed.first.onClickComplete?.();
		setTimeout(() => { suppressClick = false; }, 0);
	}
	document.addEventListener("pointerdown", event => {
		if (event.button !== 0 || event.pointerType !== "mouse") return;
		const hit = resolve(event.target); if (!hit) return;
		event.preventDefault(); suppressClick = true;
		const {input, binding} = hit;
		gesture = {id:event.pointerId, group:binding.group, value:!input.checked, first:binding,
			seen:new Set([binding.key]), dragged:false, startX:event.clientX, startY:event.clientY, x:event.clientX, y:event.clientY};
		input.focus(); input.checked = gesture.value; binding.onPaint(gesture.value);
	});
	document.addEventListener("pointermove", event => {
		if (!gesture || event.pointerId !== gesture.id) return;
		if (!(event.buttons & 1)) { finish(); return; }
		if (Math.hypot(event.clientX-gesture.startX,event.clientY-gesture.startY) >= 5) gesture.dragged = true;
		const {x,y} = gesture, dx=event.clientX-x, dy=event.clientY-y;
		const steps = Math.max(1,Math.ceil(Math.hypot(dx,dy)/4));
		for (let step=1; step<=steps; step++) {
			const hit = resolve(document.elementFromPoint(x+dx*step/steps,y+dy*step/steps) || {});
			if (!hit || hit.binding.group !== gesture.group || gesture.seen.has(hit.binding.key)) continue;
			gesture.dragged = true; gesture.seen.add(hit.binding.key);
			hit.input.checked = gesture.value; hit.binding.onPaint(gesture.value);
		}
		gesture.x=event.clientX; gesture.y=event.clientY;
	});
	document.addEventListener("click", event => {
		if (suppressClick && event.detail > 0 && resolve(event.target)) event.preventDefault();
	}, true);
	document.addEventListener("pointerup", finish);
	document.addEventListener("pointercancel", finish);
	window.addEventListener("blur", () => finish());
	document.addEventListener("visibilitychange", () => { if (document.hidden) finish(); });
	window.CheckboxPaint = {bind(input, binding) { bindings.set(input,binding); }};
})();
