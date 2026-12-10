(function(root){
 const C=root.TABLET_CATALOG,types=Object.keys(C.types),legacyTypes=['Precursor','Essenced','Abyssal'];
 const name=t=>types.includes(t)?t:legacyTypes.includes(t)?t:'';
 const cleanTexts=raw=>Object.fromEntries([...types,...legacyTypes].filter(k=>typeof raw?.[k]==='string').map(k=>[k,raw[k].slice(0,12000)]));
 const list=type=>C.types[type]?[...C.types[type].mods,...(C.types[type].unique?[]:C.common)]:[];
 const canonId=(type,id)=>(list(type).find(m=>m.id===id||m.idAliases?.includes(id))||{}).id||id,validBank=bank=>Object.fromEntries(types.map(type=>[type,(Array.isArray(bank?.[type])?bank[type]:[]).slice(0,30).map(r=>r&&{...r,id:canonId(type,r.id)}).filter((r,i,a)=>r&&list(type).some(m=>m.id===r.id)&&a.findIndex(x=>x?.id===r.id)===i).map(r=>({id:r.id,value:Number.isFinite(Number(r.value))?Number(r.value):0}))]));
 const selected=t=>[...(C.types[t.type]?.unique?C.types[t.type].mods.filter(m=>m.min===null&&!m.variant).map(m=>({...m,value:1})):[]),...(t.affixes?.[t.type]||[]).filter(r=>!C.types[t.type]?.unique||list(t.type).find(m=>m.id===r.id)?.min!==null||list(t.type).find(m=>m.id===r.id)?.variant).flatMap(r=>{const mod=list(t.type).find(m=>m.id===r.id);return mod?[{...mod,value:r.value}]:[]})];
 const canAdd=(t,mod)=>C.types[t.type]?.unique||selected(t).some(m=>m.id===mod.id)||!['Prefix','Suffix'].includes(mod.side)||selected(t).filter(m=>m.side===mod.side).length<2;
 const sentence=m=>m.template.replace('{value}',String(m.value));
 const text=t=>selected(t).map(sentence).join('\n');
 function statKey(m){if(m.scope!=='common')return null;const s=m.template;return s==='Monsters have {value}% increased Effectiveness'?'effectiveness':s==='{value}% increased Pack Size in Map'?'pack':s==='{value}% increased Rarity of Items found in Map'?'rarity':s==='Map has {value}% increased Monster Rarity'?'monsterRarity':s==='{value}% increased Experience gain in Map'?'xp':s==='Map has {value}% increased number of Rare Monsters'?'monster':s==='{value}% increased Quantity of Waystones found in Map'?'drops':null}
 function stats(t){const out={pack:0,rarity:0,quantity:0,xp:0,monsterRarity:0,monster:0,drops:0,effectiveness:0};for(const m of selected(t)){const key=statKey(m);if(key)out[key]+=m.value}return out}
 const normalize=raw=>raw.replace(/[ \t]+[—–-][ \t]*Unscalable Value\b/gi,'').replace(/([+-]?\d+(?:\.\d+)?)\([+-]?\d+(?:\.\d+)?\s*[-–—]\s*[+-]?\d+(?:\.\d+)?\)/g,'$1');
 const identify=raw=>{const lines=raw.split(/\r?\n/).map(l=>l.trim());return types.find(t=>C.types[t].unique&&lines.includes(t))||types.find(t=>!C.types[t].unique&&lines.includes(t+' Tablet'))||''};
 function parse(type,raw){raw=normalize(raw);const result=[];for(const m of list(type)){const templates=[m.template,...(m.aliases||[])],regexes=templates.map(template=>new RegExp('^'+template.split('{value}').map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('(-?\\d+(?:\\.\\d+)?)')+'$','i'));for(const line of raw.split(/\r?\n/)){let hit;for(const regex of regexes){hit=line.trim().match(regex);if(hit)break}if(hit){result.push({id:m.id,value:m.min===null?1:Number(hit[1])});break}}}return result}
 const node=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;if(cls)n.className=cls;return n};
 function mount(host,t,changed,slot){
 host.replaceChildren();
 if(!t.type){host.append(node('p','เลือกชนิด Tablet เพื่อดูรายการม็อด','tm-hint'));return}
 if(!C.types[t.type]){host.append(node('p',t.type+' — unsupported legacy Tablet; original text is preserved.','tm-hint'));return}
 t.affixes=validBank(t.affixes);const info=C.types[t.type],rows=[],options=[],pickers=[];
 const count=node('p',undefined,'tm-hint');
 const refreshLimits=()=>{if(info.unique)return;count.textContent=['Prefix','Suffix'].map(side=>{const n=selected(t).filter(m=>m.side===side).length;return side+' '+n+' / 2'+(n>2?' — ข้อมูลเดิมเกินจำนวน กรุณากด × เพื่อลดให้เหลือ 2':n===2?' · ครบแล้ว กด × เพื่อเปลี่ยนม็อด':'')}).join(' | ');for(const [picker,side]of pickers)picker.hidden=selected(t).filter(m=>m.side===side).length>=2;for(const [row,mod]of rows)row.hidden=!canAdd(t,mod);for(const [o,mod]of options){o.hidden=!canAdd(t,mod);o.disabled=!canAdd(t,mod)||selected(t).some(m=>m.id===mod.id)}};
 if(!info.unique)host.append(count);
 function rowFor(mod,specific){
  const saved=t.affixes[t.type].find(x=>x.id===mod.id);
  const row=node('div',undefined,'tm-row'),top=node('div',undefined,'tm-row-top');rows.push([row,mod]);
  top.append(node('small',mod.side+' · '+(specific?t.type:'General')));
  if(!info.unique||mod.min!==null){const remove=node('button','×');remove.type='button';remove.setAttribute('aria-label','Remove '+mod.text);remove.onclick=()=>{t.affixes[t.type]=t.affixes[t.type].filter(x=>x.id!==mod.id);changed();mount(host,t,changed,slot)};top.append(remove)}
  const desc=node('p',mod.text,'tm-sentence');row.append(top,desc);
  if(info.unique&&mod.min===null){host.append(row);return}
  const fixed=mod.min===null,controls=node('label',fixed?'Present · 1 = yes, blank = absent':'Roll · '+mod.min+'–'+mod.max),input=node('input');
  input.type='number';input.min=fixed?1:mod.min;input.max=fixed?1:mod.max;input.step='1';input.placeholder='—';input.value=saved?saved.value:'';
  input.setAttribute('aria-label','Tablet '+slot+' '+mod.text);
  const slider=fixed?null:node('input');
  if(slider){slider.type='range';slider.min=mod.min;slider.max=mod.max;slider.step='1';slider.className='tm-slider';slider.setAttribute('aria-label','Tablet '+slot+' '+mod.text+' slider')}
  const syncSlider=()=>{if(slider){slider.value=input.value===''?String(mod.min):String(Math.min(mod.max,Math.max(mod.min,Number(input.value))));slider.className='tm-slider'+(input.value===''?' tm-slider-empty':'')}};syncSlider();
  const warning=node('small',undefined,'tm-warning');
  const check=()=>{const value=Number(input.value);warning.textContent=input.value!==''&&(fixed?value!==1:value<mod.min||value>mod.max)?'Outside listed range — check your item':''};check();
  input.oninput=()=>{if(input.value!==''&&!canAdd(t,mod)){input.value='';syncSlider();return}t.affixes[t.type]=t.affixes[t.type].filter(x=>x.id!==mod.id);if(input.value!==''&&Number.isFinite(input.valueAsNumber))t.affixes[t.type].push({id:mod.id,value:Math.min(Number(input.max),Math.max(Number(input.min),Math.round(input.valueAsNumber)))});syncSlider();check();refreshLimits();changed()};
  input.onchange=()=>{if(input.value!==''&&Number.isFinite(input.valueAsNumber)){input.value=String(Math.min(Number(input.max),Math.max(Number(input.min),Math.round(input.valueAsNumber))));input.oninput()}};
  input.onblur=input.onchange;
  controls.append(input);row.append(controls);if(slider){slider.oninput=()=>{input.value=slider.value;input.oninput()};row.append(slider)}row.append(warning);if(mod.note)row.append(node('small',mod.note,'tm-warning'));host.append(row);
 }
 function general(side){
 host.append(node('div',side==='Prefix'?'Prefixes':'General suffixes','tm-heading'));
 const choices=node('select');choices.className='tm-add-'+side;choices.setAttribute('aria-label','Add '+side+' Tablet '+slot);pickers.push([choices,side]);
 const empty=node('option','＋ Add '+side.toLowerCase()+' modifier');empty.value='';choices.append(empty);
 for(const m of C.common.filter(m=>m.side===side)){const o=node('option',m.text);o.value=m.id;options.push([o,m]);choices.append(o)}
 choices.onchange=()=>{const m=C.common.find(x=>x.id===choices.value&&x.side===side);if(m&&canAdd(t,m)&&!selected(t).some(x=>x.id===m.id)){t.affixes[t.type].push({id:m.id,value:m.min??1});changed();mount(host,t,changed,slot)}};host.append(choices);
 for(const m of selected(t).filter(m=>m.scope==='common'&&m.side===side))rowFor(m,false);
 }
 if(!info.unique)general('Prefix');
 host.append(node('div',t.type+' modifiers · '+info.mods.length,'tm-heading'));
 host.append(node('p','กรอกเฉพาะม็อดที่มีบนไอเทม · เว้นว่าง = ไม่ใช้ม็อดนี้','tm-hint'));
 if(!info.mods.length)host.append(node('p','No content-specific modifiers listed for this base.','tm-hint'));
 for(const m of info.mods.filter(m=>!m.variant))rowFor(m,true);
 if(info.mods.some(m=>m.variant)){const variant=node('select');variant.setAttribute('aria-label','Mastered Domain biome Tablet '+slot);const empty=node('option','Select biome on your item');empty.value='';variant.append(empty);for(const m of info.mods.filter(m=>m.variant)){const o=node('option',m.text);o.value=m.id;variant.append(o)}variant.value=t.affixes[t.type].find(r=>info.mods.some(m=>m.variant&&m.id===r.id))?.id||'';variant.onchange=()=>{t.affixes[t.type]=t.affixes[t.type].filter(r=>!info.mods.some(m=>m.variant&&m.id===r.id));if(variant.value)t.affixes[t.type].push({id:variant.value,value:1});changed()};host.append(variant)}
 if(!info.unique)general('Suffix');
 refreshLimits();
 const source=node('a','PoE2DB · '+C.checkedAt);source.href=info.source;source.target='_blank';source.rel='noreferrer';source.className='tm-source';host.append(source);
 host.append(node('p','ม็อดที่ยังไม่มีในรายการ เก็บได้ในข้อความต้นฉบับ','tm-hint'));
 }

 const label=type=>C.types[type]?.unique?type+' · Unique ' +C.types[type].base+' Tablet':type+' Tablet';
 root.TabletMods={normalize,identify,canAdd,label,types,legacyTypes,name,cleanTexts,list,validBank,selected,sentence,text,statKey,stats,parse,mount};
 if(typeof module!=='undefined')module.exports=root.TabletMods;
})(globalThis);
