"use strict";

/*
 * sabunPepper Editor
 * このファイルは、プロジェクト直下の一覧・テンプレート設定を読み込みますわ。
 * 人がテキストエディターで保守する設定だけを、ここへまとめています。
 */

Object.assign(window.ConfigEditor.prototype, {
	async loadFolderList() {
		const api = window.CharacterProjectAccess;
		this.projectSource = api.createURLSource(new URL("../", window.location.href));
		const project = await api.loadProject(this.projectSource);
		if (!project.usable) throw new Error("利用可能なキャラクターがありません。\n" + project.issues.map(api.formatProjectIssue).join("\n"));
		this.project = project;
		this.projectSettings = project.settings;
		return project.characters.map(entry => entry.folder);
	},

	readProjectText(path) {
		if (!this.projectSource) throw new Error("プロジェクトを読み込んでください。");
		return this.projectSource.readText(path);
	},

	resolveProjectImagePath(file) {
		const api = window.CharacterProjectAccess;
		return api.resolvePath(file, api.resolvePath(this.config.imagePath || "", this.currentFolder));
	},

	// 「表示名<TAB>ID」に /グループ/項目 と /- のメニュー構造を追加できる。
	async loadLayerTemplates() {
		try {
			const text = await this.readProjectText("layer-templates.txt");
			this.layerTemplateMenuItems = this.parseLayerTemplateMenu(text);
			this.layerTemplates = this.parseLayerTemplates(text);
		} catch (error) {
			// テンプレートは任意ですので、読めなくても自由入力のまま編集を続けられますの
			console.info("layer-templates.txt は読み込みませんでした。", error);
			this.layerTemplates = [];
			this.layerTemplateMenuItems = [];
		}
		this.closeLayerTemplateMenu?.();
		this.renderLayerTemplateLists();
	},

	parseLayerTemplates(text) {
		return this.parseLayerTemplateMenu(text).flatMap(entry => entry.type === 'group' ? entry.items : [entry])
			.filter(entry => entry.type === 'item').map(({ name, id }) => ({ name, id }));
	},

	// /グループ/表示名 と /- はメニュー構造。通常の対応表とコメントは従来どおり。
	parseLayerTemplateMenu(text) {
		const usedNames = new Set(), usedIds = new Set(), groups = new Map(), menu = [];
		for (const line of text.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
			let [name = '', id = ''] = trimmed.split('\t').map(value => value.trim());
			let group = '';
			if (name.startsWith('/')) {
				const parts = name.slice(1).split('/');
				if (parts.length === 1 && parts[0] === '-' && !id) { menu.push({ type: 'separator' }); continue; }
				if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) continue;
				[group, name] = parts.map(value => value.trim());
			} else if (name.includes('/')) continue;
			const separator = group && name === '-' && !id;
			if (!separator && (!name || !id || usedNames.has(name) || usedIds.has(id))) continue;
			let target = menu;
			if (group) {
				if (!groups.has(group)) {
					const entry = { type: 'group', name: group, items: [] };
					groups.set(group, entry); menu.push(entry);
				}
				target = groups.get(group).items;
			}
			if (separator) { target.push({ type: 'separator' }); continue; }
			usedNames.add(name); usedIds.add(id);
			target.push({ type: 'item', name, id });
		}
		return menu;
	},

	renderLayerTemplateLists() {
		document.querySelectorAll(".layer-template-button").forEach(button => { button.disabled = this.layerTemplates.length === 0; });
		this.layerNameTemplateList.replaceChildren(...this.layerTemplates.map(({ name, id }) => {
			const option = new Option(name);
			option.label = `ID: ${id}`;
			return option;
		}));
		this.layerIdTemplateList.replaceChildren(...this.layerTemplates.map(({ name, id }) => {
			const option = new Option(id);
			option.label = `表示名: ${name}`;
			return option;
		}));
	},

	findLayerTemplate(field, value) {
		const normalizedValue = value.trim();
		if (!normalizedValue) return null;
		return this.layerTemplates.find((template) => template[field] === normalizedValue) || null;
	},

	// file:// でも動作させるため、FetchではなくXMLHttpRequestでテキストを読み込みますわ
	loadText(url) {
		return new Promise((resolve, reject) => {
			const request = new XMLHttpRequest();
			request.open("GET", url, true);
			request.onload = () => {
				if ((request.status >= 200 && request.status < 300) || (request.status === 0 && request.responseText)) {
					resolve(request.responseText);
				} else {
					reject(new Error(`ファイルを読み込めません: ${url}`));
				}
			};
			request.onerror = () => reject(new Error(`ファイルを読み込めません: ${url}`));
			request.send();
		});
	}
});
