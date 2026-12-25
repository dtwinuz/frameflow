import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {openStore} from '../src/store.js';
import {createApp} from '../src/app.js';
import {createTelegram} from '../src/telegram.js';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ff63-test-'));
const store=openStore(path.join(tmp,'db.sqlite'));
const telegram=createTelegram({store,token:'',site:'https://example.invalid'});
const app=createApp({store,telegram,config:{googleClientId:'',adminEmails:new Set(['admin@fixture.invalid']),secureCookies:false,devLogin:true,staticDir:path.resolve(import.meta.dirname,'../../public')}, verify:async()=>{throw Error('unneeded')}});
const server=http.createServer(app.handler); let url;
before(()=>new Promise(r=>server.listen(0,'127.0.0.1',()=>{url='http://127.0.0.1:'+server.address().port;r()})));
after(()=>{for(const c of app.clients)c.res.end();server.close();store.close();fs.rmSync(tmp,{recursive:true,force:true})});
const client=()=>{let cookie='';const call=async(p,b={})=>{const r=await fetch(url+p,{method:'POST',headers:{'content-type':'application/json','x-ff':'1',cookie},body:JSON.stringify(b)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,data:await r.json()}};call.cookie=()=>cookie;return call};
const set=(col,id,data)=>({op:'set',col,id,data}),del=(col,id)=>({op:'delete',col,id}),update=(col,id,data)=>({op:'update',col,id,data});
const write=(c,...writes)=>c('/api/db/commit',{writes}), get=(c,col,id)=>c('/api/db/get',{col,id}), query=(c,col)=>c('/api/db/query',{col});
const session=async(c,email)=>(await c('/api/auth/dev',{email})).data.user;
const person=email=>({email,first:'Synthetic',last:'Person',photo:'',status:'pending',admin:false,supervisor:false,created:1});
const board=(kind,id,owner,body,i=0,n=1)=>set('ffBoards63',kind+'_'+id+'_'+i,{kind,id,owner,i:String(i),n,content:typeof body==='string'?body:JSON.stringify(body)});
const pid='p01',eid='e01',item={id:'s01',k:'shot',name:'MG_EP05_SC03_SHOT110',frames:39,sec:1.56};
let admin,lead,artist,other,pending,modeler,A,L,U,O,M;
let project,ep,job,personal;
test('V63 uses live SDK, no Firebase; all old routes remain available',async()=>{
 let html=await(await fetch(url+'/')).text();
 const js=html.split('<script>').at(-1).split('</script>')[0];
 new vm.Script(js);
 for(const name of ['app','auth','store','functions']){assert.ok(js.includes("import('/sdk/"+name+".js')"));assert.equal((await fetch(url+'/sdk/'+name+'.js')).status,200)}
 assert.doesNotMatch(html,/gstatic|firebase-config\.js|window\.MULTBILIM_FIREBASE/);
 for(const name of ['departmentReport63','detach63','deleteEpisode63','showWork63','showAttendance63','pack63','unpack63'])assert.ok(js.includes(name),name);
 assert.equal((await fetch(url+'/api/health')).status,200);
 assert.equal((await client()('/api/db/get',{col:'ffBoards63',id:'org_main_0'})).status,401);
});
test('existing users, roles, legacy task/attendance rights; pending and self-grant denied',async()=>{
 admin=client();A=await session(admin,'admin@fixture.invalid');
 lead=client();L=await session(lead,'lead@fixture.invalid');
 artist=client();U=await session(artist,'artist@fixture.invalid');
 other=client();O=await session(other,'other@fixture.invalid');
 modeler=client();M=await session(modeler,'modeler@fixture.invalid');
 pending=client();const P=await session(pending,'pending@fixture.invalid');
 assert.equal((await write(pending,set('users',P.uid,{...person(P.email),projectManager:true}))).status,403);
 assert.equal((await write(pending,set('users',P.uid,person(P.email)))).status,200);
 assert.equal((await get(pending,'ffBoards63','org_main_0')).status,403);
 for(const [c,u] of [[lead,L],[artist,U],[other,O],[modeler,M]]){
  assert.equal((await write(c,set('users',u.uid,person(u.email)))).status,200);
  assert.equal((await write(admin,update('users',u.uid,{status:'active'}))).status,200);
 }
 assert.equal((await write(admin,update('users',L.uid,{shotAreas:['animation']}))).status,200);
 assert.equal((await write(admin,update('users',U.uid,{artist:true}))).status,200);
 assert.equal((await write(admin,update('users',O.uid,{artist:true}))).status,200);
 assert.equal((await write(admin,update('users',M.uid,{modelingLead:true,libraryEdit:true}))).status,200);
 assert.equal((await write(lead,update('users',L.uid,{modelingLead:true}))).status,403);
 assert.equal((await write(admin,update('users',U.uid,{projectManager:true}))).status,403);
 const old={title:'Legacy task',description:'legacy',owner:L.uid,priority:'A',due:'2026-12-24',status:'open',created:1,creator:A.uid,submitted:0,reviewed:0,feedback:'',history:[]};
 assert.equal((await write(admin,set('tasks','legacy',old))).status,200);
 assert.equal((await get(lead,'tasks','legacy')).data.data.title,'Legacy task');
 const id=U.uid+'_2026-12-24',r={owner:U.uid,date:'2026-12-24',status:'absent',reasonType:'excused',note:'PRIVATE fixture',checkIn:'',checkOut:'',updatedBy:A.uid,updatedAt:1};
 assert.equal((await write(admin,set('attendance',id,r),set('ffAway63',id,{owner:U.uid,date:r.date}))).status,200);
 assert.equal((await get(lead,'attendance',id)).status,403);
 assert.equal((await get(artist,'ffAway63',id)).data.data.date,r.date);
 assert.equal((await get(other,'ffAway63',id)).status,403);
 assert.doesNotMatch(JSON.stringify((await query(lead,'ffAway63')).data),/PRIVATE/);
});
test('project + episode atomic write, chunk corruption and unauthorized model edits rejected',async()=>{
 project={id:pid,name:'Megavoylar',code:'MG',fps:25,due:'',createdBy62:L.uid};
 ep={parent:pid,ep:{id:eid,no:5,items:[item],limits:{},history:[],createdBy62:L.uid}};
 assert.equal((await write(lead,board('project',pid,L.uid,project),board('episode',eid,L.uid,ep))).status,200);
 assert.equal((await write(artist,board('episode',eid,L.uid,ep))).status,403);
 assert.equal((await write(lead,board('episode',eid,L.uid,'{',0,2))).status,403);
 assert.equal((await write(lead,board('org','main','',{prefs:{},remind:{}}))).status,403);
 assert.equal((await write(admin,board('org','main','',{prefs:{groups:[]},remind:{am:'10:00',pm:'22:00'}}))).status,200);
 const extra={id:'asset01',k:'asset',name:'Character',lib:{link:'https://example.invalid/model'}};
 const withAsset={...ep,ep:{...ep.ep,items:[item,extra]}};
 assert.equal((await write(lead,board('episode',eid,L.uid,withAsset))).status,403);
 assert.equal((await write(modeler,board('episode',eid,L.uid,withAsset))).status,200);
 assert.equal((await write(lead,board('episode',eid,L.uid,ep))).status,403);
 ep=withAsset;
});
test('assigned shot and status across accounts; invalid permission/optimistic conflict rejected',async()=>{
 job={ep:eid,job:{id:'j01',i:item.id,s:'Animatsiya',o:U.uid,state:'todo',day:'2026-12-24',log:[],ver:0}};
 assert.equal((await write(lead,set('ffJobs63','j01',job))).status,200);
 const light={ep:eid,job:{...job.job,id:'j02',s:'Lighting'}};
 assert.equal((await write(lead,set('ffJobs63','j02',light))).status,403);
 assert.equal((await write(admin,set('ffJobs63','j02',light))).status,200);
 assert.equal((await write(lead,del('ffJobs63','j02'))).status,403);
 assert.equal((await write(other,set('ffJobs63','j01',{...job,job:{...job.job,state:'review'}}))).status,403);
 const old=await get(artist,'ffJobs63','j01');
 assert.equal((await write(artist,set('ffJobs63','j01',{...job,job:{...job.job,state:'done'}}))).status,403);
 assert.equal((await write(artist,set('ffJobs63','j01',{...job,job:{...job.job,state:'review',ver:1,link:'https://example.invalid/result'}}))).status,200);
 assert.equal((await get(lead,'ffJobs63','j01')).data.data.job.state,'review');
 assert.equal((await artist('/api/db/commit',{reads:[{col:'ffJobs63',id:'j01',ver:old.data.ver}],writes:[set('ffJobs63','j01',job)]})).status,409);
});
test('daily assignment result privacy: plan unchanged, other artist denied, additional task permitted',async()=>{
 const dt='2026-12-24',id=dt+'_'+U.uid;
 personal={owner:U.uid,date:dt,plan:JSON.stringify([{id:'task1',who:U.uid,text:'Animate',shot59:item.id}]),result:JSON.stringify({updates:[]}),nudge:'null'};
 assert.equal((await write(lead,set('ffDaily63',id,personal))).status,200);
 assert.equal((await get(other,'ffDaily63',id)).status,403);
 assert.equal((await query(other,'ffDaily63')).data.docs.length,0);
 assert.equal((await write(artist,set('ffDaily63',id,{...personal,plan:'[]'}))).status,403);
 const result={updates:[{id:'task1',state:'done'}],extra:[{id:'extra',who:U.uid,text:'Extra',created:1}]};
 assert.equal((await write(artist,set('ffDaily63',id,{...personal,result:JSON.stringify(result)}))).status,200);
 assert.equal(JSON.parse((await get(lead,'ffDaily63',id)).data.data.result).updates[0].state,'done');
 assert.equal((await write(artist,set('ffDaily63',id,{...personal,result:'broken'}))).status,403);
});
test('V63 actual pack/unpack works with persisted server documents',async()=>{
 const html=await(await fetch(url+'/')).text(),js=html.split('<script>').at(-1).split('</script>')[0];
 const code=js.slice(js.indexOf('const newSpace63='),js.indexOf('function refreshDates63('));
 const ctx=vm.createContext({console,me:{status:'active',supervisor:true},staff:()=>true,user:{uid:A.uid},clone:structuredClone,canonical:x=>x});
 vm.runInContext(code+'\n globalThis.FF={pack63,unpack63};',ctx);
 const rows=new Map();
 for(const col of ['ffBoards63','ffJobs63','ffDaily63','ffDirectory63','attendance']){
  const q=await query(admin,col);for(const r of q.data.docs)rows.set(col+'/'+r.id,r.data);
 }
 const value=ctx.FF.unpack63(rows);
 assert.equal(value.data.production.projects[0].eps[0].items[0].frames,39);
 assert.equal(value.data.production.projects[0].eps[0].jobs[0].job,undefined);
 assert.ok(value.data.production.projects[0].eps[0].jobs.some(j=>j.state==='review'));
 assert.equal(value.data.daily58.days['2026-12-24'].tasks[0].state,'done');
 assert.equal(value.data.daily58.days['2026-12-24'].extras62.length,1);
 const packed=ctx.FF.pack63({...value.data,attendance:value.attendance});
 assert.ok(packed.has('ffBoards63/project_p01_0'));
 assert.ok(packed.has('ffJobs63/j01'));
});
test('V63 realtime events respect artist ownership; two sessions detect updates',async()=>{
 const controller=new AbortController();
 const r=await fetch(url+'/api/db/events',{headers:{cookie:other.cookie()},signal:controller.signal});
 assert.equal(r.status,200);
 const reader=r.body.getReader();
 const first=await reader.read();assert.ok(new TextDecoder().decode(first.value).includes('changes'));
 const job2={ep:eid,job:{...job.job,state:'work',ver:2}};
 const updates={...personal,result:JSON.stringify({updates:[{id:'task1',state:'done'}]})};
 assert.equal((await write(lead,set('ffJobs63','j01',job2),set('ffDaily63','2026-12-24_'+U.uid,updates))).status,200);
 const next=await Promise.race([reader.read(),new Promise((_,reject)=>setTimeout(()=>reject(Error('SSE timed out')),2000).unref())]);
 const raw=new TextDecoder().decode(next.value);
 assert.ok(raw.includes('ffJobs63'));
 assert.ok(!raw.includes('ffDaily63'));
 assert.ok(!raw.includes('PRIVATE'));
 controller.abort();
});
test('episode deletion archives data, existing tasks remain; only authorized owner/manager',async()=>{
 const archive={id:'archive1',i:0,n:1,by:L.uid,content:JSON.stringify({type:'episode',data:ep})};
 // The episode owner is allowed to archive the entire episode and its tasks.
 assert.equal((await write(lead,del('ffBoards63','episode_e01_0'),del('ffJobs63','j01'),del('ffJobs63','j02'),set('ffArchive63','archive1_0',archive))).status,200);
 assert.equal((await get(lead,'ffArchive63','archive1_0')).status,403);
 assert.equal((await get(admin,'ffArchive63','archive1_0')).status,200);
 assert.equal((await get(admin,'tasks','legacy')).data.data.title,'Legacy task');
 assert.equal((await get(admin,'ffDaily63','2026-12-24_'+U.uid)).status,200);
});

test('Report dates and team months display only formatted calendar values', () => {
 const page=fs.readFileSync(path.resolve(import.meta.dirname,'../../public/index.html'),'utf8');
 const dates=page.slice(page.indexOf('const dayLabel='),page.indexOf('const uid=',page.indexOf('const dayLabel=')));
 const month=page.slice(page.indexOf('const validMonth62='),page.indexOf('function shiftMonth62('));
 const caption=page.slice(page.indexOf('function caption63('),page.indexOf('function showAttendance63('));
 const ctx=vm.createContext({filters:{},DAY:()=> '2026-12-25',uiLanguage:'uz',attMonthNames:{uz:['Yanvar']}});
 vm.runInContext(dates+month+caption+'\nthis.f={dayLabel,month62,caption63}',ctx);
 assert.equal(ctx.f.dayLabel('2026-12-25'),'25.12.2026');
 assert.equal(ctx.f.dayLabel(''),'—');
 ctx.filters.month62='2027-01';
 assert.equal(ctx.f.month62(),'2027-01');
 assert.equal(ctx.f.caption63(),'Yanvar 2027');
 for(const value of ['2027-13','2027-00','month & year','<b>2027</b>-01',null]) {
   ctx.filters.month62=value;
   assert.equal(ctx.f.month62(),'2026-12');
   assert.equal(ctx.f.caption63(value),'—');
   assert.equal(ctx.f.dayLabel(value+'-02'),'—');
 }
});
