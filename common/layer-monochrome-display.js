"use strict";
/* 表示専用の合成・ホバー。原画像と保存用Canvasには一切書き込まない。 */
(function(root){
	class Controller {
		constructor(options) {
			this.options=options; this.store=new root.CharacterLayerMonochrome.ColorAssignmentStore();
			this.active=false; this.ready=false; this.generation=0; this.entries=[]; this.targets=new Map();
			this.abort=new AbortController(); this.pointer=null; this.ctrl=false; this.dragging=false; this.hovered=null;
			const listen=(node,type,fn)=>node.addEventListener(type,fn,{signal:this.abort.signal});
			listen(window,"keydown",event=>{const ctrl=event.ctrlKey;if(ctrl!==this.ctrl){this.ctrl=ctrl;this.scheduleHover();}});
			listen(window,"keyup",event=>{this.ctrl=event.ctrlKey;this.scheduleHover();});
			listen(window,"pointerup",event=>{if(!this.active)return;this.dragging=false;if(this.pointer){this.pointer.x=event.clientX;this.pointer.y=event.clientY;}this.scheduleHover();});
			listen(window,"pointercancel",()=>this.clearPointer());
			listen(window,"blur",()=>this.clearPointer());
			listen(document,"visibilitychange",()=>{if(document.hidden)this.clearPointer();});
			listen(window,"scroll",()=>this.scheduleHover());
			listen(window,"storage",event=>{if(this.active&&event.key===this.store.storageKey)void this.updateSource();});
		}
		async activate(){this.active=true;return this.updateSource();}
		async updateSource(){
			if(!this.active)return;
			const token=++this.generation,current=()=>this.active&&token===this.generation;
			let composite=null,work=null;
			try{
				const snapshot=this.options.snapshot(),{width,height}=snapshot;
				const pixels=width*height;
				if(!Number.isSafeInteger(pixels)||width<1||height<1||pixels>16*1024*1024)throw Error("表示用画像が上限（約1600万画素）を超えます。");
				const selected=snapshot.entries.map(entry=>({
					...entry,
					layerId:entry.layer.id,
					width:Math.min(width,entry.image.naturalWidth||entry.image.width),
					height:Math.min(height,entry.image.naturalHeight||entry.image.height),
					// アプリの読込済みImageは不変。Canvas等は同一参照でも内容が変わるので除外。
					sourceKey:entry.image instanceof HTMLImageElement && entry.image.complete
						? JSON.stringify([entry.image.currentSrc||entry.image.src,entry.image.naturalWidth,entry.image.naturalHeight]) : null
				}));
				// 新旧合成、作業領域、拡大表示、ホバー用を含む保守的な上限。
				const bytes=pixels*24+selected.reduce((sum,e)=>sum+Math.ceil(e.width*e.height/8),0);
				if(bytes>256*1024*1024)throw Error("表示用データが上限（256MiB目安）を超えます。");
				const colors=this.store.get(snapshot.scope,snapshot.ids,{prune:snapshot.prune===true});
				selected.forEach(entry=>{entry.color=root.CharacterLayerMonochrome.PALETTE[colors[entry.layer.id]];});
				const sameScope=this.sourceScope===snapshot.scope;
				const matches=(old,entry)=>entry.sourceKey!==null && old.image===entry.image && old.sourceKey===entry.sourceKey && old.width===entry.width && old.height===entry.height;
				if(this.composite && sameScope && this.width===width && this.height===height
					&& selected.length===this.entries.length
					&& selected.every((entry,i)=>matches(this.entries[i],entry)
						&& this.entries[i].layerId===entry.layerId && this.entries[i].color===entry.color)){
					// レイヤー名等の参照は最新へ。保留DOMの反映と準備中解除は省かない。
					selected.forEach((entry,i)=>{this.entries[i].layer=entry.layer;});
					const refreshViewport=!this.ready||this.preparing;
					this.ready=true;this.preparing=false;this.options.ready?.();
					if(refreshViewport)this.renderViewport();
					return;
				}
				this.preparing=true;this.scheduleHover();
				this.options.busy?.(true);this.options.status?.("単色表示：準備中…",false);
				// 保持するのは現在の選択分だけ。生成中の共有Mapもこの更新内で破棄する。
				const masks=new Map();
				if(sameScope)for(const entry of this.entries)if(entry.sourceKey!==null)masks.set(entry.image,entry);
				composite=document.createElement("canvas");composite.width=width;composite.height=height;
				work=document.createElement("canvas");work.width=width;work.height=height;
				const context=composite.getContext("2d");
				for(const entry of selected){
					if(!current())return;
					const cached=masks.get(entry.image);
					entry.bits=cached&&matches(cached,entry) ? cached.bits
						: await root.CharacterPreviewPartHit.mask(entry.image,entry.width,entry.height,current);
					if(!entry.bits||!current())return;
					if(entry.sourceKey!==null)masks.set(entry.image,entry);
					this.drawEntry(context,work,entry,false);
				}
				if(!current())return;
				this.releaseImages();
				this.composite=composite;composite=null;this.work=work;work=null;
				this.entries=selected;this.sourceScope=snapshot.scope;this.width=width;this.height=height;this.ready=true;this.hovered=null;
				this.options.ready?.();this.renderViewport();
				this.options.status?.("単色・レイヤー別：有効（Ctrlでホバー不透明化を一時解除）",false);
			}catch(error){
				if(current()){
					this.deactivate();this.options.status?.("単色表示を準備できませんでした。表示モードを切り替えて、もう一度試してください。",true);this.options.error?.(error);
				}
			}finally{
				if(composite)composite.width=composite.height=1;
				if(work)work.width=work.height=1;
				if(token===this.generation){this.preparing=false;this.options.busy?.(false);this.scheduleHover();}
			}
		}
		drawEntry(context,work,entry,opaque){
			const draw=work.getContext("2d");draw.globalCompositeOperation="source-over";draw.clearRect(0,0,work.width,work.height);
			if(opaque){
				if(this.opaqueEntry!==entry){
					if(this.opaqueCanvas)this.opaqueCanvas.width=this.opaqueCanvas.height=1;
					const canvas=document.createElement("canvas");canvas.width=entry.width;canvas.height=entry.height;
					const c=canvas.getContext("2d"),image=c.createImageData(entry.width,entry.height);
					const rgb=[1,3,5].map(start=>parseInt(entry.color.slice(start,start+2),16));
					for(let p=0;p<entry.width*entry.height;p++)if(entry.bits[p>>3]&(1<<(p&7))){image.data[p*4]=rgb[0];image.data[p*4+1]=rgb[1];image.data[p*4+2]=rgb[2];image.data[p*4+3]=255;}
					c.putImageData(image,0,0);this.opaqueCanvas=canvas;this.opaqueEntry=entry;
				}
				context.drawImage(this.opaqueCanvas,0,0);return;
			}
			draw.drawImage(entry.image,0,0);draw.globalCompositeOperation="source-in";draw.fillStyle=entry.color;draw.fillRect(0,0,work.width,work.height);draw.globalCompositeOperation="source-over";
			context.drawImage(work,0,0);
		}
		bindTarget(target){
			let binding=this.targets.get(target.container);
			if(binding){binding.target=target;return binding;}
			const overlay=document.createElement("canvas");overlay.className="layer-monochrome-overlay";overlay.setAttribute("aria-hidden","true");overlay.hidden=true;target.container.append(overlay);
			binding={target,overlay};this.targets.set(target.container,binding);
			const listen=(type,fn)=>target.interaction.addEventListener(type,fn,{signal:this.abort.signal});
			listen("pointermove",event=>{
				if(!this.active||!this.ready||binding.target.hover===false)return;
				this.ctrl=event.ctrlKey;this.dragging=Boolean(event.buttons);this.pointer={binding,x:event.clientX,y:event.clientY};this.scheduleHover();
			});
			listen("pointerdown",event=>{if(!this.active)return;this.dragging=true;this.ctrl=event.ctrlKey;this.pointer={binding,x:event.clientX,y:event.clientY};this.scheduleHover();});
			listen("pointerleave",()=>{if(this.pointer?.binding===binding)this.clearPointer();});
			return binding;
		}
		renderViewport(){
			if(!this.active||!this.ready)return;
			for(const target of this.options.targets()){
				const binding=this.bindTarget(target);
				if(target.visible?.()===false){binding.overlay.hidden=true;target.container.classList.remove("layer-monochrome-active");continue;}
				const w=target.base.width||this.width,h=target.base.height||this.height;
				if(binding.overlay.width!==w||binding.overlay.height!==h){binding.overlay.width=w;binding.overlay.height=h;}
				const sharp=Boolean(target.sharp?.());
				binding.overlay.classList.toggle("is-sharp-preview",sharp);
				const context=binding.overlay.getContext("2d");context.imageSmoothingEnabled=!sharp;
				context.clearRect(0,0,w,h);context.drawImage(this.composite,0,0,w,h);
				binding.overlay.hidden=false;target.container.classList.add("layer-monochrome-active");
			}
			this.hovered=null;
			this.scheduleHover();
		}
		scheduleHover(){if(this.frame||!this.active)return;this.frame=requestAnimationFrame(()=>{this.frame=0;this.updateHover();});}
		updateHover(){
			if(!this.active||!this.ready)return;
			let hit=null;
			const pointer=this.pointer,target=pointer?.binding.target;
			if(pointer&&!this.preparing&&!this.ctrl&&!this.dragging&&target.hover!==false&&target.visible?.()!==false&&!target.blocked?.()){
				const point=root.CharacterPreviewPartHit.point(target.base.getBoundingClientRect(),this.width,this.height,pointer.x,pointer.y);
				if(point){
					for(let i=this.entries.length-1;i>=0;i--){const entry=this.entries[i];if(point.x>=entry.width||point.y>=entry.height)continue;const p=point.y*entry.width+point.x;if(entry.bits[p>>3]&(1<<(p&7))){hit=entry;break;}}
				}
			}
			if(hit===this.hovered)return;
			this.hovered=hit;
			// 通常の完成合成は保持。ホバー表示は作業Canvasへ合成し、解除は完成合成から復帰。
			const canvas=hit?document.createElement("canvas"):null;
			if(canvas){canvas.width=this.width;canvas.height=this.height;}
			try{
				if(hit){const c=canvas.getContext("2d");for(const entry of this.entries)this.drawEntry(c,this.work,entry,entry===hit);}
				for(const binding of this.targets.values()){
					if(binding.overlay.hidden)continue;
					const c=binding.overlay.getContext("2d");c.clearRect(0,0,binding.overlay.width,binding.overlay.height);c.drawImage(hit?canvas:this.composite,0,0,binding.overlay.width,binding.overlay.height);
				}
			}finally{if(canvas)canvas.width=canvas.height=1;}
		}
		clearPointer(){this.pointer=null;this.ctrl=false;this.dragging=false;this.scheduleHover();}
		releaseImages(){
			for(const canvas of [this.composite,this.work,this.opaqueCanvas])if(canvas)canvas.width=canvas.height=1;
			this.composite=this.work=this.opaqueCanvas=this.opaqueEntry=null;this.entries=[];this.sourceScope=null;
		}
		invalidate({keepDisplay=false}={}){
			this.generation++;this.ready=false;this.preparing=false;this.hovered=null;this.pointer=null;
			if(this.frame){cancelAnimationFrame(this.frame);this.frame=0;}
			if(!keepDisplay){for(const binding of this.targets.values()){binding.overlay.hidden=true;binding.target.container.classList.remove("layer-monochrome-active");binding.overlay.width=binding.overlay.height=1;}this.releaseImages();}
		}
		deactivate(){this.active=false;this.invalidate();this.options.busy?.(false);this.options.deactivate?.();}
		dispose(){this.deactivate();this.abort.abort();for(const binding of this.targets.values())binding.overlay.remove();this.targets.clear();}
	}
	root.CharacterLayerMonochromeDisplay={Controller};
})(window);
