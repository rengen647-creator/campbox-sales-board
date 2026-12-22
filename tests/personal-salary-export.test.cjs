const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const src=fs.readFileSync(path.resolve(__dirname,'../salary-v1.js'),'utf8');
const start=src.indexOf('  function personalSalaryAggregate('),end=src.indexOf('  async function exportMineExcel(){');
assert.ok(start>=0&&end>start,'personal export source present');
const exportCode=src.slice(start,end);
function setup(overrides={}){
  const events=[],blobs=[];
  const context={S:{month:'2027-01',tab:'mine',schemaReady:true,retentionReady:true,lastError:'',loading:false},
    currentUser:{id:'own'},personalSalarySnapshot:{month:'2027-01',userId:'own'},
    round2:n=>Math.round(n*100)/100,mineRows:()=>[{client:'SECRET CLIENT',contract_id:'PRIVATE',amount:123}],
    totals:()=>({contract:10,total:123}),salaryStatusTotals:()=>({confirmed:100,preliminary:23}),
    contractingSummary:id=>{assert.equal(id,'own');return {count:2,items:[{name:'PRIVATE'}]}},
    confirm:()=>true,alert:x=>events.push(['alert',x]),Date,JSON,
    URL:{createObjectURL:blob=>{blobs.push(blob);return 'blob:test'},revokeObjectURL:()=>{}},
    Blob,document:{body:{appendChild:()=>{}},createElement:()=>({click(){events.push(['download',this.download])},remove(){}})},
    setTimeout:fn=>fn(),...overrides};
  vm.createContext(context);vm.runInContext(exportCode,context);
  return {context,events,blobs};
}
test('exact personal aggregate contract, excludes all source details',async()=>{
  const {context,events,blobs}=setup();context.exportPersonalSalary();
  assert.equal(events[0][0],'download');assert.equal(blobs.length,1);
  const x=JSON.parse(await blobs[0].text());
  assert.deepEqual(Object.keys(x).sort(),['version','month','signed','motivation','accrued','confirmed','preliminary','source','exportedAt'].sort());
  assert.equal(x.signed,2);assert.equal(x.motivation,10);assert.equal(x.accrued,123);
  assert.equal(x.confirmed,100);assert.equal(x.preliminary,23);assert.equal(x.source,'sales-board-my-salary');
  assert.ok(!JSON.stringify(x).includes('PRIVATE')&&!JSON.stringify(x).includes('SECRET'));
});
test('blocked when different user or stale month',()=>{
  for(const snapshot of [{month:'2027-01',userId:'other'},{month:'2026-12',userId:'own'},null]){
    const {context,blobs,events}=setup({personalSalarySnapshot:snapshot});context.exportPersonalSalary();
    assert.equal(blobs.length,0);assert.equal(events[0][0],'alert');
  }
});
test('requires own tab, complete load and confirmation',()=>{
  for(const extra of [{tab:'team'},{loading:true},{retentionReady:false},{schemaReady:false},{lastError:'bad'}]){
    const {context,blobs}=setup();Object.assign(context.S,extra);context.exportPersonalSalary();assert.equal(blobs.length,0);
  }
  const {context,blobs}=setup({confirm:()=>false});context.exportPersonalSalary();assert.equal(blobs.length,0);
});
test('rejects invalid numbers and dates',()=>{
  const {context}=setup();
  assert.throws(()=>context.personalSalaryAggregate('2027-13',1,0,1,1,0,new Date().toISOString()));
  assert.throws(()=>context.personalSalaryAggregate('2027-01',1.2,0,1,1,0,new Date().toISOString()));
  assert.throws(()=>context.personalSalaryAggregate('2027-01',1,0,-1,1,0,new Date().toISOString()));
});
