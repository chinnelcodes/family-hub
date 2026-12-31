// Tests for the recipe import in index.html.
// Run with:  node --test tests/*.test.mjs
// No packages needed (Node 18+). The functions are read straight out of index.html,
// so these tests always check the code that's actually on the site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const HTML = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

// Pull one top-level function's source out of the page by matching braces.
function extract(name) {
  const start = HTML.indexOf("function " + name + "(");
  assert.ok(start >= 0, "index.html should define " + name + "()");
  let i = HTML.indexOf("{", start), depth = 0, inStr = null;
  for (; i < HTML.length; i++) {
    const c = HTML[i], prev = HTML[i - 1];
    if (inStr) { if (c === inStr && prev !== "\\") inStr = null; continue; }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === "/" && HTML[i + 1] === "/") { i = HTML.indexOf("\n", i); continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return HTML.slice(start, i + 1);
  }
  throw new Error("couldn't read " + name);
}

const SRC = "var importBusy=false;\n" + ["recipeLines", "importUI", "importRecipesText"].map(extract).join("\n");

// A small stand-in for the rest of the app, recording what the import does.
function makeApp({ recipes = [], media = true, uploadFails = false } = {}) {
  let n = 0;
  const calls = { save: 0, info: [], uploads: 0, closed: 0 };
  const msgEl = { textContent: "" };
  const bar = { style: {}, firstChild: { style: {} } };
  const buttons = [{ disabled: false }, { disabled: false }];
  calls.progress = [];
  const ctx = {
    state: { recipes: JSON.parse(JSON.stringify(recipes)) },
    uid: () => "id" + (++n),
    save: () => { calls.save++; },
    scheduleRecipeExport: () => {},
    renderMeals: () => {},
    render: () => {},
    closeModal: () => { calls.closed++; },
    infoModal: (m) => { calls.info.push(m); },
    mediaReady: () => media,
    uploadRecipePhoto: (file, onMsg) => {
      calls.uploads++;
      if (onMsg) onMsg("Uploading photo… 50%");
      calls.progress.push({ msg: msgEl.textContent, bar: bar.firstChild.style.width, locked: buttons.every((b) => b.disabled), busy: vm.runInContext("importBusy", ctx) });
      return uploadFails ? Promise.reject(new Error("nope")) : Promise.resolve("photo" + calls.uploads);
    },
    document: {
      getElementById: (id) => (id === "ri_msg" ? msgEl : id === "ri_bar" ? bar : null),
      querySelectorAll: () => buttons,
    },
    fetch: (u) => fetch(u), File, JSON, String, Array, Promise,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  // Resolves once the import has finished, including any photo uploads.
  const run = async (data) => {
    ctx.importRecipesText(typeof data === "string" ? data : JSON.stringify(data));
    for (let t = 0; t < 400 && !calls.info.length && !(msgEl.textContent && !calls.save); t++) await new Promise((r) => setTimeout(r, 5));
  };
  return { ctx, calls, msgEl, buttons, run, get recipes() { return ctx.state.recipes; }, get busy() { return vm.runInContext("importBusy", ctx); } };
}

const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("recipeLines: one item per line, numbering and bullets removed", () => {
  const app = makeApp();
  assert.deepEqual([...app.ctx.recipeLines("1. Boil\n2) Stir\n- Salt\n• Pepper\n* Oil\n\n  Serve  ")], ["Boil", "Stir", "Salt", "Pepper", "Oil", "Serve"]);
  assert.deepEqual([...app.ctx.recipeLines("")], []);
  assert.deepEqual([...app.ctx.recipeLines(undefined)], []);
});

test("adds new recipes with every field; lists become one item per line", async () => {
  const app = makeApp();
  await app.run([{ name: "  Pad See Ew ", tags: ["Thai", " quick "], ingredients: ["noodles", "soy sauce"], steps: ["Soak", "Fry"], note: "Spicy", source: "https://example.com/x" }]);
  assert.equal(app.recipes.length, 1);
  const r = app.recipes[0];
  assert.equal(r.name, "Pad See Ew");
  assert.deepEqual([...r.tags], ["Thai", "quick"]);
  assert.equal(r.ingredients, "noodles\nsoy sauce");
  assert.equal(r.steps, "Soak\nFry");
  assert.equal(r.note, "Spicy");
  assert.equal(r.source, "https://example.com/x");
  assert.equal(r.photoId, "");
  assert.ok(r.id);
  assert.equal(app.calls.save, 1);
  assert.match(app.calls.info[0], /Imported 1 new recipe\./);
});

test("accepts a {recipes:[...]} wrapper, a single recipe object, and text fields", async () => {
  const a = makeApp(); await a.run({ recipes: [{ name: "A" }, { name: "B" }] });
  assert.deepEqual(a.recipes.map((r) => r.name), ["A", "B"]);
  const b = makeApp(); await b.run({ name: "Solo", ingredients: "x\ny", tags: "Cookies, Holiday" });
  assert.equal(b.recipes.length, 1);
  assert.equal(b.recipes[0].ingredients, "x\ny");
  assert.deepEqual([...b.recipes[0].tags], ["Cookies", "Holiday"]);
});

test("understands instructions / method / notes as other names for steps and note", async () => {
  const app = makeApp();
  await app.run([{ name: "A", instructions: ["one"] }, { name: "B", method: "two" }, { name: "C", notes: ["n1", "n2"] }]);
  assert.equal(app.recipes[0].steps, "one");
  assert.equal(app.recipes[1].steps, "two");
  assert.equal(app.recipes[2].note, "n1\nn2");
});

test("bad or empty files change nothing and explain why", async () => {
  const a = makeApp({ recipes: [{ id: "r1", name: "Keep" }] });
  await a.run("{ not json");
  assert.match(a.msgEl.textContent, /doesn.t look like a recipe file/);
  assert.equal(a.recipes.length, 1); assert.equal(a.calls.save, 0);
  const b = makeApp(); await b.run([{ title: "no name field" }, null, 42]);
  assert.match(b.msgEl.textContent, /No recipes found/);
  assert.equal(b.recipes.length, 0); assert.equal(b.calls.save, 0);
});

test("a recipe you already have is never duplicated (names match ignoring case and spaces)", async () => {
  const app = makeApp({ recipes: [{ id: "r1", name: "Moo Ping", tags: ["Thai"], ingredients: "pork", steps: "grill", note: "n", source: "s", photoId: "p1" }] });
  await app.run([{ name: " moo ping ", ingredients: ["DIFFERENT"], steps: ["DIFFERENT"], photo: PHOTO }]);
  assert.equal(app.recipes.length, 1);
  assert.equal(app.recipes[0].ingredients, "pork");
  assert.equal(app.recipes[0].steps, "grill");
  assert.equal(app.recipes[0].photoId, "p1");
  assert.equal(app.calls.uploads, 0);
  assert.match(app.calls.info[0], /1 already up to date/);
});

test("an existing recipe gets only the details it's missing, and keeps what it has", async () => {
  const app = makeApp({ recipes: [{ id: "r1", name: "Moo Ping", tags: ["Thai"], ingredients: "250g pork", note: "My note", photoId: "" }] });
  await app.run([{ name: "Moo Ping", tags: ["Pork"], ingredients: ["other"], steps: ["Pound", "Grill"], note: "theirs", source: "https://x.y", photo: PHOTO }]);
  const r = app.recipes[0];
  assert.equal(app.recipes.length, 1);
  assert.equal(r.id, "r1");
  assert.equal(r.ingredients, "250g pork");      // kept
  assert.equal(r.note, "My note");               // kept
  assert.deepEqual([...r.tags], ["Thai"]);       // kept
  assert.equal(r.steps, "Pound\nGrill");         // filled in
  assert.equal(r.source, "https://x.y");         // filled in
  assert.equal(r.photoId, "photo1");             // filled in
  assert.match(app.calls.info[0], /Filled in missing details on 1/);
});

test("the same recipe twice in one file is added once", async () => {
  const app = makeApp();
  await app.run([{ name: "Soup", ingredients: ["water"] }, { name: "SOUP", steps: ["boil"] }]);
  assert.equal(app.recipes.length, 1);
  assert.equal(app.recipes[0].ingredients, "water");
  assert.equal(app.recipes[0].steps, "boil");    // the repeat only filled in the gap
});

test("photos are uploaded for new recipes and linked to them", async () => {
  const app = makeApp();
  await app.run([{ name: "A", photo: PHOTO }, { name: "B" }, { name: "C", photo: PHOTO }]);
  assert.equal(app.calls.uploads, 2);
  assert.equal(app.recipes.find((r) => r.name === "A").photoId, "photo1");
  assert.equal(app.recipes.find((r) => r.name === "B").photoId, "");
  assert.equal(app.recipes.find((r) => r.name === "C").photoId, "photo2");
  assert.equal(app.calls.save, 2);               // once for the recipes, once more after the photos
});

test("photos that aren't images are ignored", async () => {
  const app = makeApp();
  await app.run([{ name: "A", photo: "https://example.com/pic.jpg" }, { name: "B", photo: "data:text/html,<b>x</b>" }]);
  assert.equal(app.calls.uploads, 0);
  assert.equal(app.recipes.length, 2);
});

test("without Cloud Sync the recipes still import, and photos are left out with a note", async () => {
  const app = makeApp({ media: false });
  await app.run([{ name: "A", photo: PHOTO }]);
  assert.equal(app.recipes.length, 1);
  assert.equal(app.recipes[0].photoId, "");
  assert.equal(app.calls.uploads, 0);
  assert.match(app.calls.info[0], /photos were left out/);
});

test("a failed photo upload is reported and the recipe is kept", async () => {
  const app = makeApp({ uploadFails: true });
  await app.run([{ name: "A", photo: PHOTO }]);
  assert.equal(app.recipes.length, 1);
  assert.equal(app.recipes[0].photoId, "");
  assert.match(app.calls.info[0], /1 photo couldn.t be added/);
});

test("the family recipes file imports cleanly", async (t) => {
  let file;
  try { file = readFileSync(fileURLToPath(new URL("./fixtures/recipes.json", import.meta.url)), "utf8"); }
  catch { t.skip("no tests/fixtures/recipes.json"); return; }
  const list = JSON.parse(file);
  const app = makeApp();
  await app.run(file);
  assert.equal(app.recipes.length, new Set(list.map((r) => r.name.trim().toLowerCase())).size);
  for (const r of app.recipes) {
    assert.ok(app.ctx.recipeLines(r.ingredients).length > 0, r.name + " has ingredients");
    assert.ok(app.ctx.recipeLines(r.steps).length > 0, r.name + " has steps");
    assert.ok(r.tags.length > 0, r.name + " has a tag");
  }
});

test("shows progress while photos upload, locks the window, and unlocks when done", async () => {
  const app = makeApp();
  await app.run([{ name: "Soup", photo: PHOTO }, { name: "Stew", photo: PHOTO }]);
  assert.equal(app.calls.progress.length, 2);
  assert.match(app.calls.progress[0].msg, /Adding photo 1 of 2 — Soup… 50%/);
  assert.equal(app.calls.progress[0].bar, "25%");            // halfway through the first of two photos
  assert.match(app.calls.progress[1].msg, /Adding photo 2 of 2 — Stew… 50%/);
  assert.equal(app.calls.progress[1].bar, "75%");
  assert.ok(app.calls.progress.every((p) => p.locked && p.busy), "buttons locked and import marked busy during uploads");
  assert.equal(app.busy, false, "unlocked afterwards");
  assert.ok(app.buttons.every((b) => !b.disabled));
});

test("a bad file unlocks the window again so you can pick another", async () => {
  const app = makeApp();
  await app.run("not json at all");
  assert.equal(app.busy, false);
  assert.ok(app.buttons.every((b) => !b.disabled));
});
