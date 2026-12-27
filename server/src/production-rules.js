// V63 production collections. The legacy auth, task and attendance rules remain authoritative.
// Never trust a browser role, a client-generated identity, or an opaque board chunk.
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const map=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const str=(v,max=500)=>typeof v==='string'&&v.length<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const list=(v,max=10000)=>Array.isArray(v)&&v.length<=max;
const exact=(o,keys)=>map(o)&&Object.keys(o).length===keys.length&&keys.every(k=>own(o,k));
const date=v=>str(v,10)&&/^\d{4}-\d{2}-\d{2}$/.test(v);
const key=v=>str(v,128)&&/^[A-Za-z0-9_-]+$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
const json=(s,f)=>{try{return str(s,700000)&&f(JSON.parse(s))}catch{return false}};
const member=c=>c.get('users',c.uid)||{};
export const producer=c=>c.active()&&(c.staff()||member(c).artist!==true);
export const manager=c=>producer(c)&&(c.staff()||member(c).projectManager===true);
export const libraryEditor=c=>c.active()&&member(c).artist!==true&&(c.supervisor()||member(c).projectManager===true||member(c).modelingLead===true);
export const collections63=['ffBoards63','ffJobs63','ffDaily63','ffDirectory63','ffArchive63','ffAway63','ffReceipts64'];
export function roleFields63(d){
 return ['projectManager','modelingLead','libraryEdit'].every(k=>!own(d,k)||typeof d[k]==='boolean')&&
 list(d.shotAreas??[],4)&&(d.shotAreas??[]).every(x=>['animation','rendering','2D','FX'].includes(x))&&
 (!d.artist||(!d.projectManager&&!d.modelingLead&&!d.libraryEdit&&!(d.shotAreas??[]).length));
}
export const validGroups=v=>list(v,128)&&v.every(x=>str(x,100));
export function mayRead63(c,kind,col,id,d){
 if(!c.active())return false;
 if(col==='ffBoards63'||col==='ffJobs63')return true;
 if(col==='ffArchive63')return c.staff();
 if(col==='ffReceipts64')return !!d&&(d.owner===c.uid||c.staff()||!!d.date&&producer(c));
 if(col==='ffDaily63')return producer(c)||(kind==='get'?date(id.slice(0,10))&&id.slice(10)==='_'+c.uid:d?.owner===c.uid);
 if(col==='ffDirectory63')return producer(c)||(kind==='get'?id===c.uid:d?.owner===c.uid);
 if(col==='ffAway63')return producer(c)||(kind==='get'?(d===null?false:d.owner===c.uid):d?.owner===c.uid);
 return false;
}
const validBoard=(d,id)=>exact(d,['kind','id','owner','i','n','content'])&&['org','day','project','episode'].includes(d.kind)&&
 key(d.id)&&str(d.owner,1500)&&str(d.i,3)&&/^(0|[1-9][0-9]{0,2})$/.test(d.i)&&int(d.n,1,450)&&Number(d.i)<d.n&&
 str(d.content,700000)&&id===d.kind+'_'+d.id+'_'+d.i&&(d.kind!=='org'||d.id==='main')&&(d.kind!=='day'||date(d.id));
const validJob=(d,id)=>exact(d,['ep','job'])&&key(d.ep)&&map(d.job)&&key(d.job.id)&&d.job.id===id&&key(d.job.i)&&
 str(d.job.s,100)&&d.job.s.length>0&&str(d.job.o??'',1500)&&list(d.job.log??[],10000)&&
 ['todo','work','review','final','return','fix','stop','approved','done'].includes(d.job.state);
const validDay=(d,id)=>exact(d,['owner','date','plan','result','nudge'])&&str(d.owner,1500)&&d.owner.length>0&&date(d.date)&&id===d.date+'_'+d.owner&&
 json(d.plan,a=>list(a)&&a.every(t=>map(t)&&str(t.id,128)&&(!own(t,'who')||t.who===d.owner)))&&
 json(d.result,map)&&json(d.nudge,v=>v===null||map(v));
const validDirectory=(d,id)=>exact(d,['owner','first','last','status','groups59','department'])&&d.owner===id&&d.status==='active'&&
 str(d.first,60)&&str(d.last,60)&&validGroups(d.groups59)&&str(d.department,80);
