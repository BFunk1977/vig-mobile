"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

// Every request, including every simulated write, is intercepted in a fresh profile.
async function test(browser) {
  const page = await browser.newPage({viewport:{width:360,height:780},hasTouch:true,isMobile:true,
    locale:"de-DE",serviceWorkers:"block"});
  page.setDefaultTimeout(4500);
  const errors = [], writes = [];
  let user = "test@example.invalid", access = 3, rights = 35, omitAccess = false, noPalette = false;
  let signedIn = true, salesStore = "cc00", salesFolder = "cc01";
  const host = "https://test.invalid", path = "/web/vig-mobile/";
  // Avoid injecting a clock script into the sandboxed login response frame.
  const stamp = new Date().setHours(9,0,0,0)/1000;
  page.on("pageerror",error=>errors.push(error.message));
  page.on("console",msg=>{ if (msg.type()==="error") errors.push(msg.text()); });
  const calendar = (store,canonical,label,folderRights) => ({
    store_entryid:store,props:{display_name:label,default_folder_calendar:"cc01",default_folder_wastebasket:store+"ff",
      mdb_provider:store==="aa00" ? "5494a1c0297f101ba58708002b2a2517" : "9eb4770074e411ce8c5e00aa004254e2"},
    folders:{item:[{entryid:"cc01",store_entryid:canonical,
      props:{container_class:"IPF.Appointment",display_name:"Kalender",access:folderRights & 2 ? 18 : 2,rights:folderRights}}]}
  });
  const event = {entryid:"dd01",parent_entryid:"cc01",store_entryid:"bb22",props:{subject:"Montage",
    message_class:"IPM.Appointment",last_modification_time:42,location:"Halle 2",categories:"Montage; Planung; ",
    startdate:stamp,duedate:stamp+3600}};
  await page.context().route("**/*",async route=>{
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== host) { errors.push("external"); return route.abort(); }
    const file = url.pathname.slice(path.length);
    if (url.pathname.startsWith(path) && ["","styles.css","icon-192.png","mail.js"].includes(file)) {
      return route.fulfill({path:"preview/rendered/web/"+(file || "index.html")});
    }
    if (url.pathname !== "/web/grommunio.php") { errors.push(url.pathname); return route.abort(); }
    if (url.search === "?service=authenticated") return route.fulfill({json:{authenticated:signedIn,username:signedIn ? user : ""}});
    if (url.search === "?service=authenticate") {
      signedIn = true;
      return route.fulfill({contentType:"text/html",body:"ok"});
    }
    const modules = req.postDataJSON().grommunio;
    const mod = Object.keys(modules)[0], id = Object.keys(modules[mod])[0], action = modules[mod][id];
    const respond = payload => route.fulfill({json:{grommunio:{[mod]:{[id]:payload}}}});
    const list = item => respond({list:{item}});
    if (mod === "settingsmodule" && action.retrieveAll) return respond({retrieveAll:{grommunio:{v1:{main:{}}}}});
    if (mod === "hierarchymodule" && action.list) {
      const own = calendar("aa00","aa00","Mein Postfach",127);
      own.props.mailbox_owner_entryid = {"test@example.invalid":"dd01","second@example.invalid":"dd02",
        "upgrade@example.invalid":"dd03"}[user.toLowerCase()];
      own.props.default_folder_inbox = "aa01";
      own.folders.item.push({entryid:"aa01",props:{display_name:"Posteingang"}});
      const sales = calendar(salesStore,"cc00","Vertrieb",1);
      sales.props.user_name = "sales@example.invalid";
      sales.props.default_folder_calendar = sales.folders.item[0].entryid = salesFolder;
      return list([own,calendar("bb00","bb22","Fertigung",rights),sales]);
    }
    if (mod === "maillistmodule") return list([]);
    if (mod === "categorylistmodule") {
      const shared = action.list.store_entryid === "bb00";
      return respond({list:{store_entryid:shared ? "bb22" : action.list.store_entryid,exists:!(shared && noPalette),
        categories:shared && noPalette ? [] : [{name:"Montage",color:"#ffca4c"},{name:"Planung",color:shared ? "#50328f" : "#35792b"}]}});
    }
    const row = value => ({...event,props:{...event.props,access:value}});
    if (mod === "appointmentlistmodule") {
      const store = action.list.store_entryid;
      if (store === "aa00") return list([]);
      if (store === "cc00") return list([{entryid:"ee00",props:{...event.props,subject:"Nur lesen",access:2}}]);
      assert.equal(store,"bb00");
      return list([row(omitAccess ? undefined : access)]);
    }
    if (mod === "appointmentitemmodule") {
      const request = action.open || action.save;
      assert.equal(request.store_entryid,"bb00");
      assert.equal(request.parent_entryid,"cc01");
      if (action.open) return respond({item:{item:row(access)}});
      assert.equal(request.message_action.send,false);
      writes.push(request);
      return respond({update:{item:{entryid:"dd01"}}});
    }
    errors.push(mod);
    return route.abort();
  });
  const tap = selector=>page.tap(selector);
  const open = async()=>{await tap("#calendar-menu");await page.waitForSelector("#calendars .calendar-line");};
  const drawer = () => page.locator("#calendars > .calendar-line small").allTextContents();
  const select = name => page.locator(".calendar-open").filter({hasText:name}).tap();
  const close = () => tap("#event-dialog header button");
  const color = selector => page.locator(selector).first().evaluate(el=>getComputedStyle(el).backgroundColor);
  const refresh = async()=>{ await tap("#reload-dates"); await page.waitForSelector(".appointment"); };
  const enter = async()=>{
    await page.goto(host+path);
    await tap("#tab-calendar");
    await open();
  };
  async function relogin() {
    signedIn = false;
    await page.goto(host+path);
    // Empty native form sent to the intercepted test endpoint only.
    await page.locator("#login").evaluate(form=>{form.noValidate=true;});
    await tap("#login button");
    await tap("#tab-calendar");
    await open();
  }
  await enter();
  assert.deepEqual(await drawer(),["Mein Postfach","Fertigung","Vertrieb"]);
  await tap(".calendar-sort");
  await tap('[aria-label="Kalender · Fertigung nach oben"]');
  await tap(".calendar-sort");
  await tap('[aria-label="Kalender · Vertrieb ausblenden"]');
  assert.deepEqual(await drawer(),["Fertigung","Mein Postfach"]);
  assert(!await page.locator(".hidden-calendars .calendar-open").isVisible());
  await tap(".hidden-calendars summary");
  await page.waitForSelector(".hidden-calendars .calendar-eye");
  await page.screenshot({path:"preview/Kalender-Auswahl.png"});
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/Fertigung|Vertrieb|example.invalid|Montage/);
  await enter();
  assert.deepEqual(await drawer(),["Fertigung","Mein Postfach"]);
  salesStore = "cc44";
  salesFolder = "cc02";
  await relogin();
  assert.deepEqual(await drawer(),["Fertigung","Mein Postfach"],"Shared default calendar after new session IDs");
  user = "Test@example.invalid";
  await relogin();
  assert.deepEqual(await drawer(),["Fertigung","Mein Postfach"],"Owner unchanged despite login spelling");
  salesStore = "cc00";
  salesFolder = "cc01";
  user = "test@example.invalid";
  await relogin();
  await tap(".hidden-calendars summary");
  await tap('[aria-label="Kalender · Vertrieb einblenden"]');
  await select("Vertrieb");
  await page.waitForSelector(".appointment");
  assert(!await page.isVisible("#new-event"));
  await tap(".appointment");
  assert.equal(await page.locator("#event-body button").count(),0);
  await close();
  await open();
  await select("Fertigung");
  await page.waitForSelector(".appointment");
  assert(await page.isVisible("#new-event"));
  for (const view of ["month","week","agenda"]) {
    await page.selectOption("#calendar-view",view);
    const target = view === "week" ? ".week-entry" : ".appointment > span";
    assert.equal(await color(target),"rgb(80, 50, 143)");
    if (view === "agenda") await page.screenshot({path:"preview/Kalender-Farben.png"});
  }
  await tap(".appointment");
  assert.equal(await color(".event-heading"),"rgb(80, 50, 143)");
  assert.equal(await color("#event-body .category"),"rgb(255, 202, 76)");
  assert.equal(await page.locator("#event-body button.danger").count(),0);
  await page.waitForTimeout(300);
  await page.screenshot({path:"preview/Kalender-Termin.png"});
  await tap("#event-body .primary");
  assert.equal(await color(".event-preview .category"),"rgb(255, 202, 76)");
  await page.locator("#event-body input").nth(1).fill("Halle 3");
  await tap("#event-body .primary");
  await page.waitForSelector("#event-dialog",{state:"hidden"});
  await page.waitForSelector(".appointment");
  assert.equal(writes.length,1);
  assert.equal(writes[0].entryid,"dd01");
  assert.equal(writes[0].props.location,"Halle 3");
  assert(!("categories" in writes[0].props));
  await tap("#new-event");
  await page.locator("#event-body input").first().fill("Testtermin");
  await tap("#event-body .primary");
  await page.waitForSelector("#event-dialog",{state:"hidden"});
  await page.waitForSelector(".appointment");
  assert.equal(writes.length,2);
  assert(!("entryid" in writes[1]));
  omitAccess = true;
  await refresh();
  await tap(".appointment");
  await tap("#event-body .primary");
  await page.waitForSelector("#event-body input");
  access = 2;
  await tap("#event-body .primary");
  await page.waitForSelector("#event-body .danger");
  assert.equal(writes.length,2);
  await close();
  await tap("#new-event");
  await page.locator("#event-body input").first().fill("Rechte entzogen");
  rights = 1;
  await tap("#event-body .primary");
  await page.waitForSelector("#event-body .danger");
  assert.equal(writes.length,2);
  await close();
  noPalette = true;
  await refresh();
  assert.equal(await color(".appointment > span"),"rgb(53, 121, 43)");
  await open();
  await tap('[aria-label="Kalender · Fertigung ausblenden"]');
  await tap('[aria-label="Kalender · Mein Postfach ausblenden"]');
  await tap('[aria-label="Kalender · Vertrieb ausblenden"]');
  assert.deepEqual(await drawer(),[]);
  await page.waitForSelector(".hidden-calendars .calendar-open");
  await select("Vertrieb");
  await page.getByText("Nur lesen",{exact:true}).waitFor();
  // Simulate an existing v11 profile being opened for the first time.
  user = "upgrade@example.invalid";
  const hash = value => require("node:crypto").createHash("sha256").update(value).digest("hex");
  const prefix = "vig.mobile.1."+hash(user);
  const ids = ["bb00","aa00","cc00"].map(id=>hash(prefix+JSON.stringify(["calendar",id,"cc01"])));
  await page.evaluate(({prefix,ids})=>{
    localStorage.setItem(prefix+".calendars",JSON.stringify({order:ids,hidden:[ids[2]]}));
  },{prefix,ids});
  await enter();
  assert.deepEqual(await drawer(),["Fertigung","Mein Postfach"],"Import old hidden calendar and ordering");
  salesStore = "cc44";
  await relogin();
  assert.deepEqual(await drawer(),["Fertigung","Mein Postfach"],"Imported choice persists after ID change");
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/Fertigung|Vertrieb|example.invalid|Montage/);
  salesStore = "cc00";
  user = "second@example.invalid";
  await enter();
  assert.deepEqual(await drawer(),["Mein Postfach","Fertigung","Vertrieb"]);
  await page.setViewportSize({width:320,height:568});
  await tap(".calendar-sort");
  const grip = await page.locator("#calendars .sort-grip").first().boundingBox();
  const session = await page.context().newCDPSession(page);
  const drag = (type,y)=>session.send("Input.dispatchTouchEvent",{type,touchPoints:y ? [{x:grip.x+22,y}] : []});
  await drag("touchStart",grip.y+16);
  await drag("touchMove",grip.y+84);
  await drag("touchEnd");
  await session.detach();
  await page.waitForFunction(()=>document.querySelector("#calendars .sort-row")?.textContent.includes("Fertigung"));
  assert(await page.locator("#calendars").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
  assert.deepEqual(errors,[]);
  console.log("OK · Kalender sortieren, ausblenden, Wiederstart, Kontotrennung, Freigaben, Rechteentzug, Farben, Bearbeiten und Erstellen");
  await page.close();
}
(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try { await test(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
