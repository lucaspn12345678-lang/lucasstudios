const cv = document.getElementById("cv");
const ctx = cv.getContext("2d", { alpha:true });

const statusEl = document.getElementById("status");
const fileEl = document.getElementById("file");
const btnImport = document.getElementById("btnImport");
const btnSave = document.getElementById("btnSave");
const btnExport = document.getElementById("btnExport");

const assetGrid = document.getElementById("assetGrid");
const frameList = document.getElementById("frameList");
const btnAddFrame = document.getElementById("btnAddFrame");
const btnDupFrame = document.getElementById("btnDupFrame");
const btnDelFrame = document.getElementById("btnDelFrame");

const opacityEl = document.getElementById("opacity");
const opacityVal = document.getElementById("opacityVal");
const btnFront = document.getElementById("btnFront");
const btnBack = document.getElementById("btnBack");
const btnToFront = document.getElementById("btnToFront");
const btnToBack = document.getElementById("btnToBack");
const btnDelete = document.getElementById("btnDelete");

const toolBtns = [...document.querySelectorAll("button.tool")];
const tabBtns = [...document.querySelectorAll("button.tab")];
const assetsTab = document.getElementById("assetsTab");
const framesTab = document.getElementById("framesTab");

const PAGE_W=1080, PAGE_H=1920;
const MIN_Z=0.25, MAX_Z=3.5;

let tool="select";

let view={panX:0, panY:0, zoom:0.6};

let assets=[];
let doc={frames:[], activeFrameId:null};

let selected={kind:null, id:null};
let selectedAssetId=null;

let drag=null;
let pointers=new Map();
let lastPinch=null, lastCentroid=null;

let saveTimer=null;

function uid(){ return Math.random().toString(16).slice(2)+Date.now().toString(16); }
function clamp(v,a,b){ return Math.max(a, Math.min(b,v)); }
function setStatus(t){ statusEl.textContent=t||""; }
function deepCopy(x){ return JSON.parse(JSON.stringify(x)); }

function activeFrame(){ return doc.frames.find(f=>f.id===doc.activeFrameId) || null; }

function inRect(px,py,r){ return px>=r.x && py>=r.y && px<=r.x+r.w && py<=r.y+r.h; }

function screenToDoc(sx,sy){ return { x:(sx-view.panX)/view.zoom, y:(sy-view.panY)/view.zoom }; }
function docToScreen(dx,dy){ return { x: dx*view.zoom + view.panX, y: dy*view.zoom + view.panY }; }
function zoomAt(factor, pivotX, pivotY){
  const nz=clamp(view.zoom*factor, MIN_Z, MAX_Z);
  const bx=(pivotX-view.panX)/view.zoom;
  const by=(pivotY-view.panY)/view.zoom;
  view.zoom=nz;
  view.panX=pivotX - bx*nz;
  view.panY=pivotY - by*nz;
}

function rectHandles(r){
  const x=r.x,y=r.y,w=r.w,h=r.h;
  return [
    {k:"nw",x:x,y:y},{k:"ne",x:x+w,y:y},{k:"sw",x:x,y:y+h},{k:"se",x:x+w,y:y+h},
    {k:"n",x:x+w/2,y:y},{k:"s",x:x+w/2,y:y+h},{k:"w",x:x,y:y+h/2},{k:"e",x:x+w,y:y+h/2},
  ];
}
function hitHandle(px,py,r){
  const R=18;
  for(const h of rectHandles(r)){
    if(Math.hypot(px-h.x,py-h.y)<=R) return h.k;
  }
  return null;
}
function wrapText(text, boxW, fontSize){
  const maxChars = Math.max(6, Math.floor(boxW / (fontSize*0.55)));
  const words = (text||"").split(/\s+/).filter(Boolean);
  const lines=[];
  let cur="";
  for(const w of words){
    const next=cur ? (cur+" "+w) : w;
    if(next.length>maxChars){
      if(cur) lines.push(cur);
      cur=w;
    } else cur=next;
  }
  if(cur) lines.push(cur);
  return lines.length?lines:[""];
}

