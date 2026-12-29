"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {folders, occurs, normalize, monthRange} = require("../app/calendar");
const moveMail = require("../app/mail-move");

test("Kalender aus getrennten Postfächern und Unterordnern", () => {
  const store = {store_entryid:"s", props:{default_folder_calendar:"c"}, folders:{item:[
    {entryid:"other",props:{container_class:"IPF.Note"}},
    {entryid:"team",props:{container_class:"IPF.Appointment", display_name:"Team"}}
  ]}};
  assert.deepEqual(folders([store, {...store,store_entryid:"s2"}]).map(c=>[c.storeId,c.id]),
    [["s","c"],["s","team"],["s2","c"],["s2","team"]]);
});

test("Monatsraster von Montag bis Sonntag inklusive Jahreswechsel", () => {
  const [start,end] = monthRange(new Date(2026,11,15));
  assert.equal(+start, +new Date(2026,10,30));
  assert.equal(+end, +new Date(2027,0,4));
});

test("Ganztägig, Tagesgrenze, mehrtägig, Sommerzeit und ungültige Daten", () => {
  const day = new Date(2026,2,29);
  const event = normalize({props:{startdate:+day/1000,duedate:+day/1000+86400,alldayevent:true}});
  assert.equal(+event.end, +new Date(2026,2,30));
  assert(occurs(event,day));
  assert(!occurs(event,new Date(2026,2,30)));
  assert(occurs({start:new Date(2026,2,28,21),end:new Date(2026,2,30,9)},day));
  assert.equal(normalize({props:{startdate:3,duedate:1}}),null);
});

test("Papierkorb und Rücknahme verschieben mit der bestätigten neuen Kennung", () => {
  const calls = [];
  function dispatch({itemmodule}) {
    calls.push(itemmodule.move.save);
    return {itemmodule:{move:{success:{undo:{destination_store_entryid:"s",
      destination_parent_entryid:"trash", new_entryids:{a:"b"}}}}}};
  }
  const undo = moveMail(dispatch,"s","inbox","trash","a");
  undo();
  undo();
  assert.deepEqual(calls.map(c=>[c.message_action.action_type,c.parent_entryid,c.message_action.destination_parent_entryid,c.entryid]),
    [["move","inbox","trash","a"],["move","trash","inbox","b"]]);
  assert.throws(()=>moveMail(()=>null,"s","inbox","trash","a"));
  assert.equal(moveMail(dispatch,"s","inbox","archive","a"),null);
});

test("Kategorien pro Kalender zuordnen und Namen sowie Farben wie am Desktop anzeigen", () => {
  const {palette} = require("../app/calendar");
  const values = {startdate:1,duedate:2,categories:"team; Wichtig; team; "};
  const items = [{name:"Team",color:"#123aBc"}, {name:"Wichtig",color:"url(example)"}];
  const event = normalize({props:values},palette(items));
  assert.deepEqual(event.categories.map(c=>[c.name,c.color]),[["Wichtig","#BDC3C7"],["Team","#123aBc"]]);
  const shared = normalize({props:{...values,categories:["Team","Unbekannt"]}},palette([{name:"Team",color:"#987654"}]));
  assert.deepEqual(shared.categories.map(c=>c.color),["#987654","#BDC3C7"]);
  assert.deepEqual(normalize({props:{startdate:1,duedate:2}}).categories,[]);
  assert.equal(normalize({props:{...values,label:2}},palette([{name:"Work",color:"#abcd12"}])).categories.at(-1).color,"#abcd12");
});

test("Lokalisierte Kategorien und ältere Terminlabels verwenden die Farbe des Postfachs",()=>{
  const {palette} = require("../app/calendar");
  const props = {startdate:1,duedate:2,categories:"Work; Blau; ",label:2};
  const items = [{name:"Arbeit",color:"#972faf"},{name:"Blau",color:"#1644af"}];
  const event = normalize({props},palette(items));
  assert.deepEqual(event.categories.map(c=>[c.name,c.color]),[["Blau","#1644af"],["Arbeit","#972faf"]]);
  assert.equal(palette(null).get("grün").color,"#5ab556");
  assert.equal(palette([]).size,0);
  assert.equal(palette([{name:"Blue",color:"#122333"},{name:"Blau",color:"#808080"}]).get("blue").color,"#122333");
});

test("Wochenraster teilt Überschneidungen und behält Tagesgrenzen über die Zeitumstellung",()=>{
  const {weekStart,timedSlots} = require("../app/calendar");
  const day = new Date(2026,2,29);
  assert.equal(+weekStart(day,1),+new Date(2026,2,23));
  assert.equal(+weekStart(day,0),+day);
  const date = h=>new Date(2026,2,29,h);
  const event = (a,b,allDay=false)=>({start:date(a),end:date(b),allDay});
  const result = timedSlots([event(-2,1),event(8,10),event(9,11),event(10,11),event(11,12),
    event(23,26),event(-5,0),event(0,24,true)],day);
  assert.deepEqual(result.map(x=>[x.top,x.bottom,x.column,x.group.columns]),[
    [0,60,0,1],[480,600,0,2],[540,660,1,2],[600,660,0,2],[660,720,0,1],[1380,1440,0,1]
  ]);
});

test("Kalenderrechte für Anlage, Änderung und Papierkorb bleiben getrennt", () => {
  const {permits} = require("../app/calendar");
  const shared = {shared:true,rights:"2",access:2,id:"bb01",trash:"bb02"};
  assert(permits(shared,"create"));
  assert(!permits({...shared,rights:1,access:16},"create"));
  assert(permits({...shared,rights:undefined,access:"18"},"create"));
  assert(!permits({shared:true},"create"));
  assert(!permits({primary:true,rights:0},"create"));
  for (const access of [0,2,"2",undefined,-1,"invalid"]) {
    assert(!permits(shared,"edit",{access}));
    assert(!permits(shared,"delete",{access}));
  }
  assert(permits(shared,"edit",{access:"3"}));
  assert(!permits(shared,"delete",{access:3}));
  assert(permits(shared,"delete",{access:6}));
  assert(!permits(shared,"edit",{access:6}));
  assert(!permits({...shared,trash:undefined},"delete",{access:7}));
  for (const field of ["meeting","recurring","is_exception","basedate"]) {
    assert(!permits(shared,"edit",{access:7,[field]:1}));
    assert(!permits(shared,"delete",{access:7,[field]:1}));
  }
});
test("Outlook-Farbindizes, ältere Labels und ungültige Farbangaben",()=>{
  const {palette} = require("../app/calendar");
  const colors = palette([{name:"Ausstellung",color:23},{category:"Innen",color:" 224488 "},
    {name:"Unbekannt",color:"url(https://example.invalid)"},{name:"Arbeit",color:"0"}]);
  const event = normalize({props:{startdate:1,duedate:2,categories:"Ausstellung; Innen; unbekannt",label:"2"}},colors);
  assert.deepEqual(event.categories.map(c=>c.color),["#50328f","#224488","#BDC3C7","#d6252e"]);
});