const validAway=(d,id)=>exact(d,['owner','date'])&&str(d.owner,1500)&&date(d.date)&&id===d.owner+'_'+d.date;
const validArchive=(d,id)=>exact(d,['id','i','n','content','by'])&&key(d.id)&&int(d.n,1,450)&&int(d.i,0,d.n-1)&&
 id===d.id+'_'+d.i&&str(d.content,700000);
const stageArea=s=>['Layout','Ref video','Blocking','Animatsiya'].includes(s)?'animation':['Lighting','Render'].includes(s)?'rendering':s;
const allowedStage=(c,s)=>manager(c)||producer(c)&&((member(c).shotAreas??[]).includes(stageArea(s))||libraryEditor(c)&&['Concept','Modeling','Rigging'].includes(s));
export function mayWrite63(c,col,id,o,n,only,equal){
 const op=o===null?'create':n===null?'delete':'update';
 if(!c.active())return false;
 if(col==='ffBoards63'){
  if(!producer(c))return false;
  const d=n??o;
  if(!validBoard(d,id))return false;
  if(d.kind==='org')return manager(c);
  if(op==='create'){const head=c.get('ffBoards63',d.kind+'_'+d.id+'_0');return d.kind==='day'||manager(c)||n.owner===c.uid||head?.owner===n.owner;}
  if(op==='delete')return d.kind==='day'||manager(c)||o.owner===c.uid||d.kind==='episode'||d.i!=='0'; // whole-board ownership checked below
  return only(n,o,['n','content']);
 }
 if(col==='ffJobs63'){
  if(op==='delete')return producer(c);
  if(!validJob(n,id))return false;
  // A department lead may assign/update its own stage. Dependency invalidation
  // may mark another stage stale/fix but cannot reassign it.
  if(allowedStage(c,n.job.s))return op==='create'||(o.ep===n.ep&&o.job.i===n.job.i&&o.job.s===n.job.s)||manager(c)||libraryEditor(c);
  if(op==='create')return false;
  if(producer(c)&&n.ep===o.ep&&only(n.job,o.job,['state','stale','finished','log'])&&
     (n.job.state===o.job.state||n.job.state==='fix'&&o.job.state==='done')&&
     (n.job.stale===o.job.stale||n.job.stale===true)&&n.job.o===o.job.o)return true;
  const appendOnly=(n.job.log??[]).length>=(o.job.log??[]).length&&(o.job.log??[]).every((v,i)=>equal(v,n.job.log[i]));
  return o.job.o===c.uid&&n.ep===o.ep&&appendOnly&&(
    only(n.job,o.job,['log']) ||
    only(n.job,o.job,['state','day','log','ver','finished','link'])&&
    ['work','review','stop'].includes(n.job.state)&&str(n.job.day??'',32)&&int(n.job.ver??0,0,1000000)&&
    (equal(n.job.link,o.job.link)||n.job.state==='review'&&str(n.job.link??'',2000)) ||
    only(n.job,o.job,['stale','log'])&&o.job.stale===true&&n.job.stale===false
  );
 }
 if(col==='ffDaily63'){
  if(op==='delete')return producer(c)||(o.owner===c.uid&&o.plan==='[]'&&o.nudge==='null');
  if(!validDay(n,id))return false;
  if(producer(c))return true;
  if(n.owner!==c.uid)return false;
  return op==='create'?n.plan==='[]'&&n.nudge==='null':only(n,o,['result','nudge'])&&(n.nudge===o.nudge||n.nudge==='null');
 }
 if(col==='ffDirectory63')return c.staff()&&(op==='delete'||validDirectory(n,id));
 if(col==='ffAway63')return c.staff()&&(op==='delete'||validAway(n,id));
 if(col==='ffArchive63')return op==='create'&&producer(c)&&validArchive(n,id)&&n.by===c.uid;
 return false;
}

