"use strict";

// 命名プレビューの対応位置・強調・逆引き。保存設定には含めません。
Object.assign(window.CharacterViewer.prototype, {
	isImageFilenameSourceSelected(segment, selection) {
		if (!selection || segment.start === undefined) return false;
		return selection.start === selection.end
			? selection.start >= segment.start && selection.start < segment.end
			: selection.start < segment.end && selection.end > segment.start;
	},

	getImageFilenamePreviewSegments(settings, result, context) {
		if (!result.ok) return [];
		const output = [];
		let position = 0;
		for (const segment of this.parseImageFilenameTemplate(settings.template)) {
			const source = segment.type === "text" ? segment.value : `<${segment.key}>`;
			const start = position;
			position += source.length;
			if (segment.type === "text") {
				let offset = start;
				for (const text of source) {
					output.push({ text, start: offset, end: offset + text.length });
					offset += text.length;
				}
			} else {
				const parts = segment.key === "parts"
					? this.buildImageFilenamePartsSegments(settings.partsFormat, [])
					: [{ text: String(context.values[segment.key] ?? "") }];
				output.push(...parts.map((part) => ({ ...part, key: segment.key, start, end: position })));
			}
		}
		const raw = output.map((segment) => segment.text).join("");
		const withoutExtension = raw.replace(/(?:\.png)+$/i, "");
		const leading = settings.trimOuterSpaces ? (withoutExtension.match(/^ +/)?.[0].length || 0) : 0;
		const body = settings.trimOuterSpaces ? withoutExtension.replace(/^ +| +$/g, "") : withoutExtension;
		const end = leading + body.length;
		let offset = 0;
		const cropped = output.flatMap((segment) => {
			const from = Math.max(0, leading - offset);
			const to = Math.min(segment.text.length, end - offset);
			offset += segment.text.length;
			return to > from ? [{ ...segment, text: segment.text.slice(from, to) }] : [];
		});
		// Windows予約名の補正で加わる文字も、実際の保存名どおり表示します。
		if (body !== result.body) {
			let common = 0;
			while (common < body.length && body[common] === result.body[common]) common++;
			if (result.body === body.slice(0, common) + "_" + body.slice(common)) {
				let count = 0;
				const index = cropped.findIndex((segment) => (count += segment.text.length) >= common);
				const segment = cropped[index];
				if (segment) {
					const at = common - (count - segment.text.length);
					segment.text = segment.text.slice(0, at) + "_" + segment.text.slice(at);
				}
			} else return [{ text: result.filename }];
		}
		return [...cropped, { text: ".png" }];
	},

	getImageFilenameBuilderRanges() {
		const separator = this.getImageFilenameBuilderSeparator(this.imageFilenameBuilderState);
		let offset = 0;
		return this.imageFilenameBuilderState.items.flatMap((item, index) => {
			const ranges = [];
			if (index) { ranges.push({ start: offset, end: offset + separator.length, separator: true }); offset += separator.length; }
			const text = this.getImageFilenameBuilderItemDefinition(item).template;
			ranges.push({ start: offset, end: offset + text.length, index });
			offset += text.length;
			return ranges;
		});
	},

	initializeImageFilenamePreview() {
		const dialog = this.imageFilenameRulesDialog;
		const ownerFor = (target) => {
			if (target.name === "image-filename-parts-format") return "format";
			const id = target.id?.replace(/^image-filename-/, "");
			const aliases = { "identity-custom-input": "identity-separator", "opening-bracket": "brackets", "closing-bracket": "brackets", "name-custom-input": "name-separator", "entry-custom-input": "entry-separator", "none-custom-input": "none-label", "builder-custom-separator": "builder-separator" };
			return aliases[id] || id;
		};
		const select = (event) => {
			const target = event.target;
			if (target === this.imageFilenameRuleInput) {
				this.selectImageFilenameSource();
				return;
			}
			const chip = target.closest("[data-filename-builder-index]");
			if (chip) {
				const range = this.getImageFilenameBuilderRanges().find((range) => range.index === Number(chip.dataset.filenameBuilderIndex));
				this.imageFilenamePreviewSelection = { ranges: range ? [range] : [] };
			} else if (target.matches("input,select")) {
				const owner = ownerFor(target);
				this.imageFilenamePreviewSelection = owner === "builder-separator"
					? { ranges: this.getImageFilenameBuilderRanges().filter((range) => range.separator), owner }
					: { owner };
			} else return;
			this.updateImageFilenamePreviewHighlight();
		};
		dialog.addEventListener("focusin", select);
		dialog.addEventListener("click", select);
		for (const host of [document.getElementById("image-filename-preview"), document.getElementById("image-filename-parts-preview")]) {
			host.addEventListener("click", (event) => {
				const atom = event.target.closest(".image-filename-preview-atom");
				if (!atom) return;
				if (host.id === "image-filename-parts-preview") this.focusImageFilenamePartsOwner(atom.dataset.owner);
				else this.focusImageFilenameSource(Number(atom.dataset.start), Number(atom.dataset.end));
			});
		}
	},

	selectImageFilenameSource() {
		this.imageFilenamePreviewSelection = { ranges: [{ start: this.imageFilenameRuleInput.selectionStart, end: this.imageFilenameRuleInput.selectionEnd }] };
		this.updateImageFilenamePreviewHighlight();
	},

	focusImageFilenamePartsOwner(owner) {
		const control = owner === "format" ? document.querySelector("input[name='image-filename-parts-format']:checked") : document.getElementById(`image-filename-${owner}`);
		if (!control || control.disabled) return;
		control.focus();
		control.scrollIntoView({ block: "nearest", behavior: "smooth" });
	},

	focusImageFilenameSource(start, end) {
		if (this.imageFilenameBuilderState.editorMode === "direct") {
			this.imageFilenameRuleInput.focus();
			this.imageFilenameRuleInput.setSelectionRange(start, end);
			this.rememberImageFilenameRuleSelection();
			this.selectImageFilenameSource();
		} else {
			const range = this.getImageFilenameBuilderRanges().find((range) => this.isImageFilenameSourceSelected({ start, end }, range));
			const target = range?.separator ? document.getElementById("image-filename-builder-separator")
				: document.querySelector(`[data-filename-builder-index="${range?.index}"] .image-filename-builder-label, [data-filename-builder-index="${range?.index}"] input`);
			target?.focus();
			target?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		}
	},

	renderImageFilenamePreviewAtoms(host, segments, partsOnly = false) {
		host.replaceChildren(...segments.map((segment) => {
			const interactive = partsOnly ? segment.owner : segment.start !== undefined;
			const atom = document.createElement(interactive ? "button" : "span");
			atom.textContent = segment.text;
			if (!interactive) return atom;
			atom.type = "button";
			atom.className = "image-filename-preview-atom";
			if (segment.owner) atom.dataset.owner = segment.owner;
			if (!partsOnly) { atom.dataset.start = segment.start; atom.dataset.end = segment.end; }
			const control = document.getElementById(`image-filename-${segment.owner}`);
			const label = segment.key ? this.getImageFilenameItems().find((item) => item.key === segment.key)?.label
				: segment.owner === "format" ? "レイヤーとパーツの間" : control?.labels?.[0]?.textContent.trim();
			atom.title = label || (partsOnly ? "パーツ名の表記" : "任意テキスト");
			return atom;
		}));
	},

	updateImageFilenamePreviewHighlight() {
		if (!this.imageFilenameRulesDialog) return;
		const selection = this.imageFilenamePreviewSelection || {};
		this.imageFilenameRulesDialog.querySelectorAll(".image-filename-preview-atom").forEach((atom) => {
			const source = { start: Number(atom.dataset.start), end: Number(atom.dataset.end) };
			const active = selection.owner && selection.owner !== "builder-separator"
				? atom.dataset.owner === selection.owner || (selection.owner === "format" && ["brackets", "name-separator"].includes(atom.dataset.owner))
				: atom.dataset.start !== undefined && selection.ranges?.some((range) => this.isImageFilenameSourceSelected(source, range));
			atom.classList.toggle("is-highlighted", Boolean(active));
		});
		this.imageFilenameRulesDialog.querySelectorAll(".is-filename-highlighted").forEach((row) => row.classList.remove("is-filename-highlighted"));
		const control = selection.owner === "format" ? document.querySelector("input[name='image-filename-parts-format']") : document.getElementById(`image-filename-${selection.owner}`);
		control?.closest(".image-filename-control-row, .image-filename-between-settings, .image-filename-builder-controls")?.classList.add("is-filename-highlighted");
		if (!selection.owner && this.imageFilenameBuilderState.editorMode === "builder") {
			for (const range of this.getImageFilenameBuilderRanges()) if (!range.separator && selection.ranges?.some((selected) => selected.start === range.start && selected.end === range.end))
				document.querySelector(`[data-filename-builder-index="${range.index}"]`)?.classList.add("is-filename-highlighted");
		}
	}
});
