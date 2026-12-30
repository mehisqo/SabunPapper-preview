"use strict";

/* キャラクターの合成寸法。画像の取得とUIは各アプリに置きます。 */
(function(root) {
const api = Object.freeze({
	validate(size) {
		if (!size || typeof size !== "object" || Array.isArray(size) ||
			![size.width, size.height].every(value => Number.isInteger(value) && value > 0 && value <= 16384) ||
			size.width * size.height > 67108864) {
			throw new Error("キャンバスの幅・高さは1～16384の整数、面積は67108864px以下で指定してください。");
		}
		return { width:size.width, height:size.height };
	},
	fromImages(entries) {
		let candidate = null;
		for (const { image, file } of entries) {
			const width = image?.naturalWidth, height = image?.naturalHeight;
			if (!(width > 0 && height > 0)) continue;
			if (!candidate || width * height > candidate.width * candidate.height) candidate = { width, height, file };
		}
		if (candidate) this.validate(candidate);
		return candidate;
	}
});
if (typeof module !== "undefined" && module.exports) module.exports = api;
root.CharacterCanvasSize = api;
})(typeof window !== "undefined" ? window : globalThis);
