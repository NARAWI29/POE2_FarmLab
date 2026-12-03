(()=>{let p;window.contentDrops=()=>p||(p=fetch('contentDrops.json').then(r=>{if(!r.ok)throw Error('contentDrops.json unavailable');return r.json()}));})();
