'use strict';
function createRegisterExcel(core,XLSX){
 const headers=['ID договора','ID лагеря','Период','Версия реестра','Лагерь','Основание','Начисление без НДС, ₽','НДС, ₽','Итого, ₽','Причина корректировки'];
 const sheetName='Начисления', exclusionName='Исключения';
 function workbook(register,names={}){
   const rows=register.rows.map(r=>[r.contract_id,r.client_id,r.month,r.version,String(names[r.client_id]||''),r.basis,r.base_cents/100,r.vat_cents/100,r.total_cents/100,'']);
   const wb=XLSX.utils.book_new();
   const sheet=XLSX.utils.aoa_to_sheet([headers,...rows]);
   sheet['!cols']=[{wch:38},{wch:38},{wch:12},{wch:25},{wch:36},{wch:28},{wch:24},{wch:16},{wch:16},{wch:42}];
   XLSX.utils.book_append_sheet(wb,sheet,sheetName);
   XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['ID договора','ID лагеря','Лагерь','Причина'],...register.excluded.map(r=>[r.contract_id,r.client_id,String(names[r.client_id]||''),r.reason])]),exclusionName);
   return wb;
 }
 function parseMoney(v){
   if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;
   const n=Math.round(v*100);
   return Number.isSafeInteger(n)&&n<=99999999999999&&Math.abs(v-n/100)<0.0000001?n:null;
 }
 function preview(register,wb){
   const sheet=wb.Sheets[sheetName];
   if(!sheet)return {ok:false,errors:['missing_sheet'],changes:[]};
   const range=XLSX.utils.decode_range(sheet['!ref']||'A1');
   if(range.e.r>10000||range.e.c>20)return {ok:false,errors:['sheet_too_large'],changes:[]};
   const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:null,blankrows:true});
   if(!rows.length||headers.some((h,i)=>rows[0][i]!==h))return {ok:false,errors:['invalid_headers'],changes:[]};
   const errors=[],parsed=[];
   for(let i=1;i<rows.length;i++){
     const r=rows[i];if(r.every(v=>v===null||v===''))continue;
     for(const col of [0,1,2,3,6,9]){const cell=sheet[XLSX.utils.encode_cell({r:i,c:col})];if(cell?.f)errors.push('formula_not_allowed:'+String(i+1))}
     parsed.push({contract_id:r[0],client_id:r[1],month:r[2],version:r[3],base_cents:parseMoney(r[6]),reason:r[9]});
   }
   if(errors.length)return {ok:false,errors,changes:[]};
   return core.previewCorrections(register,parsed);
 }
 function read(register,buffer){if(!buffer||buffer.byteLength>10*1024*1024)throw Error('Invalid or oversized workbook');return preview(register,XLSX.read(buffer,{type:'array',cellFormula:true,cellDates:false}));}
 return {workbook,preview,read,headers};
}
if(typeof module!=='undefined'&&module.exports)module.exports=createRegisterExcel;
if(typeof window!=='undefined')window.createSalesV4RegisterExcel=createRegisterExcel;
