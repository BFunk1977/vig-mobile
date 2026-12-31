"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { pathToFileURL } = require("node:url");
const { project, patch, defaults } = require("../app/settings");

const profile = value => ({grommunio:{v1:{vig_mobile:{color_scheme:value}}}});
assert.equal(defaults.color_scheme, "light");
for (const value of ["light", "dark", "system"]) {
  const change = {color_scheme:value};
  assert.deepEqual(project(profile(value)), change);
  assert.deepEqual(patch({}, change, {}), [{path:"grommunio/v1/vig_mobile/color_scheme", value}]);
}
for (const value of [false,null,0,"Dark","inherit","dark; color:red"]) {
  assert.deepEqual(project(profile(value)), {});
  assert.throws(() => patch({}, {color_scheme:value}, {}));
}

async function check(browser,width,height) {
  const page = await browser.newPage({offline:true,viewport:{width,height},colorScheme:"dark",isMobile:true,hasTouch:true,locale:"de-DE"});
  const errors = [];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route(/^https?:/,route=>{ errors.push("external request"); return route.abort(); });
  page.setDefaultTimeout(4500);
  await page.clock.setFixedTime(new Date(2027,3,13,11));
  await page.goto(pathToFileURL("preview/VIG-Mobile.html").href);
  const dark = async on => {
    await page.waitForFunction(flag=>document.documentElement.hasAttribute("data-dark")===flag,on);
    assert.equal(await page.locator('meta[name=theme-color]').getAttribute("content"),on ? "#17191f" : "#00796b");
    assert.equal(await page.locator("main").evaluate(el=>getComputedStyle(el).backgroundColor),
      on ? "rgb(23, 25, 31)" : "rgb(255, 255, 255)");
  };
  const select = "#pref-color_scheme";
  async function open() {
    await page.tap("#menu-button");
    await page.tap("#settings");
    await page.locator("#prefs-groups summary").filter({hasText:"Darstellung"}).tap();
    await page.waitForSelector(select);
  }
  async function save() {
    await page.tap("#prefs-save");
    await page.waitForSelector("#mailbox");
    await page.reload();
    await page.waitForSelector(".row");
  }
  async function shot(name) {
    await page.waitForTimeout(300);
    assert(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll("header,.pref-row,#switcher,.tabs")].every(el=>el.scrollWidth<=el.clientWidth+1)),name);
    if(width===390) await page.screenshot({path:"preview/Dunkel-"+name+".png",animations:"disabled",caret:"hide"});
  }
  await page.waitForSelector(".row");
  await dark(false);
  await open();
  await page.selectOption(select,"dark");
  await dark(true);
  await shot("Einstellungen");
  await page.tap("#prefs-back");
  await page.waitForSelector("#mailbox");
  await dark(false);
  await open();
  await page.selectOption(select,"system");
  await dark(true);
  assert(await page.locator(select).evaluate(el=>{
    const canvas=document.createElement("canvas").getContext("2d");
    canvas.font=getComputedStyle(el).font;
    return el.clientWidth >= canvas.measureText(el.selectedOptions[0].text).width+14;
  }),"System choice must fit");
  if (width===320) await page.screenshot({path:"preview/Dunkel-System-320.png",animations:"disabled"});
  await save();
  await dark(true);
  await page.emulateMedia({colorScheme:"light"});
  await dark(false);
  await open();
  await page.selectOption(select,"dark");
  await save();
  await dark(true);
  await shot("Posteingang");
  await page.tap("#menu-button");
  await shot("Ordner");
  await page.tap("#drawer header button");
  await page.locator(".row").first().tap();
  await page.waitForSelector("#body");
  await shot("Nachricht");
  await page.emulateMedia({media:"print"});
  assert.equal(await page.locator("main").evaluate(el=>getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)");
  await page.emulateMedia({media:"screen"});
  await page.tap("#back-button");
  await page.tap("#tab-contacts");
  await page.waitForSelector(".person");
  await shot("Kontakte");
  await page.tap("#tab-calendar");
  for (const [view,name] of [["month","Monat"],["week","Woche"],["agenda","Agenda"]]) {
    await page.selectOption("#calendar-view",view);
    const event=page.locator(view==="week"?".week-entry":".appointment").filter({hasText:"Wochenplanung"}).first();
    await event.waitFor();
    assert.equal(await event.evaluate(el=>el.style.getPropertyValue("--event-color")),"#8357CE");
    await shot(name);
  }
  await page.tap("#tab-mail");
  await open();
  assert.equal(await page.inputValue(select),"dark");
  await page.tap("#prefs-reset");
  await dark(false);
  await save();
  await dark(false);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log("OK · Dunkelmodus, Gerätewechsel, Speichern, Zurücksetzen, Kalenderfarben und Druck",width,height);
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try { for(const [w,h] of [[390,844],[320,568],[820,1180]]) await check(browser,w,h); }
  finally {await browser.close();}
})().catch(err=>{console.error(err); process.exitCode=1;});
