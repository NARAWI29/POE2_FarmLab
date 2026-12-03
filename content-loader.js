// Kept for pages that call window.contentDrops(): contentDrops.json merged with the generated content data.
(()=>{let p;window.contentDrops=()=>window.ExileContentData?ExileContentData.load():p||(p=fetch('contentDrops.json').then(r=>{if(!r.ok)throw Error('contentDrops.json unavailable');return r.json()}));})();
