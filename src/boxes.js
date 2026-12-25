(() => {
  const model=window.LABSPACE_LAYOUT;
  const ids={'tool-rack-3':'R01','tool-rack-2':'R02','pump-hose-rack':'P01','pump-blue-rack':'P02'};
  const layers=Object.entries(ids).flatMap(([object,key])=>{
    const rack=model.objects.find(o=>o.id===object);
    return model.rackLayers[object].map(({name,purpose},i)=>({
      id:key+'-L0'+(i+1),object,rack:rack.name,zone:rack.zoneId,num:i+1,name:key==='R02'&&i===3?'第4层（洞洞板及置物平台）':name,purpose
    }));
  });
  // Local coordinates on the working face: +X is left; y is the base in metres.
  const slots=[];
  function row(prefix,num,y,boxes){
    const layer=prefix+'-L0'+num;
    boxes.forEach(([x,w,h,d,z=0,dy=0,name],i)=>{
      const id=layer+'-B0'+(i+1);
      slots.push({id,layer,x,y:y+dy,z,w,h,d,name:name||'左起 '+(i+1)+' 号箱',object:layers.find(l=>l.id===layer).object});
    });
  }
  row('R01',1,0,[[.641,.55,.315,.435],[.025,.59,.325,.435],[-.664,.48,.302,.435]]);
  for(const [n,y,w,h] of [[2,.471,.42,.33],[3,.922,.42,.33],[5,1.90,.385,.23]])
    row('R01',n,y,[.75,.25,-.25,-.75].map(x=>[x,w,h,.46]));
  row('R01',4,1.374,[[.448,.37,.29,.43],[.025,.34,.16,.43,0,0,'中间下箱'],[.025,.34,.16,.43,0,.16,'中间上箱'],[-.564,.70,.34,.44,0,0,'右侧大箱']]);
  row('R01',6,2.201,[[.735,.355],[.26,.37],[-.21,.37],[-.70,.46]].map(([x,w])=>[x,w,.21,.45]));
  const pitch=.234+(1.2-.066-4*.234)/5;
  [.029,.246,.622].forEach((y,i)=>row('R02',i+1,y,[1.5,.5,-.5,-1.5].map(k=>[pitch*k,.234,.14,.414])));
  // R02-L04 is one open work surface and pegboard, not a row of inventory bins.
  for(const [n,y,h] of [[5,1.825,.284],[6,2.20,.234]])row('R02',n,y,[.40,0,-.40].map(x=>[x,.30,h,.414]));
  row('P02',2,.552,[[.39,.26,.155,.32,-.01],[.095,.25,.145,.32,-.01],[-.175,.23,.133,.31,-.015],[-.445,.18,.115,.255,.03]]);
  row('P02',4,1.352,[[0,.38,.19,.13,.136,0,'安全帽后方工具箱']]);
  const retiredSlots=Object.freeze({'R02-L04-B01':'R02-L04','R02-L04-B02':'R02-L04','R02-L04-B03':'R02-L04'});
  window.inventoryMap={layers,slots,retiredSlots};
})();