// Validate whole board writes atomically after all chunks have been staged.
// This prevents corrupted partial chunk sets and guards model/Library data
// even when a non-Library lead submits raw API requests.
export function validateBoards63(c,changes,store,equal){
 const changed=changes.filter(x=>x.col==='ffBoards63');
 const jobChanges=changes.filter(x=>x.col==='ffJobs63');
 if(!changed.length&&!jobChanges.length)return true;
 const oldRows=new Map(store.list('ffBoards63').map(r=>[r.id,r.data]));
 const newRows=new Map(oldRows);
 for(const x of changed){if(x.data===null)newRows.delete(x.id);else newRows.set(x.id,x.data)}
 function decode(rows){
  const group=new Map();
  for(const d of rows.values()){
   const k=d.kind+'/'+d.id;
   if(!group.has(k))group.set(k,[]);
   group.get(k).push(d);
  }
  const out=new Map();
  for(const [k,g] of group){
   g.sort((a,b)=>Number(a.i)-Number(b.i));
   if(g.length!==g[0].n||g.some((x,i)=>x.i!==String(i)||x.n!==g.length||x.owner!==g[0].owner))throw Error('Invalid board parts');
   const body=JSON.parse(g.map(x=>x.content).join(''));
   if(!map(body))throw Error('Invalid board');
   if(g[0].kind==='episode'&&(!key(body.parent)||!map(body.ep)||!list(body.ep.items)))throw Error('Invalid episode');
   if(g[0].kind==='project'&&!str(body.name,160))throw Error('Invalid project');
   out.set(k,{body,owner:g[0].owner});
  }
  return out;
 }
 try{
  const before=decode(oldRows),after=decode(newRows);
  // Every episode has a project. Prevent arbitrary reassignment of an episode.
  for(const [k,v] of after)if(before.has(k)&&before.get(k).owner!==v.owner)return false;
  for(const [k,v] of after)if(k.startsWith('episode/')){
    if(!after.has('project/'+v.body.parent))return false;
    if(before.has(k)&&v.body.parent!==before.get(k).body.parent)return false;
  }
  for(const [k,v] of before)if(!after.has(k)&&k.startsWith('project/')&&!manager(c)&&v.owner!==c.uid)return false;
  for(const [k,v] of before)if(!after.has(k)&&k.startsWith('episode/')&&!manager(c)&&v.owner!==c.uid&&
       before.get('project/'+v.body.parent)?.owner!==c.uid)return false;
  if(!libraryEditor(c)){
   function models(board){
    const out=new Map();
    for(const [k,v] of board){
      const rows=k.startsWith('episode/')?v.body.ep.items:k.startsWith('project/')?v.body.shared59?.items??[]:[];
      for(const t of rows.filter(x=>x?.k==='asset')){
       if(!key(t.id)||out.has(t.id))throw Error('Invalid model ID');
       out.set(t.id,{item:t,scope:k});
      }
    }
    return out;
   }
   const a=models(before),b=models(after);
   for(const [id,v] of b){const prior=a.get(id);if(!prior||!equal(prior.item,v.item))return false;if(prior.scope!==v.scope&&after.has(prior.scope))return false}
   for(const [id,v] of a)if(!b.has(id)&&after.has(v.scope))return false;
  }
  if(jobChanges.length){
   const all=new Map(store.list('ffJobs63').map(r=>[r.id,r.data]));
   for(const x of jobChanges){if(x.data===null)all.delete(x.id);else all.set(x.id,x.data)}
   function itemFor(board,ep,id){return board.get('episode/'+ep)?.body.ep.items.find(x=>x.id===id)}
   function step(ep,i,s){return [...all.values()].find(x=>x.ep===ep&&x.job.i===i&&x.job.s===s)?.job}
   for(const x of jobChanges){
    const o=x.before,n=x.data;
    if(n===null){
     if(o&&!allowedStage(c,o.job.s)&&itemFor(after,o.ep,o.job.i))return false;
     continue;
    }
    const item=itemFor(after,n.ep,n.job.i);
    if(!item)return false;
    if(o&&!allowedStage(c,n.job.s)&&o.job.o!==c.uid){
     // Only an authorized change of a related dependency may invalidate a downstream stage.
     if(!jobChanges.some(other=>other.id!==x.id&&other.data?.ep===n.ep&&other.data.job.i===n.job.i&&allowedStage(c,other.data.job.s)&&
        (n.job.s==='Render'&&['2D','FX','Animatsiya','Lighting'].includes(other.data.job.s)||n.job.s==='Lighting'&&other.data.job.s==='Animatsiya')))return false;
    }
    if(n.job.s==='Render'&&n.job.state==='done'&&o?.job.state!=='done'){
     for(const stage of ['Animatsiya','Lighting','2D','FX']){
      const j=step(n.ep,n.job.i,stage),optional=['2D','FX'].includes(stage);
      if(j?(j.state!=='done'||j.stale===true):(!optional&&!item.skip56?.includes(stage)))return false;
     }
    }
    if(o?.job.stale===true&&n.job.stale===false&&['Lighting','Render'].includes(n.job.s)&&step(n.ep,n.job.i,'Animatsiya')?.state!=='done')return false;
   }
  }
  return true;
 }catch{return false}
}
