// Behaviour regression tests: the tweaks we asked for, checked in the real page in Chrome.
// Run with:  node --test tests/*.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as H from "./helpers/browser.mjs";

const RECIPES = JSON.parse(readFileSync(new URL("./fixtures/recipes.json", import.meta.url), "utf8"));
const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");

before(H.start);
after(H.stop);

async function hub(size = "hub", opts) {
  const h = await H.openHub(size, opts);
  await H.seed(h.page, { recipes: RECIPES });
  return h;
}

// ---------------- Page settings for the Home Screen app ----------------
test("Home Screen app: status bar style is default and the name comes from the hub name", async () => {
  assert.match(HTML, /<meta name="apple-mobile-web-app-status-bar-style" content="default">/);
  assert.doesNotMatch(HTML, /name="apple-mobile-web-app-title"/, "this tag made Safari ignore the hub's own name");
  assert.match(HTML, /viewport-fit=cover/);
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { state.title = "Smith Hub"; save(); updateHubTitle(); });
  await page.waitForFunction(() => document.querySelector("link[rel=manifest]").href.startsWith("data:"));
  const mf = await page.evaluate(() => JSON.parse(decodeURIComponent(document.querySelector("link[rel=manifest]").href.split(",")[1])));
  assert.equal(mf.name, "Smith Hub");
  assert.equal(mf.short_name, "Smith Hub");
  assert.match(mf.start_url, /^http/, "start_url must be a full address inside a data: manifest");
  assert.equal(await page.title(), "Smith Hub");
  await ctx.close();
});

// ---------------- Calendar ----------------
test("calendar opens on Week view, on today, every time", async () => {
  const { page, ctx } = await hub();
  await H.show(page, "cal");
  let r = await page.evaluate(() => ({ mode: calMode, today: calShowsToday(), active: document.querySelector("#view-cal .seg .active").textContent, todayCol: !!document.querySelector(".wkcol.today") }));
  assert.deepEqual(r, { mode: "week", today: true, active: "Week", todayCol: true });
  // wander off to another month in Month view, leave, come back
  await page.evaluate(() => { calMode = "month"; calShift(3); renderCal(); });
  await H.show(page, "dash");
  await H.show(page, "cal");
  r = await page.evaluate(() => ({ mode: calMode, today: calShowsToday() }));
  assert.deepEqual(r, { mode: "week", today: true });
  await ctx.close();
});

test("calendar has a Today button in Month, Week and Day views that jumps back to today", async () => {
  const { page, ctx } = await hub();
  await H.show(page, "cal");
  for (const mode of ["month", "week", "day"]) {
    await page.evaluate((m) => { calMode = m; calShift(2); renderCal(); }, mode);
    const btn = page.locator("#view-cal .cal-head button", { hasText: "Today" });
    assert.equal(await btn.count(), 1, mode + ": Today button");
    await btn.click();
    assert.equal(await page.evaluate(() => calShowsToday()), true, mode + ": Today should bring back today");
  }
  await ctx.close();
});

test("events are listed by time, all-day first", async () => {
  const { page, ctx } = await hub("phone");
  const order = await page.evaluate(() => eventsOn(todayStr()).map((e) => e.title));
  assert.deepEqual(order, ["Grandma visiting", "Dentist", "Piano", "Swimming lessons at the community centre"]);
  await H.show(page, "cal");
  const shown = await page.evaluate(() => [...document.querySelectorAll(".wkcol.today .wkev")].map((e) => e.lastChild.textContent));
  assert.deepEqual(shown, order, "week view shows them in the same order");
  await ctx.close();
});

test("empty days in week view stay empty (no 'nothing planned' text)", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "cal");
  const empties = await page.evaluate(() => [...document.querySelectorAll(".wkcol.empty")].map((c) => ({ text: c.innerText.replace(/\s+/g, " ").trim(), head: c.querySelector(".wh").innerText.replace(/\s+/g, " ").trim() })));
  assert.ok(empties.length >= 1);
  for (const e of empties) assert.equal(e.text, e.head, "an empty day should show only its date");
  await ctx.close();
});

test("calendar legend lists each person and Family once", async () => {
  const { page, ctx } = await hub();
  await page.evaluate(() => {
    const ts = todayStr(), me = state.people[0].name;
    gcalCache = [
      { title: "Soccer", date: ts, start: "5:00 PM", readOnly: true, source: "Family" },
      { title: "Work trip", date: ts, allDay: true, readOnly: true, source: me },
      { title: "Book club", date: ts, start: "7:00 PM", readOnly: true, source: "Book Club" },
    ];
  });
  await H.show(page, "cal");
  const chips = await page.evaluate(() => [...document.querySelectorAll("#view-cal .legend .chip")].map((c) => c.textContent.trim().toLowerCase()));
  assert.equal(new Set(chips).size, chips.length, "duplicate in legend: " + chips.join(", "));
  assert.ok(chips.includes("family"));
  assert.ok(chips.includes("book club"));
  await ctx.close();
});

test("events added in the hub are called Hub Events", async () => {
  const { page, ctx } = await hub();
  await H.show(page, "cal");
  assert.equal(await page.locator("#view-cal button", { hasText: "+ Hub Event" }).count(), 1);
  await page.evaluate(() => eventModal());
  assert.match(await page.locator("#modal").innerText(), /Hub Event/);
  assert.doesNotMatch(await page.locator("#modal").innerText(), /Hub note/i);
  await ctx.close();
});

test("weather shows the real conditions (not always a sun) and a forecast", async () => {
  const { page, ctx } = await hub("phone");
  const r = await page.evaluate(() => ({ snow: wxInfo(73, 1).t, rain: wxInfo(61, 1).t, night: wxInfo(0, 0).i, sun: wxInfo(0, 1).i, icon: (() => { const d = document.createElement("div"); d.innerHTML = WX_ICONS[wxInfo(73, 1).i]; return document.querySelector("#wx svg").outerHTML === d.firstChild.outerHTML; })() }));
  assert.match(r.snow, /snow/i);
  assert.match(r.rain, /rain/i);
  assert.equal(r.night, "moon");
  assert.equal(r.sun, "sun");
  assert.ok(r.icon, "the header icon should match today's weather (snow)");
  await page.evaluate(() => weatherModal());
  const txt = await page.locator("#modal").innerText();
  assert.match(txt, /Feels like/);
  assert.match(txt, /H -10° L -21°/);
  await ctx.close();
});

// ---------------- Meals, cooking and the Home screen ----------------
test("Meals opens scrolled to today, with earlier days above to scroll back to", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "meals");
  await page.waitForTimeout(150);
  const r = await page.evaluate(() => {
    const t = document.getElementById("meal_today"), m = document.querySelector("main");
    return { offset: t.getBoundingClientRect().top - m.getBoundingClientRect().top, scrolled: m.scrollTop };
  });
  assert.ok(r.offset >= 0 && r.offset < 40, "today's card should be at the top (offset " + r.offset + ")");
  assert.ok(r.scrolled > 0, "Wednesday: Sun–Tue are above, so the page should have scrolled down");
  await ctx.close();
});

test("a planned recipe shows as a card; tapping it opens cooking mode", async () => {
  const { page, ctx } = await hub("phone", { before: () => { Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: () => { window.__wake = (window.__wake || 0) + 1; return Promise.resolve({ release() { window.__wake--; } }); } } }); } });
  await H.show(page, "meals");
  const card = page.locator("#meal_today .mealrec");
  assert.equal(await card.count(), 1);
  assert.match(await card.innerText(), new RegExp(RECIPES[0].name + "[\\s\\S]*Tap to cook"));
  const look = await page.evaluate(() => { const c = getComputedStyle(document.querySelector("#meal_today .mealrec")), t = getComputedStyle(document.getElementById("meal_today")); return { card: c.borderTopColor, today: t.borderTopColor }; });
  assert.notEqual(look.card, look.today, "the recipe tile mustn't share today's outline colour (two highlights looked confusing)");
  assert.equal(await page.evaluate(() => { const b = document.querySelector("#meal_today .mealrec b"); return b.scrollWidth <= b.clientWidth; }), true, "the recipe name shouldn't be cut short on a phone");
  assert.equal(await page.locator("#meal_today input").first().inputValue(), "Toast and eggs", "typed meals stay editable");
  await card.click();
  assert.equal(await page.evaluate(() => [cooking, !!document.querySelector("#modal .rview.cook")]).then(String), "true,true");
  const step = page.locator("#modal .rview ol li").first();
  await step.click();
  assert.equal(await step.getAttribute("class"), "done", "tapping a step ticks it off");
  await step.click();
  assert.notEqual(await step.getAttribute("class"), "done", "tapping again unticks it");
  assert.equal(await page.evaluate(() => window.__wake), 1, "the screen is kept on");
  await page.evaluate(() => closeModal());
  assert.deepEqual(await page.evaluate(() => [cooking, window.__wake]), [false, 0], "closing stops cooking and lets the screen sleep");
  await ctx.close();
});

test("the slideshow doesn't start while cooking", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => recipeView(state.recipes[0], { cook: true }));
  const src = await page.evaluate(() => resetIdle.toString());
  assert.match(src, /if\(cooking\)/, "resetIdle must skip the slideshow while cooking");
  await ctx.close();
});

test("Home: Today's Meals sits after Today's Schedule and lists today's meals with a Cook button", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "dash");
  const titles = await page.evaluate(() => [...document.querySelectorAll("#view-dash .sec-head h2")].map((h) => h.textContent.trim()));
  assert.equal(titles[titles.indexOf("Today's Schedule") + 1], "Today's Meals");
  const box = page.locator("#view-dash .sec-head", { hasText: "Today's Meals" }).locator("xpath=following-sibling::*[1]");
  const t = await box.innerText();
  assert.match(t, /Breakfast\s+Toast and eggs/);
  assert.match(t, new RegExp("Dinner\\s+" + RECIPES[0].name + "\\s+Cook"));
  assert.doesNotMatch(t, /Lunch/, "unplanned meals are left out");
  await box.locator(".item", { hasText: "Cook" }).click();
  assert.equal(await page.evaluate(() => !!document.querySelector("#modal .rview.cook")), true);
  await ctx.close();
});

test("Home: Today's Meals says 'Nothing planned' when nothing is planned", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { state.meals = {}; save(); switchView("dash"); });
  const box = page.locator("#view-dash .sec-head", { hasText: "Today's Meals" }).locator("xpath=following-sibling::*[1]");
  assert.equal((await box.innerText()).trim(), "Nothing planned");
  await box.locator("text=Nothing planned").click();
  assert.equal(await page.evaluate(() => current), "meals");
  await ctx.close();
});

