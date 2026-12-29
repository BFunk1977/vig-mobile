"use strict";

// Only the separately built release may run at /web/. Never choose the
// deployment from a URL parameter, a cookie, a screen width or a referrer.
const VigSite = (() => {
  const release = typeof VIG_MAIN !== "undefined" && VIG_MAIN;
  const assets = "/web/vig-mobile/";
  const direct = location.pathname === assets || location.pathname === assets + "index.html";
  const host = document.querySelector('meta[name="vig-host"]')?.content;
  const online = release && location.protocol === "https:" && location.host === host &&
    (direct || location.pathname === "/web/") && !location.search && window.top === window;

  function start() {
    // The server cannot see URL fragments. Preserve desktop deep links.
    if (location.hash) {
      location.replace("/web/index.php" + location.hash);
      return false;
    }
    // This non-sensitive preference is unrelated to authentication. No
    // script reads the browser cookie collection or the native login fields.
    function choose(layout) {
      document.cookie = "vig_layout=" + layout + "; Path=/web/; Max-Age=7776000; SameSite=Lax; Secure";
      location.replace(layout === "desktop" ? "/web/index.php" : "/web/");
    }
    for (const button of document.querySelectorAll("[data-layout]")) {
      button.onclick = () => choose(button.dataset.layout);
      if (button.dataset.layout === "mobile") {
        const device = {userAgent:navigator.userAgent, platform:navigator.platform,
          maxTouchPoints:navigator.maxTouchPoints, coarse:matchMedia("(pointer: coarse)").matches,
          width:screen.width,height:screen.height};
        const ipad = device.platform === "MacIntel" && device.maxTouchPoints > 1 && /Macintosh/.test(device.userAgent);
        button.hidden = !direct || !(ipad || VigMail.isPhone(device) || VigMail.isTablet(device));
      }
    }
    document.getElementById("startup-link").hidden = true;
    document.querySelector("main").hidden = false;
    return true;
  }
  return {release,assets,online,start};
})();
