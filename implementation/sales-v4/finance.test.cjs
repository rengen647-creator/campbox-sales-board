'use strict';
const assert=require('node:assert/strict');
const {financeSnapshot}=require('./core.cjs');
const clients=[{id:'a',client_name:'A',active:true},{id:'b',client_name:'B',active:false}];
const contracts=[{id:'k',client_id:'a'},{id:'j',client_id:'a'},{id:'l',client_id:'b'}];
const charges=[{id:'1',contract_id:'k',month:'2026-11-01',product_type:'campbox',amount:100,due_date:'2026-11-20'},{id:'2',contract_id:'k',month:'2026-12-01',product_type:'campbox',amount:50,due_date:'2026-12-20'},{id:'3',contract_id:'j',month:'2026-11-01',product_type:'site',amount:40,due_date:null}];
const p=(id,contract_id,client_id,product_type,payment_date,amount,status='confirmed',event_type='payment')=>({id,contract_id,client_id,product_type,payment_date,amount,status,event_type});
const payments=[p('a','k','a','campbox','2026-10-10',200),p('b','k','a','campbox','2026-11-10',60),p('c','k','a','site','2026-11-10',30),p('d','l','b','campbox','2026-11-10',25),p('e','k','a','campbox','2026-12-04',10,'paid'),p('f','k','a','campbox','2026-12-04',99,'preliminary'),p('g','k','a','site','2026-12-05',99,'confirmed','site_live'),p('h','k','a','campbox','2026-12-09',99)];
const make=period=>financeSnapshot({clients,contracts,charges,payments,asOf:'2026-12-08',period});
const nov=make('2026-11'),dec=make('2026-12');
assert.equal(nov.total.received,31500);assert.equal(nov.total.periodReceived,11500);assert.equal(nov.total.charged,14000);assert.equal(nov.total.debt,8000);assert.equal(nov.total.overdue,4000);assert.equal(nov.total.noDue,4000);assert.equal(nov.total.unallocated,25500);
assert.equal(dec.total.received,32500);assert.equal(dec.total.periodReceived,1000);assert.equal(dec.total.periodCharged,5000);assert.equal(dec.total.debt,12000);assert.equal(dec.total.overdue,3000);assert.equal(dec.total.unallocated,25500);assert.equal(dec.clients.find(r=>r.client_id==='b').received,2500);assert.equal(dec.clients.find(r=>r.client_id==='b').chargeCount,0);assert.equal(dec.clients.find(r=>r.client_id==='a').products.site.debt,4000);assert.throws(()=>make('2027-01'),/Future/);
console.log('Finance snapshot: 17 assertions passed');

const openingBalances=[{id:'o',contract_id:'k',product_type:'campbox',as_of:'2026-11-30',amount:75,due_date:'2026-11-20',note:'QA'}];
const withOpening=(period,op=openingBalances)=>financeSnapshot({clients,contracts,charges,payments,openingBalances:op,asOf:'2026-12-08',period});
const novOpen=withOpening('2026-11'),decOpen=withOpening('2026-12');
assert.equal(novOpen.total.debt,11500); // 75 CampBox + 40 site
assert.equal(decOpen.total.debt,15500); // 75 opening - 10 paid + 50 December + 40 site
assert.equal(decOpen.total.overdue,6500);
assert.equal(decOpen.total.received,dec.total.received);
assert.equal(decOpen.total.charged,dec.total.charged);
assert.equal(decOpen.total.periodCharged,dec.total.periodCharged);
assert.equal(decOpen.total.openingAmount,7500);
assert.equal(decOpen.total.openingCount,1);
assert.equal(decOpen.clients[0].openingRows[0].remaining,6500);
assert.equal(decOpen.clients[0].chargeRows.find(c=>c.id==='1').remaining,null);
assert.equal(decOpen.clients[0].chargeRows.find(c=>c.id==='1').reconciled,true);
assert.equal(withOpening('2026-10').total.debt,make('2026-10').total.debt);
const zero=withOpening('2026-12',[{...openingBalances[0],amount:0}]);
assert.equal(zero.total.debt,8000); // zero opening + 50 December - 10 receipt + 40 site
const prior={...openingBalances[0],id:'earlier',as_of:'2026-10-31',amount:999};
assert.equal(withOpening('2026-12',[prior,...openingBalances]).total.debt,15500);
const openingOnly=financeSnapshot({clients,contracts,charges:[],payments,openingBalances:[{...openingBalances[0],amount:50}],asOf:'2026-12-08',period:'2026-12'});
assert.equal(openingOnly.total.debt,4000);
assert.equal(openingOnly.total.charged,0);
console.log('Opening balance replacement, FIFO, zero, latest date and unchanged turnover: 16 assertions passed');
