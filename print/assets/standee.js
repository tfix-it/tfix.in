/* Printable Bilingual A4 Counter Standee Logic (zero inline scripts) */
(() => {
  "use strict";

  const PORTAL_URL = "https://print.tfix.in/?from=counter";
  const $ = s => document.querySelector(s);

  function renderQr(container, text, size = 210) {
    container.replaceChildren();
    if (!window.QRCode) return;
    new window.QRCode(container, {
      text,
      width: size,
      height: size,
      colorDark: "#0B0D10",
      colorLight: "#FFFFFF",
      correctLevel: window.QRCode.CorrectLevel.H
    });
  }

  function escapeWifiField(val) {
    return String(val || "").replace(/([\\;,:"])/g, "\\$1");
  }

  function updateWifiCard() {
    const ssid = ($("#wifi-ssid").value || "").trim();
    const pass = $("#wifi-pass").value || "";
    const card = $("#wifi-card");
    if (!ssid) {
      card.hidden = true;
      $("#wifi-qr").replaceChildren();
      $("#wifi-label").textContent = "";
      return;
    }
    const auth = pass ? "WPA" : "nopass";
    const payload = `WIFI:T:${auth};S:${escapeWifiField(ssid)};P:${escapeWifiField(pass)};;`;
    card.hidden = false;
    $("#wifi-label").textContent = "SSID: " + ssid;
    renderQr($("#wifi-qr"), payload, 210);
  }

  function setTheme(theme) {
    document.body.classList.toggle("theme-light", theme === "light");
    document.body.classList.toggle("theme-dark", theme === "dark");
    $("#theme-light").setAttribute("aria-pressed", String(theme === "light"));
    $("#theme-dark").setAttribute("aria-pressed", String(theme === "dark"));
  }

  function setLangMode(mode) {
    document.body.dataset.langMode = mode;
    $("#lang-both").setAttribute("aria-pressed", String(mode === "both"));
    $("#lang-en").setAttribute("aria-pressed", String(mode === "en"));
    $("#lang-ml").setAttribute("aria-pressed", String(mode === "ml"));
  }

  function init() {
    renderQr($("#portal-qr"), PORTAL_URL, 210);
    $("#theme-light").addEventListener("click", () => setTheme("light"));
    $("#theme-dark").addEventListener("click", () => setTheme("dark"));
    $("#lang-both").addEventListener("click", () => setLangMode("both"));
    $("#lang-en").addEventListener("click", () => setLangMode("en"));
    $("#lang-ml").addEventListener("click", () => setLangMode("ml"));
    $("#wifi-ssid").addEventListener("input", updateWifiCard);
    $("#wifi-pass").addEventListener("input", updateWifiCard);
    $("#print-btn").addEventListener("click", () => window.print());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
