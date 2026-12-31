"use strict";

// No real browser profiles, secrets, cookies or network. A mock accepts the
// native form with an empty password input after we remove the required flag.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const base = "https://test.invalid/web/vig-mobile/";
const local = process.argv[2] || "preview/rendered/web";
const key = "vig.mobile.auto-login:/web/vig-mobile/";
const name = "demo@example.invalid";

async function check(browser,kind) {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  try {
    page.setDefaultTimeout(4000);
    const errors = [];
    let posts=0, checks=0, signedIn=true, interrupted=false;
    page.on("pageerror",err=>errors.push(err.message));
    await page.addInitScript(({key,name,kind})=>{
      const match = window.matchMedia.bind(window);
      window.matchMedia = q=>q==="(display-mode: standalone)" ? {matches:true,addEventListener(){}} : match(q);
      if (kind!=="fresh" && !sessionStorage.getItem("test-setup")) {
        sessionStorage.setItem("test-setup","1");
        localStorage.setItem("vig.mobile.login-name:/web/vig-mobile/",name);
        localStorage.setItem(key,"on");
      }
    },{key,name,kind});
    await page.context().route("**/*",route=>{
      const req=route.request(), url=new URL(req.url());
      if (url.origin!==new URL(base).origin) { errors.push("external"); return route.abort(); }
      if(url.pathname.startsWith("/web/vig-mobile/")) {
        const file=url.pathname.split("/").pop()||"index.html";
        if(["index.html","styles.css","icon-192.png","mail.js"].includes(file)) return route.fulfill({path:local+"/"+file});
      }
      if(url.pathname!=="/web/grommunio.php") {errors.push("unexpected path"); return route.abort();}
      if(url.search==="?service=authenticated"){
        checks++;
        if(interrupted){interrupted=false;return route.fulfill({contentType:"text/html",body:"offline"});}
        return route.fulfill({json:{authenticated:signedIn,username:signedIn ? name : ""}});
      }
      if(url.search==="?service=authenticate"){
        assert.equal(req.method(),"POST");
        signedIn=kind!=="rejected";
        posts++;
        if(["confirmation","fresh","rejected"].includes(kind)) interrupted=true;
        return route.fulfill({json:{authenticated:signedIn}});
      }
      const data=req.postDataJSON().grommunio;
      const mod=Object.keys(data)[0],id=Object.keys(data[mod])[0];
      const result={
        settingsmodule:{retrieveAll:{grommunio:{v1:{}}}},
        hierarchymodule:{list:{item:[{store_entryid:"aa00",props:{default_folder_inbox:"aa01",display_name:"Test",
          user_name:name,mdb_provider:"5494a1c0297f101ba58708002b2a2517"},folders:{item:[{entryid:"aa01",props:{display_name:"Posteingang"}}]}}]}},
        maillistmodule:{list:{item:[{entryid:"bb00",props:{message_class:"IPM.Note",subject:"Demo",message_flags:1}}]}}
      }[mod];
      if(!result){errors.push("unexpected module");return route.abort();}
      return route.fulfill({json:{grommunio:{[mod]:{[id]:result}}}});
    });
    const pause=()=>page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true})));
    const wake=()=>page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
    const ready=async()=>{
      await page.waitForSelector("#login");
      assert(await page.isChecked("#auto-login"));
      assert.equal(await page.inputValue("#login [autocomplete=username]"),name);
      await page.locator('#login [autocomplete="current-password"]').evaluate(el=>{el.required=false;});
    };
    await page.goto(base);
    await page.waitForSelector(".row");
    assert.equal(posts,0);
    signedIn=false;
    if(kind==="fresh"){
      // Reusing an existing session in a new browser must not imply consent.
      await page.reload();
      await page.waitForSelector("#login");
      assert(!await page.isChecked("#remember-name"));
      assert(!await page.isChecked("#auto-login"));
      assert.equal(await page.inputValue("#login [autocomplete=username]"),"");
      await page.check("#auto-login");
      await page.fill("#login [autocomplete=username]",name);
      await ready();
      await page.tap("#login button");
    } else if(kind==="background"){
      // A regular refresh completes after the Android app has been hidden.
      await pause();
      await page.evaluate(()=>window.VigGrommunio.checkSession().catch(()=>{}));
      assert(!await page.isVisible(".row"));
      await wake();
      await ready();
    } else if (kind==="unlock"){
      await page.reload();
      await page.waitForSelector("#login");
      await pause();
      interrupted=true;
      await wake();
      await page.waitForTimeout(300);
      assert.equal(posts,0);
      await ready();
    } else {
      await page.reload();
      await ready();
    }
    if(kind==="rejected"){
      await page.getByText(/Anmeldung nicht bestätigt/).waitFor();
      await page.reload();
      await page.waitForSelector("#login");
      assert(!await page.isChecked("#auto-login"));
      assert.equal(posts,1);
      assert.deepEqual(errors,[]);
      console.log("OK",kind,"no repeated POST");
      return;
    }
    await page.waitForSelector(".row");
    assert(signedIn);
    assert.equal(posts,1);
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),"on");
    if(kind==="fresh"){
      signedIn=false;
      await page.reload();
      await ready();
      await page.waitForSelector(".row");
      assert.equal(posts,2,"Exactly one additional login on the next launch");
    }
    assert.deepEqual(errors,[]);
    console.log("OK",kind,"status",checks,"login",posts);
  } finally {await page.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    for(const kind of ["background","confirmation","unlock","fresh","rejected"]){
      try {await check(browser,kind);}
      catch(error) {console.error(kind,error.message.slice(0,250));process.exitCode=1;}
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
