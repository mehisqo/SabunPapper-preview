"use strict";

// PNGバッチ：固定した画像・出力条件を順次保存。通常画面の選択は変更しない。
(() => {
	const byId = id => document.getElementById(`png-batch-${id}`);
	const metadata = file => ({size:file.size,lastModified:file.lastModified});
	const same = (a,b) => a.size===b.size && a.lastModified===b.lastModified;
	const key = name => name.toLowerCase();
	Object.assign(window.CharacterViewer.prototype, {
		createPngBatchExportJob() {
			const s=this.pngBatchState, rows=this.getPngBatchSelectedRows();
			if(!s||s.pending||s.namingPending||!rows.length)throw new Error("更新済みの保存候補を1件以上選択してください。");
			this.validatePngExportSize(s.output.size);
			return {rows:structuredClone(rows),config:structuredClone(s.config),output:structuredClone(s.output),
				originalSize:{...s.originalSize},images:new Map(s.imageObjects),method:s.method,folder:s.folder,
				entries:[],stopRequested:false,state:s};
		},
		createPngBatchRowSnapshot(job,row) {
			const sourceImages=[],sourceFiles=[];
			for(const layer of job.config.layers) {
				if(!layer.files.length || row.selected[layer.id]===-1)continue;
				const file=layer.files[row.selected[layer.id]],image=job.images.get(file);
				if(!file||!image)throw new Error(`${layer.name}の画像を読み込めません：${file||"選択不明"}`);
				sourceImages.push(image);sourceFiles.push(file);
			}
			return {originalSize:{...job.originalSize},sourceImages,sourceFiles,
				crop:{...job.output.crop},size:{...job.output.size}};
		},
		async inspectPngBatchDestinations(job) {
			const reserved=new Map();
			for await(const [name,handle] of job.folder.entries())reserved.set(key(name),{name,handle,kind:handle.kind});
			const entries=[];
			for(const row of job.rows) {
				const existing=reserved.get(key(row.filename));
				if(existing?.kind==="file")existing.metadata=metadata(await existing.handle.getFile());
				entries.push({...row,existing:existing||null,overwriteApproved:false});
			}
			return {entries,conflicts:entries.filter(e=>e.existing),reserved};
		},
		renamePngBatchCopies(job,inspected) {
			const reserved=new Set([...inspected.reserved.keys(),...inspected.entries.map(e=>key(e.filename))]);
			return inspected.entries.map(entry=>{
				if(!entry.existing)return {...entry};
				const stem=entry.filename.slice(0,-4);let n=1,name;
				do{name=`${stem}~copy${String(n++).padStart(3,"0")}.png`;}while(reserved.has(key(name)));
				if(name.length>255)throw new Error("別名のファイル名が255文字を超えます。命名規則を短くしてください。");
				reserved.add(key(name));return {...entry,filename:name,existing:null,overwriteApproved:false};
			});
		},
		async writePngBatchFile(folder,entry,blob) {
			let handle,baseline,writer,created=false,closing=false;
			try {
				if(entry.existing) {
					if(!entry.overwriteApproved||entry.existing.kind!=="file")throw new Error("この保存先の上書きは許可されていません。");
					handle=entry.existing.handle;baseline=entry.existing.metadata;
					if(!same(metadata(await handle.getFile()),baseline))throw new Error("確認後に保存先ファイルが変更されました。");
				} else {
					// 大小文字を含む新規競合も確認する。create:trueは既存を返すため単独では安全でない。
					for await(const [name] of folder.entries())if(key(name)===key(entry.filename))throw new Error("保存先に同名のファイル・フォルダが存在します。");
					handle=await folder.getFileHandle(entry.filename,{create:true});created=true;
					baseline=metadata(await handle.getFile());
					if(baseline.size!==0)throw new Error("保存先ファイルが作成前後に変更されました。");
				}
				writer=await handle.createWritable({mode:"exclusive"});
				if(!same(metadata(await handle.getFile()),baseline))throw new Error("書込開始時に保存先ファイルが変更されました。");
				await writer.write(blob);
				if(!same(metadata(await handle.getFile()),baseline))throw new Error("書込中に保存先ファイルが変更されました。");
				closing=true;await writer.close();writer=null;
			} catch(error) {
				if(writer)try{await writer.abort();}catch{ /* close失敗後など、既に終了したwriterはabort不可。 */ }
				// DOMException.messageは読取専用。元例外を変更せず補足する。
				const note=created?" 新規の0KBファイルが残っている可能性があります。保存先を確認してください。"
					:closing?" 保存確定の成否が不明です。保存先の内容を確認してください。":"";
				const failure=new Error(`${window.CharacterProjectAccess.describeError(error)}${note}`,{cause:error});
				failure.fileMayRemain=created;throw failure;
			}
		},
		async runPngBatchExportJob(job,onErrorDecision) {
			const result={completed:0,failed:0,unprocessed:job.entries.length,stopped:false};
			for(const entry of job.entries) {
				if(job.stopRequested)break;
				job.onProgress?.(result,entry);
				try {
					const blob=await this.createPngBlob(this.createPngBatchRowSnapshot(job,entry));
					if(job.method==="folder")await this.writePngBatchFile(job.folder,entry,blob);
					else this.downloadPngBlob(blob,entry.filename);
					result.completed++;
				} catch(error) {
					result.failed++;
					if(job.stopRequested||await onErrorDecision(error,entry)!=="skip")job.stopRequested=true;
				}
				result.unprocessed=job.entries.length-result.completed-result.failed;
				job.onProgress?.(result,null);
				await new Promise(resolve=>setTimeout(resolve,0));
			}
			result.stopped=job.stopRequested;return result;
		},

		// 保存タブ内で競合／エラーを判断する。別モーダルを重ねず中断も常に可能。
		initializePngBatchSaveUI() {
			byId("start").addEventListener("click",()=>this.startPngBatchExport());
			byId("stop").addEventListener("click",()=>this.requestPngBatchStop());
			for(const [id,value]of [["overwrite","overwrite"],["copy","copy"],["skip","skip"],["cancel-save","stop"],["confirm-save","continue"]]) {
				byId(id).addEventListener("click",()=>this.pngBatchDecision?.(value));
			}
		},
		setPngBatchSaveLocked(locked) {
			byId("apply").disabled=locked;
			byId("dialog").querySelector("[data-batch-panel='list']").inert=locked;
			byId("save-settings").inert=locked;
			byId("dialog").querySelectorAll("[data-batch-tab]").forEach(tab=>tab.disabled=locked);
			byId("stop").hidden=!locked;
			document.getElementById("open-png-batch-help").disabled=locked;
			byId("progress").hidden=!locked;
		},
		requestPngBatchStop() {
			if(!this.pngBatchJob)return;
			this.pngBatchJob.stopRequested=true;
			this.pngBatchDecision?.("stop");
			byId("status").textContent="中断を受け付けました。処理中の1枚が完了したら停止します。";
		},
		askPngBatchDecision(title,message,entries,choices) {
			byId("save-confirm").hidden=false;
			byId("save-confirm-title").textContent=title;byId("save-confirm-message").textContent=message;
			const list=byId("save-confirm-list");list.replaceChildren();
			for(const entry of entries){const item=document.createElement("li");item.textContent=entry;list.append(item);}
			for(const id of ["overwrite","copy","skip","cancel-save","confirm-save"])byId(id).hidden=!choices.includes(id);
			byId(choices[0]).focus();
			return new Promise(resolve=>{this.pngBatchDecision=value=>{this.pngBatchDecision=null;byId("save-confirm").hidden=true;resolve(value);};});
		},
		async startPngBatchExport() {
			if(this.pngBatchJob||this.imageExportBusy||window.characterLoader?.busy)return;
			let job,result,notice="";
			try {
				job=this.createPngBatchExportJob();
				if(job.method==="folder"&&!job.folder)throw new Error("保存先フォルダを選択してください。");
				this.pngBatchJob=job;this.imageExportBusy=true;this.pngBatchState.tab="save";
				this.closePngBatchMenus();this.renderPngBatchUI();byId("start").disabled=true;
				byId("progress").max=job.rows.length;byId("progress").value=0;
				byId("status").textContent="保存先を確認しています…";
				if(job.method==="folder") {
					if(job.folder.queryPermission&&await job.folder.queryPermission({mode:"readwrite"})!=="granted"
						&&await job.folder.requestPermission({mode:"readwrite"})!=="granted")throw new Error("保存先の書込権限がありません。");
					const inspected=await this.inspectPngBatchDestinations(job);
					if(job.stopRequested)return;
					job.entries=inspected.entries;
					if(inspected.conflicts.length) {
						const canOverwrite=inspected.conflicts.every(e=>e.existing.kind==="file");
						const decision=await this.askPngBatchDecision("保存先に同名の項目があります",`${inspected.conflicts.length}件が競合しています。上書きは元の内容を置き換えます。`,
							inspected.conflicts.map(e=>`${e.filename}${e.existing.kind==="directory"?"（フォルダ：上書き不可）":""}`),
							[...(canOverwrite?["overwrite"]:[]),"copy","cancel-save"]);
						if(decision==="stop")return;
						if(decision==="copy") {
							job.entries=this.renamePngBatchCopies(job,inspected);
							const choice=await this.askPngBatchDecision("別名で保存する名前を確認", "競合した項目だけ~copyの連番を付けます。",
								job.entries.filter((e,i)=>e.filename!==job.rows[i].filename).map(e=>e.filename),["confirm-save","cancel-save"]);
							if(choice!=="continue")return;
						}else job.entries.forEach(e=>e.overwriteApproved=!!e.existing);
					}
				}else job.entries=job.rows.map(row=>({...row,existing:null}));
				job.onProgress=(stats,entry)=>{
					byId("progress").value=stats.completed+stats.failed;
					byId("status").textContent=`${job.method==="download"?"ダウンロード要求":"保存完了"} ${stats.completed}/${job.entries.length}件 ／ 失敗 ${stats.failed}件${entry?`：${entry.filename}`:""}`;
				};
				result=await this.runPngBatchExportJob(job,(error,entry)=>this.askPngBatchDecision("保存中にエラーが発生しました",window.CharacterProjectAccess.describeError(error),[entry.filename],["skip","cancel-save"]));
				notice=`${result.stopped?"中断しました。":"処理が終了しました。"}${job.method==="download"?`${result.completed}件のダウンロードを要求しました。`:`保存完了 ${result.completed}件。`} ／ 失敗 ${result.failed}件 ／ 未処理 ${result.unprocessed}件。`;
				if(result.completed){const s=job.state;s.history=[s.settings.template,...s.history.filter(t=>t!==s.settings.template)].slice(0,30);this.savePngBatchPreferences({historyOnly:true});}
			}catch(error){notice=`一括保存を開始／継続できませんでした：${window.CharacterProjectAccess.describeError(error)}`;}
			finally {
				if(job&&this.pngBatchJob===job) {
					this.pngBatchJob=null;this.pngBatchDecision=null;this.imageExportBusy=false;
					byId("save-confirm").hidden=true;this.renderPngBatchUI();
					byId("status").textContent=notice||"保存を中断しました。";
				}else if(notice)byId("status").textContent=notice;
			}
		}
	});
})();