test("Home: a saved section order from before Today's Meals existed gets it after the schedule", async () => {
  const { page, ctx } = await hub();
  const o = await page.evaluate(() => { state.settings.dashOrder = ["chores", "schedule", "reminders", "lists", "countdowns", "whiteboard"]; return dashOrder(); });
  assert.deepEqual(o, ["chores", "schedule", "meals", "reminders", "lists", "countdowns", "whiteboard"]);
  await ctx.close();
});

// ---------------- Countdowns ----------------
test("countdowns: a short preset list, ＋ for any emoji from the keyboard, and the last 2 new ones remembered", async () => {
  const { page, ctx } = await hub("phone");
  const save = () => page.locator("#modal .actions .btn.primary").last().click();
  const buttons = () => page.evaluate(() => [...document.querySelectorAll("#cd_emo .emob")].map((b) => b.dataset.e));
  const selected = () => page.evaluate(() => (document.querySelector("#cd_emo .emob.primary") || {}).dataset?.e);
  const open = async (fn) => { await page.evaluate(fn); await page.waitForFunction(() => document.getElementById("cd_emo_any").oninput); };
  const type = async (e) => { await page.fill("#cd_emo_any", e); };
  await open(() => { state.countdowns = []; state.settings.cdRecentEmoji = []; countdownModal(); });
  const presets = await buttons();
  assert.ok(presets.length <= 8, "at most 8 presets (" + presets.length + ")");
  // a keyboard emoji becomes its own selected tile; ＋ stays ＋
  await page.fill("#cd_title", "Trip to Japan");
  await type("🗾");
  assert.deepEqual(await buttons(), presets.concat(["🗾"]));
  assert.equal(await selected(), "🗾");
  assert.equal(await page.locator("#cd_emo_show").innerText(), "＋");
  assert.equal(await page.inputValue("#cd_emo_any"), "", "the hidden box is emptied, ready for another");
  await save();
  assert.equal(await page.evaluate(() => state.countdowns[0].emoji), "🗾");
  // next time it's in the list, selected when editing that countdown
  await open(() => countdownModal(state.countdowns[0]));
  assert.deepEqual(await buttons(), presets.concat(["🗾"]));
  assert.equal(await selected(), "🗾");
  await page.evaluate(() => closeModal());
  // two more new ones: only the last 2 are kept, newest first; multi-part emoji stay whole
  for (const e of ["🦕", "👨‍👩‍👧‍👦🎈"]) { await open(() => countdownModal()); await type(e); await save(); }
  assert.equal(await page.evaluate(() => state.countdowns[2].emoji), "👨‍👩‍👧‍👦", "keeps just the first emoji, whole");
  await open(() => countdownModal());
  assert.deepEqual(await buttons(), presets.concat(["👨‍👩‍👧‍👦", "🦕"]));
  // a preset doesn't push anything out
  await page.locator("#cd_emo .emob").first().click();
  await save();
  assert.deepEqual(await page.evaluate(() => cdRecent()), ["👨‍👩‍👧‍👦", "🦕"]);
  // an older countdown with some other emoji shows it as its own selected tile, and ＋ is still there
  await open(() => countdownModal({ id: "old", title: "Old", date: todayStr(), emoji: "🎸" }));
  assert.equal(await selected(), "🎸");
  assert.equal(await page.locator("#cd_emo_show").innerText(), "＋");
  // ＋ looks like the other icon buttons: the text box on top is invisible and covers it exactly
  const look = await page.evaluate(() => { const i = document.getElementById("cd_emo_any"), b = document.getElementById("cd_emo_show"), ir = i.getBoundingClientRect(), br = b.getBoundingClientRect(), p = document.querySelector("#cd_emo .emob").getBoundingClientRect();
    return { opacity: getComputedStyle(i).opacity, covers: Math.abs(ir.left - br.left) < 1 && Math.abs(ir.width - br.width) < 1 && Math.abs(ir.height - br.height) < 1, sameHeight: Math.abs(br.height - p.height) < 2, font: parseFloat(getComputedStyle(i).fontSize) }; });
  assert.equal(look.opacity, "0");
  assert.ok(look.covers, "tapping anywhere on ＋ opens the keyboard");
  assert.ok(look.sameHeight, "＋ is the same size as the other icons");
  assert.ok(look.font >= 16, "16px text stops iPhones zooming in when the keyboard opens");
  await ctx.close();
});

// ---------------- Recipes ----------------
test("Recipes has its own tab, right after Meals", async () => {
  const { page, ctx } = await hub();
  const tabs = await page.evaluate(() => [...document.querySelectorAll("#tabs button")].map((b) => b.dataset.view));
  assert.equal(tabs[tabs.indexOf("meals") + 1], "recipes");
  await ctx.close();
});

test("recipe search finds ingredients and shows what matched", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "recipes");
  await page.fill("#view-recipes input[type=search], #view-recipes input.in", "garlic");
  await page.waitForTimeout(100);
  const cards = await page.evaluate(() => [...document.querySelectorAll("#view-recipes .rcard")].map((c) => c.innerText));
  assert.ok(cards.length > 0 && cards.length < RECIPES.length, "should narrow the list");
  for (const c of cards) assert.match(c, /Has:.*garlic/i);
  await ctx.close();
});

test("meal picker: search, pick a recipe, or type your own", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "meals");
  // pick from the list with search
  await page.locator("#meal_today .iconbtn").nth(1).click();   // Lunch
  await page.waitForSelector("#mp_list button");   // the list is drawn just after the window opens
  await page.locator("#mp_q").fill("tzatz");
  const rows = page.locator("#mp_list button");
  await page.waitForFunction(() => document.querySelectorAll("#mp_list button").length === 1, null, { timeout: 3000 }).catch(() => {});
  assert.equal(await rows.count(), 1, "search should narrow the list to Tzatziki");
  assert.match(await rows.first().innerText(), /tzatziki/i);
  await rows.first().click();
  assert.equal(await page.evaluate(() => state.meals[todayStr()].l), RECIPES.find((r) => /tzatziki/i.test(r.name)).name);
  assert.equal(await page.locator("#meal_today .mealrec").count(), 2, "the pick shows as a recipe card straight away");
  // typing your own meal still works
  const inp = page.locator("#meal_today input").first();
  await inp.fill("Leftovers");
  await inp.dispatchEvent("change");
  assert.equal(await page.evaluate(() => state.meals[todayStr()].b), "Leftovers");
  await ctx.close();
});

test("recipe photos: one shared request for the whole list, and none once saved on the device", async () => {
  const sc = H.fakeScript();
  const seedMedia = () => { localStorage.setItem("familyHub.joined", "https://script.google.com/macros/s/TEST/exec"); };
  const { page, ctx } = await H.openHub("phone", { script: sc, before: seedMedia });
  await page.evaluate((url) => { state.settings.sync = { gasUrl: url, passphrase: "pw" }; persistLocalOnly(); }, H.SCRIPT_URL);
  await H.seed(page, { recipes: RECIPES.slice(0, 4).map((r, i) => Object.assign({}, r, { photoId: "fhm_test" + i })) });
  sc.log.length = 0;
  await H.show(page, "recipes");
  await page.waitForTimeout(800);
  assert.equal(sc.log.filter((l) => l.media === "list").length, 1, "4 recipe cards should share one list request");
  // once the photo details are remembered, opening Recipes needs no list request at all
  await page.evaluate(() => { localStorage.setItem("familyHub.recipeMedia", JSON.stringify([{ id: "fhm_a", mime: "image/jpeg", parts: 1, thumb: true }])); });
  await page.reload();
  await page.waitForFunction(() => typeof state === "object");
  await page.evaluate(() => { state.recipes = [{ id: "r1", name: "Cached", photoId: "fhm_a", ingredients: "", steps: "" }]; privListAt = Date.now(); save(); });
  sc.log.length = 0;
  await H.show(page, "recipes");
  await page.waitForTimeout(500);
  assert.equal(sc.log.filter((l) => l.media === "list").length, 0, "remembered photos shouldn't wait for the list");
  await ctx.close();
});

test("Photos show straight away when the app opens (remembered list, thumbnails kept on the device)", async () => {
  const sc = H.fakeScript();
  const slow = { handle: async (route) => { await new Promise((r) => setTimeout(r, 1500)); return sc.handle(route); }, get log() { return sc.log; } };   // Google can be slow to answer
  const { page, ctx } = await H.openHub("tabletLandscape", { script: slow });
  await page.evaluate(async (url) => {
    state.settings.sync = { gasUrl: url, passphrase: "pw" }; state.settings.mediaStore = "stream"; persistLocalOnly();
    localStorage.setItem("familyHub.joined", url);
    for (let k = 0; k < 3; k++) {
      const c = document.createElement("canvas"); c.width = 800; c.height = 600; const x = c.getContext("2d"); x.fillStyle = "hsl(" + k * 90 + ",70%,55%)"; x.fillRect(0, 0, 800, 600);
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
      await uploadPrepared(await prepFile(new File([blob], "p" + k + ".jpg", { type: "image/jpeg" })), () => {});
    }
  }, H.SCRIPT_URL);
  await H.show(page, "photos");
  await page.waitForFunction(() => document.querySelectorAll(".photo-grid img").length === 3 && [...document.querySelectorAll(".photo-grid img")].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 30000 });
  // open the app again
  await page.reload();
  await page.waitForFunction(() => typeof state === "object");
  sc.log.length = 0;
  const t0 = Date.now();
  await H.show(page, "photos");
  await page.waitForFunction(() => document.querySelectorAll(".photo-grid img").length === 3 && [...document.querySelectorAll(".photo-grid img")].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 30000 });
  const took = Date.now() - t0;
  assert.ok(took < 1000, "photos took " + took + "ms to show; they shouldn't wait for Google");
  assert.equal(sc.log.filter((l) => l.media === "get").length, 0, "thumbnails should come from the device, even when set to stream");
  await page.waitForTimeout(2000);
  assert.equal(await page.locator(".photo-grid img").count(), 3, "still showing after the fresh list arrives");
  // a photo deleted on another device disappears once the fresh list arrives
  const gone = [...sc.store.keys()].find((k) => k.endsWith("|m"));
  sc.store.delete(gone);
  await page.reload();
  await page.waitForFunction(() => typeof state === "object");
  await H.show(page, "photos");
  assert.equal(await page.locator(".photo-grid .ph").count(), 3, "the remembered list shows first");
  await page.waitForFunction(() => document.querySelectorAll(".photo-grid .ph").length === 2, null, { timeout: 10000 });
  await ctx.close();
});

