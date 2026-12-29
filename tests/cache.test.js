"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const cache = require("../app/session-cache");
const folder = {storeId:"aa00",id:"aa01",kind:"inbox"};
const today = new Date(2026,2,31,12);
const message = {id:"bb00",date:today,messageClass:"IPM.Note",modified:1};
const data = {html:"<p>Text</p>",text:"Text",files:[],attachments:0};

test("Mailcache berücksichtigt Monatslänge, Alter, Ordner, Version und Ablauf",()=>{
  let now = +today;
  const store = cache(()=>now);
  const get = changes => store.mail(folder,{...message,...changes},true);
  assert(!get({date:new Date(2026,2,1)}));
  assert(!get({date:new Date(now+1)}));
  assert(!get({date:null}));
  assert(!get({messageClass:"IPM.Schedule.Meeting.Request"}));
  assert(!get({flags:8}));
  const miss = get();
  miss.save(data);
  assert.equal(get().data.text,"Text");
  assert(!store.mail({...folder,storeId:"aa02"},message,true).data);
  assert(!store.mail({...folder,id:"aa02"},message,true).data);
  assert(!store.mail(folder,message,false).data);
  assert(!get({modified:2}).data);
  now += 300000;
  assert(!get().data);
  now = +new Date(2026,2,15);
  assert(!get({date:new Date(2026,1,14,23,59)}));
  assert(get({date:new Date(2026,1,15)}));
});

test("Große Mails und Anhänge bleiben außerhalb, Budget von 5 MiB verdrängt alte Einträge",()=>{
  const store = cache(()=>+today);
  const entry = id=>store.mail(folder,{...message,id:String(id)},true);
  entry(1).save({...data,files:[{content:new ArrayBuffer(16)}]});
  assert(!entry(1).data);
  entry(2).save({...data,text:"ä".repeat(300000)});
  assert(!entry(2).data);
  const text = "a".repeat(510000);
  for (let i=0;i<10;i++) entry(i).save({...data,text});
  assert(entry(0).data);
  entry(10).save({...data,text});
  assert(!entry(1).data);
  assert(entry(0).data);
  for (let i=11;i<43;i++) entry(i).save(data);
  assert(!entry(10).data);
  assert(entry(11).data);
});

test("Kalender behält maximal einen Zeitraum, manuelles Aktualisieren und Sitzungsende räumen auf",()=>{
  let now = +today;
  const store = cache(()=>now);
  const start = new Date(2026,2,1), end = new Date(2026,3,1);
  const month = force=>store.calendar(folder,start,end,force);
  assert(!store.calendar(folder,start,new Date(2026,3,2)));
  month().save([{title:"Projekt"}]);
  assert.equal(month().data[0].title,"Projekt");
  assert(!month(true).data);
  month().save([{title:"Projekt"}]);
  now += 60000;
  assert(!month().data);
  month().save([{title:"x".repeat(1100000)}]);
  assert(!month().data);
  month().save([{title:"Projekt"}]);
  assert(!store.calendar({...folder,id:"ff02"},start,end).data);
  assert(!month().data);
  const pending = store.mail(folder,message,true);
  const page = month();
  store.clear();
  pending.save(data);
  page.save([]);
  assert(!month().data);
  assert(!store.mail(folder,message,true).data);
});
