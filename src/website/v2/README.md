# Control website, version 2

A new landing page. It is not online yet: control.ibodullo.dev still serves `../v1`.

`npm install`, then `npm run build` writes `dist/index.html`. That one file holds the styles, fonts and scripts, makes no outside requests and opens straight from disk.

| File | What it does |
| --- | --- |
| `src/index.html`, `src/all.css` | Text and styles |
| `src/dial.js` | The C: timer, day, week and the final logo (three.js) |
| `src/parts.jsx`, `src/week.jsx` | Rolling numbers, the week panel, the quit cards and the questions (React) |
| `src/ui/` | Parts adapted from ui-layouts, under the MIT license in that folder |

Hanken Grotesk is used under the SIL Open Font License. The day and week shown are examples.

Before it goes online: remove the `noindex` tag, add a sharing image, and keep the privacy, terms, support and `install.sh` addresses of version 1 working.
