# Baladi: the web app

The web app of the Neighbourhood Issue Tracker, for residents, municipal staff and the platform administrator. Next.js (App Router), React and TypeScript, in English, Arabic and French. All data comes from the backend API in `../backend`.

## Run it

1. Start the backend first: `../backend/docs/getting-started.md`. The API runs on port 3000. The worker must run too, or new reports stay "Being processed".
2. Then, in this folder:

```sh
npm install
npm run dev
```

Open http://localhost:3001. Port 3001 is one of the addresses the API accepts browser calls from (`CORS_ORIGINS` in the backend).

The API address is `NEXT_PUBLIC_API_URL`, `http://localhost:3000` by default. To change it, copy `.env.example` to `.env.local`. It is read when the app is built.

Residents need no account. Staff accounts for local work come from the backend's `pnpm db:seed`; their password is `SEED_STAFF_PASSWORD` in `backend/.env`.

## Checks

```sh
npm run lint
npm test           # unit tests (Vitest)
npm run build      # also checks the types
npm run typecheck  # needs one build or `npm run dev` first, for the route types
```

## What each role sees

| Role | Page | Can do |
| --- | --- | --- |
| Resident | `/resident` | Browse issues and the map, support an issue, send a report, follow their own reports; follow any open issue by email, say whether an old one is still there, stop the emails at `/unsubscribe` |
| Municipality manager | `/municipal` | Board, status, category and priority, team, merging duplicates, transfer; staff and teams; the activity log; statistics and the weekly summary; the logo and colour of the municipality |
| Field officer | `/municipal` | The issues of their team: status, category and priority, resolving with photos |
| Viewer | `/municipal` | Read only |
| Master administrator | `/master-admin` | Compare the municipalities, open the public issues of one of them; add a municipality, draw its area, name its manager; the logo and colour of the platform |
| Invited staff | `/setup-password?token=` | Choose a password from an invitation or reset link |

The API enforces these rules. Hiding a button here is only for convenience.

## How it works

- **API client:** `src/lib/api/client.ts` is typed from the API's own Swagger. After the API changes, run `npm run api:types` with the API running: a field that moved becomes a type error. Do not edit `schema.d.ts` by hand.
- **Errors:** the API answers with codes, never with text. `src/lib/api/errors.ts` turns a code into a translated message.
- **Server data:** the hooks in `src/hooks/` load and cache it with TanStack Query. Components do not call the API themselves.
- **Staff session:** the tokens are kept in `sessionStorage`, so they end with the tab. An expired access token is renewed once, also when several requests fail together.
- **Residents:** the browser keeps an anonymous device ID and the list of supported issues in `localStorage`. Clearing it loses "My reports" on that browser.
- **Changes by staff** send the version that was last read. If someone else changed the issue first, the latest version is loaded and the person is asked to check it.
- **Board columns:** `acknowledged` is shown under "In progress". Closed issues (rejected, duplicate, can't be fixed) are listed below the board.
- **Map tiles** come from the public OpenStreetMap server, which suits development and light use only. Change the tile URL in `src/lib/geo.ts` before launch.

## Design

- **Colours live in one file:** `src/styles/tokens.css`. Every colour is a CSS variable with a light and a dark value. Do not write a colour anywhere else; use a variable, or mix one with `color-mix`.
- **Light and dark:** any visitor switches with the button in the top bar. The choice is kept in `localStorage` (`baladi-theme`) and set on `<html data-theme>` by a small script before the page paints, so there is no flash. Without a choice the device's setting is used.
- **Logo and colour per municipality:** a manager sets them under Settings, the master administrator sets the platform's. Residents see the municipality they chose, staff see their own, and the sign-in page and the administrator see the platform's.
- **Colour from the logo:** in Settings the logo's main colours are offered as buttons, and clicking a point of the logo takes the colour there (`src/lib/logo-colors.ts` reads them from the pixels, in the browser). They are suggestions: nothing is chosen until the person saves.
- **Any colour is allowed.** `src/lib/theme.ts` works out the text colour to put on it and a readable version of it for text on light and on dark pages. `useBranding()` puts the result on `<html>` as `--brand`, `--on-brand`, `--brand-ink-light` and `--brand-ink-dark`; all shades are mixed from those in CSS.
- **Stylesheets** are in `src/styles/`: `tokens`, `base` (text and form controls), `ui` (buttons, pills, cards, tables, pop-ups), `shell` (sidebar, top bar, bottom bar), then one per area: `resident`, `staff`, `auth`.
- **Screen sizes:** above 1100px the full sidebar; from 761px to 1100px a rail of icons; up to 760px a drawer, a bottom bar, two-by-two number cards and full-screen pop-ups.
- **Charts** (`src/components/ui/charts.tsx`) are plain SVG, drawn with the same variables.
- **Illustrations** (`src/components/map/illustrations.tsx`) take their colours from the theme too.

## Languages

- Every page is under `src/app/[lang]/`; `src/proxy.ts` adds the language to an address without one. The choice is kept in the `NEXT_LOCALE` cookie.
- The texts are in `src/i18n/dictionaries/`. `ar.json` is typed against `en.json`, so a missing key fails the type check. Components use `useI18n()`.
- Names from the API (issue titles, teams, municipalities) come in several languages; `pick()` chooses the right one.
- The styles use logical properties (`margin-inline-start`), so the layout turns around in Arabic.
- To add a language: `src/i18n/config.ts`, a dictionary, and `src/i18n/dictionaries.ts`.

## Not built yet

- Tests of the pages themselves: the automated tests cover the logic (errors, session, access rules, texts), not the screens.
- An email address on the report form itself: the API takes one only on an issue's page.
- A page for one issue without the app around it: an emailed link opens the resident workspace with the issue on top.
