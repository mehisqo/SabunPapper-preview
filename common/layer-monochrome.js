"use strict";

// レイヤー単色表示に共通する色割り当て、ピクセル変換、保存状態。
(function (root) {
	const PALETTE = Object.freeze([
		"#e45858", "#3d94dc", "#45ad6d", "#e6a237", "#9a67d3", "#dc6fa9",
		"#31aeb3", "#9ca238", "#cc733b", "#6274cc", "#489581", "#be4f85",
		"#a83242", "#276486", "#677c24", "#bd9331", "#7750a6", "#b786a6",
		"#277f89", "#c3b44d", "#a94f29", "#93a6de", "#80be99", "#e9b390"
	]);
	const STORAGE_KEY = "character-tools:layer-colors:v1";

	function hashId(id) {
		let hash = 7;
		for (let i = 0; i < id.length; i++) hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0;
		return hash;
	}

	function validIndex(index) {
		return Number.isInteger(index) && index >= 0 && index < PALETTE.length;
	}

	function assignColors(ids, previous = {}) {
		const uniqueIds = [...new Set(ids)];
		const entries = uniqueIds.filter(id => Object.hasOwn(previous, id) && validIndex(previous[id]))
			.map(id => [id, previous[id]]);
		const assigned = Object.fromEntries(entries);
		const used = new Set(Object.values(assigned));

		uniqueIds.forEach((id, position) => {
			if (Object.hasOwn(assigned, id)) return;
			const unused = PALETTE.map((_, index) => index).filter(index => !used.has(index));
			let candidates = unused;
			if (!candidates.length) {
				const distances = PALETTE.map((_, color) => Math.min(...uniqueIds.map((other, index) =>
					assigned[other] === color ? Math.abs(position - index) : Infinity)));
				const largestDistance = Math.max(...distances);
				candidates = distances.map((distance, index) => distance === largestDistance ? index : -1)
					.filter(index => index >= 0);
			}
			Object.defineProperty(assigned, id, {
				value: candidates[hashId(id) % candidates.length],
				enumerable: true,
				writable: true,
				configurable: true
			});
			used.add(assigned[id]);
		});
		return assigned;
	}

	function colorizePixels(pixels, colorHex, opaque = false) {
		const red = parseInt(colorHex.slice(1, 3), 16);
		const green = parseInt(colorHex.slice(3, 5), 16);
		const blue = parseInt(colorHex.slice(5, 7), 16);
		const result = new Uint8ClampedArray(pixels);
		for (let i = 0; i < result.length; i += 4) {
			if (result[i + 3] === 0) continue;
			result[i] = red;
			result[i + 1] = green;
			result[i + 2] = blue;
			if (opaque) result[i + 3] = 255;
		}
		return result;
	}

	class ColorAssignmentStore {
		constructor({ storage } = {}) {
			this.storage = storage;
			this.memory = {};
			this.storageFailed = false;
			this.lastReadSerialized = null;
			this.storageKey = STORAGE_KEY;
		}

		getStorage() {
			if (this.storage) return this.storage;
			return root.localStorage;
		}

		read() {
			if (this.storageFailed) return this.memory;
			try {
				const value = this.getStorage().getItem(STORAGE_KEY);
				this.lastReadSerialized = value;
				if (value === null) return {};
				const parsed = JSON.parse(value);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
			} catch (_) {
				// Storage can be blocked (including access to the localStorage getter).
			}
			return this.memory;
		}

		get(scope, ids, { prune = false } = {}) {
			const all = this.read();
			const previous = Object.hasOwn(all, scope) && all[scope] && typeof all[scope] === "object" && !Array.isArray(all[scope])
				? all[scope] : {};
			const requested = [...new Set(ids)];
			const effectiveIds = prune ? requested : [...new Set([...Object.keys(previous), ...requested])];
			const next = assignColors(effectiveIds, previous);
			const result = Object.fromEntries(requested.map(id => [id, next[id]]));
			this.memory = Object.assign({}, all, { [scope]: next });
			try {
				const serialized = JSON.stringify(this.memory);
				if (!this.storageFailed && serialized !== this.lastReadSerialized) {
					this.getStorage().setItem(STORAGE_KEY, serialized);
				}
			} catch (_) {
				this.storageFailed = true;
			}
			return result;
		}
	}

	const api = { PALETTE, assignColors, colorizePixels, ColorAssignmentStore };
	root.CharacterLayerMonochrome = api;
	if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
