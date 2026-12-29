"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright-core");

const plain = "Content-Type: text/plain; charset=utf-8\r\n\r\nVersand als Text";
const html = markup => "Content-Type: text/html; charset=utf-8\r\n\r\n" + markup;
const newsletter = '<!doctype html><html><head><style>.preheader {display:none} .title { color:#ffffff; font-size:22px }' +
  ' .cta {display:inline-block; padding:12px 20px; border-radius:20px; background:#ffd660; color:#192333}' +
  ' .cta:hover, :host { position:fixed; background:url(https://image.invalid/tracker) }' +
  ' @media only screen and (max-width: 600px) { .title {font-size:20px} }</style></head>' +
  '<body><div class="preheader">Verborgener Vorschautext</div><center><table width="640" cellpadding="0" cellspacing="0">' +
  '<tr><td class="title" bgcolor="#173653" align="center" style="padding:18px">Dein Paket ist unterwegs</td></tr>' +
  '<tr><td style="padding:18px; border:1px solid #d6e0e9"><font color="#166755" size="4"><b>Lieferung morgen</b></font>' +
  '<p>Das Paket hat unser Lager verlassen.</p><a class="cta" href="https://shop.invalid/weg">Sendung verfolgen</a>' +
  '<p><img width="80" alt="Paket" src="https://image.invalid/parcel" onerror="alert(1)"></p>' +
  '<a href="javascript:alert(1)">Hilfe</a><script>alert(1)</script></td></tr></table></center></body></html>';
const alternative = markup => ["Content-Type: multipart/alternative; boundary=alt","","--alt",plain,"--alt",
  "Content-Type: text/html; charset=utf-8","Content-Transfer-Encoding: quoted-printable","",
  markup.match(/.{1,35}/g).map(part=>part.replaceAll("=","=3D")).join("=\r\n"),"--alt--",""].join("\r\n");
const nesting = "<table><tr><td>".repeat(17) + "<b>In der Tabelle</b>" + "</td></tr></table>".repeat(17);

