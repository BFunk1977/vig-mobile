"use strict";
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const {chromium}=require("playwright-core");
const {execFileSync}=require("node:child_process");
const {pathToFileURL}=require("node:url");
const {version}=require("../package.json");

async function offline(browser) {
  const page=await browser.newPage({offline:true,viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const requests=[];
  page.setDefaultTimeout(4500);
  page.on("pageerror",err=>requests.push(err.message));
  await page.route(/^https?:/,r=>{requests.push(r.request().url());return r.abort();});
  await page.clock.setFixedTime(new Date(2027,3,13,11));
  await page.goto(pathToFileURL("dist/vig-mobile-community-"+version+"-demo.html").href);
  assert.equal(await page.locator("form,#login-screen").count(),0);
  const offer=await page.locator(".community-source").getAttribute("href");
  assert(Buffer.from(offer.split(",")[1],"base64").equals(fs.readFileSync("dist/package/web/source.tar.gz")));
  assert.equal(await page.locator(".row").count(),8);
  await require("./theme.js")(page);
  await page.locator(".row").first().tap();
  await page.getByText(/Stellplan.pdf/).first().waitFor();
  await page.tap("#back-button");
  await page.tap("#tab-contacts");
  await page.waitForSelector(".person");
  assert.equal(await page.locator("#contact-list .person").count(),8);
  await page.tap("#tab-calendar");
  for (const view of ["month","week","agenda"]) {
    await page.selectOption("#calendar-view",view);
    await page.locator(view==="week"?".week-entry":".appointment").filter({hasText:"Wochenplanung"}).waitFor();
  }
  assert.deepEqual(requests,[]);
  await page.close();
}
async function check(browser,width){
  const origin="https://test.invalid", base="/web/vig-mobile/";
  const page=await browser.newPage({viewport:{width,height:844},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  page.setDefaultTimeout(4000);
  const errors=[],calls=[];
  page.on("pageerror",err=>errors.push(err.message));
  await page.context().route("**/*",route=>{
    const req=route.request(), url=new URL(req.url());
    if(!["test.invalid","wrong.invalid"].includes(url.hostname)) {errors.push("external");return route.abort();}
    if(url.pathname==="/web/grommunio.php"){
      calls.push(url.href);
      return route.fulfill({json:{authenticated:false}});
    }
    const file=url.pathname.split("/").pop()||"index.html";
    if(!["index.html","styles.css","mail.js","icon-192.png","icon-512.png"].includes(file)){
      errors.push(file); return route.abort();
    }
    return route.fulfill({path:"preview/rendered/web/"+file});
  });
  for (const bad of ["https://wrong.invalid"+base,"http://test.invalid"+base,origin+base+"?server=x",origin+"/wrong/"]) {
    await page.goto(bad);
    assert.equal(await page.locator("#login").count(),0);
  }
  assert.deepEqual(calls,[]);
  for(const entry of ["/web/",base]){
    await page.goto(origin+entry);
    await page.waitForSelector("#login");
    assert.equal(await page.locator("#login").evaluate(el=>el.action),origin+"/web/grommunio.php?service=authenticate");
    assert.equal(await page.locator("#login-screen .community-source").evaluate(el=>el.href),origin+base+"source.tar.gz");
    assert(await page.locator(".login-brand img").evaluate(el=>el.naturalWidth===192));
    assert(!await page.isVisible("#auto-login"));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const app=JSON.parse(decodeURIComponent((await page.locator('link[rel="manifest"]').getAttribute("href")).split(",")[1]));
    assert.equal(app.start_url,origin+base);
    assert.equal(app.scope,origin+base);
    assert.equal(app.theme_color,"#00796b");
    assert.equal(app.icons.length,2);
    assert(app.icons.every(icon=>icon.src.startsWith(origin+base+"icon-")));
    if(width===390) await page.screenshot({path:"preview/Login.png",animations:"disabled"});
  }
  assert.deepEqual(calls,Array(2).fill(origin+"/web/grommunio.php?service=authenticated"));
  assert.deepEqual(errors,[]);
  await page.close();
}
(async()=>{
  fs.mkdirSync("preview",{recursive:true});
  const dir=fs.mkdtempSync(path.resolve("preview/browser-"));
  fs.mkdirSync(dir+"/preview");
  execFileSync("bash",[path.resolve("dist/package/setup.sh"),"render","test.invalid"],{cwd:dir+"/preview"});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    await offline(browser);
    execFileSync(process.execPath,[path.join(__dirname,"dark-mode.js")],{stdio:"inherit"});
    process.chdir(dir);
    for(const width of [320,390,820]) await check(browser,width);
  } finally { await browser.close(); }
  console.log("OK offline demo, host binding, source, form and PWA · "+dir);
  for(const file of ["reader.js","shared-calendar.js","resume.js"]) {
    execFileSync(process.execPath,[path.join(__dirname,file)],{stdio:"inherit"});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
