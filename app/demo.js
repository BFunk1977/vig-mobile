"use strict";

// Fictional fixtures. All changes live only in this page's memory.
function demoMailbox(team = false) {
  const second = team ? null : demoMailbox(true);
  const storeId = team ? "team" : "demo";
  const address = team ? "team@example.invalid" : "alex@example.invalid";
  let serial = 0;
  function mail(name, subject, body, days, time, options = {}) {
    const date = new Date();
    date.setDate(date.getDate() - days);
    date.setHours(...time, 0, 0);
    const sender = name.toLowerCase().replace(/ /g, ".").replace(/ü/g, "ue");
    return {
      entryid: "demo-" + ++serial,
      props: {
        sender_name: name, sender_email_address: sender + "@example.invalid", display_to: address,
        subject, body, message_delivery_time: date.getTime(), message_flags: 1, ...options
      }
    };
  }
  const boxes = {
    inbox: ["Posteingang", [
      mail("Lea Hoffmann", "Freigabe für die neue Ausstellung",
        "Hallo Alex,\n\nanbei findest du den aktualisierten Stellplan für unsere Ausstellung. Den Eingang haben wir etwas breiter eingeplant. So bleibt auch bei geöffneten Türen genug Platz.\n\nKannst du mir bis Donnerstag kurz bestätigen, ob die Maße für euch passen? Dann gebe ich den Plan an das Montageteam weiter.\n\nVielen Dank und liebe Grüße\nLea",
        0, [10, 42], { message_flags: 0, hasattach: true, files: ["Stellplan.pdf · 842 KB"], display_cc: "team@example.invalid" }),
      mail("Jonas Richter", "Liefertermin am Donnerstag",
        "Die Spedition hat den Termin bestätigt. Wir können ab 8 Uhr mit der Anlieferung rechnen.\n\nViele Grüße\nJonas", 0, [9, 18], { message_flags: 0, flag_status: 2 }),
      mail("Team Planung", "Notizen aus der Morgenrunde",
        "Hier sind die wichtigsten Punkte von heute.\n\n1. Aufmaß bis Freitag abschließen\n2. Muster für den Showroom bestellen\n3. Termine für nächste Woche abstimmen", 0, [8, 35]),
      mail("Miriam Weber", "Rückfrage zum Angebot 2048",
        "Können wir die Oberfläche noch in Eiche natur ändern? Danke für deine Rückmeldung!\n\nMiriam", 0, [8, 4]),
      mail("Felix Berger", "Neue Fotos vom Showroom",
        "Die Bilder vom Aufbau sind fertig. Im Anhang findest du eine kleine Auswahl.\n\nViele Grüße\nFelix", 1, [16, 52],
        { hasattach: true, message_flags: 0, files: ["Eingang.jpg · 1,2 MB", "Showroom.jpg · 928 KB"] }),
      mail("Nora Peters", "AW: Materialmuster",
        "Danke dir, die Muster sind angekommen. Wir schauen sie morgen im Tageslicht an.", 1, [14, 21]),
      mail("Martin Keller", "Wochenplanung Montage",
        "Die Einteilung für die kommende Woche steht. Gebt mir kurz Bescheid, falls es Überschneidungen gibt.", 1, [12, 10], { flag_status: 2 }),
      mail("Anna Braun", "Besprechung im Büro",
        "Passt dir der Termin am Mittwoch gegen 14 Uhr?\n\nLiebe Grüße\nAnna", 2, [11, 0])
    ]],
    drafts: ["Entwürfe", []],
    sent: ["Gesendet", [mail("Alex", "Termin zur Abnahme", "Hallo Lea,\n\nMittwoch passt mir gut. Bis dann!\nAlex", 1, [10, 20], { display_to: "Lea Hoffmann" })]],
    archive: ["Archiv", [mail("Team Planung", "Projekt abgeschlossen", "Danke an alle für die gute Zusammenarbeit.", 8, [16, 20])]],
    wastebasket: ["Gelöschte Elemente", []],
    project: ["Projekte", []],
    design: ["Ausstellung", [mail("Lea Hoffmann", "Stellplan", "Der erste Entwurf liegt zur Ansicht bereit.", 4, [12, 30])]]
  };
  if (team) {
    boxes.inbox[1] = [mail("Team Vertrieb", "Neue Anfragen", "Die aktuellen Anfragen findet ihr im Teamordner.", 0, [11,30], {message_flags: 0})];
    delete boxes.archive;
    boxes.project[0] = "Angebote";
    boxes.design[0] = "Januar";
  }
  function dispatchMove({itemmodule}) {
    const {parent_entryid, entryid, message_action: action} = itemmodule.move.save;
    const from = boxes[parent_entryid][1];
    const dest = boxes[action.destination_parent_entryid][1];
    const index = from.findIndex(item => item.entryid === entryid);
    if (index < 0) return null;
    const [item] = from.splice(index, 1);
    item.entryid = "demo-" + ++serial;
    dest.push(item);
    dest.sort((a,b) => b.props.message_delivery_time - a.props.message_delivery_time);
    const undo = {new_entryids: {[entryid]: item.entryid}, destination_store_entryid: storeId,
      destination_parent_entryid: action.destination_parent_entryid};
    return {itemmodule: {move: {success: {undo}}}};
  }
  const events = [];
  const books = new Map();
  let signatures = {all:{},new_message:0,replyforward_message:0};
  let absence = {set:0}, rules = [{props:{rule_name:"Projekt-Updates",field:"subject",term:"Wochenplanung",rule_state:1,rule_actions:[{action:11}]}}];
  const ruleView = () => ({revision:"demo",items:rules.map((r,index) => ({...r,index,editable:true}))});
  function sample(subject, location, days, hour, duration, alldayevent = false) {
    const start = new Date();
    start.setDate(start.getDate() + days);
    start.setHours(hour, 0, 0, 0);
    events.push({ entryid: "event-" + ++serial, props: { subject, location, alldayevent,
      startdate: +start / 1000, duedate: +start / 1000 + duration * 60 } });
  }
  sample("Wochenplanung", "Besprechungsraum 1", 0, 9, 45);
  sample("Abnahme der Ausstellung", "Showroom", 0, 13, 90);
  events[0].props.categories = "Team; Planung; ";
  events[1].props.categories = "Kundentermin; ";
  sample("Materialmuster prüfen", "Werkstatt", 1, 10, 30);
  sample("Teamtag", "Büro", 3, 0, 1440, true);
  sample("Lieferung", "Halle 2", -2, 8, 120);
  sample("Projektbesprechung", "Online", 7, 11, 45);
  return {
    account: address,
    senders:[{address},{address:"team@example.invalid"}],
    async getSignatures() { return structuredClone(signatures); },
    async saveSignatures(previous,next) { signatures = structuredClone(next); return this.getSignatures(); },
    signature(reply) { return VigContent.signature(signatures,reply,{address,name:"Alex Sommer"}); },
    async absence() { return {...absence}; },
    async saveAbsence(before,next) { absence = {...next}; },
    async rules() { return ruleView(); },
    async saveRule(revision,change) {
      const {mode,index = rules.length,name,field,term,action,target} = change;
      if (mode === "remove") rules.splice(index,1);
      else if (mode === "toggle") rules[index].props.rule_state ^= 1;
      else rules[index] = {props:{rule_name:name,field,term,target,rule_actions:[{action}],rule_state:rules[index]?.props.rule_state ?? 1}};
      return ruleView();
    },
    async search(row,query,start,limit) {
      if (second && row.storeId === "team") return second.search(row,query,start,limit);
      const all = boxes[row.id][1].filter(item => VigQuery.matches(query,VigMail.message(item,row)));
      return {items:all.slice(start,start+limit),total:all.length};
    },
    async contacts(book, start, limit) {
      const people = book.storeId === "team" ? [
        ["Service Nord", "Kundendienst", "nord"], ["Vertrieb Süd", "Verkauf", "sued"]
      ] : [
        ["Anna Braun", "Einkauf", "anna.braun"], ["Felix Berger", "Fotografie", "felix.berger"],
        ["Jonas Richter", "Logistik", "jonas.richter"], ["Lea Hoffmann", "Ausstellungsplanung", "lea.hoffmann"],
        ["Martin Keller", "Montage", "martin.keller"], ["Miriam Weber", "Vertrieb", "miriam.weber"],
        ["Nora Peters", "Material und Muster", "nora.peters"], ["Team Planung", "Projektbüro", "planung"]
      ];
      const items = books.get(book.storeId) || people.map(([display_name, company_name, email], index) => ({
        entryid:"person-" + index, props:{display_name, company_name,
          email_address_1:email + "@example.invalid",
          email_address_2:email === "lea.hoffmann" ? "ausstellung@example.invalid" : "",
          business_telephone_number:"+49 30 23125 00" + index}
      }));
      books.set(book.storeId,items);
      return {items:items.slice(start,start+limit), total:items.length};
    },
    async contact(book,id) {
      const row = books.get(book.storeId).find(c => c.entryid === id);
      return {id,props:row.props};
    },
    async saveContact(book,item,values) {
      const rows = books.get(book.storeId);
      const index = rows.findIndex(c => c.entryid === item?.id);
      if (index >= 0) rows.splice(index,1);
      if (values) rows.push({entryid:item?.id || "new-"+ ++serial,props:values});
    },
    async appointments() { return events; },
    async categories() {
      return [{name:"Team",color:"#168262"}, {name:"Planung",color:"#8357CE"}, {name:"Kundentermin",color:"#E38A25"}];
    },
    saveEvent(id, props) {
      const index = events.findIndex(e => e.entryid === id);
      if (index >= 0 && props) props = {...events[index].props,...props};
      if (index >= 0) events.splice(index, 1);
      if (props) events.push({entryid: id || "event-" + ++serial, props});
    },
    change(row, message, action, target) {
      if (second && row.storeId === "team") return second.change(row, message, action, target);
      const folder = row.id, id = message.id;
      if (action === "move") action = target.id;
      const from = boxes[folder][1];
      const index = from.findIndex(item => item.entryid === id);
      if (index < 0) return;
      const item = from[index];
      const original = {...item.props};
      if (action === "read") item.props.message_flags ^= 1;
      else if (action === "flag") item.props.flag_status = item.props.flag_status === 2 ? 0 : 2;
      else if (boxes[action] && action !== folder) return moveMail(dispatchMove, storeId, folder, action, id);
      else return;
      return () => { item.props = original; };
    },
    async folders() {
      const props = team ? { display_name: "Team Vertrieb" } : { display_name: "Alex Sommer", default_folder_calendar: "calendar" };
      props.default_folder_contact = "contacts";
      if (!team) props.mdb_provider = "5494a1c0297f101ba58708002b2a2517";
      const item = Object.entries(boxes).map(([id, [name, mails]]) => {
        props["default_folder_" + id] = id;
        return { entryid: id, parent_entryid: id === "design" ? "project" : null,
          props: { display_name: name, content_unread: mails.filter(m => !m.props.message_flags).length } };
      });
      return [{ store_entryid: storeId, props, folders: { item } }, ...(second ? await second.folders() : [])];
    },
    async messages(store, folder, start, limit) {
      if (second && store === "team") return second.messages(store, folder, start, limit);
      return boxes[folder][1].slice(start, start + limit);
    },
    save({ id, to, cc, bcc, subject, body, store, localFiles = [] }) {
      if (second && store === "team") return second.save({ id, to, cc, bcc, subject, body, localFiles });
      const drafts = boxes.drafts[1];
      const index = drafts.findIndex(item => item.entryid === id);
      if (index >= 0) drafts.splice(index, 1);
      const now = new Date();
      drafts.unshift(mail("Alex Sommer", subject, body, 0, [now.getHours(), now.getMinutes()],
        { display_to: to, display_cc: cc, display_bcc:bcc, sender_email_address: address,
          hasattach:localFiles.length > 0, files:localFiles.map(file => file.name), localFiles }));
      return drafts[0].entryid;
    }
  };
}
