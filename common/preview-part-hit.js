"use strict";
/* アプリ非依存の原寸座標・1bitアルファ判定。 */
window.CharacterPreviewPartHit = {
	point(rect, width, height, clientX, clientY) {
		if (!(rect.width > 0 && rect.height > 0) || clientX < rect.left || clientY < rect.top || clientX >= rect.left + rect.width || clientY >= rect.top + rect.height) return null;
		return { x: Math.floor((clientX - rect.left) * width / rect.width), y: Math.floor((clientY - rect.top) * height / rect.height) };
	},
	find(entries, width, x, y) {
		const index = y * width + x;
		for (let i = entries.length - 1; i >= 0; i--) if (entries[i].bits[index >> 3] & (1 << (index & 7))) return entries[i];
		return null;
	},
	async mask(image, width, height, isCurrent) {
		const bits = new Uint8Array(Math.ceil(width * height / 8));
		const work = document.createElement("canvas"); work.width = width; work.height = Math.min(128, height);
		const context = work.getContext("2d", { willReadFrequently: true });
		try {
			for (let y = 0; y < height; y += work.height) {
				if (!isCurrent()) return null;
				const rows = Math.min(work.height, height - y);
				context.clearRect(0, 0, width, work.height);
				// 両アプリとも左上起点の原寸配置で、帯の範囲だけ読み取ります。
				context.drawImage(image, 0, -y);
				const data = context.getImageData(0, 0, width, rows).data;
				for (let p = 0; p < width * rows; p++) if (data[p * 4 + 3]) {
					const index = y * width + p; bits[index >> 3] |= 1 << (index & 7);
				}
				await new Promise(resolve => setTimeout(resolve, 0));
			}
			return isCurrent() ? bits : null;
		} finally { work.width = work.height = 1; }
	}
};
