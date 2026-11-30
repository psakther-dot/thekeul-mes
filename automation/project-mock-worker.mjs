// Offline simulation only. No database, browser, or network access.
export function createMockWorker({enabled=false,projects=[]}={}){
 const master=new Map(projects.map(p=>[p.code,{...p}]));
 const requests=new Map();
 const normalize=s=>s.trim().replace(/\s+/g,'').toLowerCase();
 let sequence=0;
 return {
  enqueue(name){
   if(typeof name!=='string'||!normalize(name))throw Error('INVALID_NAME');
   const existing=[...requests.values()].find(r=>normalize(r.name)===normalize(name));
   if(existing)return {...existing};
   const r={id:String(++sequence),name:name.trim(),status:'pending'};
   requests.set(r.id,r);return {...r};
  },
  runNext(){
   if(!enabled)return null;
   const r=[...requests.values()].find(x=>x.status==='pending');if(!r)return null;
   r.status='processing';
   const matches=[...master.values()].filter(p=>normalize(p.name)===normalize(r.name));
   if(matches.length>1){r.status='unknown';return {...r};}
   const p=matches[0]??{code:'MOCK-'+r.id,name:r.name};
   if(master.has(p.code)&&master.get(p.code).name!==p.name){r.status='unknown';return {...r};}
   master.set(p.code,p);r.status='success';r.code=p.code;return {...r};
  },
  get(id){const r=requests.get(id);return r?{...r}:null;}
 };
}
