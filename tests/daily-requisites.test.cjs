'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');

const html=fs.readFileSync('index.html','utf8');
const source=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([,s])=>s).find(s=>s.includes('function normalizeSales('));
const functions=['num','dailyCount','requisitesCount','blankSales','normalizeSales','rowActivityPct'].map(name=>{
  const match=source.match(new RegExp('^function '+name+'\\(.*$', 'm'));
  assert.ok(match,name);
  return match[0];
});
const context={};
vm.runInNewContext([
  "const selectedDate='2026-12-15';",
  ...source.match(/^const (?:metricKeys|activityKeys)=.*$/gm),
  'function pct(f,p){return p?Math.round(f*100/p):0}',
  ...functions,
  'Object.assign(this,{blankSales,normalizeSales,requisitesCount,rowActivityPct,activityKeys});'
].join('\n'),context);
const row=context.blankSales('test-manager','2026-12-15');
assert.equal(row.requisites_fact,0);
assert.equal(context.normalizeSales({user_id:'test-manager'}).requisites_fact,0);
for(const [input,want] of [[3,3],['5',5],[-5,0],[4.8,4],['bad',0],[9999999999,2147483647]]){
  assert.equal(context.normalizeSales({...row,requisites_fact:input}).requisites_fact,want);
}
const current={...row,calls_plan:10,calls_fact:6,requisites_fact:3};
assert.equal(context.normalizeSales(current).requisites_fact,3);
assert.equal(context.rowActivityPct(current),60);
assert.ok(!context.activityKeys.includes('requisites'));
assert.ok(!('requisites_plan' in context.normalizeSales(current)));
const migration=fs.readFileSync('migrations/20261215_daily_sales_requisites.sql','utf8');
assert.match(migration,/add column if not exists requisites_fact integer not null default 0 check \(requisites_fact >= 0\)/);
assert.match(fs.readFileSync('supabase_setup.sql','utf8'),/requisites_fact integer not null default 0 check \(requisites_fact >= 0\)/);
const sw=fs.readFileSync('sw.js','utf8');
for (const [,asset] of html.matchAll(/(\.\/team-daily-cards\.(?:css|js)\?v=[^"]+)/g)) assert.ok(sw.includes(asset),asset);