test("recipe photos show straight away when the app opens, even when Google is slow", async () => {
  const sc = H.fakeScript();
  const slow = { handle: async (route) => { await new Promise((r) => setTimeout(r, 1500)); return sc.handle(route); }, get log() { return sc.log; } };
  const { page, ctx } = await H.openHub("phone", { script: slow });
  await page.evaluate(async (url) => {
    state.settings.sync = { gasUrl: url, passphrase: "pw" }; state.settings.mediaStore = "stream"; persistLocalOnly();
    localStorage.setItem("familyHub.joined", url);
    state.recipes = [];
    for (let k = 0; k < 3; k++) {
      const c = document.createElement("canvas"); c.width = 900; c.height = 600; const x = c.getContext("2d"); x.fillStyle = "hsl(" + k * 100 + ",60%,50%)"; x.fillRect(0, 0, 900, 600);
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
      const id = await uploadRecipePhoto(new File([blob], "r" + k + ".jpg", { type: "image/jpeg" }));
      state.recipes.push({ id: "r" + k, name: "Recipe " + k, photoId: id, ingredients: "", steps: "" });
    }
    save();
  }, H.SCRIPT_URL);
  const ready = () => document.querySelectorAll("#view-recipes .rthumb").length === 3 && [...document.querySelectorAll("#view-recipes .rthumb")].every((i) => i.complete && i.naturalWidth > 0);
  await H.show(page, "recipes");
  await page.waitForFunction(ready, null, { timeout: 30000 });
  await page.reload();
  await page.waitForFunction(() => typeof state === "object");
  sc.log.length = 0;
  const t0 = Date.now();
  await H.show(page, "recipes");
  await page.waitForFunction(ready, null, { timeout: 30000 });
  const took = Date.now() - t0;
  assert.ok(took < 1000, "recipe photos took " + took + "ms to show; they shouldn't wait for Google");
  assert.equal(sc.log.filter((l) => l.media === "get").length, 0, "recipe photos should come from the device");
  // and the full photo in the recipe opens from the device too
  await page.evaluate(() => recipeView(state.recipes[0]));
  await page.waitForFunction(() => { const i = document.getElementById("rv_photo"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 });
  await ctx.close();
});

// ---------------- Chores ----------------
async function kids(page) {
  await page.evaluate(() => {
    const mk = (name, color) => ({ id: "p_" + name.toLowerCase().split(" ")[0], name, color });
    state.people = [mk("Mommy", "#e88"), mk("Ava Smith", "#f80"), mk("Ben Smith", "#7c4"), mk("Cal", "#fc6")];
    state.people[0].parent = true; state.chores = []; save(); render();
  });
}

test("chores import: each chore goes to the kids it names (first name is enough), and importing twice adds nothing", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  const file = readFileSync(new URL("./fixtures/chores.json", import.meta.url), "utf8");
  const r = await page.evaluate((t) => importChoresText(t), file);
  assert.deepEqual(r, { added: 17, updated: 0, skipped: 0, unknown: [] });
  assert.equal(await page.evaluate(() => state.chores.find((c) => c.title === "Tidy Room").stars), 0, "tasks import with 0 stars");
  const per = await page.evaluate(() => Object.fromEntries(state.people.map((p) => [p.name.split(" ")[0], state.chores.filter((c) => c.personId === p.id).map((c) => c.title)])));
  assert.equal(per.Ben.length, 7);
  assert.equal(per.Ava.length, 5);
  assert.equal(per.Cal.length, 5);
  assert.equal(per.Mommy.length, 0);
  assert.ok(per.Ava.includes("Load dishwasher & wash dishes"));
  assert.equal(per.Ava.filter((t) => /lights out/i.test(t)).length, 1, "only one Lights out");
  assert.ok(!per.Ava.some((t) => /math/i.test(t)), "no extra math chore for Ava");
  assert.deepEqual(await page.evaluate((t) => importChoresText(t), file), { added: 0, updated: 0, skipped: 17, unknown: [] });
  // importing a changed file updates the chores they already have and keeps what's been ticked off
  const changed = await page.evaluate((t) => {
    const ts = todayStr(), tidy = state.chores.find((c) => c.personId === "p_ava" && c.title === "Tidy Room"); tidy.stars = 1; tidy.done = { [ts]: true };
    const r = importChoresText(t);
    return { r, stars: tidy.stars, done: tidy.done[ts] === true, n: state.chores.length };
  }, file);
  assert.deepEqual(changed, { r: { added: 0, updated: 1, skipped: 16, unknown: [] }, stars: 0, done: true, n: 17 });
  assert.deepEqual(await page.evaluate(() => importChoresText(JSON.stringify({ chores: [{ title: "Feed fish", who: ["Grandpa", "Cal"] }] }))), { added: 1, updated: 0, skipped: 0, unknown: ["Grandpa"] });
  assert.match((await page.evaluate(() => importChoresText("nope"))).error, /couldn.t be read/);
  await ctx.close();
});

test("chores import from the Chores tab: pick a file, see a summary", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  await H.show(page, "chores");
  await page.locator("#view-chores button", { hasText: "Import" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.click("#ci_file");
  await (await chooser).setFiles(new URL("./fixtures/chores.json", import.meta.url).pathname);
  await page.waitForFunction(() => /17 chores added/.test(document.querySelector("#ci_msg").innerText));
  assert.equal(await page.locator("#ci_file").innerText(), "Done");
  const accept = await page.evaluate(() => { let a = null; const orig = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { a = this.accept; }; document.getElementById("ci_file").textContent = ""; choreImportModal(); return new Promise((r) => setTimeout(() => { document.getElementById("ci_file").click(); HTMLInputElement.prototype.click = orig; r(a); }, 50)); });
  assert.match(accept, /\.txt/, "iPhones grey out .json files unless text files are allowed too (same as the recipe import)");
  assert.match(await page.locator("#view-chores").innerText(), /Math Drills/);
  await ctx.close();
});

test("starter chore set: a parent can remove, add and change chores, and the list is kept", async () => {
  const { page, ctx } = await hub("phone", { touch: true });
  await kids(page);
  await page.evaluate(() => choreStarterModal());
  await page.waitForSelector("#cs_rows .cst");   // the list is drawn just after the window opens
  const names = () => page.evaluate(() => [...document.querySelectorAll("#cs_rows .cst")].map((c) => c.closest("label").querySelector("span").firstChild.textContent));
  const before = await names();
  assert.ok(before.includes("Feed the pet"));
  // remove one: on a phone there's no ✕, you swipe the row left and tap Delete
  assert.equal(await page.locator("#cs_rows button[aria-label='Remove Feed the pet from the starter set']").isVisible(), false, "no ✕ on phones");
  await swipeRow(page, "Feed the pet", -120);
  await page.locator("#cs_rows button[aria-label='Delete Feed the pet']").click();
  assert.ok(!(await names()).includes("Feed the pet"));
  // add one
  await page.fill("#cs_new", "Practice Piano");
  await page.selectOption("#cs_often", "1,2,3,4,5");
  await page.fill("#cs_stars", "2");
  await page.click("#cs_add");
  assert.ok((await names()).includes("Practice Piano"));
  // change one
  await page.locator("#cs_rows button[aria-label='Change Make bed']").click();
  assert.equal(await page.inputValue("#cs_new"), "Make bed");
  assert.equal(await page.locator("#cs_add").innerText(), "Save");
  await page.fill("#cs_new", "Make bed & open curtains");
  await page.fill("#cs_stars", "3");
  await page.click("#cs_add");
  const saved = await page.evaluate(() => state.settings.choreStarters);
  assert.deepEqual(saved.find((x) => x[0] === "Make bed & open curtains"), ["Make bed & open curtains", [0, 1, 2, 3, 4, 5, 6], 3]);
  assert.deepEqual(saved.find((x) => x[0] === "Practice Piano"), ["Practice Piano", [1, 2, 3, 4, 5], 2]);
  assert.ok(!saved.some((x) => x[0] === "Make bed" || x[0] === "Feed the pet"));
  // the edited list is what opens next time, and only ticked chores are given out
  await page.evaluate(() => closeModal());
  await page.evaluate(() => choreStarterModal());
  await page.waitForSelector("#cs_rows .cst");   // the list is drawn just after the window opens
  assert.deepEqual(await names(), saved.map((x) => x[0]));
  await page.evaluate(() => { document.querySelectorAll("#cs_rows .cst").forEach((c) => { c.checked = /Piano/.test(c.closest("label").textContent); }); document.querySelectorAll(".csp").forEach((c) => { c.checked = c.value === "p_cal"; }); });
  await page.locator("#modal .actions .btn.primary").last().click();
  assert.deepEqual(await page.evaluate(() => state.chores.map((c) => [c.title, c.personId, c.stars])), [["Practice Piano", "p_cal", 2]]);
  // reset brings back the original list
  await page.evaluate(() => choreStarterModal());
  await page.waitForSelector("#cs_rows .cst");   // the list is drawn just after the window opens
  await page.click("#cs_reset");
  assert.ok((await names()).includes("Feed the pet"));
  assert.equal(await page.evaluate(() => state.settings.choreStarters), undefined);
  await ctx.close();
});

async function swipeRow(page, name, dx) {
  await page.evaluate(({ name, dx }) => {
    const row = [...document.querySelectorAll("#cs_rows .swfg")].find((r) => r.textContent.includes(name));
    const r = row.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const t = (cx) => new Touch({ identifier: 1, target: row, clientX: cx, clientY: y });
    row.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [t(x)], changedTouches: [t(x)] }));
    for (let k = 1; k <= 5; k++) row.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, touches: [t(x + dx * k / 5)], changedTouches: [t(x + dx * k / 5)] }));
    row.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [t(x + dx)] }));
  }, { name, dx });
  await page.waitForTimeout(250);
}

