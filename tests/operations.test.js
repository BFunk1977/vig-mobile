"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const VigMail = require("../app/mail-model");
const VigCalendar = require("../app/calendar");

const mobileOperations = runInNewContext(readFileSync(require.resolve("../app/operations"), "utf8") +
  "\nmobileOperations", {VigMail,VigCalendar});
const folder = {storeId:"aa00",id:"aa02",primary:true};
const entryid = "bb01";

function mock(message_class,extra = {}) {
  const calls = [];
  const props = {message_class,last_modification_time:15,store_entryid:folder.storeId,entryid,...extra};
  const api = mobileOperations({
    verifyIds(...ids) { for (const id of ids) assert.match(id,/^(?:[a-f0-9]{2})+$/); },
    ownStore:() => ({store:folder.storeId, trash:"aa03"}),
    ruleSupport:() => true,
    checkSession:async () => {},
    list:async () => [{props:{...props}}],
    dispatch:async () => ({item:{item:{entryid,props:{...props}}}}),
    write:async (module,data) => {
      calls.push({module,data});
      return {update:{item:{entryid}},success:{}};
    },
    move:async (...ids) => { calls.push({ids}); }
  });
  return {api,calls,props};
}

test("Ein nach dem Öffnen geänderter Kontakt bleibt im Ordner, auch bei gleicher Zeitangabe", async () => {
  const {api,calls,props} = mock("IPM.Contact",{display_name:"Erster Name"});
  const item = await api.contact(folder,entryid);
  props.display_name = "Neuer Name";
  await assert.rejects(api.saveContact(folder,item,null),/geändert/);
  assert.equal(calls.length,0);
});

test("Serien, Ausnahmen und Besprechungen erlauben keine Einzeländerung", async () => {
  for (const field of ["meeting","recurring","is_exception","basedate"]) {
    const {api,calls} = mock("IPM.Appointment",{[field]:1});
    await assert.rejects(api.appointment(folder,entryid));
    assert.equal(calls.length,0);
  }
});

test("Änderung zur Besprechung zwischen Laden und Löschen verhindert den Papierkorbauftrag", async () => {
  const {api,calls,props} = mock("IPM.Appointment");
  const item = await api.appointment(folder,entryid);
  props.meeting = 1;
  await assert.rejects(api.saveEvent(entryid,null,folder,item),/geändert/);
  assert.equal(calls.length,0);
});

test("Fremde und verschobene Einträge sind vor Änderung geschützt", async () => {
  const {api,calls,props} = mock("IPM.Contact");
  const item = await api.contact(folder,entryid);
  for (const diff of [{storeId:"aa99"},{primary:false},{favoriteOnly:true}]) {
    await assert.rejects(api.saveContact({...folder,...diff},item,null));
  }
  props.parent_entryid = "aa99";
  await assert.rejects(api.saveContact(folder,item,null));
  assert.equal(calls.length,0);
});

test("Abwesenheit prüft den letzten Kontoabruf vor dem Speichern", async () => {
  const {api,calls,props} = mock("",{internal_reply:"Urlaub"});
  const before = await api.absence();
  props.internal_reply = "Dienstreise";
  await assert.rejects(api.saveAbsence(before,{set:0}),/geändert/);
  assert.equal(calls.length,0);
});

test("Nicht unterstützte Entwürfe werden vor dem Editor abgefangen", async () => {
  const drafts = {...folder,kind:"drafts"};
  for (const diff of [{message_flags:0},{smime:true},{display_bcc:"Unbekannt"},{hasattach:true},{isHTML:true}]) {
    const {api,calls} = mock("IPM.Note",{message_flags:8,...diff});
    await assert.rejects(api.draft(drafts,entryid));
    assert.equal(calls.length,0);
  }
});

test("Fehlende oder inkompatible Regelerweiterung löst keinen nativen Schreibversuch aus", async () => {
  const {api,calls} = mock("");
  const view = await api.rules();
  assert.equal(view.revision,null);
  await assert.rejects(api.saveRule(view.revision,{mode:"create"}));
  assert.equal(calls.length,0);
});

test("Geteilte Kalender akzeptieren nur das bestätigte Postfach und den passenden Papierkorb",async()=>{
  const changes = [];
  const book = {id:"bb10",storeId:"bb11",canonical:"bb22",shared:true,trash:"bb20",rights:35};
  const row = {entryid,store_entryid:"bb22",parent_entryid:"bb10",
    props:{message_class:"IPM.Appointment",last_modification_time:42,access:7}};
  const api = mobileOperations({
    verifyIds(...ids) { for (const id of ids) assert.match(id,/^(?:[a-f0-9]{2})+$/); },
    ownStore:()=>({store:folder.storeId,trash:"aa03"}),
    calendarFolder:async ()=>book, checkSession:async()=>{},
    dispatch:async()=>({item:{item:structuredClone(row)}}),
    write:async()=>{ throw Error("Kein allgemeiner Löschauftrag"); },
    move:async(...ids)=>changes.push(ids)
  });
  const item = await api.appointment(book,entryid);
  await assert.rejects(api.saveEvent(entryid,null,book,{...item,folderId:"aa02"}));
  await assert.rejects(api.saveEvent(entryid,null,book,{...item,storeId:"aa00"}));
  row.store_entryid = "bb33";
  await assert.rejects(api.saveEvent(entryid,null,book,item));
  row.store_entryid = book.canonical;
  row.parent_entryid = "1122";
  await assert.rejects(api.saveEvent(entryid,null,book,item));
  row.parent_entryid = book.id;
  row.props.access = 2;
  await assert.rejects(api.saveEvent(entryid,null,book,item));
  row.props.access = 7;
  await api.saveEvent(entryid,null,book,item);
  assert.deepEqual(changes,[[book.storeId,book.id,book.trash,entryid]]);
});