// IndexedDB
const DB_NAME="lucasstudios";
const DB_VER=1;
let db=null;

function idbOpen(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded=()=>{
      const d=req.result;
      if(!d.objectStoreNames.contains("assets")) d.createObjectStore("assets",{keyPath:"id"});
      if(!d.objectStoreNames.contains("project")) d.createObjectStore("project",{keyPath:"key"});
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
function store(name, mode="readonly"){ return db.transaction(name, mode).objectStore(name); }
function put(name, val){
  return new Promise((res,rej)=>{
    const r=store(name,"readwrite").put(val);
    r.onsuccess=()=>res();
    r.onerror=()=>rej(r.error);
  });
}
function getAll(name){
  return new Promise((res,rej)=>{
    const r=store(name).getAll();
    r.onsuccess=()=>res(r.result||[]);
    r.onerror=()=>rej(r.error);
  });
}
async function loadImageFromBlob(blob){
  const url=URL.createObjectURL(blob);
  try{
    const img=await new Promise((res,rej)=>{
      const i=new Image();
      i.onload=()=>res(i);
      i.onerror=rej;
      i.src=url;
    });
    return img;
  } finally { URL.revokeObjectURL(url); }
}
function canvasToBlob(c){ return new Promise(res=>c.toBlob(res,"image/png")); }

async function loadAll(){
  db=await idbOpen();

  const recs=await getAll("assets");
  recs.sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  assets=[];
  for(const r of recs){
    const imgFull=await loadImageFromBlob(r.blob);
    const thumbImg=await loadImageFromBlob(r.thumbBlob);
    assets.push({id:r.id,name:r.name,blob:r.blob,thumbBlob:r.thumbBlob,imgFull,thumbImg,w:r.w,h:r.h,createdAt:r.createdAt});
  }
  selectedAssetId = assets[0]?.id || null;

  const proj=await getAll("project");
  const p=proj.find(x=>x.key==="main");
  if(p?.value){
    doc=p.value;
  } else {
    const f={id:uid(), name:"Frame 1", panels:[], items:[]};
    doc.frames=[f];
    doc.activeFrameId=f.id;
  }
  if(!doc.activeFrameId && doc.frames[0]) doc.activeFrameId=doc.frames[0].id;

  renderAssets();
  renderFrames();
  syncPropsUI();
  setStatus(assets.length ? "Carregado ✅" : "Importe seus sprites/stickers.");
}

async function saveAll(){
  await put("project",{key:"main", value:doc});
  setStatus("Salvo ✅");
}
function debounceSave(){
  if(saveTimer) clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>saveAll().catch(()=>{}), 450);
}

async function importAssets(files){
  for(const file of files){
    const id=uid();
    const blob=file;

    const imgFull=await loadImageFromBlob(blob);
    const max=128;
    const ratio=imgFull.width/imgFull.height;
    let tw,th;
    if(ratio>=1){ tw=max; th=Math.max(1,Math.floor(max/ratio)); }
    else { th=max; tw=Math.max(1,Math.floor(max*ratio)); }
    const c=document.createElement("canvas");
    c.width=tw; c.height=th;
    c.getContext("2d").drawImage(imgFull,0,0,tw,th);
    const thumbBlob=await canvasToBlob(c);
    const thumbImg=await loadImageFromBlob(thumbBlob);

    const rec={id, name:file.name||("asset_"+id.slice(0,6)), blob, thumbBlob, createdAt:Date.now(), w:imgFull.width, h:imgFull.height};
    await put("assets", rec);

    assets.push({id, name:rec.name, blob, thumbBlob, imgFull, thumbImg, w:rec.w, h:rec.h, createdAt:rec.createdAt});
    if(!selectedAssetId) selectedAssetId=id;
  }
  renderAssets();
  debounceSave();
}

// UI tabs/tools
function setTool(t){
  tool=t;
  toolBtns.forEach(b=>b.classList.toggle("active", b.dataset.tool===t));
  setStatus({
    select:"Selecionar: mover/resize. 2 dedos: zoom/pan.",
    panel:"Quadro: toque e arraste para criar.",
    sticker:"Sticker: selecione asset e toque dentro de um quadro.",
    text:"Texto: toque dentro de um quadro.",
    bubble:"Balão: toque dentro de um quadro."
  }[t] || "");
}
toolBtns.forEach(b=>b.addEventListener("click",()=>setTool(b.dataset.tool)));

function setTab(t){
  tabBtns.forEach(b=>b.classList.toggle("active", b.dataset.tab===t));
  assetsTab.classList.toggle("hidden", t!=="assets");
  framesTab.classList.toggle("hidden", t!=="frames");
}
tabBtns.forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.tab)));