test("tasks (0 stars) show no star badge and earn nothing; chores show a roomy ⭐ 1 badge", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  await page.evaluate((t) => importChoresText(t), readFileSync(new URL("./fixtures/chores.json", import.meta.url), "utf8"));
  await H.show(page, "chores");
  const rows = await page.evaluate(() => [...document.querySelectorAll("#view-chores .item")].map((r) => r.innerText.replace(/\s+/g, " ")));
  const tidy = rows.find((r) => /Tidy Room/.test(r)), dish = rows.find((r) => /Load dishwasher/.test(r));
  assert.doesNotMatch(tidy, /⭐/, "a task has no star label: " + tidy);
  assert.match(dish, /⭐\s*1/);
  const pill = await page.evaluate(() => { const p = document.querySelector("#view-chores .starpill"), s = p.querySelector(".s").getBoundingClientRect(), r = p.getBoundingClientRect(); return { gap: parseFloat(getComputedStyle(p).columnGap), padL: parseFloat(getComputedStyle(p).paddingLeft), h: r.height, starInside: s.left >= r.left }; });
  assert.ok(pill.gap >= 3 && pill.padL >= 5, "the star badge needs breathing room between the star and the number");
  const bal = await page.evaluate(() => { const ts = todayStr(); state.chores.filter((c) => c.personId === "p_ava").forEach((c) => { c.done = { [ts]: true }; }); return starBalance("p_ava"); });
  assert.equal(bal, 2, "only the 2 chores earn stars");
  await H.show(page, "dash");
  const dashRows = await page.evaluate(() => [...document.querySelectorAll("#view-dash .cs")].map((e) => e.textContent));
  assert.ok(dashRows.includes("⭐1"), "Home shows a star badge for chores");
  const emptyShown = await page.evaluate(() => [...document.querySelectorAll("#view-dash .cs")].filter((e) => !e.textContent && e.getBoundingClientRect().width > 0).length);
  assert.equal(emptyShown, 0, "tasks show no empty badge on Home");
  await ctx.close();
});

test("task list bonus: finishing every task that day earns the bonus (only all of them), set in Settings", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  await page.evaluate((t) => importChoresText(t), readFileSync(new URL("./fixtures/chores.json", import.meta.url), "utf8"));
  const tick = (title) => page.evaluate((title) => { const c = state.chores.find((x) => x.personId === "p_ava" && x.title === title); toggleChore(c.id, todayStr()); }, title);
  const bal = () => page.evaluate(() => starBalance("p_ava"));
  await H.show(page, "chores");
  assert.match(await page.locator("#view-chores .taskbonus").first().innerText(), /Finish all 3 tasks today for a bonus\s*⭐\s*1\s*0\/3/);
  await tick("Tidy Room"); await tick("Practice Piano");
  assert.equal(await bal(), 0, "2 of 3 tasks: no bonus yet");
  await tick("Lights out 10:00 pm");
  assert.equal(await bal(), 1, "all 3 tasks: 1 bonus star");
  assert.match(await page.locator("#view-chores .taskbonus.got").first().innerText(), /All tasks done!/);
  await tick("Load dishwasher & wash dishes");
  assert.equal(await bal(), 2, "chores still earn their own star");
  await tick("Practice Piano");
  assert.equal(await bal(), 1, "unticking a task takes the bonus back");
  // the bonus is changed in Settings (parent)
  await H.show(page, "settings");
  await page.fill("#s_taskbonus", "3");
  await page.locator("#s_taskbonus").dispatchEvent("change");
  assert.equal(await page.evaluate(() => state.settings.taskBonus), 3);
  await tick("Practice Piano");
  assert.equal(await bal(), 4, "the new bonus applies: 1 chore star + 3 bonus");
  // Home shows it too
  await H.show(page, "dash");
  assert.match(await page.locator("#view-dash .taskbonus.got").first().innerText(), /All tasks done!\s*⭐\s*3/);
  // 0 turns it off
  await page.evaluate(() => { state.settings.taskBonus = 0; state.taskBonuses = {}; save(); render(); });
  assert.equal(await page.locator("#view-dash .taskbonus").count(), 0);
  await ctx.close();
});

test("Chores tab: + adds either a chore (with stars) or a task (no stars)", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  await H.show(page, "chores");
  const plus = page.locator("#view-chores button[aria-label='Add a chore or task']");
  assert.equal((await plus.innerText()).trim(), "+");
  // a task: no stars field, saved with 0 stars
  await plus.click();
  await page.click("#ak_task");
  assert.equal(await page.locator("#modal h3").innerText(), "New Task");
  assert.equal(await page.locator("#c_stars").isVisible(), false, "tasks have no stars");
  await page.fill("#c_title", "Brush teeth");
  await page.selectOption("#c_who", "p_ava");
  await page.locator("#modal .actions .btn.primary").last().click();
  // a chore: stars field, 1 by default
  await plus.click();
  await page.click("#ak_chore");
  assert.equal(await page.locator("#modal h3").innerText(), "New Chore");
  assert.equal(await page.inputValue("#c_stars"), "1");
  await page.fill("#c_title", "Feed the fish");
  await page.fill("#c_stars", "2");
  await page.selectOption("#c_who", "p_ava");
  await page.locator("#modal .actions .btn.primary").last().click();
  const got = await page.evaluate(() => state.chores.map((c) => [c.title, c.stars]));
  assert.deepEqual(got, [["Brush teeth", 0], ["Feed the fish", 2]]);
  // editing a task opens as a task; switching it to a chore brings back stars
  await page.evaluate(() => choreModal(state.chores[0]));
  assert.equal(await page.locator("#modal h3").innerText(), "Edit Task");
  await page.locator("#c_kind button[data-k='chore']").click();
  assert.equal(await page.locator("#c_stars").isVisible(), true);
  await page.locator("#modal .actions .btn.primary").last().click();
  assert.equal(await page.evaluate(() => state.chores[0].stars), 1);
  await ctx.close();
});

test("chores can be done up to twice a day, earning stars each time", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  // set up in the editor
  await page.evaluate(() => choreModal(null, "chore"));
  await page.fill("#c_title", "Wash dishes");
  await page.selectOption("#c_who", "p_ava");
  await page.locator("#c_times button[data-t='2']").click();
  await page.locator("#modal .actions .btn.primary").last().click();
  assert.equal(await page.evaluate(() => state.chores[0].perDay), 2);
  // ticking: 1/2, then done twice, then a third tap clears it
  await H.show(page, "chores");
  const chk = () => page.locator("#view-chores .item", { hasText: "Wash dishes" }).locator(".chk");
  const bal = () => page.evaluate(() => starBalance("p_ava"));
  assert.match(await page.locator("#view-chores .item", { hasText: "Wash dishes" }).innerText(), /up to 2× a day/);
  await chk().click();
  assert.equal(await chk().innerText(), "1/2");
  assert.equal(await bal(), 1);
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Wash dishes" }).count(), 0, "not finished after one");
  await chk().click();
  assert.equal(await chk().innerText(), "2/2");
  assert.equal(await bal(), 2, "a star each time");
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Wash dishes" }).count(), 1);
  await chk().click();
  assert.equal(await chk().innerText(), "");
  assert.equal(await bal(), 0, "tapping a finished one clears it");
  // Home shows the same
  await chk().click();
  await H.show(page, "dash");
  assert.equal(await page.locator("#view-dash .crow", { hasText: "Wash dishes" }).locator(".chk").innerText(), "1/2");
  // tasks get the option too; once-a-week chores don't
  await page.evaluate(() => choreModal(null, "task"));
  assert.equal(await page.locator("#c_timeswrap").isVisible(), true, "tasks can repeat in a day too");
  await page.evaluate(() => closeModal());
  await page.evaluate(() => choreModal(null, "chore"));
  await page.selectOption("#c_freq", "weekly");
  assert.equal(await page.locator("#c_timeswrap").isVisible(), false, "once a week: once only");
  await page.evaluate(() => closeModal());
  // the import file can set it
  const r = await page.evaluate((t) => { importChoresText(t); return state.chores.find((c) => c.personId === "p_ben" && /dishwasher/.test(c.title)).perDay; }, readFileSync(new URL("./fixtures/chores.json", import.meta.url), "utf8"));
  assert.equal(r, 2);
  await ctx.close();
});

test("one-time chores: show from their day until done, earn stars once, then drop off", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  await page.evaluate(() => choreModal(null, "chore"));
  await page.fill("#c_title", "Clean out the garage");
  await page.selectOption("#c_who", "p_ava");
  await page.selectOption("#c_freq", "once");
  assert.equal(await page.locator("#c_date").isVisible(), true);
  assert.equal(await page.locator("#c_timeswrap").isVisible(), false, "one-time chores are done once");
  assert.equal(await page.inputValue("#c_date"), await page.evaluate(() => todayStr()), "defaults to today");
  await page.fill("#c_stars", "3");
  await page.locator("#modal .actions .btn.primary").last().click();
  const c = await page.evaluate(() => state.chores[0]);
  assert.equal(c.freq, "once");
  const D = (n) => page.evaluate((n) => { const d = parseDate(todayStr()); d.setDate(d.getDate() + n); return fmtDate(d); }, n);
  const due = (n) => page.evaluate(async (ds) => choreDue(state.chores[0], ds), n);
  assert.equal(await due(await D(-1)), false, "not before its day");
  assert.equal(await due(await D(0)), true);
  assert.equal(await due(await D(2)), true, "still there later if nobody did it");
  // done today: a star payout once, ticked for the rest of today, gone tomorrow
  await H.show(page, "chores");
  await page.locator("#view-chores .item", { hasText: "Clean out the garage" }).locator(".chk").click();
  assert.equal(await page.evaluate(() => starBalance("p_ava")), 3);
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Clean out the garage" }).count(), 1);
  assert.equal(await due(await D(1)), false, "done, so not tomorrow");
  await page.evaluate(() => { const ds = Object.keys(state.chores[0].done)[0]; const d = parseDate(ds); d.setDate(d.getDate() - 1); state.chores[0].done = { [fmtDate(d)]: true }; save(); render(); });
  assert.equal(await page.locator("#view-chores .item", { hasText: "Clean out the garage" }).count(), 0, "finished on an earlier day: off the list");
  assert.equal(await page.evaluate(() => starBalance("p_ava")), 3, "but the stars stay");
  // a future one shows in the list as not today, labelled with its day
  await page.evaluate((ds) => { state.chores.push({ id: "f1", title: "Pack for camp", personId: "p_ava", stars: 1, freq: "once", date: ds, days: [0, 1, 2, 3, 4, 5, 6], done: {}, doneBy: {} }); save(); render(); }, await D(3));
  assert.match(await page.locator("#view-chores .item", { hasText: "Pack for camp" }).innerText(), /not today[\s\S]*One time/);
  await ctx.close();
});

