import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {openStore} from '../src/store.js';
import {createApp} from '../src/app.js';
import {createTelegram} from '../src/telegram.js';
import {receiptKey64, version64} from '../../public/sdk/assignment64.js';

const dir = mkdtempSync(join(tmpdir(), 'ff-receipts-'));
const store = openStore(join(dir, 'test.db'));
const telegram = createTelegram({store, token: '', site: 'https://example.invalid'});
const app = createApp({store, telegram, config: {staticDir: join(import.meta.dirname, '../../public'), adminEmails: new Set()}});
const server = createServer(app.handler);
const date = '2026-12-27', col = 'ffReceipts64', dayId = date + '_a';
const task = {title: 'Existing assignment', description: 'Original', owner: 'a', priority: 'B', due: '',
  status: 'open', created: 1, creator: 'sup', submitted: 0, reviewed: 0, feedback: '', history: [{note: 'Kept'}]};
const daily = ['s1','s2','s3','s4'].map(id => ({id, who:'a', group:'Animation', text:'Shot '+id, v:1, created:2}));
const plan = {date, owner:'a', plan:JSON.stringify(daily), nudge:'null',
  result:JSON.stringify({updates:[{id:'s3',state:'done'},{id:'s4',state:'cancel'}], extra:[{text:'Kept'}]})};
const tokens = new Map();
let base;
before(async () => {
  for (const uid of ['a','b','lead','sup','pending']) {
    const email = uid + '@fixture.invalid';
    store.apply([{col:'users', id:uid, data:{email, status:uid === 'pending' ? 'pending' : 'active',
      supervisor:uid === 'sup', admin:uid === 'sup', artist:['a','b'].includes(uid)}}]);
    tokens.set(uid, store.sessions.create(uid, email, 3600000));
  }
  store.apply([{col:'tasks',id:'t1',data:task},{col:'ffDaily63',id:dayId,data:plan},
    {col:'tasks',id:'done',data:{...task,status:'done'}},{col:'tasks',id:'gone',data:{...task,deleted:true}}]);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  base = 'http://127.0.0.1:'+server.address().port;
});
after(() => {
  for (const c of app.clients) c.res.end();
  server.close();
  store.close();
  rmSync(dir,{recursive:true,force:true});
});
const cookie = uid => 'ff_session='+(tokens.get(uid)||'');
const call = async (uid, path, body) => fetch(base+'/api/'+path, {method:'POST',
  headers:{'content-type':'application/json','x-ff':'1',cookie:cookie(uid)},body:JSON.stringify(body)});
const post = (uid, action, ...items) => call(uid, 'task-receipts', {action,items,owner:'b',seen:1,accepted:2});
const update = (name,id,data) => call('sup', 'db/commit',{writes:[{op:'update',col:name,id,data}]});
const query = async uid => (await (await call(uid,'db/query',{col})).json()).docs;
const receipt = (id,dt='') => store.get(col, receiptKey64('a',dt,id))?.data;
const general = {id:'t1',date:'',version:version64(task)};
const [s1,s2,s3,s4] = daily.map(t=>({id:t.id,date,version:version64(t,date)}));

test('receipts require the active assignee, an open assignment and server-generated times', async () => {
  assert.equal((await post('', 'seen', general)).status,401);
  for (const uid of ['sup','b','pending','lead']) assert.equal((await post(uid,'accept',general)).status,403);
  for (const id of ['gone','done']) assert.equal((await post('a','seen',{...general,id})).status,403);
  assert.equal((await post('a','other',general)).status,400);
  for (const uid of ['a','sup']) {
    assert.equal((await call(uid,'db/commit',{writes:[{op:'set',col,id:receiptKey64('a','','t1'),data:{owner:'a',accepted:3}}]})).status,403);
  }
  assert.equal(receipt('t1'),undefined);
  const before = store.get('tasks','t1'), start=Date.now();
  assert.equal((await post('a','seen',general)).status,200);
  const {seen,accepted,owner} = receipt('t1');
  assert.equal(accepted,0);
  assert.equal(owner,'a');
  assert.ok(seen >= start);
  assert.equal((await post('a','accept',general)).status,200);
  const first=receipt('t1'), seq=store.seq();
  assert.equal(first.seen,seen);
  assert.ok(first.accepted >= seen);
  await Promise.all([post('a','seen',general),post('a','accept',general)]);
  assert.equal(store.seq(),seq);
  assert.deepEqual(receipt('t1'),first);
  assert.deepEqual(store.get('tasks','t1'),before);
  assert.equal((await query('sup')).length,1);
  for (const uid of ['b','lead','pending']) assert.equal((await query(uid)).length,0);
});