// Assets UI
function renderAssets(){
  assetGrid.innerHTML="";
  for(const a of assets){
    const d=document.createElement("div");
    d.className="asset"+(a.id===selectedAssetId?" sel":"");
    const im=document.createElement("img");
    im.src=a.thumbImg.src;
    d.appendChild(im);
    d.onclick=()=>{
      selectedAssetId=a.id;
      renderAssets();
      setStatus("Asset selecionado: "+a.name);
    };
    assetGrid.appendChild(d);
  }
}

// Frames UI
function renderFrames(){
  frameList.innerHTML="";
  doc.frames.forEach((f, idx)=>{
    const row=document.createElement("div");
    row.className="frame"+(f.id===doc.activeFrameId?" sel":"");
    const left=document.createElement("div");
    left.innerHTML=`<div><b>${f.name||("Frame "+(idx+1))}</b></div><small>${f.panels.length} quadros • ${f.items.length} itens</small>`;
    const right=document.createElement("small");
    right.textContent="#"+(idx+1);
    row.appendChild(left);
    row.appendChild(right);
    row.onclick=()=>{
      doc.activeFrameId=f.id;
      selected={kind:null,id:null};
      renderFrames();
      syncPropsUI();
      debounceSave();
    };
    frameList.appendChild(row);
  });
}

btnAddFrame.onclick=()=>{
  const n=doc.frames.length+1;
  const f={id:uid(), name:"Frame "+n, panels:[], items:[]};
  doc.frames.push(f);
  doc.activeFrameId=f.id;
  renderFrames();
  selected={kind:null,id:null};
  syncPropsUI();
  debounceSave();
};
btnDupFrame.onclick=()=>{
  const f=activeFrame(); if(!f) return;
  const copy=deepCopy(f);
  copy.id=uid();
  copy.name=(f.name||"Frame")+" (cópia)";
  doc.frames.push(copy);
  doc.activeFrameId=copy.id;
  renderFrames();
  selected={kind:null,id:null};
  syncPropsUI();
  debounceSave();
};
btnDelFrame.onclick=()=>{
  if(doc.frames.length<=1){ alert("Precisa ter pelo menos 1 frame."); return; }
  const f=activeFrame(); if(!f) return;
  if(!confirm("Excluir este frame?")) return;
  doc.frames=doc.frames.filter(x=>x.id!==f.id);
  doc.activeFrameId=doc.frames[0].id;
  selected={kind:null,id:null};
  renderFrames();
  syncPropsUI();
  debounceSave();
};

// Selection / Z order
function getPanelAt(x,y){
  const f=activeFrame(); if(!f) return null;
  for(let i=f.panels.length-1;i>=0;i--){
    const p=f.panels[i];
    if(inRect(x,y,p)) return p;
  }
  return null;
}
function getItemAt(x,y){
  const f=activeFrame(); if(!f) return null;
  for(let i=f.items.length-1;i>=0;i--){
    const it=f.items[i];
    if(inRect(x,y,it)) return it;
  }
  return null;
}
function bring(kind, id, dir){
  const f=activeFrame(); if(!f) return;
  const arr = kind==="item" ? f.items : f.panels;
  const i=arr.findIndex(x=>x.id===id);
  if(i<0) return;
  if(dir==="front" && i<arr.length-1) [arr[i],arr[i+1]]=[arr[i+1],arr[i]];
  else if(dir==="back" && i>0) [arr[i],arr[i-1]]=[arr[i-1],arr[i]];
  else if(dir==="toFront"){ const [x]=arr.splice(i,1); arr.push(x); }
  else if(dir==="toBack"){ const [x]=arr.splice(i,1); arr.unshift(x); }
  debounceSave();
}