test("up for grabs: a weekly chore can be done a set number of times, any days; daily ones work too", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  // set up in the editor: Anyone, once a week ×3
  await page.evaluate(() => choreModal(null, "chore"));
  await page.fill("#c_title", "Vacuum the stairs");
  await page.selectOption("#c_who", "open");
  await page.selectOption("#c_freq", "weekly");
  assert.equal(await page.locator("#c_perweek").isVisible(), true);
  assert.equal(await page.locator("#c_timeswrap").isVisible(), false);
  await page.selectOption("#c_perweek", "3");
  await page.locator("#modal .actions .btn.primary").last().click();
  assert.equal(await page.evaluate(() => state.chores[0].perWeek), 3);
  // claims on different days of the same week (Wed Sep 30 is the test's today)
  const claim = async (ds, who) => {
    await page.evaluate((ds) => claimOpenChore(state.chores[0].id, ds), ds);
    await page.waitForFunction((who) => { const b = document.querySelector('#claim_ppl [data-p="' + who + '"]'); return b && b.onclick; }, who);   // wired just after it opens
    await page.evaluate((who) => document.querySelector('#claim_ppl [data-p="' + who + '"]').click(), who);
  };
  await claim("2026-09-27", "p_ava");   // Sunday
  await claim("2026-09-29", "p_ben");   // Tuesday
  await H.show(page, "chores");
  const row = () => page.locator("#view-chores .item", { hasText: "Vacuum the stairs" });
  assert.match(await row().innerText(), /3× a week, any days · 2\/3 this week/);
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Vacuum the stairs" }).count(), 0, "still open today");
  await claim("2026-09-30", "p_cal");
  assert.match(await row().innerText(), /3\/3 this week/);
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Vacuum the stairs" }).count(), 1);
  assert.deepEqual(await page.evaluate(() => ["p_ava", "p_ben", "p_cal"].map((p) => starBalance(p))), [1, 1, 1], "each claim earns its stars");
  // a fourth claim this week isn't allowed; next week opens again
  await page.evaluate(() => claimOpenChore(state.chores[0].id, "2026-10-01"));
  assert.match(await page.locator("#modal").innerText(), /done 3 times this week already/);
  await page.evaluate(() => closeModal());
  assert.equal(await page.evaluate(() => choreDoneKey(state.chores[0], "2026-10-04", true)), null, "Sunday starts fresh");
  // a kid's own weekly chore works the same way
  await page.evaluate(() => { state.chores.push({ id: "pw", title: "Practice violin", personId: "p_ava", stars: 1, freq: "weekly", perWeek: 2, days: [0, 1, 2, 3, 4, 5, 6], done: {}, doneBy: {} }); });
  await page.evaluate(() => { toggleChore("pw", "2026-09-28"); toggleChore("pw", "2026-09-30"); toggleChore("pw", "2026-10-01"); });
  assert.deepEqual(await page.evaluate(() => Object.keys(state.chores.find((c) => c.id === "pw").done).sort()), ["2026-09-28", "2026-09-30"], "at most twice that week");
  // and up-for-grabs chores can still be every day
  await page.evaluate(() => { state.chores.push({ id: "od", title: "Feed the fish", personId: "open", stars: 1, freq: "daily", days: [0, 1, 2, 3, 4, 5, 6], done: {}, doneBy: {} }); save(); render(); });
  assert.match(await page.locator("#view-chores .item", { hasText: "Feed the fish" }).innerText(), /Every day/);
  await ctx.close();
});

test("repeats: every day, certain days, weekly, custom (every few days or weeks) and one time", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  const save = () => page.locator("#modal .actions .btn.primary").last().click();
  const open = async (title) => { await page.evaluate(() => choreModal(null, "chore")); await page.waitForFunction(() => document.getElementById("c_freq").onchange); await page.fill("#c_title", title); await page.selectOption("#c_who", "p_ava"); };
  const last = () => page.evaluate(() => state.chores[state.chores.length - 1]);
  const due = (ds) => page.evaluate((ds) => choreDue(state.chores[state.chores.length - 1], ds), ds);
  // certain days, with the Weekdays / Weekends shortcuts
  await open("Pack lunch");
  await page.selectOption("#c_freq", "days");
  await page.click(".dpre[data-p='0,6']");
  await page.locator("#c_days .dchip[data-d='3']").click();   // + Wednesday
  await save();
  assert.deepEqual((await last()).days.sort(), [0, 3, 6]);
  assert.equal(await due("2026-09-30"), true);   // Wed
  assert.equal(await due("2026-10-01"), false);  // Thu
  // custom: every 3 days from a start date
  await open("Water the plants");
  await page.selectOption("#c_freq", "custom");
  assert.equal(await page.locator("#c_cdayswrap").isVisible(), false, "days only for weeks");
  await page.selectOption("#c_every", "3");
  await page.selectOption("#c_unit", "day");
  await page.fill("#c_start", "2026-09-28");
  await save();
  assert.deepEqual(await page.evaluate(() => { const c = state.chores[state.chores.length - 1]; return [c.freq, c.every, c.unit, c.start]; }), ["custom", 3, "day", "2026-09-28"]);
  assert.deepEqual(await Promise.all(["2026-09-27", "2026-09-28", "2026-09-29", "2026-10-01", "2026-10-04"].map(due)), [false, true, false, true, true]);
  assert.equal(await page.evaluate(() => choreLabel(state.chores[state.chores.length - 1])), "Every 3 days");
  // custom: every 2 weeks on Mon and Thu
  await open("Change bed sheets");
  await page.selectOption("#c_freq", "custom");
  await page.selectOption("#c_every", "2");
  await page.selectOption("#c_unit", "week");
  assert.equal(await page.locator("#c_cdayswrap").isVisible(), true);
  await page.evaluate(() => document.querySelectorAll("#c_cdays .dchip.on").forEach((b) => b.click()));
  await page.locator("#c_cdays .dchip[data-d='1']").click();
  await page.locator("#c_cdays .dchip[data-d='4']").click();
  await page.fill("#c_start", "2026-09-28");
  await save();
  assert.equal(await page.evaluate(() => choreLabel(state.chores[state.chores.length - 1])), "Every 2 weeks · Mon Thu");
  assert.deepEqual(await Promise.all(["2026-09-28", "2026-10-01", "2026-10-05", "2026-10-08", "2026-10-12", "2026-10-13"].map(due)), [true, true, false, false, true, false]);
  // editing opens with the same choices
  await page.evaluate(() => choreModal(state.chores[state.chores.length - 1]));
  await page.waitForFunction(() => document.getElementById("c_freq").onchange);
  assert.deepEqual(await page.evaluate(() => [c_freq.value, c_every.value, c_unit.value, [...document.querySelectorAll("#c_cdays .dchip.on")].map((b) => +b.dataset.d)]), ["custom", "2", "week", [1, 4]]);
  await page.evaluate(() => closeModal());
  // day chips: single letters in a row on a phone
  await page.evaluate(() => choreModal(null, "chore"));
  await page.selectOption("#c_freq", "days");
  const chips = await page.evaluate(() => { const bs = [...document.querySelectorAll("#c_days .dchip")]; return { text: bs.map((b) => b.innerText.trim()).join(""), rows: new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))).size }; });
  assert.equal(chips.text, "SMTWTFS");
  assert.equal(chips.rows, 1, "all seven days on one line");
  await ctx.close();
});

test("repeats: day chips show short names on a tablet", async () => {
  const { page, ctx } = await hub("tabletLandscape");
  await page.evaluate(() => choreModal(null, "chore"));
  await page.selectOption("#c_freq", "days");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#c_days .dchip")].map((b) => b.innerText.trim()).join(" ")), "Sun Mon Tue Wed Thu Fri Sat");
  await ctx.close();
});

test("up to 3 times a day: for a kid's chore, a task, and an up-for-grabs chore claimed by different kids", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  const ts = await page.evaluate(() => todayStr());
  // a kid's own chore, 3 times a day
  await page.evaluate(() => choreModal(null, "chore"));
  await page.waitForFunction(() => document.querySelector("#c_times button[data-t='3']"));
  await page.fill("#c_title", "Dishes");
  await page.selectOption("#c_who", "p_ava");
  await page.locator("#c_times button[data-t='3']").click();
  await page.locator("#modal .actions .btn.primary").last().click();
  assert.equal(await page.evaluate(() => state.chores[0].perDay), 3);
  await H.show(page, "chores");
  const chk = () => page.locator("#view-chores .item", { hasText: "Dishes" }).locator(".chk");
  for (const want of ["1/3", "2/3", "3/3"]) { await chk().click(); assert.equal(await chk().innerText(), want); }
  assert.equal(await page.evaluate(() => starBalance("p_ava")), 3, "a star each time");
  await chk().click();
  assert.equal(await page.evaluate(() => starBalance("p_ava")), 0, "a fourth tap clears it");
  // a task done 3 times a day only counts for the task bonus once all 3 are done
  await page.evaluate((ts) => { state.chores.push({ id: "t3", title: "Brush teeth", personId: "p_ben", stars: 0, perDay: 3, freq: "daily", days: [0, 1, 2, 3, 4, 5, 6], done: {}, doneBy: {} }); }, ts);
  const benBal = () => page.evaluate(() => starBalance("p_ben"));
  await page.evaluate((ts) => { toggleChore("t3", ts); toggleChore("t3", ts); }, ts);
  assert.equal(await benBal(), 0, "2 of 3: no bonus yet");
  await page.evaluate((ts) => toggleChore("t3", ts), ts);
  assert.equal(await benBal(), 1, "all 3 done: task bonus");
  // up for grabs, 3 times a day, claimed by different kids
  await page.evaluate(() => { state.chores.push({ id: "o3", title: "Empty the dishwasher", personId: "open", stars: 1, perDay: 3, freq: "daily", days: [0, 1, 2, 3, 4, 5, 6], done: {}, doneBy: {} }); save(); render(); });
  const claim = async (who) => {
    await page.evaluate((ts) => claimOpenChore("o3", ts), ts);
    await page.waitForFunction((who) => { const b = document.querySelector('#claim_ppl [data-p="' + who + '"]'); return b && b.onclick; }, who);
    await page.evaluate((who) => document.querySelector('#claim_ppl [data-p="' + who + '"]').click(), who);
  };
  await claim("p_ava"); await claim("p_cal");
  const row = () => page.locator("#view-chores .item", { hasText: "Empty the dishwasher" });
  assert.match(await row().innerText(), /Ava Smith, Cal/);
  assert.equal(await row().locator(".chk").innerText(), "2/3");
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Empty the dishwasher" }).count(), 0);
  await claim("p_ava");
  assert.equal(await page.locator("#view-chores .item.done", { hasText: "Empty the dishwasher" }).count(), 1);
  assert.deepEqual(await page.evaluate(() => [starBalance("p_ava"), starBalance("p_cal")]), [2, 1], "each claim earns its stars");
  // a fourth tap offers to undo the last claim
  await page.evaluate((ts) => claimOpenChore("o3", ts), ts);
  assert.match(await page.locator("#modal").innerText(), /done 3 times today/);
  await page.locator("#modal .actions .btn.primary").last().click();
  assert.deepEqual(await page.evaluate((ts) => claimsOn(state.chores.find((c) => c.id === "o3"), ts), ts), ["p_ava", "p_cal"]);
  assert.equal(await page.evaluate(() => starBalance("p_ava")), 1);
  await ctx.close();
});

