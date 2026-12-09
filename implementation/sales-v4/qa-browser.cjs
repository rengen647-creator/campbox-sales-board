/* Isolated panel browser QA with real SheetJS, no live database. */
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('../../tests/integration/node_modules/playwright');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:800},acceptDownloads:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<main><section id="v13-finance"></section><section id="v13-v4-overview"></section><section id="v13-v4-clients"></section><section id="v13-v4-products"></section><section id="v13-v4-audit"></section></main>');
  await page.addStyleTag({path:path.resolve('sales-v4.css')});
  await page.addScriptTag({path:path.resolve('qa/sheetjs-0.20.3.js')});
  await page.evaluate(()=>{
   window.currentUser={id:'lead'};window.currentProfile={role:'manager',active:true};window.isManager=()=>currentProfile.role==='manager';window.salesFinanceOpen=()=>{};window.openAccess=()=>{window.accessOpened=true};window.v13Go=route=>window.salesV4Navigate(route);
   const tables={salary_clients:[{id:'c',client_name:'Лагерь QA',active:true}],salary_contracts:[{id:'k',client_id:'c',status:'active',contract_number:'TEST',signed_date:'2020-01-01'}],salary_client_products:[{id:'p',contract_id:'k',client_id:'c',product_type:'campbox',active:true}],sales_v4_billing_terms:[],sales_v4_client_crm:[],sales_v4_product_status:[],sales_finance_charges:[{id:'ch',contract_id:'k',month:'2026-11-01',product_type:'campbox',amount:100,due_date:'2026-11-20'}],salary_payments:[{id:'pay',contract_id:'k',client_id:'c',product_type:'campbox',payment_date:'2026-11-10',amount:40,status:'confirmed',event_type:'payment'}],sales_v4_closed_months:[]};
   let doc;
   window.sb={
    from(name){let rows=[...(tables[name]||[])],single=false;const q={select(){return q},order(){return q},range(a,b){rows=rows.slice(a,b+1);return q},eq(k,v){rows=rows.filter(r=>r[k]===v);return q},maybeSingle(){single=true;return q},upsert(x,opts){const keys=(opts?.onConflict||'client_id').split(',');tables[name]=[...(tables[name]||[]).filter(r=>!keys.every(k=>r[k]===x[k])),x];rows=[x];return q},then(a,b){return Promise.resolve({data:single?rows[0]||null:rows,error:null}).then(a,b)}};return q;},
    rpc(name,args){if(name==='sales_v4_product_report')return Promise.resolve({data:{month:args.p_month.slice(0,7),version:'wide-v1',closed:false,rows:[{contract_id:'k',client_id:'c',client_name:'Лагерь QA',contract_number:'TEST',existing:{campbox:{cents:10000}},suggested_campbox_cents:null,hint:'Тариф не заполнен'}]},error:null});if(name==='sales_v4_apply_product_report'){window.qaWideChanges=args.p_changes;return Promise.resolve({data:{count:args.p_changes.length,report:{month:args.p_month.slice(0,7),version:'wide-v2',closed:false,rows:[{contract_id:'k',client_id:'c',client_name:'Лагерь QA',contract_number:'TEST',existing:{campbox:{cents:10000},site:{cents:25000}},hint:'Тариф не заполнен'}]}},error:null})}if(name==='sales_v4_generate_register'){const m=args.p_month.slice(0,7);doc={month:m,version:'v1',rows:[{contract_id:'k',client_id:'c',month:m,version:'v1',base_cents:500000,vat_bps:2200,vat_cents:110000,total_cents:610000,basis:'minimum_pending_turnover'}],excluded:[]};return Promise.resolve({data:doc,error:null})}
      if(name==='sales_v4_apply_corrections'){const c=args.p_changes[0];doc={...doc,version:'v2',rows:[{...doc.rows[0],version:'v2',base_cents:c.new_base_cents,vat_cents:c.vat_cents,total_cents:c.total_cents,basis:'corrected'}]};return Promise.resolve({data:doc,error:null})}
      if(name==='sales_v4_approve_register')return Promise.resolve({data:{month:args.p_month,version:args.p_version},error:null});
      return Promise.reject(Error('Unknown RPC'));
    }
   };
  });
  await page.addScriptTag({path:path.resolve('sales-v4.js')});
  await page.evaluate(()=>v13Go('v4-overview'));
  const panel=page.locator('#salesV4Panel');await panel.getByText('Активные лагеря',{exact:true}).waitFor();await panel.getByRole('button',{name:'Управление доступами'}).click();assert.equal(await page.evaluate(()=>window.accessOpened),true);assert.equal(await panel.getByLabel('Годовой план, лагерей').count(),0);await panel.getByRole('button',{name:'План-факт',exact:true}).click();assert.equal(await panel.getByText('Активные лагеря',{exact:true}).count(),0);await panel.getByLabel('Годовой план, лагерей').fill('100');await panel.getByRole('button',{name:'Зафиксировать план'}).click();await panel.getByRole('button',{name:'Сохранить годовой план'}).waitFor();await panel.getByRole('button',{name:'Цель Январь',exact:true}).click();const goalDlg=page.getByRole('dialog',{name:/Январь/});await goalDlg.getByLabel('Цель месяца, лагерей').fill('12');await goalDlg.getByRole('button',{name:'Сохранить цель'}).click();await goalDlg.waitFor({state:'detached'});assert.equal(await panel.getByLabel('Годовой план, лагерей').inputValue(),'100');await panel.getByRole('button',{name:'Цель Январь',exact:true}).click();await goalDlg.getByLabel('Цель месяца, лагерей').waitFor();assert.equal(await goalDlg.getByLabel('Цель месяца, лагерей').inputValue(),'12');await goalDlg.getByRole('button',{name:'Отмена'}).click();await panel.getByRole('button',{name:'Финансы',exact:true}).click();await panel.getByRole('heading',{name:'Поступления по продуктам'}).waitFor();assert.equal(await panel.getByLabel('Годовой план, лагерей').count(),0);assert.equal(await panel.getByRole('button',{name:'Карточка',exact:true}).count(),0);await panel.getByRole('button',{name:'Клиенты и долги',exact:true}).click();assert.equal(await panel.getByRole('heading',{name:'Поступления по продуктам'}).count(),0);await panel.getByRole('button',{name:'Карточка',exact:true}).click();const finDlg=page.getByRole('dialog',{name:'Лагерь QA'});await finDlg.getByText('Принёс за всё время',{exact:true}).waitFor();await finDlg.getByRole('heading',{name:'История поступлений'}).waitFor();await finDlg.getByRole('button',{name:'Закрыть'}).click();await finDlg.waitFor({state:'detached'});await panel.getByRole('button',{name:'Продукты',exact:true}).click();await panel.getByRole('heading',{name:'Продуктовый охват'}).waitFor();assert.equal(await panel.getByRole('button',{name:'Карточка',exact:true}).count(),0);await page.setViewportSize({width:375,height:800});assert.equal(await panel.getByRole('button',{name:'План-факт',exact:true}).isVisible(),true);await panel.getByRole('button',{name:'План-факт',exact:true}).click();await panel.getByLabel('Годовой план, лагерей').waitFor();assert.equal(await panel.getByLabel('Годовой план, лагерей').inputValue(),'100');await panel.getByRole('button',{name:'Цель Январь',exact:true}).click();assert.equal(await goalDlg.getByLabel('Цель месяца, лагерей').inputValue(),'12');await goalDlg.getByRole('button',{name:'Отмена'}).click();await page.setViewportSize({width:1280,height:800});
  await page.evaluate(()=>v13Go('finance'));await panel.getByRole('button',{name:'Тарифы',exact:true}).click();await panel.getByLabel('Тариф',{exact:true}).selectOption('percent_only');assert.equal(await panel.getByLabel('Минимум / фикс., ₽',{exact:true}).isVisible(),false);await panel.getByLabel('Дата начала начислений').fill('2020-01-01');await panel.getByLabel('Комиссия, %').fill('1');await panel.getByLabel('НДС сверху, %').fill('22');await panel.getByRole('button',{name:'Сохранить условия'}).click();await panel.getByText('Без условий начисления: 0').waitFor();await panel.getByRole('button',{name:'Реестры начислений',exact:true}).click();await panel.getByRole('button',{name:'Скачать Excel по всем продуктам'}).waitFor();await panel.getByText('Лагерь QA',{exact:true}).waitFor();const wideDownload=page.waitForEvent('download');await panel.getByRole('button',{name:'Скачать Excel по всем продуктам'}).click();const wideFile=await wideDownload;await wideFile.saveAs('qa/wide.xlsx');const wideEdited=await page.evaluate(bytes=>{const w=XLSX.read(Uint8Array.from(bytes),{type:'array'});const s=w.Sheets['Начисления'];if(s.G2.v!==100||!s.H1.v.includes('Сайт'))throw Error('Wide workbook values');s.H2={t:'n',v:250};return [...new Uint8Array(XLSX.write(w,{bookType:'xlsx',type:'array'}))]},[...fs.readFileSync('qa/wide.xlsx')]);await panel.locator('input[type=file]').setInputFiles({name:'wide.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(wideEdited)});await panel.getByText('Предпросмотр: 1 изменений').waitFor();await panel.getByLabel('Срок оплаты новых начислений').fill('2026-12-31');page.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Подтвердить и загрузить в финансы'}).click();await panel.getByText('Сохранено начислений: 1').waitFor();assert.equal(await page.evaluate(()=>window.qaWideChanges[0].product_type),'site');await panel.getByRole('button',{name:'Минимальные начисления',exact:true}).click();assert.equal(await panel.locator('xpath=..').getAttribute('id'),'v13-finance');assert.equal(await panel.getByRole('button',{name:'Продукты и CRM'}).count(),0);
  await panel.getByRole('button',{name:'Открыть / сформировать черновик'}).click();
  await panel.getByRole('button',{name:'Скачать Excel'}).waitFor();
  const download=page.waitForEvent('download');await panel.getByRole('button',{name:'Скачать Excel'}).click();
  const dl=await download;await dl.saveAs('qa/v4-real.xlsx');
  const bytes=[...fs.readFileSync('qa/v4-real.xlsx')];
  const edited=await page.evaluate(bytes=>{
   const w=XLSX.read(Uint8Array.from(bytes),{type:'array'});const s=w.Sheets['Начисления'];if(s.G2.v!==5000)throw Error('wrong workbook amount');
   s.G2={t:'n',v:7000};s.J2={t:'s',v:'QA test'};
   return [...new Uint8Array(XLSX.write(w,{bookType:'xlsx',type:'array'}))];
  },bytes);
  await panel.locator('input[type=file]').setInputFiles({name:'adjusted.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(edited)});
  await panel.getByRole('button',{name:'Сохранить новую версию черновика'}).click();
  await panel.getByText('Скорректировано',{exact:true}).waitFor();
  await page.evaluate(()=>v13Go('v4-clients'));
  await panel.getByRole('button',{name:'Лагерь QA'}).click();
  await panel.getByLabel('Битрикс CampBox',{exact:true}).fill('https://example.invalid/deal/1');
  await panel.getByRole('button',{name:'Сохранить ссылки'}).click();
  await panel.getByRole('link',{name:'Открыть CampBox'}).waitFor();
  await page.evaluate(()=>v13Go('v4-products'));await panel.getByRole('heading',{name:'Продуктовая матрица'}).waitFor();await panel.getByPlaceholder('Поиск лагеря').fill('Лагерь QA');
  await panel.getByLabel('Продукт',{exact:true}).selectOption('site');
  await panel.getByRole('button',{name:'Лагерь QA · Сайт · Не проверено',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Сайт'});await dialog.waitFor();
  await dialog.getByLabel('Статус',{exact:true}).selectOption('connected');
  await dialog.getByLabel('Дата подключения').fill('2026-12-01');
  await dialog.getByLabel('Комментарий').fill('QA product edit');
  await dialog.getByRole('button',{name:'Сохранить',exact:true}).click();await dialog.waitFor({state:'detached'});
  await panel.getByRole('button',{name:'Лагерь QA · Сайт · Подключён',exact:true}).waitFor();
  assert.equal(await panel.getByPlaceholder('Поиск лагеря').inputValue(),'Лагерь QA');assert.equal(await panel.getByLabel('Продукт',{exact:true}).inputValue(),'site');
  await panel.getByRole('button',{name:'Лагерь QA · Сайт · Подключён',exact:true}).click();await dialog.getByLabel('Комментарий').fill('cancel test');await dialog.getByRole('button',{name:'Отмена'}).click();
  await panel.getByRole('button',{name:'Лагерь QA · Сайт · Подключён',exact:true}).click();assert.equal(await dialog.getByLabel('Комментарий').inputValue(),'QA product edit');await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  assert.equal(await panel.getByLabel('Битрикс CampBox',{exact:true}).count(),0);await page.evaluate(()=>v13Go('v4-audit'));await panel.getByRole('heading',{name:'История изменений'}).waitFor();await page.setViewportSize({width:375,height:800});await page.screenshot({path:'qa/v4-mobile.png',fullPage:true});
  await page.evaluate(()=>{currentProfile.role='employee';v13Go('v4-clients')});await panel.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('Browser + real XLSX round trip + CRM + role switch passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
