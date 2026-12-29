"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { folders, message, matches, isPhone, isTablet } = require("../app/mail-model");

test("Nur schmale Touch-Telefone, auch im Querformat", () => {
  const phone = { width: 390, height: 844, userAgent: "Mozilla/5.0 (iPhone)", maxTouchPoints: 5, coarse: true };
  assert(isPhone(phone));
  assert(isPhone({ ...phone, width: 844, height: 390, userAgent: "Android 14; Mobile" }));
  for (const change of [{ maxTouchPoints: 0 }, { coarse: false }, { userAgent: "Android 12" },
    { userAgent: "iPad" }, { userAgent: "Windows NT" }, { width: 768 }, { height: 0 }, { userAgent: undefined }]) {
    assert(!isPhone({ ...phone, ...change }));
  }
  assert(!isPhone({}));
});

test("Ordner bleiben pro Postfach getrennt, auch bei gleicher ID und flacher Liste", () => {
  const store = {
    store_entryid: "store1",
    props: { default_folder_inbox: "in", subtree_entryid: "root" },
    folders: { item: [
      { entryid: "root" }, { entryid: "private", parent_entryid: "in", props: { display_name: "Privat" } },
      { entryid: "calendar", props: { container_class: "IPF.Appointment" } },
      { entryid: "in", parent_entryid: "root", props: { display_name: "Eingang", content_unread: 2 } }
    ] }
  };
  const rows = folders([store, { ...store, store_entryid: "store2" }]);
  assert.deepEqual(rows.map(row => [row.storeId, row.kind, row.depth, row.unread]), [
    ["store1", "inbox", 0, 2], ["store1", "folder", 1, 0],
    ["store2", "inbox", 0, 2], ["store2", "folder", 1, 0]
  ]);
});

test("Verschachtelte Ordner, fehlende Eltern und zyklische Elternverweise", () => {
  const rows = folders([{ store_entryid: "x", folders: { item: [
    { entryid: "a", parent_entryid: "other", folders: { item: [{ entryid: "b" }] } },
    { entryid: "c", parent_entryid: "d" }, { entryid: "d", parent_entryid: "c" }
  ] } }]);
  assert.deepEqual(rows.map(row => row.depth), [0, 1, 0, 1]);
});

test("MAPI-Flags, Zeiteinheiten, Adressat und lokale Filter", () => {
  const props = { message_flags: 16, flag_status: 2, hasattach: true, display_to: "Alex",
    subject: "Türen", sender_name: "Lea", message_delivery_time: 1700000000 };
  const mail = message({ props }, { kind: "inbox" });
  assert.equal(mail.name, "Lea");
  assert.equal(+mail.date, 1700000000000);
  for (const key of ["unread", "flag", "clip"]) assert(matches(mail, key, "TÜR"));
  assert(!matches(mail, "all", "xyz"));
  props.message_flags = 17;
  props.message_delivery_time = "1700000000000";
  props.hide_attachments = true;
  const sent = message({ props }, { kind: "sent" });
  assert.equal(sent.name, "Alex");
  assert.equal(+sent.date, +mail.date);
  assert(!sent.unread && !sent.clip);
});

test("ExtJS-Record wird nur ausgelesen, HTML wird nie zum Nachrichteninhalt", () => {
  const record = { get: key => ({ html_body: "<b>Inhalt</b>", subject: "Test", message_delivery_time: new Date(1700000000000) })[key],
    isRead: () => false, open: () => assert.fail(), getBody: () => assert.fail() };
  const mail = message(record, {});
  assert.equal(mail.body, "");
  assert.equal(mail.preview, "");
  assert.equal(mail.date.getTime(), 1700000000000);
  assert(mail.unread);
});

test("Desktop-Reihenfolge pro Postfach nach Standardordner, Klasse und Name", () => {
  const keys = ["inbox", "drafts", "outbox", "sent", "wastebasket", "junk", "syncissues"];
  const props = Object.fromEntries(keys.map(key => ["default_folder_" + key, key]));
  const input = ["junk", "Zebra", "syncissues", "wastebasket", "outbox", "Äpfel", "sent", "drafts",
    "Archiv", "inbox", "_Intern", "alpha", "aLPha", "2", "10"];
  const item = input.map(entryid => ({entryid, props:{display_name:entryid, container_class:"IPF.Note"}}));
  item.unshift({entryid:"RSS", props:{display_name:"A RSS", container_class:"IPF.Note.OutlookHomepage"}});
  const expected = ["inbox","drafts","outbox","sent","_Intern","10","2","alpha","aLPha","Äpfel",
    "Archiv","Zebra","wastebasket","junk","RSS","syncissues"];
  const stores = ["zweites","erstes"].map(store_entryid => ({store_entryid, props, folders:{item}}));
  const rows = folders(stores);
  assert.deepEqual(rows.map(row => [row.storeId, row.id]),
    stores.flatMap(store => expected.map(id => [store.store_entryid,id])));
  assert.deepEqual(item.map(row => row.entryid), ["RSS", ...input]);
});