test("task list bonus setting is only for parents", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { setPin("2468"); lockParent(); });
  await H.show(page, "settings");
  assert.equal(await page.locator("#s_taskbonus").count(), 0, "hidden while parent settings are locked");
  await page.evaluate(() => { unlockParent(); renderSettings(); });
  assert.equal(await page.locator("#s_taskbonus").count(), 1);
  await ctx.close();
});

test("starter chore set on a phone: a short swipe snaps back; a swipe left shows Delete; edit mode has Delete too", async () => {
  const { page, ctx } = await hub("phone", { touch: true });
  await kids(page);
  await page.evaluate(() => choreStarterModal());
  await page.waitForSelector("#cs_rows .cst");
  const has = (n) => page.evaluate((n) => choreStarters(false).some((x) => x[0] === n), n);
  const del = (n) => page.locator(`#cs_rows button[aria-label='Delete ${n}']`);
  await swipeRow(page, "Set the table", -20);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#cs_rows .swfg")].find((r) => r.textContent.includes("Set the table")).style.transform), "", "a small drag snaps back");
  await swipeRow(page, "Set the table", -120);
  assert.equal(await page.evaluate(() => { const d = [...document.querySelectorAll("#cs_rows .swdel")].find((b) => b.getAttribute("aria-label") === "Delete Set the table"), r = d.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === d; }), true, "the Delete button is uncovered and tappable");
  await del("Set the table").click();
  assert.equal(await has("Set the table"), false);
  // edit mode: Delete this chore
  await page.locator("#cs_rows button[aria-label='Change Pack school bag']").click();
  assert.equal(await page.locator("#cs_del").isVisible(), true);
  await page.click("#cs_del");
  assert.equal(await has("Pack school bag"), false);
  assert.equal(await page.locator("#cs_del").isVisible(), false, "edit mode closes after deleting");
  assert.equal(await page.locator("#cs_add").innerText(), "Add");
  // Cancel leaves edit mode without changing anything
  await page.locator("#cs_rows button[aria-label='Change Make bed']").click();
  await page.click("#cs_cancel");
  assert.equal(await has("Make bed"), true);
  assert.equal(await page.inputValue("#cs_new"), "");
  await ctx.close();
});

test("starter chore set on a tablet: the ✕ deletes, and swiping works too", async () => {
  const { page, ctx } = await hub("tabletLandscape", { touch: true });
  await kids(page);
  await page.evaluate(() => choreStarterModal());
  await page.waitForSelector("#cs_rows .cst");
  const has = (n) => page.evaluate((n) => choreStarters(false).some((x) => x[0] === n), n);
  await page.locator("#cs_rows button[aria-label='Remove Feed the pet from the starter set']").click();
  assert.equal(await has("Feed the pet"), false);
  await swipeRow(page, "Make bed", -120);
  await page.locator("#cs_rows button[aria-label='Delete Make bed']").click();
  assert.equal(await has("Make bed"), false);
  await ctx.close();
});

test("chore stars: 1 by default, earned per completion whatever the frequency", async () => {
  const { page, ctx } = await hub("phone");
  await kids(page);
  const r = await page.evaluate(() => {
    const starters = choreStarters(false).concat(choreStarters(true)).map((x) => x[2]);
    choreModal(); const def = document.getElementById("c_stars").value; closeModal();
    const imp = importChoresText(JSON.stringify({ chores: [{ title: "X", who: ["Ava"] }] }));
    const impStars = state.chores.find((c) => c.title === "X").stars;
    // Ava: daily chore done 3 days, certain-days chore done twice, weekly chore done once; Ben claims an open chore twice
    const D = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return fmtDate(d); };
    state.chores = [
      { id: "a", title: "Daily", personId: "p_ava", stars: 1, days: [0, 1, 2, 3, 4, 5, 6], freq: "daily", done: { [D(0)]: true, [D(1)]: true, [D(2)]: true }, doneBy: {} },
      { id: "b", title: "Mon Thu", personId: "p_ava", stars: 1, days: [1, 4], freq: "days", done: { [D(3)]: true, [D(6)]: true }, doneBy: {} },
      { id: "c", title: "Weekly", personId: "p_ava", stars: 1, days: [0, 1, 2, 3, 4, 5, 6], freq: "weekly", done: { [D(0)]: true }, doneBy: {} },
      { id: "d", title: "Open", personId: "open", stars: 1, days: [0, 1, 2, 3, 4, 5, 6], freq: "daily", done: {}, doneBy: { [D(0)]: "p_ben", [D(1)]: "p_ben" } },
    ];
    return { starters, def, impStars, ava: starBalance("p_ava"), ben: starBalance("p_ben") };
  });
  assert.ok(r.starters.every((n) => n === 1), "every starter chore is worth 1 star");
  assert.equal(r.def, "1", "a new chore starts at 1 star");
  assert.equal(r.impStars, 1, "imported chores without stars get 1");
  assert.equal(r.ava, 6, "3 daily + 2 certain-days + 1 weekly completions = 6 stars");
  assert.equal(r.ben, 2, "each up-for-grabs completion earns its stars");
  await ctx.close();
});

test("starter chore set: one parent's edits show up on the other parent's device", async () => {
  assert.doesNotMatch(HTML.match(/var DEVICE_LOCAL=\[[^\]]*\]/)[0], /choreStarters/, "the starter sets must not be kept to one device");
  const sc = H.fakeScript();   // the family's Google Script, shared by both devices
  const join = (url) => { localStorage.setItem("familyHub.joined", url); };
  const a = await H.openHub("phone", { script: sc, before: `(${join})("${H.SCRIPT_URL}")` });
  const b = await H.openHub("tabletLandscape", { script: sc, before: `(${join})("${H.SCRIPT_URL}")` });
  for (const d of [a, b]) await d.page.evaluate((url) => { state.settings.sync = { gasUrl: url, passphrase: "family pw" }; persistLocalOnly(); }, H.SCRIPT_URL);
  // parent A edits both starter sets a little later
  await a.page.clock.setFixedTime(new Date(new Date(H.NOW).getTime() + 3600e3));
  await a.page.evaluate(() => {
    const l = choreStarters(false).filter((x) => x[0] !== "Feed the pet"); l.push(["Practice Piano", [1, 2, 3, 4, 5], 1]); saveChoreStarters(false, l);
    saveChoreStarters(true, [["Rake leaves", [6], 1]]);
  });
  await a.page.waitForTimeout(2500);   // pushes 1.5 s after a change
  assert.ok(sc.record, "device A should have uploaded the change");
  // parent B's device picks it up at its next sync
  await b.page.evaluate(() => cloudPull(false, false));
  await b.page.waitForFunction(() => Array.isArray(state.settings.choreStarters), null, { timeout: 5000 });
  const got = await b.page.evaluate(() => ({ main: choreStarters(false).map((x) => x[0]), open: choreStarters(true).map((x) => x[0]) }));
  assert.ok(got.main.includes("Practice Piano"));
  assert.ok(!got.main.includes("Feed the pet"));
  assert.deepEqual(got.open, ["Rake leaves"]);
  await a.ctx.close(); await b.ctx.close();
});

// ---------------- Parent PIN and new devices ----------------
test("Parent PIN unlocks as soon as the right digits are typed (no Enter key on phone keypads)", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { setPin("2468"); lockParent(); window.__ok = 0; parentGate(() => { window.__ok++; }); });
  await page.locator("#pin_in").pressSequentially("246");
  assert.equal(await page.evaluate(() => window.__ok), 0);
  await page.locator("#pin_in").pressSequentially("8");
  assert.equal(await page.evaluate(() => [window.__ok, parentUnlocked, document.querySelector("#modalBg").classList.contains("show")]).then(String), "1,true,false");
  await ctx.close();
});

test("Parent PIN: Enter works, and a wrong PIN is refused", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { setPin("2468"); lockParent(); window.__ok = 0; parentGate(() => { window.__ok++; }); });
  await page.locator("#pin_in").fill("1111");
  await page.locator("#pin_in").press("Enter");
  assert.match(await page.locator("#pin_err").innerText(), /Wrong PIN/);
  await page.locator("#pin_in").fill("2468");   // unlocks as it's typed...
  await page.evaluate(() => document.getElementById("pin_in").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })));   // ...then Enter
  assert.equal(await page.evaluate(() => window.__ok), 1, "unlocking by typing and then pressing Enter should only act once");
  await page.evaluate(() => { lockParent(); window.__ok = 0; parentGate(() => { window.__ok++; }); });
  await page.locator("#pin_in").evaluate((i) => { i.value = "2468"; });   // a PIN put in without typing (e.g. pasted)
  await page.locator("#pin_in").press("Enter");
  assert.equal(await page.evaluate(() => window.__ok), 1, "Enter unlocks");
  await ctx.close();
});

test("Set Parent PIN: Enter moves to Confirm, then saves", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => setPinModal());
  await page.locator("#np1").fill("1357");
  await page.locator("#np1").press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "np2");
  await page.locator("#np2").fill("1357");
  await page.locator("#np2").press("Enter");
  assert.equal(await page.evaluate(() => [hasPin(), verifyPin("1357")]).then(String), "true,true");
  await ctx.close();
});

test("a kid's device that joined the family doesn't see First-time Setup or a prompt to set a PIN", async () => {
  const { page, ctx } = await hub("tabletLandscape");
  await page.evaluate(() => { setPin("2468"); lockParent(); });
  await H.show(page, "settings");
  const t = await page.locator("#view-settings").innerText();
  assert.doesNotMatch(t, /First-time Setup/);
  assert.doesNotMatch(t, /Set Parent PIN/);
  await ctx.close();
});

