(function(root){
 const CONTENT={
  Breach:{line:'Area contains a Breach encounter',description:'Clasped Hands and Breaches into the Nether Realm'},
  Delirium:{line:'Area contains a Delirium Mirror',description:'A Delirium encounter is active'},
  Expedition:{line:'Area contains a Kalguuran Expedition encounter',description:'Explosives and remnants are present'},
  Ritual:{line:'Area contains Ritual Altars',description:'Slay monsters near Altars to earn Tribute'},
  Abyss:{line:'Area contains Abysses',description:'Abyssal cracks, monsters and Troves are present'},
  Essence:{line:'Area contains Essences',description:'Monsters are trapped in crystalline Essences'},
  Strongboxes:{line:'Area contains Strongboxes',description:'Locked Strongboxes guarded by monster ambushes'},
  'Azmeri Spirits':{line:'Area contains Azmeri Spirits',description:'Wandering Azmeri Wisps empower monsters'},
  'Rogue Exiles':{line:'Area is inhabited by Rogue Exiles',description:'Dangerous exiles carrying extra equipment'}
 };
 // Tablet implicit wording is based on PoE2DB's current Tablet listing (checked 2026-10-04).
 const TABLET_BASE={
  Breach:'Adds an Otherworldy Breach to a Map',
  Delirium:'Adds a Mirror of Delirium to a Map',
  Expedition:'Adds a Kalguuran Expedition to a Map',
  Ritual:'Adds Ritual Altars to a Map',
  Irradiated:'Adds Irradiated to a Map',
  Overseer:'Empowers the Map Boss of a Map',
  Abyss:'Adds Abysses to a Map',
  Temple:'Adds Vaal Beacons to a Map'
 };
 const BASE_CONTENT={Breach:'Breach',Delirium:'Delirium',Expedition:'Expedition',Ritual:'Ritual',Abyss:'Abyss',Temple:'Temple'};
 const METRICS=[
  {key:'pack',label:'Pack size',template:v=>`${v}% increased Pack Size in this Area`},
  {key:'rarity',label:'Item rarity',template:v=>`${v}% increased Rarity of Items found in this Area`},
  {key:'monsterRarity',label:'Monster Rarity',template:v=>`${v}% increased Monster Rarity`},
  {key:'quantity',label:'Item quantity',template:v=>`${v}% increased Quantity of Items found in this Area`},
  {key:'xp',label:'Experience',template:v=>`${v}% increased Experience gain in this Area`}
 ];
 const EXTRA_METRICS=[
  {key:'monster',label:'Rare monsters',template:v=>`${v}% increased number of Rare Monsters in this Area`},
  {key:'drops',label:'Waystone drops',template:v=>`${v}% increased Waystone Drop Chance in this Area`},
  {key:'effectiveness',label:'Monster Effectiveness',template:v=>`Monsters have ${v}% increased Effectiveness`}
 ];
 const statLineKey=line=>/increased (?:Monster )?Pack Size/i.test(line)?'pack':/increased Rarity of Items found/i.test(line)?'rarity':/increased Monster Rarity/i.test(line)?'monsterRarity':/increased Quantity of Items found/i.test(line)?'quantity':/increased Experience gain/i.test(line)?'xp':null;
 const normalizeKey=s=>String(s).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 function build(plan,mods,waystoneGroups){
  const effects=[],byKey=new Map(),metrics=Object.fromEntries(METRICS.map(m=>[m.key,{...m,value:0,sources:[]} ])),tablets=(plan.tablets||[]).filter(t=>t.type),intensity=Math.min(200,Math.max(0,Number(plan.delirium)||0)),hasDeli=(plan.content||[]).includes('Delirium')||tablets.some(t=>t.type==='Delirium'||root.TABLET_CATALOG?.types?.[t.type]?.base==='Delirium');
  const push=(key,line,category,source)=>{if(!line)return;let effect=byKey.get(key);if(!effect){effect={key,line,category,sources:[]};byKey.set(key,effect);effects.push(effect)}if(source&&!effect.sources.includes(source))effect.sources.push(source)};
  for(const metric of METRICS){
   const bucket=metrics[metric.key],base=Number(plan.stats?.[metric.key])||0;bucket.value=base;
   if(base)bucket.sources.push({label:plan.text?'Waystone item properties':'Waystone value',detail:`+${base}% ${metric.label}`});
   tablets.forEach((tablet,index)=>{for(const mod of mods.selected(tablet)){if(mods.statKey(mod)===metric.key){bucket.value+=Number(mod.value)||0;bucket.sources.push({label:`Tablet ${index+1} · ${tablet.type}`,detail:mods.sentence(mod)})}}});
   if(hasDeli&&intensity>0&&metric.key==='rarity'){const value=intensity*.5;bucket.value+=value;bucket.sources.push({label:`Delirium Fog · ${intensity}%`,detail:`+${value}% Item Rarity`})}
   if(hasDeli&&intensity>0&&metric.key==='quantity'){const value=intensity*.2;bucket.value+=value;bucket.sources.push({label:`Delirium Fog · ${intensity}%`,detail:`+${value}% Item Quantity`})}
   if(bucket.value>0)for(const source of bucket.sources)push(`metric:${metric.key}`,metric.template(Number(bucket.value.toFixed(2))), 'Map bonuses',`${source.label}: ${source.detail}`);
  }
  for(const metric of EXTRA_METRICS){let value=Number(plan.stats?.[metric.key])||0;const sources=[];if(value)sources.push(`Waystone · ${metric.label}: +${value}%`);for(const [index,tablet] of tablets.entries())for(const mod of mods.selected(tablet))if(mods.statKey(mod)===metric.key){value+=Number(mod.value)||0;sources.push(`Tablet ${index+1} · ${tablet.type}: ${mods.sentence(mod)}`)}if(value>0)for(const source of sources)push(`metric:${metric.key}`,metric.template(Number(value.toFixed(2))),'Map bonuses',source)}
  const addEncounter=(type,source)=>{const item=CONTENT[type];if(!item)return;push(`encounter:${type}`,item.line,'Content · '+type,source)};
  const nativeContents=new Map();
  tablets.forEach((tablet,index)=>{
   const catalogType=mods.types.includes(tablet.type)?tablet.type:(mods.name(tablet.type)||tablet.type);
   const base=mods.types.includes(tablet.type)&&root.TABLET_CATALOG?.types?.[tablet.type]?.unique?root.TABLET_CATALOG.types[tablet.type].base:catalogType;
   const content=BASE_CONTENT[base];
   if(content){nativeContents.set(content,(nativeContents.get(content)||[]).concat(`Tablet ${index+1} · ${tablet.type}: ${TABLET_BASE[base]}`));addEncounter(content,`Tablet ${index+1} · ${tablet.type} implicit — ${TABLET_BASE[base]}`)}
   else if(TABLET_BASE[base])push(`tablet-base:${index}`,TABLET_BASE[base],'Tablet encounter',`Tablet ${index+1} · ${tablet.type} implicit`);
   for(const mod of mods.selected(tablet)){
    if(mods.statKey(mod)&&[...METRICS,...EXTRA_METRICS].some(m=>m.key===mods.statKey(mod)))continue;
    const line=mods.sentence(mod),metricKey=statLineKey(line);
    if(metricKey&&Number(plan.stats?.[metricKey]))continue;
    push(`map-mod:${normalizeKey(line)}`,line,'Tablet modifiers',`Tablet ${index+1} · ${tablet.type}`);
   }
  });
  for(const type of plan.content||[])addEncounter(type,`Content selection · ${type}`);
  for(const group of waystoneGroups||[]){
   if(group.title.includes('ค่าที่กรอก'))continue;
   if(group.title.includes('Item properties')){
    for(const line of group.lines){
     const key=/^Pack Size:/i.test(line)?'pack':/^Item Rarity:/i.test(line)?'rarity':/^Monster Rarity:/i.test(line)?'monsterRarity':/^Item Quantity:/i.test(line)?'quantity':null;
     if((key&&((metrics[key]?.value||0)>0||(Number(plan.stats?.[key])||0)>0))||(/^Monster Effectiveness:/i.test(line)&&Number(plan.stats?.effectiveness))||(/^Waystone Drop Chance:/i.test(line)&&Number(plan.stats?.drops)))continue;
     const text=/^Revives Available:/i.test(line)?line.replace(/\s*\(augmented\)/i,''):/^(?:Monster Effectiveness|Waystone Drop Chance):/i.test(line)?line.replace(/\s*\(augmented\)/i,''):null;
     if(text)push(`waystone-prop:${normalizeKey(text)}`,text,'Waystone properties','Waystone item properties');
    }
    continue;
   }
   for(const line of group.lines){
    const key=statLineKey(line);if(key&&((metrics[key]?.value||0)>0||(Number(plan.stats?.[key])||0)>0))continue;
    push(`map-mod:${normalizeKey(line)}`,line,'Waystone modifiers',group.title.replace('Waystone · ',''));
   }
  }
  if(intensity>0&&hasDeli){push('delirium:intensity',`Area is ${intensity}% Delirious`,'Delirium',`Delirium intensity setting · ${intensity}%`);push('delirium:damage-reduction',`Monsters take ${Number((intensity*.48).toFixed(1))}% less Damage`,'Delirium',`Delirium ${intensity}% Scaling · LESS Damage`);push('delirium:monster-damage',`${Number((intensity*.5).toFixed(1))}% increased Monster Damage`,'Delirium',`Delirium ${intensity}% Scaling · Monster Damage`);push('delirium:monster-speed',`Monsters have ${Number((intensity*.15).toFixed(1))}% increased Attack, Cast and Movement Speed`,'Delirium',`Delirium ${intensity}% Scaling · Action Speed`);push('delirium:liquid-emotion',`${intensity}% increased Liquid Emotion Drop Chance`,'Delirium',`Delirium ${intensity}% Scaling · Liquid Emotions`);push('delirium:splinters',`${intensity}% more Simulacrum Splinters found in Area`,'Delirium',`Delirium ${intensity}% Scaling · Simulacrum Splinters`)}
  const warnings=[];
  if(intensity>0&&!hasDeli)warnings.push('ตั้งค่า Delirium intensity แล้ว แต่ยังไม่ได้เปิด Delirium content หรือใส่ Delirium Tablet');
  return {effects,metrics:Object.values(metrics),warnings,areaType:plan.areaType||''};
 }
 root.MapEffects={CONTENT,TABLET_BASE,METRICS,EXTRA_METRICS,build};
 if(typeof module!=='undefined')module.exports=root.MapEffects;
})(globalThis);
