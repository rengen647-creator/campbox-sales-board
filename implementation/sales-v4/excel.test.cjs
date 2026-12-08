'use strict';
const assert=require('node:assert/strict');
const core=require('./core.cjs');
const factory=require('./excel.cjs');
function testExcel(factory,core,assert){
 const XLSX={utils:{book_new:()=>({Sheets:{}}),aoa_to_sheet:rows=>({'!ref':'A1:J2',rows}),book_append_sheet:(wb,s,n)=>wb.Sheets[n]=s,decode_range:()=>({e:{r:1,c:9}}),sheet_to_json:s=>s.rows,encode_cell:({r,c})=>`${r}:${c}`}};
 const register={month:'2026-11',version:'v1',rows:[{contract_id:'a',client_id:'b',month:'2026-11',version:'v1',base_cents:500000,vat_bps:2200,vat_cents:110000,total_cents:610000,basis:'minimum'}],excluded:[]};
 const api=factory(core,XLSX),wb=api.workbook(register,{b:'Test'});
 let n=0;const eq=(a,b)=>{assert(a,b);n++};
 eq(api.preview(register,wb).ok,true);
 const row=wb.Sheets['Начисления'].rows[1];row[6]=7000;row[9]='Test adjustment';
 eq(api.preview(register,wb).changes[0].total_cents,854000);
 row[6]=7000.001;eq(api.preview(register,wb).ok,false);
 row[6]=7000;wb.Sheets['Начисления']['1:6']={f:'1+1'};eq(api.preview(register,wb).ok,false);
 delete wb.Sheets['Начисления']['1:6'];row[3]='old';eq(api.preview(register,wb).ok,false);
 return n;
}
console.log('Adapter assertions:',testExcel(factory,core,assert.equal));