test("a brand-new device offers to join an existing family", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "settings");
  for (const id of ["#ft_url", "#ft_pass", "#ft_go"]) assert.equal(await page.locator(id).count(), 1, id);
  await page.click("#ft_go");
  assert.match(await page.locator("#ft_go ~ #sync_result").innerText(), /script\.google\.com/);
  await ctx.close();
});

test("joining: a typed script address is tidied, and failures say what to fix", async () => {
  const { page, ctx } = await hub("phone");
  const clean = await page.evaluate(() => [
    cleanScriptUrl("  script.google.com/macros/s/AKfycbx_abc-123/exec  "),
    cleanScriptUrl("http://script.google.com/macros/s/AKfycb X12/exec?foo=1"),
    cleanScriptUrl("https://script.google.com/macros/s/AKfycbz/exec/"),
  ]);
  assert.deepEqual(clean, [
    "https://script.google.com/macros/s/AKfycbx_abc-123/exec",
    "https://script.google.com/macros/s/AKfycbX12/exec",
    "https://script.google.com/macros/s/AKfycbz/exec",
  ]);
  const long = "AKfycb" + "x".repeat(66);
  // the address can't be reached (wrong letter): plain-words advice, not the old "Bin ID/key" message
  await page.route("**/macros/s/" + long + "/exec**", (r) => r.abort());
  await H.show(page, "settings");
  await page.fill("#ft_url", " script.google.com/macros/s/" + long + "/exec ");
  await page.fill("#ft_pass", "family pw");
  await page.click("#ft_go");
  await page.waitForFunction(() => !/Connecting/.test(document.querySelector("#ft_go ~ #sync_result").textContent));
  const msg = await page.locator("#ft_go ~ #sync_result").innerText();
  assert.match(msg, /one wrong letter/);
  assert.doesNotMatch(msg, /Bin ID/);
  assert.equal(await page.inputValue("#ft_url"), "https://script.google.com/macros/s/" + long + "/exec", "the field shows the tidied address");
  // other mistakes get their own advice
  const why = await page.evaluate(() => [
    (state.settings.sync.gasUrl = "https://script.google.com/macros/s/AKfycbshort/exec", syncProblem({ netFail: true })),
    (state.settings.sync.gasUrl = "https://script.google.com/macros/s/" + "A".repeat(70) + "/dev", syncProblem({ netFail: true })),
  ]);
  assert.match(why[0], /too short/);
  assert.match(why[1], /test address/);
  await ctx.close();
});

// ---------------- Adding a device with a QR code ----------------
const LONG_URL = "https://script.google.com/macros/s/AKfycb" + "Xy9_-".repeat(13) + "abc/exec";

// a fake camera that films a picture of the QR code drawn by the hub itself
async function fakeCameraShowing(page, svgFn) {
  await page.evaluate(async (svg) => {
    const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const cv = document.createElement("canvas"); cv.width = 640; cv.height = 480;
    const g = cv.getContext("2d");
    const draw = () => { g.fillStyle = "#777"; g.fillRect(0, 0, 640, 480); g.drawImage(img, 170, 90, 300, 300); };
    draw(); setInterval(draw, 100);
    window.__cameraStopped = false;
    navigator.mediaDevices.getUserMedia = async () => { const st = cv.captureStream(10); st.getTracks().forEach((t) => { const s = t.stop.bind(t); t.stop = () => { window.__cameraStopped = true; s(); }; }); return st; };
  }, await page.evaluate(svgFn));
}

test("a connected device shows a QR code with the script address (not the passphrase)", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate((u) => { state.settings.sync = { gasUrl: u, passphrase: "secret family words" }; persistLocalOnly(); }, LONG_URL);
  await H.show(page, "settings");
  await page.locator("#view-settings .card", { hasText: "Add a device" }).locator("button", { hasText: "Show QR code" }).click();
  assert.equal(await page.locator("#modal svg.qrsvg").count(), 1);
  assert.ok(+(await page.locator("#modal svg.qrsvg").getAttribute("data-modules")) >= 21);
  const text = await page.locator("#modal").innerText();
  assert.doesNotMatch(text, /secret family words/);
  assert.match(text, /passphrase/i, "reminds them to type the passphrase on the new device");
  await ctx.close();
});

test("a new device scans the QR code with its camera and fills in the script address", async () => {
  // GitHub's test machines have internet, so there the real QR reader reads the hub's own QR code end to end.
  // Without internet, a stand-in reader checks the rest of the flow.
  const online = !!process.env.CI;
  const { page, ctx } = await hub("tabletLandscape", { allow: online ? ["https://cdn.jsdelivr.net/"] : [] });
  if (!online) await page.route("https://cdn.jsdelivr.net/**", (r) => r.fulfill({ contentType: "text/javascript", body: `window.jsQR = function () { return { data: ${JSON.stringify(LONG_URL)} }; };` }));
  await page.evaluate(() => { delete window.BarcodeDetector; });
  await fakeCameraShowing(page, `qrSvg(${JSON.stringify(LONG_URL)})`);
  await H.show(page, "settings");
  await page.click("#ft_scan");
  await page.waitForFunction(() => document.getElementById("ft_url").value, null, { timeout: 15000 });
  assert.equal(await page.inputValue("#ft_url"), LONG_URL);
  assert.equal(await page.evaluate(() => document.querySelector("#modalBg").classList.contains("show")), false, "the scanner closes");
  assert.equal(await page.evaluate(() => window.__cameraStopped), true, "the camera is turned off");
  assert.match(await page.locator("#ft_go ~ #sync_result").innerText(), /passphrase/);
  assert.equal(await page.evaluate(() => document.activeElement.id), "ft_pass");
  await ctx.close();
});

test("QR scanning: other QR codes are ignored, closing stops the camera, and no camera explains what to turn on", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { window.BarcodeDetector = class { static getSupportedFormats() { return Promise.resolve(["qr_code"]); } detect() { return Promise.resolve([{ rawValue: "https://example.com/not-ours" }]); } }; });
  await fakeCameraShowing(page, `qrSvg("https://example.com/not-ours")`);
  await page.evaluate(() => scanQrModal(() => { window.__got = true; }));
  await page.waitForFunction(() => /isn.t a Family Hub code/.test(document.getElementById("qr_msg").textContent), null, { timeout: 5000 });
  await page.evaluate(() => closeModal());
  assert.equal(await page.evaluate(() => [window.__cameraStopped, !!window.__got]).then(String), "true,false");
  // an older tablet browser that refuses the "back camera" request still gets a camera
  await page.evaluate(() => { const real = navigator.mediaDevices.getUserMedia; let first = true; window.__asks = 0;
    navigator.mediaDevices.getUserMedia = (c) => { window.__asks++; if (first) { first = false; const e = new Error("facingMode"); e.name = "OverconstrainedError"; return Promise.reject(e); } return real(c); };
    scanQrModal(() => {}); });
  await page.waitForFunction(() => /isn.t a Family Hub code|Hold the QR/.test(document.getElementById("qr_msg").textContent), null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__asks), 2, "it retried with any camera");
  await page.evaluate(() => closeModal());
  // when the camera fails, its own error is shown so we can tell what went wrong
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => { const e = new Error("Could not start video source"); e.name = "NotReadableError"; return Promise.reject(e); }; scanQrModal(() => {}); });
  await page.waitForFunction(() => /Camera said/.test(document.getElementById("qr_msg").textContent), null, { timeout: 5000 });
  assert.match(await page.locator("#qr_msg").innerText(), /NotReadableError Could not start video source/);
  await page.evaluate(() => closeModal());
  // a browser with no camera access (Fully Kiosk without Enable Webcam Access)
  await page.evaluate(() => { Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true }); scanQrModal(() => {}); });
  assert.match(await page.locator("#qr_msg").innerText(), /Enable Webcam Access/);
  await ctx.close();
});

test("a new device never overwrites the family's data before it has joined", async () => {
  const sc = H.fakeScript();
  const { page, ctx } = await hub("phone", { script: sc });
  await page.evaluate((url) => { state.settings.sync = { gasUrl: url, passphrase: "pw" }; persistLocalOnly(); localStorage.removeItem("familyHub.joined"); }, H.SCRIPT_URL);
  sc.log.length = 0;
  await page.evaluate(() => { state.title = "Changed on new device"; save(); return cloudPush(); });
  await page.waitForTimeout(300);
  assert.equal(sc.log.filter((l) => l.method === "POST").length, 0, "no upload until the device has joined");
  await ctx.close();
});

// ---------------- Photos ----------------
test("photo delete buttons only appear in parent mode", async () => {
  const { page, ctx } = await hub("tabletLandscape");
  await page.evaluate(() => {
    setPin("2468"); lockParent();
    const m = { priv: true, id: "fhm_x", type: "image", mime: "image/jpeg", parts: 1, thumb: false, added: 1, kind: "", orient: "l", url: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", thumbUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" };
    privItems[m.id] = m; privList = [m]; privListAt = Date.now();
    mediaReady = () => true;
  });
  await H.show(page, "photos");
  assert.equal(await page.locator(".phdel").count(), 0, "kids shouldn't see delete buttons");
  await page.evaluate(() => { unlockParent(); renderPhotos(); });
  assert.equal(await page.locator(".phdel").count(), 1, "parents should");
  await ctx.close();
});

test("slideshow videos play muted; the speaker button turns sound on without ending the slideshow", async () => {
  const { page, ctx } = await hub("tabletLandscape");
  await page.evaluate(async () => {
    // a 2-second test video
    const cv = document.createElement("canvas"); cv.width = 160; cv.height = 90; const g = cv.getContext("2d");
    const rec = new MediaRecorder(cv.captureStream(15), { mimeType: "video/webm" }), parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    let t = 0; const iv = setInterval(() => { g.fillStyle = "hsl(" + (t++ * 20) + ",70%,50%)"; g.fillRect(0, 0, 160, 90); }, 60);
    rec.start(); await new Promise((r) => setTimeout(r, 2000)); rec.stop(); await new Promise((r) => (rec.onstop = r)); clearInterval(iv);
    const url = URL.createObjectURL(new Blob(parts, { type: "video/webm" }));
    mediaCache = [{ type: "video", url }, { type: "video", url }];
    saverSound = false; document.getElementById("saver").classList.add("show"); slideIdx = 0; showSlide();
  });
  const st = () => page.evaluate(() => { const v = document.querySelector("#saver video"), b = document.querySelector("#saver .sndbtn"); return { muted: v.muted, label: b.getAttribute("aria-label"), shown: document.getElementById("saver").classList.contains("show") }; });
  assert.deepEqual(await st(), { muted: true, label: "Sound on", shown: true }, "starts muted");
  await page.click("#saver .sndbtn");
  assert.deepEqual(await st(), { muted: false, label: "Sound off", shown: true }, "sound on, slideshow still running");
  // the next video keeps the choice (unless the browser insists on muted autoplay, and then the button says so)
  await page.evaluate(() => showSlide());
  const next = await st();
  assert.equal(next.label, next.muted ? "Sound on" : "Sound off");
  // tapping anywhere else ends the slideshow
  await page.mouse.click(200, 400);
  assert.equal(await page.evaluate(() => document.getElementById("saver").classList.contains("show")), false);
  // a new slideshow starts muted again
  await page.evaluate(() => { fetchDriveMedia = () => Promise.resolve([]); startSaver(); });
  assert.equal(await page.evaluate(() => saverSound), false);
  await ctx.close();
});

