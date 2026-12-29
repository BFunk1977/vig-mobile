"use strict";

// Translate the mail subset of the desktop KQL grammar into the JSON
// restrictions understood by Conversion::json2restriction. Only field names
// from this table can reach MAPI. A word without a field spans all text fields.
const VigQuery = (() => {
  const aliases = new Map(Object.entries({
    subject:"subject",betreff:"subject",body:"body",text:"body",inhalt:"body",nachrichtentext:"body",
    from:"from",sender:"from",von:"from",absender:"from",to:"to",an:"to",cc:"cc",bcc:"bcc",
    attachment:"attachment",attachmentnames:"attachment",anlage:"attachment",anhang:"attachment",
    category:"category",kategorie:"category"
  }));
  function parse(input) {
    if (input.length > 500) throw Error("Bitte die Suchanfrage kürzen.");
    const tokens = input.match(/"[^"]*"|[()]|[^\s()"]+/gu) || [];
    const broken = () => { throw Error("Bitte Klammern und Suchbegriffe prüfen."); };
    if ((input.match(/"/g) || []).length % 2) throw Error("Bitte das zweite Anführungszeichen ergänzen.");
    if (!tokens.length) return null;
    if (tokens.length > 96) throw Error("Bitte weniger Suchbegriffe verwenden.");
    let pos = 0, terms = 0;
    function group(depth) {
      if (depth > 8) broken();
      const alternatives = [];
      let and = [];
      const finish = () => {
        if (!and.length) broken();
        alternatives.push(and.length === 1 ? and[0] : {op:"and",children:and});
        and = [];
      };
      while (pos < tokens.length && tokens[pos] !== ")") {
        let word = tokens[pos++];
        if (/^(OR|ODER)$/i.test(word)) { finish(); continue; }
        if (/^(AND|UND|\+)$/.test(word) && and.length) {
          if (!tokens[pos] || tokens[pos] === ")") broken();
          continue;
        }
        let negative = /^(NOT|NICHT|-)$/i.test(word);
        if (negative) word = tokens[pos++];
        if (!word || word === ")") broken();
        if (word.startsWith("-") && word.length > 1) { negative = !negative; word = word.slice(1); }
        let child;
        if (word === "(") {
          child = group(depth+1);
          if (tokens[pos++] !== ")") broken();
        } else {
          const prefix = word.match(/^([a-z]+)(:|=|<>)(.*)$/i);
          const field = prefix && aliases.get(prefix[1].toLowerCase());
          if (field) {
            if (prefix[2] === "<>") negative = !negative;
            word = prefix[3] || tokens[pos++];
            if (!word || word === "(" || word === ")") broken();
          }
          if (word.startsWith('"')) word = word.slice(1,-1);
          if (!word.trim()) broken();
          if (++terms > 32) throw Error("Bitte weniger Suchbegriffe verwenden.");
          child = {op:"term",field:field || "any",value:word};
        }
        and.push(negative ? {op:"not",child} : child);
      }
      finish();
      return alternatives.length === 1 ? alternatives[0] : {op:"or",children:alternatives};
    }
    const result = group(0);
    if (pos !== tokens.length) broken();
    return result;
  }

  const AND = 0, OR = 1, NOT = 2, CONTENT = 3, PROPERTY = 4, EXIST = 8, SUB = 9;
  const text = (name,value,flags = 0x30001) => [CONTENT,{0:{[name]:value},2:flags,6:name}];
  const prop = (name,op,value) => [PROPERTY,{0:{[name]:value},1:op,6:name}];
  const sub = (name,condition) => [SUB,{6:name,10:condition}];
  const sender = ["sender_name","sender_email_address","sent_representing_name","sent_representing_email_address"];
  const recipients = {to:1,cc:2,bcc:3};
  function term(field,value) {
    if (field === "any") return [OR,["subject","body","from","to","cc"].map(f => term(f,value))];
    if (field === "from") return [OR,sender.map(key => text(key,value))];
    if (recipients[field]) return sub("PR_MESSAGE_RECIPIENTS",[AND,[
      prop("PR_RECIPIENT_TYPE",4,recipients[field]),
      [OR,["PR_DISPLAY_NAME","PR_EMAIL_ADDRESS","PR_SMTP_ADDRESS"].map(key => text(key,value))]
    ]]);
    if (field === "attachment") return sub("PR_MESSAGE_ATTACHMENTS",text("PR_ATTACH_LONG_FILENAME",value));
    return text(field === "category" ? "categories" : field,value);
  }
  function compile(tree) {
    if (tree.op === "not") return [NOT,compile(tree.child)];
    if (tree.op === "term") return term(tree.field,tree.value);
    return [tree.op === "or" ? OR : AND,tree.children.map(compile)];
  }
  function midnight(value, next = false) {
    if (!value) return null;
    const date = new Date(value + "T00:00:00");
    if (!Number.isFinite(+date)) throw Error("Datum prüfen.");
    if (next) date.setDate(date.getDate()+1);
    return +date/1000;
  }
  function create(input,options = {}) {
    const tree = parse(input.trim());
    const from = midnight(options.from), until = midnight(options.until,true);
    if (!tree && from == null && until == null) throw Error("Suchbegriff oder Zeitraum eingeben.");
    if (from != null && until != null && until <= from) throw Error("Das Enddatum liegt vor dem Startdatum.");
    const conditions = [];
    if (tree) conditions.push(compile(tree));
    if (from != null || until != null) {
      const exists = [EXIST,{6:"PR_MESSAGE_DELIVERY_TIME"}];
      conditions.push([OR,["message_delivery_time","last_modification_time"].map((key,i) => {
        const parts = [i ? [NOT,exists] : exists];
        if (from != null) parts.push(prop(key,3,from));
        if (until != null) parts.push(prop(key,0,until));
        return [AND,parts];
      })]);
    }
    // A recursive subtree also contains contacts, appointments and tasks.
    const mail = [OR,["IPM.Note","IPM.Schedule.Meeting","IPM.Post","REPORT.IPM.Note"].map(name => text("message_class",name,0x10002))];
    return {tree,from,until,sort:[{field:"message_delivery_time",direction:options.oldest ? "ASC" : "DESC"}],
      restriction:[AND,[...conditions,mail]]};
  }

  // Local demo only. Real hits are accepted from the dispatcher, even when
  // their matching body text is outside the preview.
  function matches(query,mail) {
    const stamp = +mail.date/1000;
    if ((query.from != null && stamp < query.from) || (query.until != null && stamp >= query.until)) return false;
    const fold = value => String(value || "").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
    const fields = {subject:mail.subject,from:[mail.sender,mail.addr],body:mail.body,to:mail.to,cc:mail.cc,attachment:mail.files};
    function check(tree) {
      if (tree.op === "not") return !check(tree.child);
      if (tree.op === "and") return tree.children.every(check);
      if (tree.op === "or") return tree.children.some(check);
      const values = tree.field === "any" ? ["subject","body","from","to","cc"] : [tree.field];
      return values.some(k => fold(fields[k]).includes(fold(tree.value)));
    }
    return !query.tree || check(query.tree);
  }
  return {create,matches};
})();
if (typeof module !== "undefined") module.exports = VigQuery;