test("Sortieren auf jeder Ebene lässt den gesamten Unterbaum am Elternordner", () => {
  const folder = (entryid, parent_entryid) => ({entryid, parent_entryid, props:{display_name:entryid}});
  const item = [
    folder("Y", "B"), folder("D", "A"), folder("B"), folder("A"), folder("C", "A"),
    { ...folder("X", "B"), folders:{item:[folder("Z"),folder("E")] } }
  ];
  const rows = folders([{store_entryid:"s", folders:{item}}]);
  assert.deepEqual(rows.map(row => [row.id, row.depth]),
    [["A",0],["C",1],["D",1],["B",0],["X",1],["E",2],["Z",2],["Y",1]]);
});

test("Die Profilsprache bestimmt die Reihenfolge der Umlaute", () => {
  const {project} = require("../app/settings");
  const order = language => {
    const prefs = project({grommunio:{v1:{main:{language}}}});
    const item = ["Zebra","Äpfel"].map(entryid => ({entryid, props:{display_name:entryid}}));
    return folders([{store_entryid:"s", folders:{item}}], prefs.folderLanguage).map(row => row.id);
  };
  assert.deepEqual(order("sv_SE.UTF-8"), ["Zebra","Äpfel"]);
  assert.deepEqual(order("de_DE"), ["Äpfel","Zebra"]);
  assert.deepEqual(order("!"), ["Äpfel","Zebra"]);
});

test("Desktop-Favoriten auch in Freigaben eindeutig auflösen und Suchen nie als Ziel verwenden", () => {
  const {destinations} = require("../app/mail-model");
  const aliases = [{entryid:"03",store_entryid:"bb"},{entryid:"03",store_entryid:"bb"},
    {entryid:"04",store_entryid:"aa",props:{folder_type:2,display_name:"Ungelesen"}},
    {entryid:"05",store_entryid:"aa"}];
  const row = {entryid:"03",props:{display_name:"Projekt"}};
  const rows = folders([{store_entryid:"aa",props:{common_view_entryid:"09"},folders:{item:[row]},favorites:{item:aliases}},
    {store_entryid:"bb",props:{},folders:{item:[row]}}]);
  assert.equal(rows.length,3);
  assert.deepEqual(rows.filter(r => r.desktopFavorite).map(r=>[r.storeId,r.id]),[["aa","04"],["bb","03"]]);
  assert.equal(rows.find(r => r.storeId==="bb").favoritesRoot,"09");
  assert.deepEqual(destinations(rows,rows[0]),[]);
});

test("An, Cc und Bcc bleiben getrennt, doppelte und mehrdeutige Empfänger werden abgewiesen", () => {
  const {recipients} = require("../app/mail-model");
  const add = recipients("a@example.invalid; b@example.invalid, c@example.invalid","k@example.invalid","b+tag@example.invalid");
  assert.deepEqual(add.map(r => r.recipient_type),[1,1,1,2,3]);
  assert(add.every(r => r.email_address === r.smtp_address && r.address_type === "SMTP"));
  assert.deepEqual(recipients("","",""),[]);
  assert.throws(() => recipients("a@example.invalid","","A@EXAMPLE.INVALID"));
  for (const address of ["a","Anzeigename <a@example.invalid>","x\r\nBcc: q@example.invalid","user@-host.invalid","a..x@host.invalid"]) {
    assert.throws(() => recipients(address,"",""));
  }
});

test("Antworten verwenden Reply-To, keine doppelten, verborgenen oder unklaren Adressen", () => {
  const {replyList} = require("../app/mail-model");
  const data = {replyTo:["help@example.invalid"],to:["ME@example.invalid","help@example.invalid","team@example.invalid"],
    cc:["TEAM@example.invalid","invalid","bad@example.invalid,other@example.invalid"],bcc:["hidden@example.invalid"]};
  assert.deepEqual(replyList(data,"me@example.invalid"),{to:"help@example.invalid",cc:"team@example.invalid"});
});

test("Tablet-Auswahl berücksichtigt iPadOS und Android, keine Touch-PCs", () => {
  const hints = {width:1024,height:768,userAgent:"Mozilla/5.0 (iPad)",maxTouchPoints:5,coarse:true};
  assert(isTablet(hints));
  assert(isTablet({...hints,userAgent:"Mozilla/5.0 (Macintosh)",platform:"MacIntel"}));
  assert(isTablet({...hints,userAgent:"Android 14",width:800,height:1280}));
  for (const change of [{maxTouchPoints:0},{coarse:false},{width:375},{userAgent:"Windows NT"},
    {userAgent:"CrOS"},{userAgent:"Macintosh",platform:"MacIntel",maxTouchPoints:0},{userAgent:"Linux"}]) {
    assert(!isTablet({...hints,...change}));
  }
});
