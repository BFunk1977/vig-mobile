"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const query = require("../app/mail-query");
const signatures = require("../app/signatures");

const message = {subject:"Angebot Bauteil",sender:"Müller",to:"Team",addr:"info@example.invalid",
  date:new Date(2014,5,20,20),body:"Ausstellung in Berlin",files:["Preisliste.pdf"]};

test("Standardabfrage hat keine Kalendergrenze und verknüpft Treffer aus verschiedenen Feldern",() => {
  const request = query.create("Angebot Müller Berlin");
  assert.doesNotMatch(JSON.stringify(request.restriction),/delivery_time|modification_time/);
  assert.equal(query.matches(request,message),true);
  assert.equal(query.matches(query.create("Angebot München"),message),false);
  assert.equal(query.matches(query.create('"Angebot Müller"'),message),false);
  assert.equal(query.matches(query.create("von:Muller an:Team betreff:Angebot"),message),true);
  assert.equal(query.matches(query.create('body:"in Berlin" (from:Müller OR from:Meier) -betreff:Absage'),message),true);
  assert.equal(query.matches(query.create("anhang:Preis NOT body:Berlin"),message),false);
  assert.equal(query.matches(query.create('attachment:"Preisliste.pdf"'),message),true);
});

test("Abfrage nutzt Empfänger, Dateinamen und MAPI-Suchflags der Weboberfläche",() => {
  const [recipients,attachment,category] = query.create("cc:Test anhang:pdf Kategorie:Plan").restriction[1][0][1];
  assert.equal(recipients[1][6],"PR_MESSAGE_RECIPIENTS");
  assert.equal(recipients[1][10][1][0][1][0].PR_RECIPIENT_TYPE,2);
  assert.match(JSON.stringify(recipients),/PR_SMTP_ADDRESS/);
  assert.deepEqual(attachment,[9,{6:"PR_MESSAGE_ATTACHMENTS",10:[3,{0:{PR_ATTACH_LONG_FILENAME:"pdf"},2:0x30001,6:"PR_ATTACH_LONG_FILENAME"}]}]);
  assert.equal(category[1][6],"categories");
  assert.throws(()=>query.create("von:"));
  assert.throws(()=>query.create('betreff:"ohne Ende'));
  assert.throws(()=>query.create("Hallo (Welt"));
  assert.throws(()=>query.create(""));
});

test("Lokales Enddatum ist inklusive, auch bei einer Zeitumstellung",() => {
  const dates = query.create("",{from:"2025-03-30",until:"2025-03-30",oldest:true});
  assert.equal(dates.from,+new Date(2025,2,30)/1000);
  assert.equal(dates.until,+new Date(2025,2,31)/1000);
  assert.equal(dates.sort[0].direction,"ASC");
  assert.equal(query.matches(dates,{date:new Date(2025,2,30,23,59,59)}),true);
  assert.equal(query.matches(dates,{date:new Date(2025,2,31)}),false);
  assert.equal(query.matches(query.create("",{until:"2014-12-31"}),message),true);
  assert.equal(query.matches(query.create("",{from:"2015-01-01"}),message),false);
  assert.throws(()=>query.create("",{from:"2015-01-01",until:"2014-12-31"}));
});

test("Änderung einer Signatur erhält andere Signaturen und unberührtes HTML",() => {
  const before = {all:{12:{name:"Alt",content:"<b>Inhalt</b>",isHTML:true},22:{name:"Zwei",content:"Text"}},new_message:"12"};
  const after = signatures.profile(before);
  after.all[12].name = "Neu";
  after.replyforward_message = 22;
  const root = "grommunio/v1/contexts/mail/signatures/";
  assert.deepEqual(signatures.patch(before,after),{set:{setting:[
    {path:root+"all/12/name",value:"Neu"},{path:root+"replyforward_message",value:22}]}});
  assert.deepEqual(signatures.patch(before,before),{});
  assert.throws(()=>signatures.profile({all:{"../../invalid":{name:"Name",content:"Text"}}}));
});

test("Löschen der letzten Signatur entfernt nur ihre drei Kontopfade",() => {
  const before = {all:{17:{name:"Mobil",content:"Gruß"}},new_message:17,replyforward_message:17};
  const empty = signatures.profile({all:[]});
  const root = "grommunio/v1/contexts/mail/signatures/";
  assert.deepEqual(signatures.patch(before,empty),{delete:{setting:[
    root+"all/17",root+"new_message",root+"replyforward_message"]}});
  assert.equal(signatures.same(empty,undefined),true);
});
