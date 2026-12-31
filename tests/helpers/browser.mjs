// Shared set-up for the browser tests: serves the repo on localhost, opens index.html in
// Chrome with Playwright, and stands in for everything outside (Google Script, weather, verse).
// Runs the real page, so the tests check what's actually on the site.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const SCRIPT_URL = "https://script.google.com/macros/s/TEST/exec";
// A Wednesday at 12:59 PM: the longest phone date ("Wed, Sep 30") and the widest clock ("12:59 PM").
export const NOW = "2026-09-30T12:59:00";

export const SIZES = {
  phoneSmall: { width: 375, height: 667 },   // iPhone SE / mini
  phone: { width: 390, height: 844 },        // iPhone 12-16
  phoneLarge: { width: 430, height: 932 },   // iPhone Pro Max
  tabletPortrait: { width: 768, height: 1024 },
  tabletLandscape: { width: 1024, height: 768 },
  hub: { width: 1280, height: 800 },         // 15" wall tablet
};
export const PHONES = ["phoneSmall", "phone", "phoneLarge"];

const TYPES = { ".html": "text/html", ".json": "application/json", ".png": "image/png", ".js": "text/javascript" };
let server, baseUrl, browser;

export async function start() {
  server = createServer(async (req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = p.endsWith("/") ? p + "index.html" : p;
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = "http://127.0.0.1:" + server.address().port + "/";
  browser = await chromium.launch({ channel: process.env.FH_CHROME_CHANNEL || "chrome", headless: true });
}
export async function stop() {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
}

export function weatherJson() {
  const days = 7, hours = 48, base = new Date(NOW);
  const day = (i) => { const d = new Date(base); d.setDate(d.getDate() + i); return d.toISOString().slice(0, 10); };
  const hr = (i) => { const d = new Date(base); d.setHours(d.getHours() + i, 0, 0, 0); return d.toISOString().slice(0, 16); };
  const n = (k, f) => Array.from({ length: k }, (_, i) => f(i));
  return {
    current: { temperature_2m: -12.4, apparent_temperature: -19.2, weather_code: 73, is_day: 1, wind_speed_10m: 22, relative_humidity_2m: 80 },
    daily: {
      time: n(days, day), weather_code: n(days, () => 73),
      temperature_2m_max: n(days, () => -10), temperature_2m_min: n(days, () => -21),
      precipitation_probability_max: n(days, () => 60),
      sunrise: n(days, (i) => day(i) + "T07:45"), sunset: n(days, (i) => day(i) + "T16:50"),
    },
    hourly: {
      time: n(hours, hr), temperature_2m: n(hours, () => -12), weather_code: n(hours, () => 73),
      precipitation_probability: n(hours, () => 40), is_day: n(hours, () => 1),
    },
  };
}

// A small in-memory Google Script, enough for sync and encrypted media.
export function fakeScript() {
  const store = new Map(), log = [];
  let record = null;
  return {
    log, store,
    get record() { return record; },
    async handle(route) {
      const req = route.request(), q = Object.fromEntries(new URL(req.url()).searchParams);
      log.push({ method: req.method(), media: q.media || null });
      if (q.media === "put") { store.set(q.id + "|" + q.part, req.postData()); return route.fulfill({ contentType: "application/json", body: '{"ok":true}' }); }
      if (q.media === "list") {
        const items = [...store].filter(([k]) => k.endsWith("|m")).map(([k, v]) => ({ id: k.split("|")[0], m: v }));
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ items }) });
      }
      if (q.media === "get") return route.fulfill({ body: store.get(q.id + "|" + q.part) || '{"error":"missing"}' });
      if (q.media === "del") return route.fulfill({ contentType: "application/json", body: '{"ok":true}' });
      if (req.method() === "POST") { record = req.postData(); return route.fulfill({ contentType: "application/json", body: '{"ok":true}' }); }
      return route.fulfill({ contentType: "application/json", body: record || "{}" });
    },
  };
}

// Opens the hub at a screen size. `before` runs in the page before the app starts
// (use it to seed localStorage). Returns { page, ctx, errors, script }.
export async function openHub(size = "hub", { before, script, touch, allow = [] } = {}) {
  const vp = typeof size === "string" ? SIZES[size] : size;
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, timezoneId: "America/Toronto", locale: "en-US", hasTouch: !!touch, isMobile: false });
  const errors = [];
  const sc = script || fakeScript();
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const u = route.request().url();
    if (u.startsWith("https://script.google.com/")) return sc.handle(route);
    if (u.includes("open-meteo.com")) return route.fulfill({ contentType: "application/json", body: JSON.stringify(weatherJson()) });
    if (allow.some((h) => u.startsWith(h))) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date(NOW));
  if (before) await page.addInitScript(before);
  await page.goto(baseUrl + "index.html");
  await page.waitForFunction(() => typeof state === "object" && typeof switchView === "function");
  return { page, ctx, errors, script: sc };
}

