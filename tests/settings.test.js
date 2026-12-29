"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {project, defaults, differences} = require("../app/settings");
const {monthRange} = require("../app/calendar");
const {folders} = require("../app/mail-model");

test("Grommunio-Werte gezielt übernehmen, andere Zweige nicht aufrufen", () => {
  const v1 = {
    main: {density:"compact", week_start:0, working_days:[0,1,2], start_working_hour:0,
      datetime_time_format:"g:i A", title_counter:{show:false}},
    contexts: {mail:{readreceipt_handling:"never", get signatures() { assert.fail(); }},
      hierarchy:{hide_favorites:true}, calendar:{datepicker_show_busy:false}},
    mobile:{snippets:false},
    get plugins() { assert.fail(); }
  };
  const expected = {density:"compact", week_start:0, working_days:[0,1,2], start_working_hour:0,
    datetime_time_format:"g:i A", title_counter:false, readreceipt_handling:"never", hide_favorites:true,
    datepicker_show_busy:false};
  for (const root of ["grommunio","zarafa"]) assert.deepEqual(project({[root]:{v1}}),expected);
  assert.throws(() => project(undefined));
  assert.deepEqual(project([]), {});
});

test("Beschädigte Einstellungen werden ignoriert", () => {
  const main = {working_days:[0,0], week_start:7, page_size:-1, datetime_time_format:"bad",
    density:"<img>", start_working_hour:1440, unread_borders:"false", end_working_hour:null};
  assert.deepEqual(project({grommunio:{v1:{main}}}),{});
  assert.deepEqual(differences({working_days:[], page_size:{}, snippets:"yes", week_start:2.5},defaults,true),{});
});

test("Lokale Anpassungen enthalten nur geänderte mobile Werte", () => {
  const edits = {...defaults, density:"compact", readreceipt_handling:"always",
    default_appointment_period:80, other:"ignore", working_days:[1,2,3]};
  const mobile = {density:"compact",working_days:[1,2,3]};
  assert.deepEqual(differences(edits,defaults,false), mobile);
  assert.deepEqual(differences(edits,defaults,true), {...mobile,default_appointment_period:80});
});

test("Wochenbeginn verschiebt Tagesraster und Anfrage gemeinsam, auch bei Sommerzeit", () => {
  for (let d=0; d<7; d++) {
    for (const month of [2,9,11]) {
      const [start,end] = monthRange(new Date(2026,month,16),d);
      assert.equal(start.getDay(), d);
      assert.equal(end.getDay(), d);
      assert.equal(start.getHours(),0);
      assert.equal(end.getHours(),0);
      assert(start <= new Date(2026,month,1));
      assert(end > new Date(2026,month+1,0));
    }
  }
});

test("Unterordner erkennen auch Elternkennungen aus den Eigenschaften", () => {
  const rows = folders([{store_entryid:"a", folders:{item:[
    {entryid:"detail",props:{parent_entryid:"project"}}, {entryid:"project"}
  ]}}]);
  assert.deepEqual(rows.map(row => [row.id,row.depth]), [["project",0],["detail",1]]);
});

test("Nur geänderte Felder senden, gleichzeitige Desktop-Änderungen schützen", () => {
  const {patch} = require("../app/settings");
  const initial = {density:"compact",readreceipt_handling:"ask"};
  const edited = {readreceipt_handling:"never"};
  assert.deepEqual(patch(initial,edited,{...initial,density:"comfortable"}),
    [{path:"grommunio/v1/contexts/mail/readreceipt_handling",value:"never"}]);
  assert.deepEqual(patch(initial,edited,edited),[]);
  assert.throws(() => patch(initial,edited,{readreceipt_handling:"always"}),/Konflikt/);
  assert.throws(() => patch(initial,{unknown:true},initial));
  assert.throws(() => patch(initial,{start_working_hour:1000},{end_working_hour:900}),/Konflikt/);
});

test("Wischgesten und Reihenfolge der freigegebenen Postfächer über das Konto laden", () => {
  const {patch} = require("../app/settings");
  const swipes = {["a".repeat(64)]:{left:"to:"+"b".repeat(64),right:"none"}};
  const store_order = ["team-z","team-a"];
  const values = {swipes,store_order};
  assert.deepEqual(project({grommunio:{v1:{vig_mobile:{swipes:[]}}}}),{swipes:{}});
  assert.deepEqual(project({grommunio:{v1:{vig_mobile:{swipes},contexts:{hierarchy:{store_order}}}}}),values);
  assert.deepEqual(patch({},values,{}),[
    {path:"grommunio/v1/vig_mobile/swipes",value:swipes},
    {path:"grommunio/v1/contexts/hierarchy/store_order",value:store_order}
  ]);
  assert.throws(() => patch({},{swipes:{team:{left:"none",right:"none"}}},{}));
  assert.throws(() => patch({},{store_order:["a","a"]},{}));
});
