"use strict";
const assert=require("node:assert/strict");
const {project,patch}=require("../app/settings.js");

module.exports = async function testTheme(page) {
  const values={accent_color:"#983347"};
  assert.deepEqual(project({grommunio:{v1:{vig_mobile:values}}}),values);
  assert.deepEqual(patch({},values,{}),[{path:"grommunio/v1/vig_mobile/accent_color",value:values.accent_color}]);
  for (const bad of [false,null,123,"#0","#1234567","color(red)","#ffffff;","<img>"]){
    const changed={accent_color:bad};
    assert.deepEqual(project({grommunio:{v1:{vig_mobile:changed}}}),{});
    assert.throws(()=>patch({},changed,{}));
  }
  const primary=()=>page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue("--primary").trim());
  const meta=()=>page.locator('meta[name="theme-color"]').getAttribute("content");
  async function open(){
    await page.tap("#menu-button");
    await page.tap("#settings");
    await page.locator("#prefs-groups summary").filter({hasText:"Darstellung"}).tap();
    await page.waitForSelector("#pref-accent_color");
  }
  async function save(){
    await page.tap("#prefs-save");
    await page.waitForSelector("#mailbox");
    await page.reload();
    await page.waitForSelector(".row");
  }
  assert.equal(await primary(),"#00796b");
  await open();
  assert.equal(await page.locator(".theme-swatches button").count(),6);
  for (const [width,height] of [[320,720],[820,1180],[740,390],[390,844]]){
    await page.setViewportSize({width,height});
    assert(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll(".theme-choice,.theme-custom,.theme-swatches,#prefs-scroll")]
      .every(el=>el.scrollWidth<=el.clientWidth+1)));
  }
  await page.tap('.theme-swatches [aria-label="Iris"]');
  assert.equal(await primary(),"#6746a3");
  assert.equal(await meta(),"#6746a3");
  await page.tap("#prefs-back");
  await page.waitForSelector("#mailbox");
  assert.equal(await primary(),"#00796b");
  await open();
  await page.fill("#pref-accent_color","xyz");
  assert(await page.isDisabled("#prefs-save"));
  assert(await page.isVisible("#prefs-error"));
  await page.fill("#pref-accent_color","#17bca5");
  assert.notEqual(await primary(),"#17bca5","light button colours must be adjusted");
  await page.locator(".theme-custom input[type=color]").fill("#983347");
  assert.equal(await meta(),"#983347");
  await save();
  assert.equal(await primary(),"#983347");
  await page.tap("#tab-calendar");
  const event=page.locator(".appointment").filter({hasText:"Wochenplanung"}).first();
  await event.waitFor();
  assert.equal(await event.evaluate(el=>el.style.getPropertyValue("--event-color")),"#8357CE");
  await page.tap("#tab-mail");
  await open();
  assert.equal(await page.inputValue("#pref-accent_color"),"#983347");
  await page.tap(".theme-heading button");
  await save();
  assert.equal(await primary(),"#00796b");
  await open();
  await page.fill("#prefs-search","Farbcode");
  await page.waitForSelector(".theme-choice");
  await page.tap("#prefs-back");
  await page.waitForSelector("#mailbox");
  console.log("OK · theme preview, cancel, storage, reset, palette, contrast, calendar, account validation");
};
