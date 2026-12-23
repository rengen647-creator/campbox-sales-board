/* Separate product sales: deliberately never create a CampBox contract. */
(function(root){
  'use strict';
  const labels={order_management:'МУЗ',comfort_booking:'Comfort Booking'};
  const valid=s=>Object.hasOwn(labels,s);
  const paid=e=>e.kind==='payment'&&['confirmed','paid'].includes(e.status);
  const round=n=>Math.round((n+Number.EPSILON)*100)/100;
  const month=s=>String(s||'').slice(0,7);
  function anniversary(date){
    const [y,m,d]=date.split('-').map(Number),last=new Date(Date.UTC(y+1,m,0)).getUTCDate();
    return new Date(Date.UTC(y+1,m-1,Math.min(last,d))).toISOString().slice(0,10);
  }
  function period(sale,entries){
    const first=entries.filter(e=>e.sale_id===sale.id&&paid(e)&&e.entry_date>=sale.connected_on).map(e=>e.entry_date).sort()[0];
    return {first:first||null,end:first?anniversary(first):null};
  }
  function accruals(sales,entries,userId,forMonth){
    const rows=[];
    for(const s of sales){
      if(s.seller_id!==userId||!valid(s.product_type))continue;
      const p=period(s,entries);
      if(!p.first)continue;
      for(const e of entries){
        if(e.sale_id!==s.id||!paid(e)||month(e.entry_date)!==forMonth||e.entry_date<p.first||e.entry_date>=p.end)continue;
        const base=Number(e.amount),amount=round(base*.0805);
        if(!Number.isFinite(base)||amount<=0)continue;
        rows.push({date:e.entry_date,client:s.client_name,direction:labels[s.product_type],event:'Самостоятельная продажа · оплата',base,rate:'8,05%',formula:base.toLocaleString('ru-RU')+' ₽ × 8,05%',amount,status:e.status,payment_id:e.id,note:'Отдельный продукт · до '+p.end+' · '+s.deal_ref,contract_id:null,contract_signed:s.connected_on,standalone_product_type:s.product_type,standalone_sale_id:s.id});
      }
    }
    return rows;
  }
  // Starting December 2026, the connection bonus is a second, one-off
  // reward for the independent product's seller, not CampBox contracting.
  const bonusStartMonth='2026-12';
  function connectionRate(department,forMonth){
    if(forMonth<bonusStartMonth||!department||month(department.month)!==forMonth)return null;
    const target=Number(department.target_plan),actual=Number(department.actual_sales);
    if(!Number.isFinite(target)||target<=0||!Number.isFinite(actual)||actual<0)return null;
    return {rate:actual>=target?2500:500,target,actual,finalized:department.finalized===true,closedAt:department.updated_at||null};
  }
  function connectionBonuses(sales,userId,forMonth,department){
    const plan=connectionRate(department,forMonth);
    if(!plan)return [];
    const seen=new Set(),rows=[];
    for(const s of sales){
      if(!s.id||seen.has(s.id)||s.seller_id!==userId||!valid(s.product_type)||month(s.connected_on)!==forMonth)continue;
      // Do not change closed salary history with product deals recorded later.
      if(plan.finalized&&(!plan.closedAt||!s.created_at||!Number.isFinite(Date.parse(s.created_at))||!Number.isFinite(Date.parse(plan.closedAt))||Date.parse(s.created_at)>Date.parse(plan.closedAt)))continue;
      seen.add(s.id);
      rows.push({date:s.connected_on,client:s.client_name,direction:'Подключение · '+labels[s.product_type],event:'Разовая премия за подключение',base:0,rate:plan.rate.toLocaleString('ru-RU')+' ₽',formula:'1 подключение × '+plan.rate.toLocaleString('ru-RU')+' ₽',amount:plan.rate,status:plan.finalized?'confirmed':'preliminary',note:'План команды: '+plan.actual+' из '+plan.target+' · '+s.deal_ref,contract_id:null,contract_signed:s.connected_on,standalone_product_type:s.product_type,standalone_sale_id:s.id,standalone_connection_bonus:true});
    }
    return rows;
  }
  function financeModel(clients,contracts,sales,entries){
    const cs=clients.slice(),cts=contracts.slice(),charges=[],payments=[],saleMap=new Map();
    const known=new Set(cs.map(c=>c.id));
    for(const s of sales){
      if(!valid(s.product_type))continue;
      const cid=s.client_id&&known.has(s.client_id)?s.client_id:'product-client:'+String(s.client_name).trim().toLocaleLowerCase('ru').replace(/\s+/g,' ');
      if(!known.has(cid)){cs.push({id:cid,client_name:s.client_name,active:true,standalone:true});known.add(cid);}
      const id='product-sale:'+s.id;
      const c={id,client_id:cid,contract_number:s.deal_ref+' · '+labels[s.product_type],status:'active',signed_date:s.connected_on,standalone:true};
      cts.push(c);saleMap.set(s.id,{c,s});
    }
    for(const e of entries){
      const x=saleMap.get(e.sale_id);if(!x||!['confirmed','paid'].includes(e.status))continue;
      const {c,s}=x;
      if(e.kind==='invoice')charges.push({id:e.id,contract_id:c.id,month:e.entry_date.slice(0,7)+'-01',product_type:s.product_type,amount:e.amount,due_date:e.due_date,note:'Самостоятельный продукт · '+(e.external_ref||'')+(e.comment?' · '+e.comment:'')});
      else if(e.kind==='payment')payments.push({id:e.id,contract_id:c.id,client_id:c.client_id,payment_date:e.entry_date,product_type:s.product_type,amount:e.amount,status:e.status,event_type:'payment',comment:'Самостоятельный продукт · '+(e.external_ref||'')+(e.comment?' · '+e.comment:'')});
    }
    return {clients:cs,contracts:cts,charges,payments};
  }
  // Paginate the visible rows; never elevate the authenticated user's permissions.
  async function load(sb){
    async function all(table,cols){const result=[];for(let i=0;i<100000;i+=500){const {data,error}=await sb.from(table).select(cols).order('id').range(i,i+499);if(error)throw error;result.push(...data);if(data.length<500)return result;}throw Error('Слишком много записей самостоятельных продуктов');}
    const [sales,entries]=await Promise.all([all('salary_product_sales','id,client_id,client_name,seller_id,product_type,deal_ref,connected_on,created_at'),all('salary_product_sale_entries','id,sale_id,kind,entry_date,due_date,amount,external_ref,status,comment,created_at')]);return {sales,entries};
  }
  const api={labels,anniversary,period,accruals,connectionRate,connectionBonuses,financeModel,load};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.StandaloneProducts=api;
})(typeof window!=='undefined'?window:null);