btnFront.onclick=()=>{ if(selected.kind) bring(selected.kind, selected.id, "front"); };
btnBack.onclick =()=>{ if(selected.kind) bring(selected.kind, selected.id, "back"); };
btnToFront.onclick=()=>{ if(selected.kind) bring(selected.kind, selected.id, "toFront"); };
btnToBack.onclick =()=>{ if(selected.kind) bring(selected.kind, selected.id, "toBack"); };

btnDelete.onclick=()=>{
  const f=activeFrame(); if(!f) return;
  if(!selected.kind) return;
  if(!confirm("Excluir selecionado?")) return;
  if(selected.kind==="item") f.items=f.items.filter(x=>x.id!==selected.id);
  if(selected.kind==="panel") f.panels=f.panels.filter(x=>x.id!==selected.id);
  selected={kind:null,id:null};
  syncPropsUI();
  renderFrames();
  debounceSave();
};

opacityEl.oninput=()=>{
  opacityVal.textContent=opacityEl.value+"%";
  const f=activeFrame(); if(!f) return;
  if(!selected.kind) return;
  const arr = selected.kind==="item" ? f.items : f.panels;
  const o=arr.find(x=>x.id===selected.id);
  if(!o) return;
  o.opacity = parseInt(opacityEl.value,10)/100;
  debounceSave();
};
function syncPropsUI(){
  const f=activeFrame(); 
  let op=1;
  if(f && selected.kind){
    const arr = selected.kind==="item" ? f.items : f.panels;
    const o=arr.find(x=>x.id===selected.id);
    op = (o?.opacity ?? 1);
  }
  const pct=Math.round(op*100);
  opacityEl.value=String(pct);
  opacityVal.textContent=pct+"%";
}

