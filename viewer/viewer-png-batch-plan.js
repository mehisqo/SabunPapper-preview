"use strict";

// PNG組み合わせの計画・番号。DOM、画像生成、設定保存には触れません。
(() => {
	function layout(config) {
		return [...(config?.layers || [])].reverse().map(layer => ({
			id: layer.id, name: layer.name,
			offset: layer.allowNone ? 1 : 0,
			count: layer.files.length + (layer.allowNone ? 1 : 0),
			defaultIndex: Number.isInteger(layer.defaultIndex) ? layer.defaultIndex : (layer.allowNone ? -1 : 0)
		}));
	}

	function numberFor(layers, selected) {
		let total = 1n, index = 1n;
		const excludedLayerIds = [];
		for (const layer of layers) {
			if (!layer.count) { excludedLayerIds.push(layer.id); continue; }
			const value = selected[layer.id] ?? layer.defaultIndex;
			const position = value + layer.offset;
			if (!Number.isInteger(value) || position < 0 || position >= layer.count) {
				throw new Error(`レイヤー「${layer.name}」のパーツ選択が範囲外です。`);
			}
			index += BigInt(position) * total;
			total *= BigInt(layer.count);
		}
		return { total, index, value: String(index).padStart(String(total).length, "0"), excludedLayerIds };
	}

	Object.assign(window.CharacterViewer.prototype, {
		getPngCombinationIndex({ config = this.config, selected = this.selected } = {}) {
			return numberFor(layout(config), selected || {});
		},

		createPngBatchPlan({ targetLayerIds = [], partSelections = {} } = {}) {
			const config = structuredClone(this.config);
			const selected = structuredClone(this.selected || {});
			const layers = layout(config);
			const targets = new Set(targetLayerIds);
			for (const id of targets) {
				if (!layers.some(layer => layer.id === id)) throw new Error(`対象レイヤー「${id}」が見つかりません。`);
			}
			let total = 1n, combinationTotal = 1n;
			const excludedLayerIds = [], emptySelectionLayerIds = [];
			for (const layer of layers) {
				if (!layer.count) {
					excludedLayerIds.push(layer.id);
					selected[layer.id] = -1;
					layer.choices = [-1];
					continue;
				}
				combinationTotal *= BigInt(layer.count);
				if (targets.has(layer.id)) {
					const requested = Object.hasOwn(partSelections, layer.id)
						? partSelections[layer.id]
						: Array.from({ length: layer.count }, (_, i) => i - layer.offset);
					if (!Array.isArray(requested) || requested.some(value => !Number.isInteger(value)
						|| value + layer.offset < 0 || value + layer.offset >= layer.count)) {
						throw new Error(`レイヤー「${layer.name}」の候補パーツ選択が範囲外です。`);
					}
					layer.choices = [...new Set(requested)].sort((a, b) => a - b);
					if (!layer.choices.length) emptySelectionLayerIds.push(layer.id);
				} else {
					const value = selected[layer.id] ?? layer.defaultIndex;
					if (!Number.isInteger(value) || value + layer.offset < 0 || value + layer.offset >= layer.count) {
						throw new Error(`レイヤー「${layer.name}」の固定パーツ選択が範囲外です。`);
					}
					selected[layer.id] = value;
					layer.choices = [value];
				}
				total *= BigInt(layer.choices.length);
			}
			return {
				config, selected, layers, targetLayerIds: [...targets], total, combinationTotal,
				excludedLayerIds, emptySelectionLayerIds,
				limitStatus: total > 10000n ? "blocked" : total > 1000n ? "warning" : "normal"
			};
		},

		generatePngBatchRows(plan) {
			if (plan.emptySelectionLayerIds.length) throw new Error("候補パーツを選択するか、そのレイヤーの展開を解除してください。");
			if (plan.total > 10000n) throw new Error("候補数が上限10,000件を超えています。");
			const rows = [];
			for (let ordinal = 0; ordinal < Number(plan.total); ordinal++) {
				let rest = ordinal;
				const selected = { ...plan.selected };
				for (const layer of plan.layers) {
					selected[layer.id] = layer.choices[rest % layer.choices.length];
					rest = Math.floor(rest / layer.choices.length);
				}
				rows.push({
					selected,
					key: JSON.stringify(plan.layers.map(layer => [layer.id, selected[layer.id]])),
					batchIndex: String(ordinal + 1).padStart(String(plan.total).length, "0"),
					combinationIndex: numberFor(plan.layers, selected).value
				});
			}
			return rows;
		}
	});
})();