async function makeTestVideo(page, seconds = 2) {
  return page.evaluate(async (seconds) => {
    const cv = document.createElement("canvas"); cv.width = 320; cv.height = 180; const g = cv.getContext("2d");
    const rec = new MediaRecorder(cv.captureStream(15), { mimeType: "video/webm" }), parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    let t = 0; const iv = setInterval(() => { g.fillStyle = t < 3 ? "#000" : "hsl(" + (t * 25) + ",70%,55%)"; g.fillRect(0, 0, 320, 180); t++; }, 60);   // starts black, like many phone videos
    rec.start(); await new Promise((r) => setTimeout(r, seconds * 1000)); rec.stop(); await new Promise((r) => (rec.onstop = r)); clearInterval(iv);
    window.__vid = new File(parts, "clip.webm", { type: "video/webm" });
  }, seconds);
}

test("videos get a thumbnail when added (skipping a black first frame)", async () => {
  const { page, ctx } = await hub("tabletLandscape");
  await makeTestVideo(page);
  const r = await page.evaluate(async () => { const p = await prepFile(window.__vid); if (!p.thumb) return null;
    const im = await createImageBitmap(p.thumb), c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d"); g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return { w: p.meta.w, brightness: s / (d.length / 4) }; });
  assert.ok(r, "a thumbnail was made");
  assert.equal(r.w, 320);
  assert.ok(r.brightness > 60, "the thumbnail isn't the black opening frame (" + Math.round(r.brightness) + ")");
  await ctx.close();
});

test("videos added without a thumbnail get one in the background, for every device", async () => {
  const sc = H.fakeScript();
  const { page, ctx } = await H.openHub("tabletLandscape", { script: sc, before: `localStorage.setItem("familyHub.joined", ${JSON.stringify(H.SCRIPT_URL)})` });
  await page.evaluate((url) => { state.settings.sync = { gasUrl: url, passphrase: "pw" }; state.settings.mediaStore = "save"; persistLocalOnly(); }, H.SCRIPT_URL);
  await makeTestVideo(page);
  // an older upload: the video went up with no thumbnail
  const id = await page.evaluate(async () => uploadPrepared({ blob: window.__vid, thumb: null, meta: { type: "video", mime: "video/webm", w: 0, h: 0 } }, () => {}));
  assert.equal(sc.store.has(id + "|t"), false);
  await page.evaluate(async () => { privListAt = 0; await fetchPrivateMedia(true); });
  await page.waitForFunction((id) => privItems[id] && privItems[id].thumb, id, { timeout: 30000 });
  assert.equal(sc.store.has(id + "|t"), true, "the thumbnail was uploaded");
  // another device reading the list sees it has a thumbnail now
  const thumbFlag = await page.evaluate(async (id) => { const m = await fetch(scriptUrl({ media: "list" })).then((r) => r.json()); const it = m.items.find((x) => x.id === id); return JSON.parse(new TextDecoder().decode(await decPart(new Uint8Array(_unb64(it.m))))).thumb; }, id);
  assert.equal(thumbFlag, true);
  await ctx.close();
});

test("updates: the hub notices a newer version and reloads (or offers a button if something's open)", async () => {
  const { page, ctx } = await hub("phone");
  let build = "b2";
  await page.route(/index\.html\?fresh=/, (r) => r.fulfill({ contentType: "text/html", body: '<meta name="fh-build" content="' + build + '">' }));
  // something is open: offer a button instead of reloading under the user
  await page.evaluate(() => { window.__fhUpdateTest = true; FH_BUILD = "b1"; updLast = 0; recipeImportModal(); });
  assert.equal(await page.evaluate(() => checkForUpdate()), true);
  assert.equal(await page.locator("#upd_btn").count(), 1);
  // nothing open: reloads straight away
  await page.evaluate(() => { closeModal(); updLast = 0; });
  const reloaded = page.waitForEvent("framenavigated", { timeout: 5000 }).then(() => true).catch(() => false);
  await page.evaluate(() => checkForUpdate());
  assert.equal(await reloaded, true, "reloaded to get the new version");
  // same version, or the local copy: nothing happens
  await page.waitForFunction(() => typeof checkForUpdate === "function");
  build = "b1";
  assert.equal(await page.evaluate(() => { window.__fhUpdateTest = true; FH_BUILD = "b1"; updLast = 0; return checkForUpdate(); }), false);
  assert.equal(await page.evaluate(() => { FH_BUILD = "dev"; updLast = 0; return checkForUpdate(); }), false, "a copy without a build tag never checks");
  await ctx.close();
});

// ---------------- Phone swipe navigation ----------------
async function swipe(page, selector, dx) {
  await page.evaluate(({ selector, dx }) => {
    const t = document.querySelector(selector), r = t.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 20);
    const touch = (cx) => new Touch({ identifier: 1, target: t, clientX: cx, clientY: y });
    t.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch(x)], changedTouches: [touch(x)] }));
    t.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch(x + dx)] }));
  }, { selector, dx });
  await page.waitForTimeout(50);
}

test("phone: swiping left and right moves between tabs", async () => {
  const { page, ctx } = await hub("phone", { touch: true });
  await H.show(page, "lists");
  await swipe(page, "#view-lists", -150);
  assert.equal(await page.evaluate(() => current), "meals");
  await swipe(page, "#view-meals", 150);
  assert.equal(await page.evaluate(() => current), "lists");
  await ctx.close();
});

test("phone: swiping the recipe tag row scrolls the tags instead of changing tab", async () => {
  const { page, ctx } = await hub("phone", { touch: true });
  await H.show(page, "recipes");
  await swipe(page, ".rtagrow .chipbtn", -150);
  assert.equal(await page.evaluate(() => current), "recipes");
  await ctx.close();
});

test("phone: the recipe tag row is easy to catch with a thumb and goes sideways even on a diagonal swipe", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "recipes");
  const r = await page.evaluate(() => { const row = document.querySelector(".rtagrow"); return { touch: getComputedStyle(row).touchAction, row: row.getBoundingClientRect().height, chip: row.querySelector(".chipbtn").getBoundingClientRect().height }; });
  assert.equal(r.touch, "pan-x");
  assert.ok(r.chip >= 38, "tag buttons should be at least 38px tall (got " + r.chip + ")");
  assert.ok(r.row >= 48, "the row's touch area should be at least 48px tall (got " + r.row + ")");
  await ctx.close();
});

test("phone: the tag row keeps its place when the page redraws, and a redraw waits while you're scrolling", async () => {
  const { page, ctx } = await hub("phone", { touch: true });
  await H.show(page, "recipes");
  await page.waitForTimeout(600);
  // a thumb is dragging the tag row when a background redraw (sync, calendar refresh) comes in
  const sameRow = await page.evaluate(() => {
    const row = document.querySelector(".rtagrow"), t = row.querySelector(".chipbtn");
    const touch = (x) => new Touch({ identifier: 1, target: t, clientX: x, clientY: 10 });
    t.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch(200)], changedTouches: [touch(200)] }));
    t.dispatchEvent(new TouchEvent("touchmove", { bubbles: true, touches: [touch(50)], changedTouches: [touch(50)] }));
    row.scrollLeft = 150;
    window.__oldRow = row;
    render();
    const same = document.querySelector(".rtagrow") === row;
    t.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch(50)] }));
    return same;
  });
  assert.ok(sameRow, "the redraw should wait instead of rebuilding the row under the thumb");
  await page.waitForTimeout(900);
  const after = await page.evaluate(() => [document.querySelector(".rtagrow").scrollLeft, document.querySelector(".rtagrow") !== window.__oldRow]);
  assert.ok(after[1], "the waiting redraw should happen once scrolling stops");
  assert.ok(Math.abs(after[0] - 150) <= 1, "after the redraw the row should still be scrolled to where it was (got " + after[0] + ")");
  // picking a tag that's off to the side brings it into view
  await page.evaluate(() => { const row = document.querySelector(".rtagrow"); row.scrollLeft = 0; [...row.querySelectorAll(".chipbtn")].pop().click(); });
  await page.waitForTimeout(50);
  const vis = await page.evaluate(() => { const row = document.querySelector(".rtagrow"), a = row.querySelector(".chipbtn.active"), rr = row.getBoundingClientRect(), ar = a.getBoundingClientRect(); return ar.left >= rr.left - 1 && ar.right <= rr.right + 1; });
  assert.ok(vis, "the chosen tag should be in view");
  await ctx.close();
});

test("tapping around the app redraws straight away (only dragging delays a redraw)", async () => {
  const { page, ctx } = await hub("phone", { touch: true });
  await H.show(page, "lists");
  const immediate = await page.evaluate(() => {
    const t = document.querySelector("#view-lists"), touch = new Touch({ identifier: 1, target: t, clientX: 100, clientY: 100 });
    t.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch], changedTouches: [touch] }));
    t.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch] }));
    document.querySelector("main").scrollTop = 50;   // the app scrolling itself doesn't count
    const marker = document.createElement("i"); marker.id = "__m"; t.appendChild(marker);
    render();
    return !document.getElementById("__m");
  });
  assert.ok(immediate, "render() after a tap should redraw at once");
  await ctx.close();
});

test("tablet: swiping doesn't change tabs", async () => {
  const { page, ctx } = await hub("tabletLandscape", { touch: true });
  await H.show(page, "lists");
  await swipe(page, "#view-lists", -150);
  assert.equal(await page.evaluate(() => current), "lists");
  await ctx.close();
});
