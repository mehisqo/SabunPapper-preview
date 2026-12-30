"use strict";

// PNGバッチの設定・候補一覧。保存処理はviewer-png-batch-save.jsが担当します。
(() => {
	const byId = id => document.getElementById(`png-batch-${id}`);
	const button = (text, action, title = text) => {
		const element = document.createElement("button");
		element.type = "button"; element.textContent = text; element.title = title;
		element.addEventListener("click", action); return element;
	};
	const checkbox = (checked, action, label) => {
		const element = document.createElement("input"); element.type = "checkbox"; element.checked = checked;
		element.setAttribute("aria-label", label); element.addEventListener("change", () => action(element.checked)); return element;
	};
	const master = (input, count, total) => {
		input.checked = total > 0 && count === total; input.indeterminate = count > 0 && count < total;
		input.disabled = total === 0;
	};

	Object.assign(window.CharacterViewer.prototype, {
		getPngBatchStorageKey() { return `character-viewer:png-batch:v1:${this.projectStorageScope}`; },

		readPngBatchPreferences() {
			const defaults = {settings: {...this.getDefaultImageFilenameRuleSettings(), template: "<characterName>-<batchIndex>(<combinationIndex>)-<outputPreset>"}, history: [], method: "download"};
			try {
				const saved = JSON.parse(localStorage.getItem(this.getPngBatchStorageKey()) || "null");
				if (!saved) return defaults;
				const settings = this.normalizeImageFilenameRuleSettings(saved.settings);
				this.parseImageFilenameTemplate(settings.template, {batch: true});
				return {settings, history: Array.isArray(saved.history) ? saved.history.filter(item => typeof item === "string").slice(0, 30) : [], method: saved.method === "folder" ? "folder" : "download"};
			} catch { return defaults; }
		},

		capturePngBatchOutput(source = "current") {
			if (source === "current") return {
				source, name: `${this.getActiveOutputPresetName()}${this.outputPresetDirtyFolders?.has(this.characterFolder) ? "~edit" : ""}`,
				size: {...this.getExportSize()}, crop: {...this.crop}, export: structuredClone(this.getCurrentExportSettings?.() || {})
			};
			const preset = source === "initial" ? this.getInitialOutputPresetState() : this.getOutputPresetById(source);
			if (!preset) throw new Error("出力プリセットが見つかりません。");
			const setting = this.getOutputPresetCharacterSetting(preset);
			const margins = this.preparePixelImportedCropMargins(setting.crop, this.originalSize).crop || {left:0,right:0,top:0,bottom:0};
			const crop = {x:margins.left, y:margins.top, width:this.originalSize.width-margins.left-margins.right, height:this.originalSize.height-margins.top-margins.bottom};
			// 保存済みの値だけを既存のサイズ計算へ渡す。通常画面の入力欄は変更しない。
			const exported = setting.export;
			const calculation = Object.create(this);
			Object.assign(calculation, {getExportMode: () => exported.mode, getExportSourceSize: () => crop,
				widthInput: {value:exported.width}, heightInput: {value:exported.height}, singleSizeInput: {value:exported.singleSize},
				percentInput: {value:exported.percent}, noUpscaleInput: {checked:exported.noUpscale}});
			return {source, name:source === "initial" ? "原寸" : preset.name, size:calculation.getExportSize(), crop, export:structuredClone(exported)};
		},

		createPngBatchState(preferences = null) {
			const saved = preferences || {settings: {...this.getDefaultImageFilenameRuleSettings(),template:"<characterName>-<batchIndex>(<combinationIndex>)-<outputPreset>"},history:[],method:"download"};
			const config = structuredClone(this.config), selected = structuredClone(this.selected);
			const targets = new Set(this.imageFilenameTargetLayerIds);
			const parts = Object.create(null), open = Object.create(null);
			for (const layer of config.layers) {
				parts[layer.id] = Array.from({length:layer.files.length+(layer.allowNone?1:0)},(_,i)=>i-(layer.allowNone?1:0));
				open[layer.id] = targets.has(layer.id);
			}
			const date = new Date();
			const context = this.createImageFilenameVariableContext({settings:this.getDefaultImageFilenameRuleSettings(),date});
			return {config,selected,targets,parts,open,lockedLayerIds:new Set(this.lockedLayerIds),settings:structuredClone(saved.settings),history:[...saved.history],method:saved.method,
				context,date,output:this.capturePngBatchOutput(), images:new Set(this.imageCache.keys()),
				imageObjects:new Map(this.imageCache), originalSize:{...this.originalSize},
				rows:[],checked:new Set(),pending:true,namingPending:false,page:0,pageSize:10,folder:null,tab:"list"};
		},

		markPngBatchCandidatesChanged() {
			const s = this.pngBatchState; s.pending = true; s.checked.clear(); s.page = 0;
		},
		setPngBatchTarget(id, enabled, autoOpen = true) {
			const s = this.pngBatchState;
			if (s.targets.has(id) === enabled) return false;
			if (enabled) {s.targets.add(id);if(autoOpen)s.open[id]=true;} else s.targets.delete(id);
			this.markPngBatchCandidatesChanged(); return true;
		},
		// バッチ内の一時変更は自由。通常画面への明示反映だけはロックを守ります。
		applyPngBatchTargets() {
			const previous = this.imageFilenameTargetLayerIds;
			this.imageFilenameTargetLayerIds = new Set(this.config.layers.filter(layer =>
				this.isLayerLocked(layer.id) ? previous.has(layer.id) : this.pngBatchState.targets.has(layer.id)
			).map(layer => layer.id));
			const saved = this.saveImageFilenameTargetLayers();
			if (!saved) this.imageFilenameTargetLayerIds = previous;
			this.renderImageFilenameTargetLayers();
			if (saved) {
				this.handlePartsPresetSelectionChange();
				this.recordViewerHistory();
			}
			return saved;
		},
		setPngBatchParts(id, values) {
			const s = this.pngBatchState;
			const next = this.isPngBatchSinglePartFixed(s.config.layers.find(layer=>layer.id===id))?[0]:[...new Set(values)].sort((a,b)=>a-b);
			if (JSON.stringify(s.parts[id]) === JSON.stringify(next)) return false;
			s.parts[id] = next; this.markPngBatchCandidatesChanged(); return true;
		},
		isPngBatchSinglePartFixed(layer) {
			return layer?.files.length===1 && !layer.allowNone;
		},
		generatePngBatchStateRows(confirmed = false) {
			const s = this.pngBatchState;
			const plan = this.createPngBatchPlan.call({config:s.config,selected:s.selected},{targetLayerIds:[...s.targets],partSelections:s.parts});
			// 以前の一覧を大量候補の了承前に保存可能にしない。
			s.pending = true; s.rows = [];
			if (plan.limitStatus === "warning" && !confirmed) return "warning";
			s.rows = this.generatePngBatchRows(plan); s.checked.clear(); s.page = 0;
			s.plan = plan; s.date = new Date(); s.context.values = {...s.context.values,...this.getImageFilenameDateValues(s.date)};
			s.pending = false; this.renamePngBatchStateRows(); return "ready";
		},
		renamePngBatchStateRows() {
			const s = this.pngBatchState; if (s.pending) return;
			const warnings = [];
			const context = {values:{...s.context.values,width:String(s.output.size.width),height:String(s.output.size.height),
				outputPreset:this.sanitizeImageFilenameValue(s.output.name,"出力プリセット",warnings)},warnings};
			const result = this.buildPngBatchFilenameRows(s.rows,{config:s.config,targetLayerIds:[...s.targets],settings:s.settings,context});
			s.rows = result.rows.map(row => {
				const missing = s.config.layers.flatMap(layer => {
					const file = layer.files[row.selected[layer.id]];
					return file && !s.images.has(file) ? [`${layer.name}：${file}`] : [];
				});
				return {...row,missing,available:!row.errors.length && !missing.length};
			});
			s.namingPending = false;
		},
		getPngBatchPageRows() {
			const s = this.pngBatchState; return s.pending ? [] : s.rows.slice(s.page*s.pageSize,(s.page+1)*s.pageSize);
		},
		getPngBatchSelectedRows() {
			const s = this.pngBatchState; return s.pending || s.namingPending ? [] : s.rows.filter(row=>row.available && s.checked.has(row.key));
		},
		getPngBatchStartIssues() {
			const s=this.pngBatchState,issues=[];
			const add=(tab,message,error=true)=>issues.push({tab,message,error});
			if(s.pending)add("list","保存候補一覧を更新してください。");
			else if(s.namingPending)add("list","保存候補の名前を更新しています。しばらくお待ちください。",false);
			else if(!this.getPngBatchSelectedRows().length) {
				const intended=s.rows.filter(row=>s.checked.has(row.key));
				if((intended.length?intended:s.rows).some(row=>row.errors.length))add("list","保存候補の命名エラーを確認し、命名規則・表記設定を修正してください。");
				else if(intended.some(row=>row.missing.length)||(!s.rows.some(row=>row.available)&&s.rows.some(row=>row.missing.length)))add("list","リンク切れ・参照不可の候補を確認してください。画像を修正した場合は、この画面を開き直してください。");
				else add("list","保存候補にチェックを入れてください。");
			}
			if(s.method==="folder"&&!s.folder)add("save","保存先フォルダを選択するか、ブラウザダウンロードへ変更してください。");
			return issues;
		},
		selectPngBatchRows(enabled, pageOnly = false) {
			const s = this.pngBatchState;
			for (const row of pageOnly ? this.getPngBatchPageRows() : s.pending ? [] : s.rows) {
				if (!enabled) s.checked.delete(row.key); else if(row.available) s.checked.add(row.key);
			}
		},
		pngBatchOutputNeedsRename(next) {
			const s = this.pngBatchState;
			const values = {width:[s.output.size.width,next.size.width],height:[s.output.size.height,next.size.height],outputPreset:[s.output.name,next.name]};
			return Object.entries(values).some(([key,[before,after]])=>s.settings.template.includes(`<${key}>`) && before!==after);
		},

		initializePngBatchUI() {
			const dialog = byId("dialog");
			if (!dialog || this.pngBatchUIBound) return;
			this.pngBatchUIBound = true;
			byId("open").addEventListener("click",()=>this.openPngBatchDialog());
			const close = () => { if(this.pngBatchJob){this.requestPngBatchStop();return;} clearTimeout(this.pngBatchRenameTimer); dialog.close(); };
			byId("apply").addEventListener("click",()=>{
				if(this.pngBatchJob)return;
				if(this.savePngBatchPreferences())byId("status").textContent="バッチ保存の設定を反映しました。";
			});
			byId("close").addEventListener("click",close);
			byId("header-close").addEventListener("click",close);
			dialog.addEventListener("cancel",event=>{event.preventDefault();close();});
			dialog.addEventListener("close",()=>{window.CharacterViewerHelp?.closeGuide();this.pngBatchState=null;byId("open").focus();});
			dialog.querySelectorAll("[data-batch-tab]").forEach(tab=>tab.addEventListener("click",()=>{
				this.pngBatchState.tab=tab.dataset.batchTab;this.renderPngBatchUI();
			}));
			dialog.querySelector("[role='tablist']").addEventListener("keydown",event=>{
				if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;
				event.preventDefault();const tabs=[...dialog.querySelectorAll("[data-batch-tab]")];
				const index=event.key==="Home"?0:event.key==="End"?tabs.length-1:(tabs.indexOf(document.activeElement)+(event.key==="ArrowRight"?1:-1)+tabs.length)%tabs.length;
				tabs[index].click();tabs[index].focus();
			});
			byId("layers-all").addEventListener("change",event=>{
				this.pngBatchState.config.layers.forEach(layer=>this.setPngBatchTarget(layer.id,event.target.checked));this.renderPngBatchUI();
			});
			byId("update").addEventListener("click",()=>this.updatePngBatchCandidates());
			byId("template").addEventListener("input",()=>{this.pngBatchState.settings.template=byId("template").value;this.schedulePngBatchNames();});
			["click","select","keyup"].forEach(type=>byId("template").addEventListener(type,()=>{
				this.pngBatchSelection={start:byId("template").selectionStart,end:byId("template").selectionEnd};
			}));
			[["insert","variable-menu"],["history","history-menu"],["layer-menu-button","layer-menu"]].forEach(([trigger,menu])=>{
				byId(trigger).addEventListener("click",()=>{
					const opening=byId(menu).hidden;this.closePngBatchMenus();
					if(menu==="history-menu")this.renderPngBatchHistory();
					byId(menu).hidden=!opening;byId(trigger).setAttribute("aria-expanded",String(opening));
					if(opening)byId(menu).querySelector("button:not(:disabled)")?.focus();
				});
			});
			dialog.addEventListener("pointerdown",event=>{
				if(!event.target.closest(".png-batch-menu-wrap"))this.closePngBatchMenus();
			});
			dialog.addEventListener("keydown",event=>{
				const menu=event.target.closest(".png-batch-popover");
				if(menu&&["ArrowDown","ArrowUp","Home","End"].includes(event.key)) {
					const items=[...menu.querySelectorAll("button:not(:disabled)")];if(!items.length)return;
					event.preventDefault();const index=event.key==="Home"?0:event.key==="End"?items.length-1:(items.indexOf(document.activeElement)+(event.key==="ArrowDown"?1:-1)+items.length)%items.length;
					items[index].focus();return;
				}
				if(event.key==="Escape" && ["variable-menu","history-menu","layer-menu"].some(id=>!byId(id).hidden)) {
					event.preventDefault();event.stopPropagation();this.closePngBatchMenus();byId("template").focus();
				}
			});
			byId("import-targets").addEventListener("click",()=>{
				const s=this.pngBatchState;
				s.config.layers.forEach(layer=>this.setPngBatchTarget(layer.id,this.imageFilenameTargetLayerIds.has(layer.id)));
				this.closePngBatchMenus();this.renderPngBatchUI();
			});
			byId("apply-targets").addEventListener("click",()=>{
				const saved=this.applyPngBatchTargets();
				this.closePngBatchMenus();
				byId("status").textContent=saved?"対象レイヤーのチェックを通常画面へ反映しました。ロック中のレイヤーは維持しました。":"通常画面へ反映できませんでした。";
			});
			["select-all","clear-all"].forEach(id=>byId(id).addEventListener("click",()=>{
				this.selectPngBatchRows(id==="select-all");this.renderPngBatchUI();
			}));
			byId("page-all").addEventListener("change",event=>{this.selectPngBatchRows(event.target.checked,true);this.renderPngBatchUI();});
			byId("page-size").addEventListener("change",()=>{this.pngBatchState.pageSize=Number(byId("page-size").value);this.pngBatchState.page=0;this.renderPngBatchUI();});
			byId("output").addEventListener("change",()=>this.changePngBatchOutput(byId("output").value));
			byId("output-reload").addEventListener("click",()=>this.changePngBatchOutput("current"));
			dialog.querySelectorAll("input[name='png-batch-method']").forEach(input=>input.addEventListener("change",()=>{this.pngBatchState.method=input.value;this.renderPngBatchUI();}));
			byId("folder-select").addEventListener("click",async()=>{
				const s=this.pngBatchState;
				try {const folder=await window.showDirectoryPicker({mode:"readwrite"});if(this.pngBatchState===s){s.folder=folder;this.renderPngBatchUI();}}
				catch(error){if(this.pngBatchState===s&&error.name!=="AbortError")byId("status").textContent=`保存先を選択できませんでした：${window.CharacterProjectAccess.describeError(error)}`;}
			});
			this.buildPngBatchFormatControls();
			this.initializePngBatchSaveUI();
		},
		openPngBatchDialog() {
			this.closePngSaveMenu?.();
			if (!this.config) {this.setStatus("キャラクターを開いてからバッチ保存を設定してください。");return;}
			try {
				this.pngBatchState=this.createPngBatchState(this.readPngBatchPreferences());
				this.pngBatchSelection={start:0,end:0};
				byId("template").value=this.pngBatchState.settings.template;
				this.syncPngBatchFormatControls();this.populatePngBatchVariables();
				const select=byId("output");select.replaceChildren();
				[["current","現在の出力設定"],["initial","保存済み：原寸"],...(this.outputPresetLibrary||[]).map(p=>[p.id,`保存済み：${p.name}`])].forEach(([value,label])=>select.add(new Option(label,value)));
				select.value="current";this.renderPngBatchUI();byId("dialog").showModal();this.updatePngBatchCandidates();
			} catch(error) {this.setStatus(`バッチ保存を開けませんでした：${window.CharacterProjectAccess.describeError(error)}`);}
		},
		savePngBatchPreferences({historyOnly=false}={}) {
			const s=this.pngBatchState;if(!s)return false;
			try {
				// 履歴の記録は、画面内の未反映設定を次回用へ保存しません。
				const preferences=historyOnly?this.readPngBatchPreferences():s;
				const settings=this.normalizeImageFilenameRuleSettings(preferences.settings);
				this.parseImageFilenameTemplate(settings.template,{batch:true});
				localStorage.setItem(this.getPngBatchStorageKey(),JSON.stringify({settings,history:s.history,method:preferences.method}));
				return true;
			} catch(error){
				const message=`バッチ保存の設定は保存されませんでした：${window.CharacterProjectAccess.describeError(error)}`;
				this.setStatus(message);
				if(typeof document!=="undefined"&&byId("status"))byId("status").textContent=message;
				return false;
			}
		},
		closePngBatchMenus() {
			[["insert","variable-menu"],["history","history-menu"],["layer-menu-button","layer-menu"]].forEach(([trigger,menu])=>{
				byId(menu).hidden=true;byId(trigger).setAttribute("aria-expanded","false");
			});
		},
		populatePngBatchVariables() {
			const host=byId("variable-menu");host.replaceChildren();
			this.getImageFilenameItems({batch:true}).forEach(item=>{
				const entry=button("",()=>{
				const input=byId("template"),range=this.pngBatchSelection;
				input.focus();input.setRangeText(item.template,range.start,range.end,"end");
				this.pngBatchSelection={start:input.selectionStart,end:input.selectionEnd};
				this.pngBatchState.settings.template=input.value;this.closePngBatchMenus();this.schedulePngBatchNames();
				});
				const label=document.createElement("span"),code=document.createElement("code");
				label.textContent=item.label;code.textContent=item.template;entry.append(label,code);host.append(entry);
			});
		},
		renderPngBatchHistory() {
			const s=this.pngBatchState,host=byId("history-menu");host.replaceChildren();
			host.append(button("現在の規則をバッチ履歴に追加",()=>{
				try {this.normalizeImageFilenameRuleSettings(s.settings);this.parseImageFilenameTemplate(s.settings.template,{batch:true});
					s.history=[s.settings.template,...s.history.filter(value=>value!==s.settings.template)].slice(0,30);
					this.savePngBatchPreferences({historyOnly:true});this.renderPngBatchHistory();
				} catch(error){byId("status").textContent=window.CharacterProjectAccess.describeError(error);}
			}));
			[["バッチの履歴",s.history],["通常PNGの履歴",(this.imageFilenameRuleHistory||[]).map(item=>item.template)]].forEach(([title,history])=>{
				const heading=document.createElement("strong");heading.textContent=title;host.append(heading);
				history.forEach(template=>{
					const entry=button(template,()=>{s.settings.template=template;byId("template").value=template;this.closePngBatchMenus();this.schedulePngBatchNames();});
					try{this.parseImageFilenameTemplate(template,{batch:true});}catch(error){entry.disabled=true;entry.title=window.CharacterProjectAccess.describeError(error);}
					host.append(entry);
				});
				if(!history.length){const empty=document.createElement("span");empty.textContent="履歴はありません";host.append(empty);}
			});
		},
		updatePngBatchCandidates() {
			clearTimeout(this.pngBatchRenameTimer);
			try {
				const result=this.generatePngBatchStateRows();
				if(result==="warning") {
					if(!window.confirm("候補が1,000件を超えます。一覧生成や保存に時間がかかる場合があります。生成しますか？")){this.renderPngBatchUI();return;}
					this.generatePngBatchStateRows(true);
				}
				this.renderPngBatchUI();
			} catch(error){this.renderPngBatchUI();byId("status").textContent=window.CharacterProjectAccess.describeError(error);}
		},
		schedulePngBatchNames() {
			const s=this.pngBatchState;s.namingPending=true;this.renderPngBatchUI();clearTimeout(this.pngBatchRenameTimer);
			this.pngBatchRenameTimer=setTimeout(()=>{
				if(this.pngBatchState!==s)return;
				try{this.renamePngBatchStateRows();this.renderPngBatchUI();}
				catch(error){s.namingPending=false;s.rows=s.rows.map(row=>({...row,available:false,errors:[window.CharacterProjectAccess.describeError(error)]}));this.renderPngBatchUI();byId("status").textContent=window.CharacterProjectAccess.describeError(error);}
			},180);
		},
		changePngBatchOutput(source) {
			try {
				const s=this.pngBatchState,next=this.capturePngBatchOutput(source);
				const rename=this.pngBatchOutputNeedsRename(next);s.output=next;byId("output").value=source;
				if(rename)this.schedulePngBatchNames();else this.renderPngBatchUI();
			}catch(error){byId("output").value=this.pngBatchState.output.source;byId("status").textContent=window.CharacterProjectAccess.describeError(error);}
		},

		buildPngBatchFormatControls() {
			const host=byId("format");host.replaceChildren();
			const preview=document.createElement("div");preview.id="png-batch-parts-preview";preview.className="png-batch-parts-preview";preview.dataset.helpKey="batch-parts-format";host.append(preview);
			this.pngBatchFormatControls={};
			this.pngBatchFormatChoices={};
			const row=(label,controls,helpKey)=>{
				const wrapper=document.createElement("div");wrapper.className="png-batch-setting-row";wrapper.dataset.helpKey=helpKey;
				const title=document.createElement("label");title.textContent=label;
				const body=document.createElement("div");body.className="png-batch-setting-controls";body.append(...controls);
				controls.filter(input=>input.tagName==="INPUT"&&input.type==="text").forEach((input,index)=>input.setAttribute("aria-label",`${label} ${controls.length>1?`カスタム${index+1}`:""}`.trim()));
				if(controls[0]?.id)title.htmlFor=controls[0].id;wrapper.append(title,body);host.append(wrapper);
			};
			const control=(key,choices)=>{
				const input=document.createElement(choices?"select":"input");input.id=`png-batch-format-${key}`;
				if(choices)choices.forEach(([value,label])=>input.add(new Option(label,value)));else{input.type="text";input.maxLength=100;}
				input.addEventListener(choices?"change":"input",()=>{
					this.pngBatchState.settings.partsFormat[key]=input.value;this.syncPngBatchFormatControls();this.schedulePngBatchNames();
				});this.pngBatchFormatControls[key]=input;return input;
			};
			const checks=(key,label)=>{
				const wrapper=document.createElement("label"),input=checkbox(false,value=>{this.pngBatchState.settings.partsFormat[key]=value;this.schedulePngBatchNames();},label);
				wrapper.append(input,document.createTextNode(label));this.pngBatchFormatControls[key]=input;return wrapper;
			};
			const choice=(key,values)=>{
				const select=document.createElement("select"),custom=control(key);
				select.id=`png-batch-choice-${key}`;
				values.forEach(value=>select.add(new Option(value===""?"区切りなし":value===" "?"半角スペース":value,value)));
				select.add(new Option("カスタム","custom"));
				custom.setAttribute("aria-label",`${key}のカスタム文字`);
				select.addEventListener("change",()=>{
					const format=this.pngBatchState.settings.partsFormat;
					if(select.value!=="custom")format[key]=select.value;
					custom.hidden=select.value!=="custom";custom.value=format[key];this.schedulePngBatchNames();
				});
				this.pngBatchFormatChoices[key]={select,custom,values};return [select,custom];
			};
			row("表記順",[control("nameOrder",[["layer-part","レイヤー → パーツ"],["part-layer","パーツ → レイヤー"],["part-only","パーツ名のみ"]])], "parts-format-order");
			row("レイヤーとパーツの間",[control("formatType",[["brackets","カッコ形式"],["separator","区切り形式"]])], "parts-format-format-type");
			const brackets=document.createElement("select");brackets.id="png-batch-brackets";
			const pairs={round:["(",")"],square:["[","]"],curly:["{","}"],none:["",""]};
			[["round","()"],["square","[]"],["curly","{}"],["none","カッコなし"],["custom","カスタム"]].forEach(([value,label])=>brackets.add(new Option(label,value)));
			brackets.addEventListener("change",()=>{const pair=pairs[brackets.value];if(pair){Object.assign(this.pngBatchState.settings.partsFormat,{openingBracket:pair[0],closingBracket:pair[1]});}this.syncPngBatchFormatControls(brackets.value==="custom");this.schedulePngBatchNames();});
			this.pngBatchBrackets={select:brackets,pairs};
			row("カッコ",[brackets,control("openingBracket"),control("closingBracket")], "parts-format-brackets");
			row("名称間の区切り",choice("nameSeparator",["_","-","@"," ",""]), "parts-format-name-separator");
			row("レイヤー表記",[control("layerLabel",[["name","名前のみ"],["id","IDのみ"],["name-id","名前 → ID"],["id-name","ID → 名前"]])], "parts-format-layer");
			row("番号付記",[checks("includeLayerNumber","レイヤー番号"),checks("includePartNumber","パーツ番号")], "parts-format-number");
			row("番号・ID間",choice("identitySeparator",["_","-",""]), "parts-format-identity-separator");
			row("レイヤー間",choice("entrySeparator",["-","_"," ",""]), "parts-format-layer-separator");
			row("パーツ「なし」の表記",choice("noneLabel",["なし","none"]), "parts-format-none-label");
			row("",[checks("omitNone","レイヤー情報ごと省略")], "parts-format-omit-none");
			this.pngBatchFormatControls.omitNone.title="パーツ「なし」を選択したレイヤーの名前・ID・番号を含めてファイル名から省略します。";
			const error=document.createElement("p");error.id="png-batch-format-error";error.className="png-batch-field-error";error.hidden=true;error.setAttribute("aria-live","polite");host.append(error);
		},
		syncPngBatchFormatControls(customBrackets = false) {
			const format=this.pngBatchState.settings.partsFormat;
			Object.entries(this.pngBatchFormatControls).forEach(([key,input])=>{if(input.type==="checkbox")input.checked=format[key];else input.value=format[key];});
			const only=format.nameOrder==="part-only";
			["formatType","layerLabel","openingBracket","closingBracket","nameSeparator"].forEach(key=>{
				this.pngBatchFormatControls[key].disabled=only || (["openingBracket","closingBracket"].includes(key)&&format.formatType!=="brackets") || (key==="nameSeparator"&&format.formatType!=="separator");
			});
			this.pngBatchFormatControls.includeLayerNumber.disabled=only;
			const identity=format.includePartNumber||(!only&&(format.includeLayerNumber||["name-id","id-name"].includes(format.layerLabel)));
			this.pngBatchFormatControls.identitySeparator.disabled=!identity;
			this.pngBatchFormatControls.noneLabel.disabled=format.omitNone;
			Object.entries(this.pngBatchFormatChoices).forEach(([key,{select,custom,values}])=>{
				const isCustom=select.value==="custom" && document.activeElement===custom;
				if(!isCustom)select.value=values.includes(format[key])?format[key]:"custom";
				select.disabled=custom.disabled;custom.hidden=select.value!=="custom";
			});
			const {select,pairs}=this.pngBatchBrackets;
			select.value=customBrackets?"custom":Object.entries(pairs).find(([,pair])=>pair[0]===format.openingBracket&&pair[1]===format.closingBracket)?.[0]||"custom";
			select.disabled=only||format.formatType!=="brackets";
			this.pngBatchFormatControls.openingBracket.hidden=select.value!=="custom";
			this.pngBatchFormatControls.closingBracket.hidden=select.value!=="custom";
		},

		renderPngBatchUI() {
			const s=this.pngBatchState;if(!s)return;
			const focusKey=document.activeElement?.dataset.batchFocus;
			byId("dialog").querySelectorAll("[data-batch-tab]").forEach(tab=>{const active=tab.dataset.batchTab===s.tab;tab.setAttribute("aria-selected",String(active));tab.tabIndex=active?0:-1;tab.classList.toggle("is-active",active);});
			byId("dialog").querySelectorAll("[data-batch-panel]").forEach(panel=>panel.hidden=panel.dataset.batchPanel!==s.tab);
			this.renderPngBatchLayers();this.renderPngBatchRows();
			let total="—",notice="";
			try {const plan=this.createPngBatchPlan.call({config:s.config,selected:s.selected},{targetLayerIds:[...s.targets],partSelections:s.parts});total=String(plan.total);
				if(plan.excludedLayerIds.length)notice=`空レイヤーを除外：${plan.excludedLayerIds.map(id=>s.config.layers.find(l=>l.id===id).name).join("、")}。`;
				if(!s.targets.size)notice+="展開対象なし：現在の選択1候補。";
			}catch(error){notice=window.CharacterProjectAccess.describeError(error);}
			const checked=this.getPngBatchSelectedRows().length;
			// 候補・名前の更新中は古い命名エラーを入力欄へ残さない。
			const namingErrors=s.pending||s.namingPending?[]:[...new Set(s.rows.flatMap(row=>row.errors))];
			let templateInvalid=false;
			if(namingErrors.length)try {this.parseImageFilenameTemplate(s.settings.template,{batch:true});}catch {templateInvalid=true;}
			byId("template").setAttribute("aria-invalid",String(templateInvalid));
			const formatErrors=[];
			for(const [key,label] of [["openingBracket","開始カッコ"],["closingBracket","終了カッコ"],["entrySeparator","レイヤー間の区切り"],["nameSeparator","名称間の区切り"],["noneLabel","パーツ「なし」の表記"],["identitySeparator","番号・ID間の区切り"]]) {
				const input=this.pngBatchFormatControls[key];
				input.setAttribute("aria-invalid","false");
				input.removeAttribute("aria-describedby");
				if(!namingErrors.length||input.disabled||input.hidden)continue;
				const allowEmpty=key!=="noneLabel"||s.settings.partsFormat.omitNone;
				try {this.normalizeImageFilenameCustomText(s.settings.partsFormat[key],label,{allowEmpty,allowWhitespaceOnly:allowEmpty});}
				catch(error){formatErrors.push(window.CharacterProjectAccess.describeError(error));input.setAttribute("aria-invalid","true");input.setAttribute("aria-describedby","png-batch-format-error");}
			}
			byId("format-error").textContent=[...new Set(formatErrors)].join(" ");
			byId("format-error").hidden=!formatErrors.length;
			byId("template-error").textContent=formatErrors.length&&!templateInvalid?"":namingErrors.join(" ");
			byId("template-error").hidden=!byId("template-error").textContent;
			byId("selected-count").textContent=`保存数：${checked}件`;
			byId("save-count").textContent=`保存数：${checked}件`;
			byId("list-notice").hidden=!s.pending;
			byId("list-notice").textContent="組み合わせが変更されています。［一覧を更新］を押してください。";
			const issues=byId("start-issues");issues.replaceChildren();
			if(!this.pngBatchJob)for(const issue of this.getPngBatchStartIssues()) {
				const row=document.createElement("li");row.className=issue.error?"png-batch-issue is-error":"png-batch-issue";
				const content=document.createElement("div");content.className="png-batch-issue-content";
				const tab=document.createElement("strong");tab.textContent=issue.tab==="list"?"組み合わせ・命名：":"保存先・出力：";
				const message=document.createElement("span");message.textContent=issue.message;
				content.append(tab,message);row.append(content);issues.append(row);
			}
			issues.hidden=!issues.children.length;
			byId("count").textContent=`候補 ${total}件`;
			byId("summary").textContent=`候補 ${total}件 ／ 保存対象 ${checked}件 ／ ${s.pending?"一覧の更新が必要":s.namingPending?"名前を更新中":"一覧更新済み"}`;
			byId("status").textContent=notice || "保存対象を選び、保存タブから一括出力を開始してください。";
			byId("naming-summary").textContent=`命名規則：${s.settings.template}`;
			byId("format-summary").textContent=`${{ "layer-part":"レイヤー → パーツ","part-layer":"パーツ → レイヤー","part-only":"パーツ名のみ"}[s.settings.partsFormat.nameOrder]} ／ ${s.settings.partsFormat.omitNone?"なしは省略":"なしも表記"}`;
			byId("output-summary").textContent=`${s.output.name} ／ ${s.output.size.width} × ${s.output.size.height} px ／ トリミング ${s.output.crop.width} × ${s.output.crop.height} px`;
			byId("output-reload").disabled=s.output.source!=="current";
			const folderSupported=typeof window.showDirectoryPicker==="function";
			byId("dialog").querySelectorAll("input[name='png-batch-method']").forEach(input=>{input.checked=input.value===s.method;input.disabled=input.value==="folder"&&!folderSupported;});
			byId("folder-select").disabled=s.method!=="folder"||!folderSupported;
			byId("folder").textContent=s.folder?.name || (folderSupported?"未選択（ブラウザでは完全なパスは取得できません）":"このブラウザではフォルダ保存を利用できません");
			byId("start").disabled=!checked||s.pending||s.namingPending||!!this.imageExportBusy||(s.method==="folder"&&!s.folder);
			this.setPngBatchSaveLocked(!!this.pngBatchJob);
			try {const preview=this.buildImageFilenamePartsSegments(s.settings.partsFormat,[],{config:s.config,selected:s.rows[0]?.selected||s.selected,targetLayerIds:[...s.targets]}).map(p=>p.text).join("");
				byId("parts-preview").textContent=`<parts> 展開例　${preview}`;
			}catch(error){byId("parts-preview").textContent=window.CharacterProjectAccess.describeError(error);}
			if(focusKey) [...byId("dialog").querySelectorAll("[data-batch-focus]")].find(element=>element.dataset.batchFocus===focusKey)?.focus({preventScroll:true});
		},
		renderPngBatchLayers() {
			const s=this.pngBatchState,host=byId("layers");const scroll=host.scrollTop;host.replaceChildren();
			master(byId("layers-all"),s.targets.size,s.config.layers.length);
			[...s.config.layers].reverse().forEach(layer=>{
				const enabled=s.targets.has(layer.id),fixed=this.isPngBatchSinglePartFixed(layer),choices=Array.from({length:layer.files.length+(layer.allowNone?1:0)},(_,i)=>i-(layer.allowNone?1:0));
				const item=document.createElement("div");item.className="png-batch-layer-item";
				item.classList.toggle("is-open",!!s.open[layer.id]);item.classList.toggle("is-target",enabled);
				const header=document.createElement("div");header.className="png-batch-layer-row";
				const toggle=checkbox(enabled,value=>{this.setPngBatchTarget(layer.id,value);this.renderPngBatchUI();},`${layer.name}を組み合わせへ展開`);
				toggle.dataset.batchFocus=`target:${layer.id}`;
				window.CheckboxPaint.bind(toggle,{group:"batch-target",key:layer.id,
					onPaint:value=>{this.setPngBatchTarget(layer.id,value,false);this.renderPngBatchUI();},
					onClickComplete:()=>{if(this.pngBatchState===s&&byId("dialog").open&&!this.pngBatchJob){s.open[layer.id]=true;this.renderPngBatchUI();}}});
				const disclosure=button("",()=>{s.open[layer.id]=!s.open[layer.id];this.renderPngBatchUI();},`${layer.name}のパーツ一覧を開閉`);disclosure.setAttribute("aria-expanded",String(s.open[layer.id]));
				disclosure.dataset.batchFocus=`open:${layer.id}`;
				disclosure.className="png-batch-layer-disclosure";
				const arrow=document.createElementNS("http://www.w3.org/2000/svg","svg"),arrowUse=document.createElementNS("http://www.w3.org/2000/svg","use");
				arrow.classList.add("icon","png-batch-layer-arrow");arrow.setAttribute("aria-hidden","true");arrowUse.setAttribute("href",`#icon-chevron-${s.open[layer.id]?"down":"right"}`);arrow.append(arrowUse);
				const title=document.createElement("span");title.className="png-batch-layer-name";title.textContent=layer.name;
				if (s.lockedLayerIds.has(layer.id)) {
					const badge=document.createElement("span");badge.className="png-batch-lock-badge";
					badge.textContent="ロック中";
					badge.title="バッチ内は一時変更できます。通常画面への反映時は、このレイヤーのチェックを維持します。";
					title.append(" ",badge);
				}
				const count=document.createElement("span");count.className="png-batch-layer-meta";
				count.textContent=enabled?(fixed?"1パーツ固定":`${s.parts[layer.id].length}/${choices.length}件`):`固定：${layer.files[s.selected[layer.id]]?this.getImageFilenamePartName(layer.files[s.selected[layer.id]]):"なし"}`;
				disclosure.replaceChildren(arrow,title,count);header.append(toggle,disclosure);item.append(header);
				if(s.open[layer.id]) {
					const parts=document.createElement("div");parts.className="png-batch-parts-row";
					const all=checkbox(false,value=>{this.setPngBatchParts(layer.id,value?choices:[]);this.renderPngBatchUI();},`${layer.name}の全パーツを選択・解除`);
					all.dataset.batchFocus=`parts-all:${layer.id}`;
					master(all,s.parts[layer.id].length,choices.length);all.disabled=!enabled||!choices.length||fixed;
					if(fixed)all.title="パーツが1つで「なし」がないため、選択状態は固定です。";
					const list=document.createElement("div");list.className="png-batch-part-options";
					choices.forEach(index=>{
						const label=document.createElement("label");const name=index===-1?"なし":this.getImageFilenamePartName(layer.files[index]);
						const input=checkbox(s.parts[layer.id].includes(index),value=>{
							const selected=new Set(s.parts[layer.id]);value?selected.add(index):selected.delete(index);this.setPngBatchParts(layer.id,[...selected]);this.renderPngBatchUI();
						},`${layer.name}：${name}`);input.disabled=!enabled||fixed;
						if(fixed)input.title="パーツが1つで「なし」がないため、選択状態は固定です。";
						input.dataset.batchFocus=`part:${layer.id}:${index}`;
						window.CheckboxPaint.bind(input,{group:"batch-part",key:JSON.stringify([layer.id,index]),onPaint:value=>{
							const selected=new Set(s.parts[layer.id]);value?selected.add(index):selected.delete(index);
							this.setPngBatchParts(layer.id,[...selected]);this.renderPngBatchUI();
						}});
						label.title=index===-1?"なし":layer.files[index];label.append(input,document.createTextNode(name));list.append(label);
					});parts.append(all,list);parts.classList.toggle("is-unavailable",!enabled);item.append(parts);
				}host.append(item);
			});host.scrollTop=scroll;
		},
		renderPngBatchRows() {
			const s=this.pngBatchState,host=byId("rows"),pages=byId("pages"),scroll=host.scrollTop;host.replaceChildren();pages.replaceChildren();
			const count=s.pending?0:s.rows.length,totalPages=Math.max(1,Math.ceil(count/s.pageSize));s.page=Math.min(s.page,totalPages-1);
			byId("page-size").value=String(s.pageSize);
			const move=(label,page,icon=null)=>{
				const b=button(label,()=>{s.page=page;this.renderPngBatchUI();},`${label}ページ`);
				if(icon){
					const svg=document.createElementNS("http://www.w3.org/2000/svg","svg"),use=document.createElementNS("http://www.w3.org/2000/svg","use");
					svg.classList.add("icon");svg.setAttribute("aria-hidden","true");use.setAttribute("href",`#icon-${icon}`);svg.append(use);
					b.replaceChildren(svg);b.classList.add("png-batch-icon-button");
				}
				b.disabled=s.pending||page===s.page;b.dataset.batchFocus=`page:${label}`;b.setAttribute("aria-label",`${label}ページ`);pages.append(b);
			};
			move("先頭",0,"chevrons-left");move("前",Math.max(0,s.page-1),"chevron-left");
			const from=Math.max(0,Math.min(s.page-3,totalPages-7));
			for(let i=from;i<Math.min(totalPages,from+7);i++){move(String(i+1),i);if(i===s.page)pages.lastChild.setAttribute("aria-current","page");}
			move("次",Math.min(totalPages-1,s.page+1),"chevron-right");move("最後",totalPages-1,"chevrons-right");
			["select-all","clear-all"].forEach(id=>byId(id).disabled=s.pending||s.namingPending||!count);
			const pageRows=this.getPngBatchPageRows().filter(row=>row.available);
			master(byId("page-all"),pageRows.filter(row=>s.checked.has(row.key)).length,pageRows.length);
			byId("page-all").disabled=s.pending||s.namingPending||!pageRows.length;
			if(s.pending){host.textContent="組み合わせ対象を確認し、［一覧を更新］を押してください。";return;}
			this.getPngBatchPageRows().forEach(row=>{
				const wrapper=document.createElement("label");wrapper.className="png-batch-candidate-row";wrapper.classList.toggle("is-unavailable",!row.available);
				const input=checkbox(s.checked.has(row.key),value=>{value?s.checked.add(row.key):s.checked.delete(row.key);this.renderPngBatchUI();},`${row.filename||row.batchIndex}を保存対象にする`);
				input.disabled=!row.available||s.namingPending;
				input.dataset.batchFocus=`row:${row.key}`;
				window.CheckboxPaint.bind(input,{group:"batch-candidate",key:row.key,onPaint:value=>{
					value?s.checked.add(row.key):s.checked.delete(row.key);this.renderPngBatchUI();
				}});
				const index=document.createElement("span");index.textContent=row.batchIndex;
				const name=document.createElement("span");name.className="png-batch-filename";name.textContent=s.namingPending?"名前を更新中…":row.filename||"名前を生成できません";name.title=row.filename;
				const state=document.createElement("span");state.className="png-batch-row-status";
				state.textContent=row.errors.length?"命名エラー":row.missing.length?"リンク切れ・参照不可":row.renamed?"重複リネーム":"";
				state.title=[...row.errors,...row.missing,...row.warnings].join("\n");wrapper.append(input,index,name,state);host.append(wrapper);
			});
			host.scrollTop=scroll;
		}
	});
})();
