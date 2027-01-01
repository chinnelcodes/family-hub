// Layout regression tests: the screen-fit fixes that were hard to get right.
// Each test opens the real index.html in Chrome at phone, tablet and wall-hub sizes.
// Run with:  node --test tests/*.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as H from "./helpers/browser.mjs";

const RECIPES = JSON.parse(readFileSync(new URL("./fixtures/recipes.json", import.meta.url), "utf8"));
const VIEWS = ["dash", "cal", "chores", "rewards", "lists", "meals", "recipes", "photos", "board", "settings"];

before(H.start);
after(H.stop);

async function hub(size, opts) {
  const h = await H.openHub(size, opts);
  await H.seed(h.page, { recipes: RECIPES });
  return h;
}

// ---- The whole page never scrolls or bounces (the blank white bar at the bottom) ----
for (const size of [...H.PHONES, "tabletPortrait", "hub"]) {
  test(`${size}: the page fills the screen exactly and only the content area scrolls`, async () => {
    const { page, ctx, errors } = await hub(size);
    for (const v of VIEWS) {
      await H.show(page, v);
      const m = await page.evaluate(() => {
        const app = document.querySelector(".app").getBoundingClientRect(), main = getComputedStyle(document.querySelector("main"));
        const bottom = document.elementFromPoint(innerWidth / 2, innerHeight - 2);
        return {
          htmlOverflow: getComputedStyle(document.documentElement).overflow, bodyOverflow: getComputedStyle(document.body).overflow,
          bodyOverscroll: getComputedStyle(document.body).overscrollBehaviorY,
          pageScrolls: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollTop > 0,
          appTop: app.top, appBottom: app.bottom, h: innerHeight,
          mainScrolls: main.overflowY, mainOverscroll: main.overscrollBehaviorY,
          bottomIsApp: !!(bottom && bottom.closest(".app")),
        };
      });
      assert.equal(m.htmlOverflow, "hidden", v + ": html must not scroll");
      assert.equal(m.bodyOverflow, "hidden", v + ": body must not scroll");
      assert.equal(m.bodyOverscroll, "none", v + ": body must not bounce");
      assert.equal(m.pageScrolls, false, v + ": the page itself scrolled");
      assert.ok(Math.abs(m.appTop) <= 1 && Math.abs(m.appBottom - m.h) <= 1, `${v}: app should span the screen (${m.appTop}–${m.appBottom} of ${m.h})`);
      assert.equal(m.mainScrolls, "auto", v + ": the content area should be the scroller");
      assert.equal(m.mainOverscroll, "contain", v + ": the content area shouldn't pass its bounce to the page");
      assert.ok(m.bottomIsApp, v + ": the bottom edge of the screen should be the app, not blank page");
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test("the content area leaves room for the iPhone home bar", async () => {
  const css = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(css, /main\{[^}]*padding-bottom:calc\(18px \+ env\(safe-area-inset-bottom\)\)/);
});

// ---- Header: solid (no blur), and everything in it fits on one line ----
test("header and tab bar are solid, not see-through or blurred", async () => {
  for (const size of ["phone", "hub"]) {
    const { page, ctx } = await hub(size);
    const s = await page.evaluate(() => ["header", "nav"].map((q) => { const cs = getComputedStyle(document.querySelector(q)); return { q, blur: cs.backdropFilter, webkitBlur: cs.webkitBackdropFilter, bg: cs.backgroundColor }; }));
    for (const x of s) {
      assert.ok(!x.blur || x.blur === "none", `${size} ${x.q}: no backdrop blur (got ${x.blur})`);
      assert.ok(!x.webkitBlur || x.webkitBlur === "none", `${size} ${x.q}: no -webkit- blur`);
      // "rgb(…)", "rgba(r, g, b, a)" or "color(srgb r g b / a)": opaque unless an alpha below 1 is given
      const alpha = /\/\s*([\d.]+)\s*\)$/.exec(x.bg) || /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(x.bg);
      assert.ok(!alpha || parseFloat(alpha[1]) === 1, `${size} ${x.q}: background must be opaque (got ${x.bg})`);
      assert.notEqual(x.bg, "rgba(0, 0, 0, 0)", `${size} ${x.q}: background must not be transparent`);
    }
    await ctx.close();
  }
});

for (const size of [...H.PHONES, "tabletPortrait", "tabletLandscape", "hub"]) {
  test(`${size}: header fits — clock, date and weather on one line each, nothing cut off`, async () => {
    const { page, ctx } = await hub(size);
    const r = await page.evaluate(() => {
      const one = (sel) => { const e = document.querySelector(sel), lh = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3; return { sel, text: e.textContent, lines: Math.round(e.getBoundingClientRect().height / lh), clipped: e.scrollWidth > e.clientWidth + 1 }; };
      const hd = document.querySelector("header");
      const kids = [...hd.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.getBoundingClientRect().right);
      return { items: [one("#clock"), one("#today")], headerOverflow: hd.scrollWidth > hd.clientWidth + 1, maxRight: Math.max(...kids), W: innerWidth,
        wxl: getComputedStyle(document.querySelector("#wx .wxl") || document.body).display, wxlExists: !!document.querySelector("#wx .wxl"),
        hl: document.querySelector("#wx .wxhl") && getComputedStyle(document.querySelector("#wx .wxhl")).display, hlText: (document.querySelector("#wx .wxhl") || {}).textContent };
    });
    for (const it of r.items) {
      assert.equal(it.lines, 1, `${it.sel} "${it.text}" should be on one line`);
      assert.equal(it.clipped, false, `${it.sel} "${it.text}" is cut off`);
    }
    assert.equal(r.headerOverflow, false, "header content is wider than the screen");
    assert.ok(r.maxRight <= r.W + 1, `header item pushed off screen (${r.maxRight} > ${r.W})`);
    assert.notEqual(r.hl, "none", "weather high/low should show");
    assert.match(r.hlText || "", /H -?\d+° L -?\d+°/);
    if (r.W <= 500) {
      assert.equal(r.wxl, "none", "phones hide the weather place name");
      assert.match(r.items[1].text, /^\w{3}, \w{3} \d{1,2}$/, "phones use the short date, e.g. Wed, Sep 30");
    }
    await ctx.close();
  });
}

test("header leaves extra room at the top when installed on the Home Screen", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /@media \(display-mode: standalone\)\{header\{padding-top:calc\(30px \+ env\(safe-area-inset-top\)\)\}\}/,
    "the standalone header padding keeps the hub name clear of the blurred status-bar band");
  assert.match(html, /header\{[^}]*padding:calc\(14px \+ env\(safe-area-inset-top\)\)/);
});

// ---- With a Parent PIN set (the real setup), headers get a Parent mode button: still nothing sideways ----
for (const size of [...H.PHONES, "tabletPortrait"]) {
  test(`${size}: with a Parent PIN set, no tab is wider than the screen (kid mode and parent mode)`, async () => {
    const { page, ctx, errors } = await hub(size);
    const problems = [];
    for (const mode of ["locked", "parent"]) {
      await page.evaluate((mode) => { setPin("2468"); if (mode === "locked") lockParent(); else unlockParent(); render(); }, mode);
      for (const v of VIEWS) {
        await H.show(page, v);
        const w = await page.evaluate(() => { const m = document.querySelector("main"); return { sw: m.scrollWidth, cw: m.clientWidth, ox: getComputedStyle(m).overflowX }; });
        if (w.sw > w.cw + 1) problems.push(`${mode} ${v}: content is ${w.sw}px wide in a ${w.cw}px screen (the page can be dragged sideways)`);
        for (const p of await H.findClipped(page)) problems.push(`${mode} ${v} → ${p}`);
      }
    }
    assert.deepEqual(problems, []);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("main")).overflowX), "hidden", "the content area never scrolls sideways");
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

// ---- Nothing cut off or pushed off screen, on every tab and the main pop-ups ----
for (const size of Object.keys(H.SIZES)) {
  test(`${size}: no text cut off or pushed off screen on any tab`, async () => {
    const { page, ctx, errors } = await hub(size);
    const problems = [];
    for (const v of VIEWS) {
      await H.show(page, v);
      for (const p of await H.findClipped(page)) problems.push(v + " → " + p);
    }
    assert.deepEqual(problems, []);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

for (const size of ["phoneSmall", "phone", "tabletLandscape"]) {
  test(`${size}: pop-ups fit (recipe, cooking mode, meal picker, weather, recipe editor, event)`, async () => {
    const { page, ctx, errors } = await hub(size);
    const popups = {
      "recipe view": () => recipeView(state.recipes[0]),
      "cooking mode": () => recipeView(state.recipes[0], { cook: true }),
      "meal picker": () => mealPickModal("Wed Dinner", "", () => {}),
      "weather": () => weatherModal(),
      "recipe editor": () => recipeModal(state.recipes[0]),
      "hub event": () => eventModal(),
      "import": () => recipeImportModal(),
      "starter chores": () => choreStarterModal(),
      "starter up-for-grabs": () => choreStarterModal(true),
      "chores import": () => choreImportModal(),
      "countdown": () => countdownModal(),
      "add chore or task": () => addChoreMenu(),
      "new task": () => choreModal(null, "task"),
      "add a device QR": () => { state.settings.sync = Object.assign({}, state.settings.sync, { gasUrl: "https://script.google.com/macros/s/AKfycb" + "x".repeat(66) + "/exec" }); addDeviceModal(); },
    };
    const problems = [];
    for (const [name, fn] of Object.entries(popups)) {
      await page.evaluate(`(${fn})()`);
      await page.waitForTimeout(80);
      const fit = await page.evaluate(() => { const m = document.querySelector("#modal").getBoundingClientRect(); return m.left >= -1 && m.right <= innerWidth + 1 && m.top >= -1 && m.bottom <= innerHeight + 1; });
      if (!fit) problems.push(name + " → pop-up larger than the screen");
      for (const p of await H.findClipped(page)) problems.push(name + " → " + p);
      await page.evaluate(() => closeModal());
    }
    assert.deepEqual(problems, []);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

// ---- Phone-specific layouts ----
test("phone: calendar week view is an agenda list; tablet: seven columns", async () => {
  for (const [size, cols] of [["phone", 1], ["tabletLandscape", 7]]) {
    const { page, ctx } = await hub(size);
    await H.show(page, "cal");
    const n = await page.evaluate(() => getComputedStyle(document.querySelector(".wkgrid")).gridTemplateColumns.split(" ").length);
    assert.equal(n, cols, `${size}: week view columns`);
    await ctx.close();
  }
});

test("phone: weather pop-up closes with a small ✕ at the top right, no Close button at the bottom", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => weatherModal());
  const r = await page.evaluate(() => {
    const x = document.querySelector("#modal .mx"), m = document.querySelector("#modal").getBoundingClientRect(), xr = x && x.getBoundingClientRect();
    const act = document.querySelector("#modal .actions");
    return { x: !!x, size: xr && xr.width, nearTopRight: xr && xr.top - m.top < 40 && m.right - xr.right < 40, actions: act ? getComputedStyle(act).display : "none" };
  });
  assert.ok(r.x, "there should be a ✕");
  assert.ok(r.size <= 36, "the ✕ should be small");
  assert.ok(r.nearTopRight, "the ✕ should sit at the top right");
  assert.equal(r.actions, "none", "no bottom buttons on phones");
  await ctx.close();
});

test("phone: recipe cards are one column and the tags swipe sideways on one row", async () => {
  const { page, ctx } = await hub("phone");
  await H.show(page, "recipes");
  const r = await page.evaluate(() => {
    const row = document.querySelector(".rtagrow"), cs = getComputedStyle(row);
    const tops = new Set([...row.querySelectorAll(".chipbtn")].map((b) => Math.round(b.getBoundingClientRect().top)));
    return { cols: getComputedStyle(document.querySelector(".recipe-cards")).gridTemplateColumns.split(" ").length, wrap: cs.flexWrap, ox: cs.overflowX, rows: tops.size, scrolls: row.scrollWidth > row.clientWidth };
  });
  assert.equal(r.cols, 1);
  assert.equal(r.wrap, "nowrap");
  assert.equal(r.ox, "auto");
  assert.equal(r.rows, 1, "all tags on one row");
  assert.ok(r.scrolls, "with this many tags the row should scroll sideways");
  await ctx.close();
});

test("tablet: recipe tags wrap normally", async () => {
  const { page, ctx } = await hub("tabletLandscape");
  await H.show(page, "recipes");
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".rtagrow")).flexWrap), "wrap");
  await ctx.close();
});

test("calendar picker text in Settings is the same size as the rest (not oversized)", async () => {
  const { page, ctx } = await hub("phone");
  await page.evaluate(() => { setGcalNames(["Ava", "Work", "Family"]); });
  await H.show(page, "settings");
  const r = await page.evaluate(() => {
    const body = parseFloat(getComputedStyle(document.body).fontSize);
    return [...document.querySelectorAll("#view-settings select")].filter((s) => s.getBoundingClientRect().width > 0).map((s) => parseFloat(getComputedStyle(s).fontSize) / body);
  });
  assert.ok(r.length > 0, "expected the calendar dropdowns in Settings");
  for (const ratio of r) assert.ok(ratio <= 1.05, `a dropdown in Settings is ${Math.round(ratio * 100)}% of normal text size`);
  await ctx.close();
});

test("Photos header: icons only on a phone held upright, icons and words on a tablet", async () => {
  for (const [size, words] of [["phone", false], ["tabletLandscape", true]]) {
    const { page, ctx } = await hub(size);
    await page.evaluate(() => { state.settings.sync = { gasUrl: "https://script.google.com/macros/s/x/exec", passphrase: "p" }; mediaReady = () => true; switchView("photos"); });
    const r = await page.evaluate(() => [...document.querySelectorAll("#view-photos .sec-head .phb")].map((b) => ({ label: b.getAttribute("aria-label"), words: getComputedStyle(b.querySelector(".phl")).display !== "none", icon: !!b.querySelector("svg") })));
    assert.equal(r.length, 4, "Grid, Theater, Add and Slideshow");
    for (const b of r) {
      assert.ok(b.icon && b.label, "each has an icon and a name for screen readers");
      assert.equal(b.words, words, `${size}: ${b.label} words ${words ? "shown" : "hidden"}`);
    }
    if (!words) {
      const sq = await page.evaluate(() => [...document.querySelectorAll("#view-photos .sec-head .btn.phb")].map((b) => { const r = b.getBoundingClientRect(); return [b.getAttribute("aria-label"), Math.round(r.width), Math.round(r.height)]; }));
      for (const [label, w, h] of sq) assert.equal(w, h, `${label} should be square (${w}×${h})`);
    }
    await ctx.close();
  }
});

test("Parent mode button: just a lock on a phone held upright (🔒, then 🔓 once unlocked), words on a tablet", async () => {
  for (const [size, words] of [["phone", false], ["tabletLandscape", true]]) {
    const { page, ctx } = await hub(size);
    await page.evaluate(() => { state.settings.sync = { gasUrl: "https://script.google.com/macros/s/x/exec", passphrase: "p" }; mediaReady = () => true; setPin("2468"); lockParent(); });
    for (const v of ["chores", "meals", "photos"]) {
      for (const unlocked of [false, true]) {
        await page.evaluate(({ v, unlocked }) => { if (unlocked) unlockParent(); else lockParent(); switchView(v); }, { v, unlocked });
        const b = await page.evaluate((v) => { const x = document.querySelector("#view-" + v + " .pmb"); if (!x) return null; const r = x.getBoundingClientRect(); return { text: x.innerText.trim(), w: Math.round(r.width), h: Math.round(r.height), label: x.getAttribute("aria-label") }; }, v);
        if (!b) continue;   // not every tab has one
        assert.ok(b.text.startsWith(unlocked ? "🔓" : "🔒"), `${size} ${v}: ${unlocked ? "unlocked" : "locked"} icon (${b.text})`);
        assert.ok(b.label, "has a name for screen readers");
        if (words) assert.match(b.text, /Parent mode/);
        else { assert.equal(b.text, unlocked ? "🔓" : "🔒", `${size} ${v}: just the icon`); assert.equal(b.w, b.h, `${size} ${v}: square (${b.w}×${b.h})`); }
      }
    }
    await ctx.close();
  }
});
