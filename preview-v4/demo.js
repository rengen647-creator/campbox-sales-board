
'use strict';
window.currentUser={id:'preview-manager'};window.currentProfile={role:'manager',active:true};window.isManager=()=>currentProfile.role==='manager';window.salesFinanceOpen=()=>{};
const date=new Date(), ym=(offset)=>{const d=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+offset,1));return d.toISOString().slice(0,7);};
const past=ym(-3)+'-01', bill=ym(-1), older=ym(-2);
const names=['Лагерь «Пример А»','Лагерь «Пример Б»','Лагерь «Пример В»','Лагерь «Пример Г»','Лагерь «Пример Д»','Лагерь «Пример Е»'];
const clients=names.map((client_name,i)=>({id:'c'+(i+1),client_name,active:i!==5}));
const contracts=clients.map((c,i)=>({id:'k'+(i+1),client_id:c.id,contract_number:i===4?'':'DEMO-'+(i+1),status:i===5?'terminated':'active',signed_date:past}));
const terms=contracts.slice(0,4).map((c,i)=>({contract_id:c.id,effective_month:past,billing_start:past,type:i===1?'fixed':'percent_min',minimum_cents:i===1?1300000:500000,rate_bps:i===1?0:i===2?280:100,vat_bps:2200,suspended:i===3,note:i===3?'Льготный период':'Демонстрационные условия'}));
const products=clients.flatMap((c,i)=>['campbox',...(i%2===0?['site','comfort_booking']:[]),...(i===1?['order_management','maps']:[])].map((p,j)=>({id:'p'+i+'-'+j,client_id:c.id,contract_id:contracts[i].id,product_type:p,active:i!==5})));
const initial={
 salary_clients:clients,salary_contracts:contracts,salary_client_products:products,sales_v4_billing_terms:terms,sales_v4_client_crm:[{client_id:'c1',bitrix_campbox:'https://example.invalid/campbox/demo',bitrix_travelline:'https://example.invalid/travelline/demo'}],sales_v4_product_status:[{client_id:'c2',product_type:'site',status:'offered',note:'Демо'},{client_id:'c3',product_type:'acquiring',status:'connecting'},{client_id:'c1',product_type:'order_management',status:'not_offered'}],
 sales_finance_charges:[{id:'ch1',contract_id:'k1',month:older+'-01',product_type:'campbox',amount:6100,due_date:older+'-20'},{id:'ch2',contract_id:'k2',month:older+'-01',product_type:'campbox',amount:15860,due_date:older+'-20'}],
 salary_payments:[{id:'pmt1',contract_id:'k1',client_id:'c1',payment_date:older+'-15',product_type:'campbox',amount:3000,status:'confirmed',event_type:'payment'}],
 sales_v4_closed_months:[]
};
const tables=structuredClone(initial),docs=new Map();
const result=(data)=>Promise.resolve({data,error:null});
const fail=(message)=>Promise.resolve({data:null,error:{message}});
window.sb={from(name){let rows=[...(tables[name]||[])],single=false;const q={select(){return q},order(){return q},range(a,b){rows=rows.slice(a,b+1);return q},eq(k,v){rows=rows.filter(r=>r[k]===v);return q},maybeSingle(){single=true;return q},upsert(x,opts){const keys=(opts?.onConflict||'client_id').split(',');tables[name]=[...(tables[name]||[]).filter(r=>!keys.every(k=>r[k]===x[k])),x];rows=[x];return q},then(a,b){return result(structuredClone(single?rows[0]||null:rows)).then(a,b)}};return q;},
 rpc(name,args){try{
 const month=args.p_month?.slice(0,7);if(!month||month>=ym(0))return fail('Только завершённые месяцы');
 if(name==='sales_v4_generate_register'){
  if(docs.has(month)&&!args.p_refresh)return result(structuredClone(docs.get(month)));
  if(tables.sales_v4_closed_months.some(x=>x.month===month+'-01'))return fail('Месяц закрыт');
  const currentTerms=contracts.map(c=>tables.sales_v4_billing_terms.filter(t=>t.contract_id===c.id&&t.effective_month<=month+'-01').sort((a,b)=>b.effective_month.localeCompare(a.effective_month))[0]).filter(Boolean);
  const doc=SalesV4Core.planMonth({month,version:crypto.randomUUID(),contracts:contracts.map(c=>({...c,client_active:clients.find(x=>x.id===c.client_id).active})),terms:currentTerms,existing:tables.sales_finance_charges});docs.set(month,doc);return result(structuredClone(doc));
 }
 const doc=docs.get(month);if(!doc||doc.version!==args.p_version)return fail('Реестр изменился; выгрузите заново');
 const locked=tables.sales_v4_closed_months.find(x=>x.month===month+'-01');
 if(name==='sales_v4_apply_corrections'){
  if(locked)return fail('Месяц закрыт');const v=crypto.randomUUID();const changes=new Map(args.p_changes.map(x=>[x.contract_id,x]));
  const next={...doc,version:v,rows:doc.rows.map(r=>{const c=changes.get(r.contract_id);return c?{...r,version:v,base_cents:c.new_base_cents,vat_cents:c.vat_cents,total_cents:c.total_cents,basis:'corrected',correction_reason:c.reason}:{...r,version:v}})};docs.set(month,next);return result(structuredClone(next));
 }
 if(name==='sales_v4_approve_register'){
  if(locked)return result(locked);if(!args.p_ack||!args.p_due_date)return fail('Проверьте суммы и срок');
  const close={month:month+'-01',version:doc.version,due_date:args.p_due_date,row_count:doc.rows.length};tables.sales_v4_closed_months.push(close);
  for(const r of doc.rows)tables.sales_finance_charges.push({id:crypto.randomUUID(),contract_id:r.contract_id,month:month+'-01',product_type:'campbox',amount:r.total_cents/100,due_date:args.p_due_date});
  return result(close);
 }
 return fail('Неизвестная операция');
 }catch(e){return fail(e.message)}}
};
