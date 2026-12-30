"use strict";
/* 合成済み画像だけの不透明化。原画像・書き出しCanvasは変更しない。 */
(function(root){
	function makeOpaquePixels(pixels) {
		const out=new Uint8ClampedArray(pixels);
		for(let i=3;i<out.length;i+=4)if(out[i]!==0)out[i]=255;
		return out;
	}
	class Controller {
		constructor(options) {
			this.options=options;this.active=false;this.ready=false;this.generation=0;this.targets=new Map();
		}
		async activate(){this.active=true;return this.updateSource();}
		async updateSource(){
			if(!this.active)return;
			const token=++this.generation,current=()=>this.active&&token===this.generation;
			let canvas=null;
			try{
				const snapshot=this.options.snapshot(),{width,height}=snapshot;
				if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>16*1024*1024)throw Error("表示用画像が上限（約1600万画素）を超えます。");
				const sources=(snapshot.entries||[]).map(e=>({image:e.image,
					key:e.image instanceof root.HTMLImageElement&&e.image.complete
						? JSON.stringify([e.image.currentSrc||e.image.src,e.image.naturalWidth,e.image.naturalHeight]):null}));
				const same=snapshot.canvas
					? this.sourceCanvas===snapshot.canvas&&typeof snapshot.revision==='string'&&this.revision===snapshot.revision
					: !this.sourceCanvas&&sources.length===this.sources?.length&&sources.every((e,i)=>e.key!==null&&e.image===this.sources[i].image&&e.key===this.sources[i].key);
				if(this.composite&&this.scope===snapshot.scope&&this.width===width&&this.height===height&&same){
					const redraw=!this.ready;this.ready=true;this.options.ready?.();if(redraw)this.renderViewport();return;
				}
				this.options.busy?.(true);this.options.status?.("半透明を不透明化：準備中…",false);
				canvas=root.document.createElement("canvas");canvas.width=width;canvas.height=height;
				const context=canvas.getContext("2d",{willReadFrequently:true});
				// 必ず通常の合成を完了してからアルファを変える。
				if(snapshot.canvas)context.drawImage(snapshot.canvas,0,0);
				else for(const source of sources)context.drawImage(source.image,0,0);
				for(let y=0;y<height;y+=128){
					if(!current())return;
					const rows=Math.min(128,height-y),image=context.getImageData(0,y,width,rows);
					image.data.set(makeOpaquePixels(image.data));context.putImageData(image,0,y);
					await new Promise(resolve=>setTimeout(resolve,0));
				}
				if(!current())return;
				this.release();this.composite=canvas;canvas=null;this.width=width;this.height=height;
				this.sources=sources;this.scope=snapshot.scope;this.sourceCanvas=snapshot.canvas;this.revision=snapshot.revision;this.ready=true;
				this.options.ready?.();this.renderViewport();this.options.status?.("半透明を不透明化：有効",false);
			}catch(error){
				if(current()){this.deactivate();this.options.status?.("不透明化を準備できませんでした。表示モードを切り替えて、もう一度試してください。",true);this.options.error?.(error);}
			}finally{
				if(canvas)canvas.width=canvas.height=1;
				if(token===this.generation)this.options.busy?.(false);
			}
		}
		renderViewport(){
			if(!this.active||!this.ready)return;
			for(const target of this.options.targets()){
				let overlay=this.targets.get(target.container);
				if(!overlay){overlay=root.document.createElement("canvas");overlay.className="composite-opacity-overlay";overlay.setAttribute("aria-hidden","true");target.container.append(overlay);this.targets.set(target.container,overlay);}
				if(target.visible?.()===false){overlay.hidden=true;target.container.classList.remove("composite-opacity-active");continue;}
				const width=target.base.width||this.width,height=target.base.height||this.height;
				if(overlay.width!==width||overlay.height!==height){overlay.width=width;overlay.height=height;}
				const sharp=Boolean(target.sharp?.());
				overlay.classList.toggle("is-sharp-preview",sharp);
				const context=overlay.getContext("2d");context.imageSmoothingEnabled=!sharp;
				context.clearRect(0,0,width,height);context.drawImage(this.composite,0,0,width,height);
				overlay.hidden=false;target.container.classList.add("composite-opacity-active");
			}
		}
		release(){
			if(this.composite)this.composite.width=this.composite.height=1;
			this.composite=null;this.sources=null;this.sourceCanvas=null;this.revision=null;this.scope=null;
		}
		invalidate({keepDisplay=false}={}){
			this.generation++;this.ready=false;
			if(!keepDisplay){for(const [container,overlay] of this.targets){overlay.hidden=true;overlay.width=overlay.height=1;container.classList.remove("composite-opacity-active");}this.release();}
		}
		deactivate(){this.active=false;this.invalidate();this.options.busy?.(false);this.options.deactivate?.();}
		dispose(){this.deactivate();for(const overlay of this.targets.values())overlay.remove();this.targets.clear();}
	}
	const api={makeOpaquePixels,Controller};
	root.CharacterCompositeOpacityDisplay=api;
	if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
