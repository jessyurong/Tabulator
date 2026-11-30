# Fiesta sa Ani Tabulator

A polished, mobile-first tabulator for the Fiesta sa Ani singing competition.
No build step, no dependencies, no backend. It is an installable PWA that works
offline, and every judge, contestant, and score is stored in the browser's
IndexedDB so nothing is lost on refresh.

## Features

- **Setup** — add/edit/remove judges and contestants (with song titles), and
  rename the four score criteria or change their maximum points.
- **Scoring** — pick a judge, enter whole-number points with large touch-friendly
  steppers, see live totals and completion progress. Saves automatically. A score
  of `0` is valid; use `×` or **Clear** to actually remove a score.
- **Clear & save points** — clear one criterion, one contestant's sheet, one
  judge's scores, or every score while keeping the lineup. Named save points can
  restore the whole competition; destructive actions create an automatic one
  first.
- **Printable score sheets** — generate one paper-ready sheet per judge with the
  contestant list, songs, criteria maximums, totals, instructions, and a
  signature line. A blank template is available too.
- **Results** — live ranking with a top-three podium, per-judge totals, awards,
  category leaders, incomplete-sheet warnings, print layout, and CSV export.
- **IndexedDB persistence** — refresh, close the tab, or go offline; data stays.
  A localStorage fallback keeps the app usable if IndexedDB is blocked.
- **Backup / restore** — export a JSON backup and import it on another device.
- **PWA** — installable on Android/Chrome and iOS/Safari, with a service worker
  that caches the app shell for offline use.
- **Responsive** — desktop top navigation becomes a bottom tab bar on phones.
- **Accessible** — visible focus states, labelled controls, reduced-motion
  support, and print-friendly results and score sheets.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | App shell, setup screen, icons, dialogs |
| `style.css` | Design system and responsive/print styles |
| `fonts/` | Self-hosted Fraunces and Inter web fonts (works offline) |
| `app.js` | App state, rendering, scoring, results, backup, PWA install |
| `db.js` | IndexedDB helper (with localStorage fallback) |
| `manifest.webmanifest` | PWA name, colors, icons, shortcuts |
| `sw.js` | Service worker (offline app shell) |
| `vercel.json` | Static deploy headers (`sw.js` revalidation, manifest type) |
| `icons/` | App icons (regular + maskable + Apple touch icon) |

## Run locally

Service workers need `http://localhost` (not `file://`).

```bash
npx serve .
```

Or with Python:

```bash
python -m http.server 3000
```

Open the URL it prints, e.g. <http://localhost:3000>.

## Deploy on Vercel

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Framework preset: **Other**. Leave the build command and output directory empty.
4. Click **Deploy**.

Or from the terminal inside this folder:

```bash
npx vercel
```

The included `vercel.json` makes sure `sw.js` is always revalidated and that the
manifest is served with the correct content type.

After deploying, open the site once so the service worker caches the app. Then
it will load offline and can be installed from the browser menu.

### Install as an app

- **Android / Chrome**: tap the **Install** button in the header, or use the
  browser menu → “Install app”.
- **iPhone / iPad**: open in Safari → Share → **Add to Home Screen**.

## Data & backups

- Data is saved **per browser and per device**. Use one scoring device (the
  tabulator's laptop or tablet).
- Use **Export backup** before clearing browser data, and **Import backup** to
  move a finished competition to another device.
- **Save points** live on this device (separate from JSON backups, up to 15).
  Every clear, delete, reset, import, and restore creates an automatic save point
  first, so a mistake can be rolled back from **Setup → Data & backup**.
- **Clear all scores** removes only the scores; judges, contestants, and criteria
  are kept. **Reset all** deletes the whole competition.
- Clearing site data / “Clear browsing data” will delete the database.
- The header pill shows **Saving…** and **Saved locally** so you can confirm
  writes.

## After changing the app

If you edit `index.html`, `style.css`, `app.js`, `db.js`, or the icons, bump
`CACHE_VERSION` at the top of `sw.js` (e.g. `fiesta-tabulator-v8`). Browsers
check `sw.js` for changes, install the new worker, and fetch the fresh assets on
the next load. Otherwise returning users may see the cached old version until it
revalidates.

## Customising

The four default criteria live at the top of `app.js` (`DEFAULT_CRITERIA`). The
event name and subtitle live in `index.html`. The color palette is defined as CSS
custom properties at the top of `style.css`. The interface uses exactly two
self-hosted typefaces: Fraunces for display headings and Inter for UI text.
