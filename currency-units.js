(()=>{
 const divine=new Set(['Hinekora\'s Lock','Mirror of Kalandra','Fracturing Orb','Perfect Chaos Orb','Perfect Exalted Orb']);
 const unit=name=>divine.has(name)?'Divine':'Chaos';
 const marketPrice=(item,name)=>unit(name)==='Divine'?Number(item?.divine)||0:Number(item?.chaos)||0;
 return globalThis.ExileCurrencyUnits={unit,marketPrice};
})();