// Fills the hub with realistic content: a family, events, chores, lists, recipes, meals and weather.
export async function seed(page, { recipes = [] } = {}) {
  await page.evaluate((recipes) => {
    const ts = todayStr();
    state.events = [
      { id: "e1", title: "Swimming lessons at the community centre", date: ts, start: "2:30 PM", personId: state.people[0] && state.people[0].id },
      { id: "e2", title: "Dentist", date: ts, start: "9:00", personId: state.people[1] && state.people[1].id },
      { id: "e3", title: "Grandma visiting", date: ts, allDay: true },
      { id: "e4", title: "Piano", date: ts, start: "11:15 AM" },
    ];
    state.recipes = recipes.map((r, i) => Object.assign({ id: "r" + i }, r, {
      ingredients: Array.isArray(r.ingredients) ? r.ingredients.join("\n") : r.ingredients || "",
      steps: Array.isArray(r.steps) ? r.steps.join("\n") : r.steps || "",
    }));
    state.meals = state.meals || {};
    if (recipes[0]) state.meals[ts] = { b: "Toast and eggs", l: "", dn: recipes[0].name };
    state.settings.weather = Object.assign({}, state.settings.weather, { lat: "43.65", lon: "-79.38", label: "Toronto" });
    save();
    if (typeof updateWeather === "function") updateWeather();
    render();
  }, recipes);
  await page.waitForFunction(() => document.querySelector("#wx .wxhl"));
}

export async function show(page, view) {
  await page.evaluate((v) => switchView(v), view);
  await page.waitForTimeout(60);
}

// Everything on screen that's cut off or pushed past the edge. Returns readable descriptions.
export async function findClipped(page) {
  return page.evaluate(() => {
    const out = [], W = innerWidth;
    const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; };
    const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).join(".") : "") + ' "' + (e.textContent || e.placeholder || "").trim().slice(0, 30) + '"';
    const sideScroller = (e) => { for (let n = e.parentElement; n; n = n.parentElement) { const ox = getComputedStyle(n).overflowX; if (ox === "auto" || ox === "scroll") return n; } return null; };
    const ownText = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const root = document.querySelector("#modalBg.show") ? document.querySelector("#modal") : document.querySelector(".app");
    for (const e of [root, ...root.querySelectorAll("*")]) {
      if (!vis(e) || e.closest("svg")) continue;
      const cs = getComputedStyle(e), r = e.getBoundingClientRect();
      const scroller = sideScroller(e);
      // pushed past the right or left edge of the screen (side-scrolling rows are fine)
      if (!scroller && (ownText(e) || /^(BUTTON|INPUT|SELECT|TEXTAREA|IMG)$/.test(e.tagName)) && (r.right > W + 1 || r.left < -1))
        out.push("off screen: " + name(e) + " (" + Math.round(r.left) + "–" + Math.round(r.right) + " of " + W + ")");
      // text clipped inside its own box without an ellipsis
      if (ownText(e) && e.scrollWidth > e.clientWidth + 1 && (cs.overflowX === "hidden" || cs.overflowX === "clip") && cs.textOverflow !== "ellipsis")
        out.push("text cut off: " + name(e));
      // placeholder longer than its box ("Search recipes or ingredi…")
      // (web-address examples like "https://script.google.com/…" are fine to trail off)
      if ((e.tagName === "INPUT" || e.tagName === "TEXTAREA") && e.placeholder && !e.value && !/^https?:\/\//.test(e.placeholder)) {
        const c = document.createElement("canvas").getContext("2d");
        c.font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
        const room = e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const longest = e.tagName === "TEXTAREA" ? Math.max(...e.placeholder.split("\n").map((l) => c.measureText(l).width)) : c.measureText(e.placeholder).width;
        if (e.tagName === "INPUT" && longest > room + 1) out.push("placeholder cut off: " + name(e) + " (" + Math.round(longest) + " > " + Math.round(room) + ")");
      }
    }
    return out;
  });
}
