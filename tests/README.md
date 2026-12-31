# Family Hub tests

These run on every push to GitHub (the **Tests** check). If a change breaks one of the tweaks below, the check fails and says which one broke.

Run them on your own computer with `node --test tests/*.test.mjs`. You need Node 22, Google Chrome, and `npm install --no-save playwright`.

| File | What it protects |
|---|---|
| `layout.test.mjs` | **Screen fit**<br>- The page never scrolls or bounces: no blank white bar at the bottom.<br>- The header is solid, not blurred, and keeps its extra top space on the Home Screen app.<br>- The clock, date and weather each fit on one line, with high/low showing.<br>- No text, button or placeholder is cut off or pushed off screen, on any tab or pop-up, at phone, tablet and wall-hub sizes.<br>- Phones get the agenda week view, the small ✕ on weather, one-column recipe cards and the sideways-swiping tag row.<br>- Dropdowns in Settings aren't oversized. |
| `features.test.mjs` | **Behaviour**<br>- Calendar: opens on Week view on today, has a Today button, sorts events by time, leaves empty days empty, and shows each name once in the legend.<br>- Hub Events.<br>- Real weather icons.<br>- Meals: opens on today; tap a recipe to cook, with tick-off steps and the screen kept on.<br>- Home: the Today's Meals section and "Nothing planned".<br>- Chores: import from a file (works on iPhone), parents can edit the starter sets, tasks earn no stars, and finishing all of a day's tasks earns a bonus set in Settings.<br>- Recipes: has its own tab, search, and the meal picker.<br>- Photos and recipe photos show instantly when the app opens, with one request for all cards.<br>- Parent PIN: unlocks automatically and Enter works.<br>- Devices: a kid's device skips setup, a new device never overwrites the family data, and a new device can join by scanning a QR code (on GitHub the real QR reader reads the hub's own code).<br>- Photos: delete only in parent mode.<br>- Swiping: phone swipe navigation doesn't fire on side-scrolling rows.<br>- Home Screen name. |
| `recipe-import.test.mjs` | **Recipe import**<br>- Merging by name and filling in missing details.<br>- Photos.<br>- Progress display.<br>- Duplicates. |

The browser tests open the real `index.html` in Chrome. They use fake stand-ins for Google Script and the weather service, and set the clock to Wed Sep 30, 12:59 PM, which gives the longest phone date and the widest clock.