test('general edits invalidate stale approvals, keep comments and clear receipts on reassignment', async () => {
  assert.equal((await update('tasks','t1',{priority:'A'})).status,200);
  assert.ok(receipt('t1').accepted);
  assert.equal((await update('tasks','t1',{due:date})).status,200);
  assert.equal(receipt('t1').seen,0);
  assert.equal(receipt('t1').revised,true);
  assert.equal((await post('a','accept',general)).status,409);
  const current={...general,version:version64({...task,due:date})};
  assert.equal((await post('a','accept',current)).status,200);
  assert.equal((await update('tasks','t1',{owner:'b'})).status,200);
  assert.equal(receipt('t1'),undefined);
  assert.equal((await post('a','accept',current)).status,403);
  assert.deepEqual(store.get('tasks','t1').data.history,task.history);
});

test('daily batch is atomic, respects paused/absent/closed tasks and keeps the whole plan intact', async () => {
  const before=store.get('ffDaily63',dayId);
  assert.equal((await post('b','seen',s1)).status,403);
  for (const invalid of [s3,s4]) assert.equal((await post('a','accept',s1,invalid)).status,403);
  assert.equal((await post('a','accept',s1,{...s2,version:'stale'})).status,409);
  const dayKey='day_'+date+'_0';
  for (const [name,id,data] of [['ffAway63','a_'+date,{owner:'a',date}],
    ['ffBoards63',dayKey,{kind:'day',id:date,i:'0',n:1,owner:'',content:JSON.stringify({off:['Animation']})}]]) {
    store.apply([{col:name,id,data}]);
    assert.equal((await post('a','accept',s1)).status,403);
    store.apply([{col:name,id,data:null}]);
  }
  assert.equal(receipt('s1',date),undefined);
  assert.equal((await post('a','accept',s1,s2,s2)).status,200);
  assert.equal(receipt('s1',date).accepted,receipt('s2',date).seen);
  assert.deepEqual(store.get('ffDaily63',dayId),before);
  assert.equal((await query('lead')).length,2);
  assert.equal((await query('b')).length,0);
  const edited=[{...daily[0],v:2,text:'Changed'},daily[1]];
  assert.equal((await update('ffDaily63',dayId,{plan:JSON.stringify(edited)})).status,200);
  assert.equal(receipt('s1',date).accepted,0);
  assert.ok(receipt('s2',date).accepted);
  assert.equal((await post('a','seen',s1)).status,409);
  assert.equal((await update('ffDaily63',dayId,{plan:'[]'})).status,200);
  assert.equal(receipt('s2',date),undefined);
});

test('authorized supervisor receives live updates without a task mutation', {timeout:5000}, async () => {
  store.apply([{col:'tasks',id:'live',data:task}]);
  const ctrl=new AbortController();
  const events=await fetch(base+'/api/db/events',{headers:{cookie:cookie('sup')},signal:ctrl.signal});
  const reader=events.body.getReader();
  try {
    await reader.read();
    assert.equal((await post('a','accept',{...general,id:'live'})).status,200);
    const line=new TextDecoder().decode((await reader.read()).value).split('data: ')[1];
    const {changes}=JSON.parse(line);
    assert.equal(changes.length,1);
    assert.equal(changes[0].col,col);
    assert.equal(changes[0].data.taskId,'live');
    assert.ok(changes[0].data.accepted);
  } finally { ctrl.abort(); }
});
