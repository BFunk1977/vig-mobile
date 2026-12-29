"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const contacts = require("../app/contacts.js");
const mail = require("../app/mail-model.js");
const normalize = props => contacts.normalize({props},mail.singleAddress);

test("Kontaktordner behalten ihre Postfachzuordnung und das persönliche Adressbuch steht zuerst", () => {
  const folders = contacts.folders([
    {store_entryid:"bb",props:{default_folder_contact:"11",display_name:"Freigabe"}},
    {store_entryid:"aa",props:{mdb_provider:"5494a1c0297f101ba58708002b2a2517",default_folder_contact:"11"},
      folders:{item:[{entryid:"11",props:{display_name:"Privat",container_class:"IPF.Contact"},
        folders:{item:[{props:{entryid:"12",container_class:"IPF.Contact.Custom",display_name:"Kunden"}}]}},
      {entryid:"13",props:{container_class:"IPF.Note"}}]}}
  ]);
  assert.deepEqual(folders.map(f=>[f.storeId,f.id,f.preferred]),[["aa","11",true],["aa","12",false],["bb","11",true]]);
  assert.match(folders[0].label,/Privat/);
  assert.match(folders[2].label,/Freigabe/);
});

test("Drei Adressen, Telefon, Firmensuche und Namen ohne gesonderten Anzeigenamen", () => {
  const row = normalize({given_name:"Ánne",surname:"Weiß",company_name:"Möbel",
    cellular_telephone_number:"+49 00 123",email_address_1:"a@example.invalid",
    email_address_2:"b@example.invalid",email_address_3:"c@example.invalid"});
  assert.equal(row.name,"Ánne Weiß");
  assert.match(row.terms,/anne weiss/);
  assert.match(row.terms,/mobel/);
  assert.deepEqual(row.numbers,[["Mobil","+49 00 123"]]);
  assert.equal(row.emails.length,3);
  assert.deepEqual(normalize({business_telephone_number:"030 123"}).emails,[]);
});

test("Nur einzelne SMTP-Adressen übernehmen und diese unabhängig von der Schreibweise deduplizieren", () => {
  const row = normalize({email_address_1:"a@example.invalid",email_address_2:"A@example.invalid",
    email_address_3:"second@example.invalid; attacker@example.invalid", smtp_address:"/o=Example/ou=Address"});
  assert.deepEqual(row.emails,["a@example.invalid"]);
  assert.deepEqual(normalize({email_address_1:"a@example.invalid\r\nBcc: other@example.invalid"}).emails,[]);
  assert.deepEqual(normalize({smtp_address:"other@example.invalid"}).emails,["other@example.invalid"]);
});

test("Die Eingabeposition bestimmt den zu ergänzenden Empfänger", () => {
  const text = "a@example.invalid; le, c@example.invalid";
  const part = contacts.segment(text,text.indexOf(" le")+2);
  assert.equal(part.query,"le");
  assert.equal(text.slice(0,part.start),"a@example.invalid;");
  assert.equal(text.slice(part.end),", c@example.invalid");
  assert.equal(contacts.segment("abc; ",5).query,"");
  assert.equal(contacts.segment("abc",0).query,"abc");
});
