"use strict";

/* 表示面の倍率だけを扱う純粋な計算。100%は元画像1px = 1 CSS pxです。 */
(() => {
	const MIN_PERCENT = 1;
	// 比較用URLは画像サイズ別上限より優先し、300%と400%を固定で試せます。
	const zoomTrialMatch = /(?:^\?|&)previewZoomTrial=(300|400)(?:&|$)/.exec(window.location?.search || "");
	const TRIAL_MAX_PERCENT = zoomTrialMatch ? Number(zoomTrialMatch[1]) : null;
	const MAX_PERCENT = TRIAL_MAX_PERCENT || 300;
	const ABSOLUTE_MAX_PERCENT = 1600;
	const MAX_DISPLAY_AREA = 128000000;
	const MAX_DISPLAY_EDGE = 16384;
	const BUTTON_STEP = 5;
	const STEPS_FILE = "preview-zoom-steps.txt";
	const WHEEL_MODE_KEY = "character-tools:preview-wheel-mode:v1";
	const PAGE_ZOOM_SHORTCUT_KEY = "character-tools:preview-page-zoom-shortcut:v1";
	const WHEEL_DELTA_PER_STEP = 100;
	// 元画素を観察するため、両アプリの拡大プレビューで同じ境目を使用します。
	const SHARP_ZOOM_THRESHOLD_PERCENT = 200;
	const maxPercent = (width, height) => {
		if (TRIAL_MAX_PERCENT !== null || !(width > 0 && height > 0)
			|| !Number.isFinite(width) || !Number.isFinite(height)) return MAX_PERCENT;
		const areaLimit = 100 * Math.sqrt(MAX_DISPLAY_AREA / width / height);
		const edgeLimit = 100 * MAX_DISPLAY_EDGE / Math.max(width, height);
		const roundedLimit = Math.floor(Math.min(ABSOLUTE_MAX_PERCENT, areaLimit, edgeLimit) / 100) * 100;
		// 既存の300%は維持し、表示面積と長辺はそれを超える拡張の目安にします。
		return Math.max(MAX_PERCENT, roundedLimit);
	};
	const clampPercent = (percent, width, height) =>
		Math.max(MIN_PERCENT, Math.min(maxPercent(width, height), percent));
	const fitPercent = (width, height, viewportWidth, viewportHeight, padding) => {
		if (!(width > 0 && height > 0 && viewportWidth > 0 && viewportHeight > 0)) return MIN_PERCENT;
		const scale = Math.min(
			(viewportWidth - padding) / width,
			(viewportHeight - padding) / height,
			maxPercent(width, height) / 100
		);
		return clampPercent(Math.floor(scale * 100), width, height);
	};
	const scaledSize = (width, height, percent) => ({
		width: Math.max(1, Math.round(width * percent / 100)),
		height: Math.max(1, Math.round(height * percent / 100))
	});
	const parseSteps = text => [...new Set(String(text).split(/\r?\n/)
		.map(line => line.trim())
		.filter(line => line && !/^[;#]/.test(line) && /^\d+(?:\.\d{1,2})?$/.test(line))
		.map(Number)
		.filter(value => value >= MIN_PERCENT && value <= ABSOLUTE_MAX_PERCENT))]
		.sort((a, b) => a - b);
	const loadSteps = async source => {
		if (!source?.readText) return [];
		try { return parseSteps(await source.readText(STEPS_FILE)); }
		catch { return []; } // 任意ファイル。欠落・読込不可なら既定刻みを使います。
	};
	const nextStagePercent = (current, direction, steps, maximum) => {
		if (!Number.isFinite(current) || !Number.isFinite(maximum) || !direction) return current;
		const allowed = Array.isArray(steps)
			? steps.filter(value => Number.isFinite(value) && value >= MIN_PERCENT && value <= maximum)
			: [];
		// 画像別上限で有効な段階が2件未満なら従来の5ポイント刻みへ戻します。
		if (allowed.length < 2) return Math.max(MIN_PERCENT, Math.min(maximum,
			Math.round(current) + Math.sign(direction) * BUTTON_STEP));
		if (direction > 0) return allowed.find(value => value > current + 0.000001) ?? current;
		return allowed.findLast(value => value < current - 0.000001) ?? current;
	};
	const nextTenPointPercent = (current, direction, maximum) => {
		if (!Number.isFinite(current) || !Number.isFinite(maximum) || !direction) return current;
		const next = direction > 0
			? (Math.floor(current / 10) + 1) * 10
			: (Math.ceil(current / 10) - 1) * 10;
		return Math.max(MIN_PERCENT, Math.min(maximum, next));
	};
	const nextIntegerPercent = (current, direction, maximum) => {
		if (!Number.isFinite(current) || !Number.isFinite(maximum) || !direction) return current;
		const next = direction > 0 ? Math.floor(current) + 1 : Math.ceil(current) - 1;
		return Math.max(MIN_PERCENT, Math.min(maximum, next));
	};
	const consumeWheelSteps = delta => {
		const count = Math.trunc(Math.abs(delta) / WHEEL_DELTA_PER_STEP);
		const steps = Math.sign(delta) * Math.min(count, 3);
		return { steps, remainder: count > 3 ? 0 : delta - steps * WHEEL_DELTA_PER_STEP };
	};
	const pageZoomDirection = event => {
		if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
			|| event.shiftKey || event.isComposing) return 0;
		// keyはNumLockオフのテンキーをPageUp/Down、オンのテンキーを数字として区別します。
		return event.key === "PageUp" ? 1 : event.key === "PageDown" ? -1 : 0;
	};
	class WheelModeStore {
		constructor(options = {}) {
			try { this.storage = options.storage ?? window.localStorage; }
			catch { this.storage = null; }
			this.eventTarget = options.eventTarget ?? window;
			this.mode = "stages";
			this.listeners = new Set();
			this.onStorage = event => {
				if (event.key !== WHEEL_MODE_KEY || event.storageArea !== this.storage) return;
				this.mode = event.newValue === "ten-point" ? "ten-point" : "stages";
				this.listeners.forEach(listener => listener(this.mode));
			};
			this.eventTarget?.addEventListener?.("storage", this.onStorage);
		}
		restore() {
			try { this.mode = this.storage?.getItem(WHEEL_MODE_KEY) === "ten-point" ? "ten-point" : "stages"; return null; }
			catch (error) { this.mode = "stages"; return error; }
		}
		setMode(mode) {
			this.mode = mode === "ten-point" ? "ten-point" : "stages";
			let error = null;
			try {
				if (!this.storage) throw new Error("ブラウザ保存領域を利用できません。");
				this.storage.setItem(WHEEL_MODE_KEY, this.mode);
			}
			catch (caught) { error = caught; }
			this.listeners.forEach(listener => listener(this.mode));
			return error;
		}
		subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
		dispose() { this.eventTarget?.removeEventListener?.("storage", this.onStorage); this.listeners.clear(); }
	}
	class PageZoomShortcutStore {
		constructor(options = {}) {
			try { this.storage = options.storage ?? window.localStorage; }
			catch { this.storage = null; }
			this.eventTarget = options.eventTarget ?? window;
			this.enabled = false;
			this.listeners = new Set();
			this.onStorage = event => {
				if (event.key !== PAGE_ZOOM_SHORTCUT_KEY || event.storageArea !== this.storage) return;
				this.enabled = event.newValue === "true";
				this.listeners.forEach(listener => listener(this.enabled));
			};
			this.eventTarget?.addEventListener?.("storage", this.onStorage);
		}
		restore() {
			try { this.enabled = this.storage?.getItem(PAGE_ZOOM_SHORTCUT_KEY) === "true"; return null; }
			catch (error) { this.enabled = false; return error; }
		}
		setEnabled(enabled) {
			this.enabled = enabled === true;
			let error = null;
			try {
				if (!this.storage) throw new Error("ブラウザ保存領域を利用できません。");
				this.storage.setItem(PAGE_ZOOM_SHORTCUT_KEY, String(this.enabled));
			}
			catch (caught) { error = caught; }
			this.listeners.forEach(listener => listener(this.enabled));
			return error;
		}
		subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
		dispose() { this.eventTarget?.removeEventListener?.("storage", this.onStorage); this.listeners.clear(); }
	}
	window.CharacterPreviewZoom = Object.freeze({
		MIN_PERCENT, MAX_PERCENT, TRIAL_MAX_PERCENT, BUTTON_STEP, SHARP_ZOOM_THRESHOLD_PERCENT,
		STEPS_FILE, WHEEL_MODE_KEY, PAGE_ZOOM_SHORTCUT_KEY, WHEEL_DELTA_PER_STEP, WheelModeStore, PageZoomShortcutStore,
		maxPercent, clampPercent, fitPercent, scaledSize, parseSteps, loadSteps,
		nextStagePercent, nextTenPointPercent, nextIntegerPercent, consumeWheelSteps, pageZoomDirection
	});
})();
