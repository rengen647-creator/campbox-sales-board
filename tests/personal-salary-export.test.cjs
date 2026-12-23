const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const src=fs.readFileSync(path.resolve(__dirname,'../salary-v1.js'),'utf8');
const renderStart=src.indexOf('  function renderMine(){'),start=src.indexOf('  function personalSalaryAggregate('),end=src.indexOf('  async function exportMineExcel(){');
assert.ok(renderStart>=0&&start>renderStart&&end>start,'personal export source present');
const exportCode=src.slice(renderStart,end);
function setup(overrides={}){
  const events=[],blobs=[],calls=[],buttons={};
  let html='';
  const box={set innerHTML(value){html=value;
    for(const id of ['salaryPersonalExportBtn','salaryPersonalSyncBtn','salaryExcelBtn']){
      const tag=(value.match(new RegExp('<button[^>]*id="'+id+'"[^>]*>'))||[])[0];
      if(!tag)continue;buttons[id]={hidden:tag.includes(' hidden '),style:{display:/display:none/.test(tag)?'none':''},handlers:{},addEventListener(e,fn){this.handlers[e]=fn}};
    }
  },get innerHTML(){return html}};
  const sb={from(table){calls.push(['table',table]);return{
    select(){return{eq(column,userId){calls.push(['entitlement',column,userId]);return{maybeSingle:async()=>({data:currentEntitlement(),error:null})}}}},
    upsert(payload,options){calls.push(['upsert',payload,options]);return{select(){return{single:async()=>({data:{month:payload.month},error:null})}}}}
  }}};
  let owner=true;
  const currentEntitlement=()=>owner?{user_id:'own'}:null;
  const context={S:{month:'2027-01',tab:'mine',schemaReady:true,retentionReady:true,standaloneReady:true,lastError:'',loading:false,contracts:[],products:[]},
    currentUser:{id:'own'},personalSalarySnapshot:{month:'2027-01',userId:'own'},personalSalaryAccess:{userId:'own',allowed:true},personalSalarySyncBusy:false,sb,
    q:id=>id==='salaryMine'?box:buttons[id]||null,round2:n=>Math.round(n*100)/100,mineRows:()=>[{client:'SECRET CLIENT',contract_id:'PRIVATE',amount:123}],
    totals:()=>({contract:10,total:123,campbox:0,products:0,site:0,head:0}),salaryStatusTotals:()=>({confirmed:100,preliminary:23}),
    contractingSummary:id=>{assert.equal(id,'own');return {count:2,items:[{name:'PRIVATE'}]}},
    currentMonth:()=>'2027-01',monthName:m=>m,monthControl:()=>'',esc:s=>String(s??''),money:n=>String(n),profileName:()=>'',salaryStatusSummary:()=>'',salaryLifecycle:()=>'',standaloneSummary:()=>'',contractingPanel:()=>'',accrualTable:()=>'',bindMonth:()=>{},exportMineExcel:()=>{},
    confirm:()=>true,alert:x=>events.push(['alert',x]),Date,JSON,
    URL:{createObjectURL:blob=>{blobs.push(blob);return 'blob:test'},revokeObjectURL:()=>{}},
    Blob,document:{body:{appendChild:()=>{}},createElement:()=>({click(){events.push(['download',this.download])},remove(){}})},
    setTimeout:fn=>fn(),...overrides};
  vm.createContext(context);vm.runInContext(exportCode,context);
  return {context,events,blobs,calls,buttons,box,setEntitlement:value=>{owner=value}};
}
const mutationCalls=calls=>calls.filter(x=>x[0]==='upsert');
const ownerRead=calls=>calls.filter(x=>x[0]==='entitlement');
test('exact personal aggregate contract, excludes all source details',async()=>{
  const {context,events,blobs,calls}=setup();await context.exportPersonalSalary();
  assert.equal(events[0][0],'download');assert.equal(blobs.length,1);assert.deepEqual(ownerRead(calls),[['entitlement','user_id','own']]);assert.equal(mutationCalls(calls).length,0);
  const x=JSON.parse(await blobs[0].text());
  assert.deepEqual(Object.keys(x).sort(),['version','month','signed','motivation','accrued','confirmed','preliminary','source','exportedAt'].sort());
  assert.equal(x.signed,2);assert.equal(x.motivation,10);assert.equal(x.accrued,123);
  assert.equal(x.confirmed,100);assert.equal(x.preliminary,23);assert.equal(x.source,'sales-board-my-salary');
  assert.ok(!JSON.stringify(x).includes('PRIVATE')&&!JSON.stringify(x).includes('SECRET'));
});
test('blocked when different user or stale month',async()=>{
  for(const snapshot of [{month:'2027-01',userId:'other'},{month:'2026-12',userId:'own'},null]){
    const {context,blobs,events}=setup({personalSalarySnapshot:snapshot});await context.exportPersonalSalary();
    assert.equal(blobs.length,0);assert.equal(events[0][0],'alert');
  }
});
test('requires own tab, complete load and confirmation',async()=>{
  for(const extra of [{tab:'team'},{loading:true},{retentionReady:false},{standaloneReady:false},{schemaReady:false},{lastError:'bad'}]){
    const {context,blobs,calls}=setup();Object.assign(context.S,extra);await context.exportPersonalSalary();assert.equal(blobs.length,0);assert.equal(calls.length,0);
  }
  const {context,blobs,calls}=setup({confirm:()=>false});await context.exportPersonalSalary();assert.equal(blobs.length,0);assert.equal(mutationCalls(calls).length,0);
});
test('rejects invalid numbers and dates',()=>{
  const {context}=setup();
  assert.throws(()=>context.personalSalaryAggregate('2027-13',1,0,1,1,0,new Date().toISOString()));
  assert.throws(()=>context.personalSalaryAggregate('2027-01',1.2,0,1,1,0,new Date().toISOString()));
  assert.throws(()=>context.personalSalaryAggregate('2027-01',1,0,-1,1,0,new Date().toISOString()));
});
test('direct transfer sends only whitelisted salary aggregates to the personal table',async()=>{
 const {context,calls,events}=setup();await context.syncPersonalSalary();
 assert.deepEqual(ownerRead(calls),[['entitlement','user_id','own']]);
 assert.equal(calls.find(x=>x[0]==='table'&&x[1]==='nash_dom_salary_snapshots')[1],'nash_dom_salary_snapshots');
 const payload=mutationCalls(calls)[0][1];
 assert.deepEqual(Object.keys(payload).sort(),['user_id','month','signed','motivation','accrued','confirmed','preliminary','source','exported_at'].sort());
 assert.equal(payload.user_id,'own');assert.equal(payload.signed,2);assert.equal(payload.accrued,123);
 assert.ok(!JSON.stringify(calls).includes('SECRET'));assert.ok(!JSON.stringify(calls).includes('PRIVATE'));
 assert.match(events.at(-1)[1],/переданы/);
});
test('direct transfer blocks non-owner, stale data and cancelled consent',async()=>{
 for(const overrides of [
  {personalSalaryAccess:{userId:'other',allowed:true}},
  {personalSalarySnapshot:{month:'2026-12',userId:'own'}},
  {confirm:()=>false},
  {personalSalarySyncBusy:true},
 ]){const {context,calls}=setup(overrides);await context.syncPersonalSalary();assert.equal(calls.length,0);}
});
test('owner-only entry point: both buttons hidden initially, revealed for workspace owner, click sends aggregate',async()=>{
 const {context,box,buttons,calls}=setup({personalSalaryAccess:null});
 context.renderMine();
 assert.match(box.innerHTML,/id="salaryPersonalExportBtn" hidden style="display:none"/);
 assert.match(box.innerHTML,/id="salaryPersonalSyncBtn" hidden style="display:none"/);
 assert.equal(buttons.salaryPersonalExportBtn.hidden,true);assert.equal(buttons.salaryPersonalSyncBtn.hidden,true);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(ownerRead(calls),[['entitlement','user_id','own']]);
 assert.equal(buttons.salaryPersonalSyncBtn.hidden,false);assert.equal(buttons.salaryPersonalExportBtn.hidden,false);
 await buttons.salaryPersonalSyncBtn.handlers.click();assert.equal(mutationCalls(calls).length,1);
});
test('staff without a personal workspace: both controls remain hidden and direct methods blocked',async()=>{
 const {context,buttons,calls,blobs,setEntitlement}=setup({personalSalaryAccess:null});setEntitlement(false);context.renderMine();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(buttons.salaryPersonalSyncBtn.hidden,true);assert.equal(buttons.salaryPersonalExportBtn.hidden,true);
 await buttons.salaryPersonalSyncBtn.handlers.click();await buttons.salaryPersonalExportBtn.handlers.click();
 assert.equal(mutationCalls(calls).length,0);assert.equal(blobs.length,0);
});
test('revoked entitlement is rechecked before JSON download and transfer',async()=>{
 for(const action of ['exportPersonalSalary','syncPersonalSalary']){
  const {context,blobs,calls,setEntitlement}=setup();setEntitlement(false);await context[action]();
  assert.equal(ownerRead(calls).length,1);assert.equal(mutationCalls(calls).length,0);assert.equal(blobs.length,0);
 }
});
test('month/user race during entitlement read blocks export and transfer',async()=>{
 for(const action of ['exportPersonalSalary','syncPersonalSalary']){
  const {context,blobs,calls}=setup();
  context.sb={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>{context.S.month='2027-02';return {data:{user_id:'own'},error:null}}})})})};
  await context[action]();assert.equal(mutationCalls(calls).length,0);assert.equal(blobs.length,0);
 }
});
test('query errors fail closed and neither control gets revealed',async()=>{
 const {context,buttons,calls}=setup({personalSalaryAccess:null});context.sb={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:{message:'unavailable'}})})})})};
 context.renderMine();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(buttons.salaryPersonalSyncBtn.hidden,true);assert.equal(buttons.salaryPersonalExportBtn.hidden,true);assert.equal(mutationCalls(calls).length,0);
});