async function test(browser) {
  const page = await browser.newPage({viewport:{width:375,height:750},hasTouch:true,isMobile:true,locale:"de-DE"});
  page.setDefaultTimeout(4500);
  const errors = [], external = [], opens = [];
  let body, original, useHTML = true, exports = 0, sessions = 0, calendars = 0;
  page.on("pageerror",err => errors.push(err.message));
  page.on("console",msg => { if (msg.type() === "error") errors.push(msg.text()); });
  const store = {store_entryid:"aa00",props:{default_folder_inbox:"aa01",display_name:"Test",
    mdb_provider:"5494a1c0297f101ba58708002b2a2517"},folders:{item:[{entryid:"aa01",props:{display_name:"Posteingang"}}]}};
  const item = {entryid:"dd00",parent_entryid:"aa01",props:{message_class:"IPM.Note",sender_name:"Beispielversand",
    sender_email_address:"shop@example.invalid",display_to:"Testteam",display_cc:"Einkauf",message_delivery_time:1704880800,
    subject:"Versandbestätigung",message_flags:0,html_body:"<b>Gekürzte Liste</b>"}};
  await page.route("**/*",async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.protocol === "blob:") return route.continue();
    if (url.origin !== "https://test.invalid") {
      external.push([url.href,req.headers().referer]);
      return route.fulfill({contentType:"image/png",body:Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64")});
    }
    const filename = url.pathname.split("/").pop();
    if (["index.html","styles.css","icon-192.png","mail.js","eml-worker.js"].includes(filename)) {
      return route.fulfill({path:"preview/rendered/web/" + filename});
    }
    if (filename === "index.php" && url.searchParams.get("load") === "download_message") {
      exports++;
      assert.equal(url.searchParams.get("entryid"),item.entryid);
      return route.fulfill({body,contentType:"message/rfc822"});
    }
    if (filename !== "grommunio.php") { errors.push(filename); return route.abort(); }
    if (url.search === "?service=authenticated") {
      sessions++;
      return route.fulfill({json:{authenticated:true,username:"test@example.invalid"}});
    }
    const data = req.postDataJSON().grommunio;
    const mod = Object.keys(data)[0], id = Object.keys(data[mod])[0];
    const action = data[mod][id];
    const respond = result => route.fulfill({json:{grommunio:{[mod]:{[id]:result}}}});
    if (mod === "settingsmodule" && action.retrieveAll) {
      return respond({retrieveAll:{grommunio:{v1:{contexts:{mail:{use_html_email_preview:useHTML}}}}}});
    }
    if (mod === "hierarchymodule" && action.list) {
      const shared = {store_entryid:"bb00",props:{default_folder_calendar:"bb01",display_name:"Team",
        mdb_provider:"9eb4770074e411ce8c5e00aa004254e2"}};
      return respond({list:{item:[store,shared]}});
    }
    if (mod === "categorylistmodule") {
      assert.deepEqual(action,{list:{store_entryid:"bb00"}});
      return respond({list:{store_entryid:"cc00",exists:true,categories:[{name:"Team",color:"#287654"}]}});
    }
    if (mod === "appointmentlistmodule") {
      calendars++;
      const start = new Date();
      start.setHours(8,0,0,0);
      assert.equal(action.list.entryid,"bb01");
      const limits = action.list.restriction;
      assert.equal(limits.startdate,+new Date(start.getFullYear(),start.getMonth(),1)/1000);
      assert.equal(limits.duedate,+new Date(start.getFullYear(),start.getMonth()+1,1)/1000);
      return respond({list:{item:[{props:{startdate:+start/1000,duedate:+start/1000+3600,categories:"Team",subject:"Termin 1"}}]}});
    }
    if (mod === "maillistmodule" && action.list) return respond({list:{item:[item]}});
    if (mod === "createmailitemmodule") {
      assert.deepEqual(action,{open:{store_entryid:"aa00",parent_entryid:"aa01",entryid:"dd00"}});
      opens.push(action);
      return respond({item:{item:await original()}});
    }
    errors.push(mod);
    return route.abort();
  });
  const read = async (eml, fallback) => {
    if (await page.isVisible("#back-button")) await page.tap("#back-button");
    body = eml;
    original = fallback;
    await page.tap(".row");
    await page.waitForSelector("#partial",{state:"hidden"});
  };
  const display = page.locator("#mail-display"), reader = page.locator("#html-mail");
  const button = name => display.getByRole("button",{name,exact:true});
  const printed = async () => {
    const pdf = await page.pdf({format:"A4"});
    const text = execFileSync("pdftotext",["-layout","-","-"],{
      input:pdf,encoding:"utf8",env:{PATH:process.env.PATH,LANG:"C.UTF-8"}
    });
    for (const part of ["Versandbestätigung","Beispielversand","shop@example.invalid","An: Testteam","Cc: Einkauf","2024"]) {
      assert(text.includes(part), "Druck enthält " + part);
    }
    assert.doesNotMatch(text,/Posteingang|Antworten|Weiterleiten|Herunterladen|HTML anzeigen|Nur Text|Externe Bilder laden|Details|Gekürzte Liste/);
    return text;
  };
  await page.goto("https://test.invalid/web/vig-mobile/index.html");
  await read(alternative(nesting));
  assert.equal(await reader.isVisible(),true,"Nested tables should keep their HTML view");
  assert.equal(await reader.locator("b").innerText(),"In der Tabelle");
  await read(alternative('<form action="https://shop.invalid"><b>Versand</b><input value="Test"><button>Submit</button></form>'));
  assert.equal(await reader.locator("b").innerText(),"Versand");
  assert.equal(await reader.locator("form,input,button").count(),0);
  await read(alternative(newsletter));
  await button("Nur Text").waitFor();
  assert(!await page.isVisible("#delete-mail"),"No trash in this mailbox");
  assert(!await page.isVisible("#print-meta"));
  await page.evaluate(() => { window.print = () => { window.printCalls = (window.printCalls || 0) + 1; }; });
  await page.getByRole("button",{name:"E-Mail drucken"}).tap();
  assert.equal(await page.evaluate(()=>window.printCalls),1);
  const formatted = await printed();
  assert.match(formatted,/Lieferung morgen/);
  assert.doesNotMatch(formatted,/Versand als Text|Verborgener Vorschautext/);
  assert.equal(await reader.locator("script,img,iframe,[onerror]").count(),0);
  assert.equal(await reader.locator("a[href]").count(),1);
  assert.equal(await reader.locator("a[href]").getAttribute("rel"),"noopener noreferrer");
  const computed = (selector,key) => reader.locator(selector).first().evaluate((el,key)=>getComputedStyle(el)[key],key);
  assert.equal(await computed("td","backgroundColor"),"rgb(23, 54, 83)");
  assert.equal(await computed("td","textAlign"),"center");
  assert.equal(await computed("tr:nth-child(2) td","borderLeftWidth"),"1px");
  assert.equal(await computed("td","color"),"rgb(255, 255, 255)");
  assert.equal(await computed("td","fontSize"),"20px");
  assert.equal(await computed("b","color"),"rgb(22, 103, 85)");
  assert.equal(await computed("a","paddingLeft"),"20px");
  assert.equal(await computed("a","backgroundColor"),"rgb(255, 214, 96)");
  assert.equal(await computed("a","backgroundImage"),"none");
  assert(!await reader.getByText("Verborgener Vorschautext").isVisible());
  for (const width of [320,375,820,1180]) {
    await page.setViewportSize({width,height:width > 800 ? 920 : 750});
    await page.waitForTimeout(100);
    assert(await reader.evaluate(el => el.scrollWidth <= el.clientWidth+1), "Reader overflow " + width);
    if (width === 375 || width === 820) await page.screenshot({path:"preview/Versand-" + width + ".png"});
  }
  assert.equal(opens.length,0);
  assert.deepEqual(external,[]);
  await button("Nur Text").tap();
  assert.equal(await page.innerText("#body"),"Versand als Text");
  const text = await printed();
  assert.match(text,/Versand als Text/);
  assert.doesNotMatch(text,/Lieferung morgen/);
  await button("HTML anzeigen").tap();
  page.once("dialog", dialog => dialog.dismiss());
  await button("Externe Bilder laden").tap();
  assert.deepEqual(external,[]);
  page.once("dialog", dialog => dialog.accept());
  await button("Externe Bilder laden").tap();
  await reader.locator("img").waitFor({state:"attached"});
  await page.waitForFunction(()=>document.querySelector("#html-mail>div").shadowRoot.querySelector("img").complete);
  assert.deepEqual(external,[["https://image.invalid/parcel",undefined]]);
  const normal = markup => ({...item,props:{message_class:"IPM.Note",isHTML:true,html_body:markup}});
  const attached = ["Content-Type: multipart/mixed; boundary=mx","","--mx",plain,"--mx",
    "Content-Type: text/html","Content-Disposition: attachment; filename=Plan.html","","<b>Anlage</b>","--mx--"].join("\r\n");
  await read(attached,()=>normal(newsletter));
  await reader.locator("td").first().waitFor();
  assert.equal(await reader.locator("b").innerText(),"Lieferung morgen");
  assert.match(await page.innerText("#attachments"),/Plan.html/);
  assert.doesNotMatch(await printed(),/Plan\.html|Anlage/);
  assert.equal(opens.length,1);
  assert.equal(external.length,1);
  await read(alternative("<div hidden>Versteckt</div><script>alert(1)</script>"),()=>normal("<p>Formatiert</p>"));
  assert.equal(await reader.locator("p").innerText(),"Formatiert");
  await read(plain,()=>({...normal("<b>Falsche Mail</b>"),entryid:"dd01"}));
  assert(!await reader.isVisible());
  assert.equal(await page.innerText("#body"),"Versand als Text");
  await read(plain,()=>({...item,props:{message_class:"IPM.Note",isHTML:false}}));
  assert.match(await display.innerText(),/Nur Text/);
  assert(!await reader.isVisible());
  await read(alternative("<span>".repeat(30001) + "Grenze"),()=>normal(""));
  assert.match(await display.innerText(),/komplex/);
  assert.equal(await page.innerText("#body"),"Versand als Text");
  const before = opens.length;
  useHTML = false;
  await page.reload();
  await read(html("<h3>HTML auf Wunsch</h3>"));
  assert(!await reader.isVisible());
  await button("HTML anzeigen").tap();
  await reader.locator("h3").waitFor();
  await read(plain);
  await read(plain + "\r\n" + "Langer Absatz\r\n".repeat(150) + "Letzte Zeile");
  await page.locator("#reader article").evaluate(el => { el.scrollTop = el.scrollHeight; });
  const pages = (await printed()).trim().split("\f");
  assert(pages.length >= 3);
  assert.match(pages[0],/Versand als Text/);
  assert.match(pages.at(-1),/Letzte Zeile/);
  assert.equal(pages.join("").match(/Langer Absatz/g).length,150);
  assert.equal(opens.length,before);
  assert.equal(external.length,1);
  useHTML = true;
  item.props.message_delivery_time = Math.floor(Date.now()/1000)-30;
  await page.reload();
  await read(plain,()=>normal(newsletter));
  await reader.locator("td").first().waitFor();
  const after = {sessions,exports,reads:opens.length};
  await read(plain);
  await reader.locator("td").first().waitFor();
  assert.equal(exports,after.exports);
  assert.equal(opens.length,after.reads);
  assert(sessions > after.sessions);
  assert.equal(external.length,1);
  await page.tap("#back-button");
  await page.tap("#refresh-button");
  await page.getByText("Postfach aktualisiert").waitFor();
  await read(html("<h3>Aktualisiert</h3>"));
  await reader.locator("h3").waitFor();
  assert.equal(exports,after.exports+1);
  await page.tap("#back-button");
  for (const selector of ["#tab-calendar","#tab-calendar","#reload-dates"]) {
    if (selector === "#tab-calendar" && await page.isVisible("#calendar")) await page.tap("#tab-mail");
    await page.tap(selector);
    await page.locator("#agenda .appointment").waitFor();
    assert.equal(await page.locator(".appointment .category i").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(40, 118, 84)");
  }
  assert.equal(calendars,2);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/Versand als Text|Lieferung morgen|Termin 1/);
  assert.deepEqual(errors,[]);
  console.log("OK · Versandmail, Tabellen, Formulare, HTML-Ersatz, Bildfreigabe, Kontoeinstellung, Kalenderfarben und Cache");
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try { await test(browser); }
  finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
