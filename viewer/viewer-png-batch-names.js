"use strict";

// 全候補の保存名を確定。通常画面を変更せず、既存の命名基盤を使用します。
(() => {
	function uniqueNames(values, filename = false) {
		const key = value => value.toLowerCase();
		const counts = new Map();
		const reserved = new Set(values.map(key));
		for (const value of values) counts.set(key(value), (counts.get(key(value)) || 0) + 1);
		const counters = new Map();
		return values.map(value => {
			const group = key(value);
			if (counts.get(group) < 2) return value;
			let number = counters.get(group) || 1;
			let candidate;
			do {
				const suffix = `~dup${String(number++).padStart(3, "0")}`;
				candidate = filename ? `${value.slice(0, -4)}${suffix}.png` : `${value}${suffix}`;
			} while (reserved.has(key(candidate)));
			counters.set(group, number);
			reserved.add(key(candidate));
			return candidate;
		});
	}

	Object.assign(window.CharacterViewer.prototype, {
		buildPngBatchFilenameRows(rows, { config, targetLayerIds, settings, context }) {
			let rule;
			try {
				rule = this.normalizeImageFilenameRuleSettings(settings);
				this.parseImageFilenameTemplate(rule.template, { batch: true });
			} catch (error) {
				return { ok: false, errors: [error.message], rows: rows.map(row => ({
					...row, selected: { ...row.selected }, filename: "", renamed: false, errors: [error.message], warnings: []
				})) };
			}
			const warnings = [];
			const targetIds = new Set(targetLayerIds);
			const targets = config.layers.filter(layer => targetIds.has(layer.id));
			const cleanLayerNames = targets.map(layer => this.sanitizeImageFilenameValue(layer.name, "レイヤー名", warnings));
			const adjustedLayerNames = uniqueNames(cleanLayerNames);
			const layerNames = new Map(targets.map((layer, i) => [layer.id, adjustedLayerNames[i]]));
			const renamedLayers = new Set(targets.filter((_, i) => adjustedLayerNames[i] !== cleanLayerNames[i]).map(layer => layer.id));
			const partNames = new Map(), renamedParts = new Map();
			for (const layer of targets) {
				const original = layer.files.map(file => this.sanitizeImageFilenameValue(this.getImageFilenamePartName(file), "パーツ名", warnings));
				const adjusted = uniqueNames(original);
				partNames.set(layer.id, adjusted);
				renamedParts.set(layer.id, new Set(adjusted.flatMap((name, i) => name !== original[i] ? [i] : [])));
			}
			const usesParts = this.parseImageFilenameTemplate(rule.template, { batch: true })
				.some(segment => segment.type === "variable" && segment.key === "parts");
			const named = rows.map(row => {
				const rowWarnings = [...(context.warnings || []), ...warnings];
				const parts = this.buildImageFilenamePartsSegments(rule.partsFormat, rowWarnings, {
					config, selected: row.selected, targetLayerIds, partNames, layerNames
				}).map(segment => segment.text).join("");
				const values = { ...context.values, parts, batchIndex: row.batchIndex, combinationIndex: row.combinationIndex };
				const result = this.validateImageFilenameRule(rule, { batch: true, context: { values, warnings: rowWarnings } });
				const renamed = usesParts && targets.some(layer => {
					const index = row.selected[layer.id];
					if (index < 0 && rule.partsFormat.omitNone) return false;
					return renamedParts.get(layer.id).has(index)
						|| (rule.partsFormat.nameOrder !== "part-only" && rule.partsFormat.layerLabel !== "id" && renamedLayers.has(layer.id));
				});
				return { ...row, selected: { ...row.selected }, filename: result.filename,
					renamed, errors: result.errors, warnings: result.warnings };
			});
			// 禁止文字などで名前が作れない行は重複付番に使わない。
			const valid = named.filter(row => row.filename && !row.errors.length);
			const finalNames = uniqueNames(valid.map(row => row.filename), true);
			valid.forEach((row, i) => {
				if (row.filename === finalNames[i]) return;
				const result = this.validateImageFilenameRule({ ...rule, template: finalNames[i] }, {
					batch: true, context: { values: {}, warnings: row.warnings }
				});
				row.filename = result.filename;
				row.errors = result.errors;
				row.warnings = result.warnings;
				row.renamed = true;
			});
			const errors = [...new Set(named.flatMap(row => row.errors))];
			return { ok: !errors.length, rows: named, errors };
		}
	});
})();