// Canvas resize
function resize(){
  const dpr=devicePixelRatio||1;
  cv.width=Math.floor(cv.clientWidth*dpr);
  cv.height=Math.floor(cv.clientHeight*dpr);
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
new ResizeObserver(resize).observe(cv);
resize();

function centerPage(){
  view.zoom = clamp(cv.clientWidth / (PAGE_W+200), 0.35, 0.9);
  view.panX = (cv.clientWidth - PAGE_W*view.zoom)/2;
  view.panY = 30;
}

// Draw loop
function draw(){
  ctx.fillStyle="#0e0f12";
  ctx.fillRect(0,0,cv.clientWidth,cv.clientHeight);

  const tl=docToScreen(0,0);
  const br=docToScreen(PAGE_W,PAGE_H);

  ctx.fillStyle="rgba(0,0,0,0.35)";
  ctx.fillRect(tl.x+10, tl.y+14, br.x-tl.x, br.y-tl.y);

  ctx.fillStyle="#fff";
  ctx.fillRect(tl.x, tl.y, br.x-tl.x, br.y-tl.y);

  const f=activeFrame();
  if(!f){ requestAnimationFrame(draw); return; }

  for(const p of f.panels){
    const a=(p.opacity ?? 1);
    const ptl=docToScreen(p.x,p.y);
    const pbr=docToScreen(p.x+p.w,p.y+p.h);
    ctx.save();
    ctx.globalAlpha=a;
    ctx.strokeStyle="#000";
    ctx.lineWidth=3;
    ctx.strokeRect(ptl.x, ptl.y, pbr.x-ptl.x, pbr.y-ptl.y);
    if(selected.kind==="panel" && selected.id===p.id){
      ctx.globalAlpha=1;
      ctx.strokeStyle="#6EE7FF";
      ctx.lineWidth=3;
      ctx.strokeRect(ptl.x-2, ptl.y-2, (pbr.x-ptl.x)+4, (pbr.y-ptl.y)+4);
    }
    ctx.restore();
  }

  for(const it of f.items){
    const pn = it.panelId ? f.panels.find(p=>p.id===it.panelId) : null;
    ctx.save();
    if(pn){
      const t=docToScreen(pn.x,pn.y);
      const b=docToScreen(pn.x+pn.w,pn.y+pn.h);
      ctx.beginPath();
      ctx.rect(t.x,t.y,b.x-t.x,b.y-t.y);
      ctx.clip();
    }
    ctx.globalAlpha=(it.opacity ?? 1);

    if(it.type==="sticker"){
      const a=assets.find(x=>x.id===it.assetId);
      if(a){
        const s=docToScreen(it.x,it.y);
        ctx.imageSmoothingEnabled=true;
        ctx.drawImage(a.imgFull, s.x, s.y, it.w*view.zoom, it.h*view.zoom);
      }
    } else if(it.type==="text"){
      const s=docToScreen(it.x,it.y);
      const w=it.w*view.zoom, h=it.h*view.zoom;
      ctx.fillStyle="rgba(255,255,255,0.75)";
      ctx.fillRect(s.x,s.y,w,h);
      ctx.fillStyle="#000";
      const fs=(it.fontSize||48)*view.zoom;
      ctx.font=`${Math.max(10,fs)}px system-ui`;
      ctx.textBaseline="top";
      const lines=wrapText(it.text||"", it.w, it.fontSize||48);
      const lh=(it.fontSize||48)*1.15*view.zoom;
      let y=s.y+10;
      for(const line of lines){ ctx.fillText(line, s.x+10, y); y+=lh; }
    } else if(it.type==="bubble"){
      const s=docToScreen(it.x,it.y);
      const w=it.w*view.zoom, h=it.h*view.zoom;
      ctx.fillStyle="#fff";
      ctx.strokeStyle="#000";
      ctx.lineWidth=3;
      ctx.beginPath();
      ctx.ellipse(s.x+w/2, s.y+h/2, w/2, h/2, 0, 0, Math.PI*2);
      ctx.fill(); ctx.stroke();
      if(it.tail){
        const t=docToScreen(it.tail.x,it.tail.y);
        const baseX=s.x+w/2, baseY=s.y+h;
        ctx.beginPath();
        ctx.moveTo(baseX-18, baseY-6);
        ctx.lineTo(t.x, t.y);
        ctx.lineTo(baseX+18, baseY-6);
        ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle="#000";
      const fs=(it.fontSize||44)*view.zoom;
      ctx.font=`${Math.max(10,fs)}px system-ui`;
      ctx.textAlign="center";
      ctx.textBaseline="middle";
      const lines=wrapText(it.text||"", it.w*0.9, it.fontSize||44);
      const lh=(it.fontSize||44)*1.15*view.zoom;
      const startY=s.y+h/2 - (lines.length-1)*lh/2;
      lines.forEach((ln,i)=>ctx.fillText(ln, s.x+w/2, startY+i*lh));
      ctx.textAlign="left"; ctx.textBaseline="alphabetic";
    }

    if(selected.kind==="item" && selected.id===it.id){
      const s=docToScreen(it.x,it.y);
      ctx.save();
      ctx.globalAlpha=1;
      ctx.strokeStyle="#6EE7FF";
      ctx.lineWidth=3;
      ctx.strokeRect(s.x,s.y,it.w*view.zoom,it.h*view.zoom);
      ctx.fillStyle="#6EE7FF";
      for(const h of rectHandles(it)){
        const hs=docToScreen(h.x,h.y);
        ctx.beginPath(); ctx.arc(hs.x,hs.y,8,0,Math.PI*2); ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  requestAnimationFrame(draw);
}

// Interaction
cv.addEventListener("pointerdown",(e)=>{
  cv.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.size===1) onSingleDown(e);
});
cv.addEventListener("pointermove",(e)=>{
  if(!pointers.has(e.pointerId)) return;
  const prev=pointers.get(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});

  if(pointers.size===2){
    const pts=[...pointers.values()];
    const c={x:(pts[0].x+pts[1].x)/2, y:(pts[0].y+pts[1].y)/2};
    const dx=pts[0].x-pts[1].x, dy=pts[0].y-pts[1].y;
    const dist=Math.hypot(dx,dy);
    if(lastPinch!=null){
      zoomAt(dist/lastPinch, c.x, c.y);
      view.panX += (c.x-lastCentroid.x);
      view.panY += (c.y-lastCentroid.y);
    }
    lastPinch=dist; lastCentroid=c;
    drag=null;
    return;
  }

  if(pointers.size===1){
    const ddx=e.clientX-prev.x, ddy=e.clientY-prev.y;
    onSingleDrag(e,ddx,ddy);
  }
});
cv.addEventListener("pointerup",(e)=>{
  pointers.delete(e.pointerId);
  if(pointers.size<2){ lastPinch=null; lastCentroid=null; }
  drag=null;
});
cv.addEventListener("pointercancel",(e)=>{
  pointers.delete(e.pointerId);
  if(pointers.size<2){ lastPinch=null; lastCentroid=null; }
  drag=null;
});

function onSingleDown(e){
  const p=screenToDoc(e.clientX,e.clientY);
  const f=activeFrame(); if(!f) return;

  if(tool==="panel"){
    const id=uid();
    const panel={id, x:clamp(p.x,0,PAGE_W), y:clamp(p.y,0,PAGE_H), w:10, h:10, opacity:1};
    f.panels.push(panel);
    selected={kind:"panel",id};
    syncPropsUI();
    renderFrames();
    drag={type:"createPanel", id, startX:panel.x, startY:panel.y};
    debounceSave();
    return;
  }

  if(tool==="sticker"){
    if(!selectedAssetId){ setStatus("Importe e selecione um asset."); return; }
    const panel=getPanelAt(p.x,p.y);
    if(!panel){ setStatus("Toque dentro de um quadro."); return; }
    const a=assets.find(x=>x.id===selectedAssetId);
    const id=uid();
    const baseW=Math.min(panel.w*0.7, a?Math.max(140, Math.min(a.w, 620)):360);
    const baseH=a ? baseW*(a.h/a.w) : baseW;
    const it={id, type:"sticker", panelId:panel.id, assetId:selectedAssetId,
      x:clamp(p.x-baseW/2,panel.x,panel.x+panel.w-baseW),
      y:clamp(p.y-baseH/2,panel.y,panel.y+panel.h-baseH),
      w:baseW, h:baseH, opacity:1};
    f.items.push(it);
    selected={kind:"item",id};
    syncPropsUI();
    renderFrames();
    debounceSave();
    return;
  }

  if(tool==="text"){
    const panel=getPanelAt(p.x,p.y);
    if(!panel){ setStatus("Toque dentro de um quadro."); return; }
    const t=prompt("Texto:"); if(t===null) return;
    const fs=parseInt(prompt("Fonte (ex 48):","48")||"48",10);
    const id=uid();
    const w=Math.min(panel.w*0.85, 860), h=Math.min(panel.h*0.35, 320);
    const it={id, type:"text", panelId:panel.id, text:t, fontSize:isFinite(fs)?fs:48,
      x:clamp(p.x-w/2,panel.x,panel.x+panel.w-w),
      y:clamp(p.y-h/2,panel.y,panel.y+panel.h-h),
      w,h, opacity:1};
    f.items.push(it);
    selected={kind:"item",id};
    syncPropsUI();
    renderFrames();
    debounceSave();
    return;
  }

  if(tool==="bubble"){
    const panel=getPanelAt(p.x,p.y);
    if(!panel){ setStatus("Toque dentro de um quadro."); return; }
    const t=prompt("Texto do balão:"); if(t===null) return;
    const fs=parseInt(prompt("Fonte (ex 44):","44")||"44",10);
    const id=uid();
    const w=Math.min(panel.w*0.78, 780), h=Math.min(panel.h*0.32, 290);
    const it={id, type:"bubble", panelId:panel.id, text:t, fontSize:isFinite(fs)?fs:44,
      x:clamp(p.x-w/2,panel.x,panel.x+panel.w-w),
      y:clamp(p.y-h/2,panel.y,panel.y+panel.h-h),
      w,h, tail:{x:p.x,y:p.y}, opacity:1};
    f.items.push(it);
    selected={kind:"item",id};
    syncPropsUI();
    renderFrames();
    debounceSave();
    return;
  }

  const hitItem=getItemAt(p.x,p.y);
  if(hitItem){
    selected={kind:"item",id:hitItem.id};
    const handle=hitHandle(p.x,p.y,hitItem);
    drag = handle ? {type:"resize", handle, id:hitItem.id, start:p, orig:deepCopy(hitItem)} : {type:"moveItem", id:hitItem.id, start:p, orig:deepCopy(hitItem)};
    syncPropsUI();
    renderFrames();
    return;
  }
  const hitPanel=getPanelAt(p.x,p.y);
  if(hitPanel){
    selected={kind:"panel",id:hitPanel.id};
    drag={type:"movePanel", id:hitPanel.id, start:p, orig:deepCopy(hitPanel)};
    syncPropsUI();
    renderFrames();
    return;
  }

  selected={kind:null,id:null};
  syncPropsUI();
}

function onSingleDrag(e,ddx,ddy){
  const p=screenToDoc(e.clientX,e.clientY);
  const f=activeFrame(); if(!f) return;

  if(!drag){
    view.panX += ddx;
    view.panY += ddy;
    return;
  }

  if(drag.type==="createPanel"){
    const panel=f.panels.find(x=>x.id===drag.id); if(!panel) return;
    panel.w=clamp(p.x-drag.startX, 20, PAGE_W-drag.startX);
    panel.h=clamp(p.y-drag.startY, 20, PAGE_H-drag.startY);
    debounceSave(); renderFrames(); return;
  }

  if(drag.type==="movePanel"){
    const panel=f.panels.find(x=>x.id===drag.id); if(!panel) return;
    const dx=p.x-drag.start.x, dy=p.y-drag.start.y;
    panel.x=clamp(drag.orig.x+dx, 0, PAGE_W-panel.w);
    panel.y=clamp(drag.orig.y+dy, 0, PAGE_H-panel.h);
    debounceSave(); return;
  }

  const it=f.items.find(x=>x.id===drag.id); if(!it) return;

  if(drag.type==="moveItem"){
    const dx=p.x-drag.start.x, dy=p.y-drag.start.y;
    it.x=drag.orig.x+dx;
    it.y=drag.orig.y+dy;
    const pn=f.panels.find(x=>x.id===it.panelId);
    if(pn){
      it.x=clamp(it.x, pn.x, pn.x+pn.w-it.w);
      it.y=clamp(it.y, pn.y, pn.y+pn.h-it.h);
    }
    debounceSave(); renderFrames(); return;
  }

  if(drag.type==="resize"){
    const o=drag.orig;
    let nx=o.x, ny=o.y, nw=o.w, nh=o.h;
    const dx=p.x-drag.start.x, dy=p.y-drag.start.y;
    const min=40;
    const h=drag.handle;
    if(h.includes("e")) nw=clamp(o.w+dx, min, PAGE_W);
    if(h.includes("s")) nh=clamp(o.h+dy, min, PAGE_H);
    if(h.includes("w")){ nw=clamp(o.w-dx, min, PAGE_W); nx=o.x+(o.w-nw); }
    if(h.includes("n")){ nh=clamp(o.h-dy, min, PAGE_H); ny=o.y+(o.h-nh); }
    it.x=nx; it.y=ny; it.w=nw; it.h=nh;
    const pn=f.panels.find(x=>x.id===it.panelId);
    if(pn){
      it.x=clamp(it.x, pn.x, pn.x+pn.w-it.w);
      it.y=clamp(it.y, pn.y, pn.y+pn.h-it.h);
    }
    debounceSave(); renderFrames(); return;
  }
}

// Export
async function exportPNG(){
  const f=activeFrame(); if(!f) return;
  const out=document.createElement("canvas");
  out.width=PAGE_W; out.height=PAGE_H;
  const o=out.getContext("2d");

  o.fillStyle="#fff";
  o.fillRect(0,0,PAGE_W,PAGE_H);

  o.lineWidth=6;
  for(const p of f.panels){
    o.save();
    o.globalAlpha=(p.opacity ?? 1);
    o.strokeStyle="#000";
    o.strokeRect(p.x,p.y,p.w,p.h);
    o.restore();
  }

  for(const it of f.items){
    const pn = it.panelId ? f.panels.find(x=>x.id===it.panelId) : null;
    o.save();
    if(pn){ o.beginPath(); o.rect(pn.x,pn.y,pn.w,pn.h); o.clip(); }
    o.globalAlpha=(it.opacity ?? 1);

    if(it.type==="sticker"){
      const a=assets.find(x=>x.id===it.assetId);
      if(a) o.drawImage(a.imgFull, it.x, it.y, it.w, it.h);
    } else if(it.type==="text"){
      o.fillStyle="rgba(255,255,255,0.75)";
      o.fillRect(it.x,it.y,it.w,it.h);
      o.fillStyle="#000";
      o.font=`${Math.max(10,it.fontSize||48)}px system-ui`;
      o.textBaseline="top";
      const lines=wrapText(it.text||"", it.w, it.fontSize||48);
      const lh=(it.fontSize||48)*1.15;
      let y=it.y+10;
      for(const line of lines){ o.fillText(line, it.x+10, y); y+=lh; }
    } else if(it.type==="bubble"){
      o.fillStyle="#fff";
      o.strokeStyle="#000";
      o.lineWidth=6;
      o.beginPath();
      o.ellipse(it.x+it.w/2, it.y+it.h/2, it.w/2, it.h/2, 0, 0, Math.PI*2);
      o.fill(); o.stroke();
      if(it.tail){
        const baseX=it.x+it.w/2, baseY=it.y+it.h;
        o.beginPath();
        o.moveTo(baseX-28, baseY-10);
        o.lineTo(it.tail.x, it.tail.y);
        o.lineTo(baseX+28, baseY-10);
        o.closePath();
        o.fill(); o.stroke();
      }
      o.fillStyle="#000";
      o.textAlign="center";
      o.textBaseline="middle";
      o.font=`${Math.max(10,it.fontSize||44)}px system-ui`;
      const lines=wrapText(it.text||"", it.w*0.9, it.fontSize||44);
      const lh=(it.fontSize||44)*1.15;
      const startY=it.y+it.h/2 - (lines.length-1)*lh/2;
      lines.forEach((ln,i)=>o.fillText(ln, it.x+it.w/2, startY+i*lh));
      o.textAlign="left"; o.textBaseline="alphabetic";
    }

    o.restore();
  }

  const blob=await new Promise(res=>out.toBlob(res,"image/png"));
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url;
  a.download=(f.name||"frame")+".png";
  a.click();
  URL.revokeObjectURL(url);
}

// Buttons
btnImport.onclick=()=>fileEl.click();
fileEl.onchange=async()=>{
  const files=[...fileEl.files];
  fileEl.value="";
  if(!files.length) return;
  await importAssets(files);
  setStatus("Importado ✅");
};
btnSave.onclick=()=>saveAll().catch(()=>setStatus("Erro ao salvar"));
btnExport.onclick=()=>exportPNG().catch(()=>setStatus("Erro ao exportar"));

// Boot
(async function boot(){
  await loadAll();
  // center page
  view.zoom = clamp(cv.clientWidth / (PAGE_W+200), 0.35, 0.9);
  view.panX = (cv.clientWidth - PAGE_W*view.zoom)/2;
  view.panY = 30;

  setTool("select");
  requestAnimationFrame(draw);
})();
