# Baladi — Neighborhood Issue Tracker

A responsive Next.js App Router UI for Lebanese residents and municipal staff, built with TypeScript and React. Icons and illustrations are local SVGs and fonts are bundled. The only external requests are OpenStreetMap map tiles.

## Included experiences

- Neighborhood overview, municipality selection, issue cards, list view, and an interactive map (Leaflet with OpenStreetMap tiles: pan, pinch and wheel zoom).
- Search, category/status filters, sorting, voting, supported issues, and personal reports.
- Four-step anonymous reporting: issue details, location (street or landmark, optional draggable map pin, optional device GPS that drops a draft pin the reporter must confirm or move), optional photo, and duplicate review.
- Report timelines, progress updates, resolution evidence, and weekly email preferences.
- Demo staff roles, municipal queue, priority/team/status editing, rerouting, duplicate merging, and required after-photos for newly resolved issues.
- English and Arabic (right-to-left) with a language switcher, locale-aware dates and numbers, and a bundled Arabic font.
- Mobile navigation, keyboard-accessible modal dialogs, empty states, upload validation, and local persistence.

## Prototype boundaries

This is a UI prototype. Reports, resized photos, votes, and email preferences are stored in this browser's localStorage. No submission is sent to municipalities. Staff roles are UI demonstrations, not secure authentication or authorization.

AI classification, EXIF extraction, image validation, geospatial routing, AI duplicate detection, resolution verification, IP-based rate limiting, and email delivery require backend integration. Duplicate suggestions currently match category and municipality. The ten-report daily cap is enforced only in the current browser. A report's pin position (latitude/longitude) is stored with it but is not used for routing, and municipal boundaries are not shown. Map tiles come from the public OpenStreetMap server, which suits development and light use only: switch the tile URL in `src/lib/geo.ts` to a hosted tile provider before launch. Tile requests also share visitors' IP addresses with that server.

The issue data is seeded demo content (English with Arabic translations). Reset it by removing the `baladi-neighborhood-v3` localStorage key. Photos are limited to 8 MB, decoded, resized to a maximum dimension of 1,000 pixels, and saved as JPEG previews. Browser-storage failures produce a visible warning.

## Development

```sh
npm install
npm run dev
```

Open http://localhost:3000. The proxy redirects to `/en/login` or `/ar/login` (saved choice, then browser language, then English). Staff sign in with an email and password at `/login`; the municipality (tenant) and role come from the account, not from a picker. Demo accounts and their shared password are listed on the login page (see `src/lib/auth.ts`). Residents need no account and continue anonymously after choosing a municipality. Resident entry goes to `/resident`, municipal administrators, field officers and viewers to `/municipal`, and the master administrator to `/master-admin`. The session lasts for the current tab; opening `/login` while signed in, or a workspace that belongs to another role, redirects to your own workspace, and Log out clears the session. There is no role switching inside a session. Credentials are checked in the browser, so none of this is a security boundary.

The master dashboard compares all municipalities by total reports, reported/in-progress/resolved counts, open high-priority work, and resolution rate. Inspect opens a read-only municipal workspace. Metrics use current assignments and all locally stored reports; municipalities without reports show no resolution rate. Production authentication, server authorization, and historical performance tracking remain backend work.

## Checks and production

```sh
npm run lint
npm run typecheck
npm run build
npm start
```

## Languages (English and Arabic)

- Every route lives under `src/app/[lang]/`; `src/proxy.ts` redirects unprefixed URLs to a locale. The language switcher swaps the prefix and remembers the choice in the `NEXT_LOCALE` cookie.
- Strings live in `src/i18n/dictionaries/en.json` (source of truth) and `ar.json`. `ar.json` is typed against `en.json`, so a missing or extra key fails `npm run typecheck`. Components call `useI18n()` / `useT()`; `t("some.key", { name })` interpolates and `tr()` inserts React nodes such as `<strong>`.
- Display names are never stored. Issues hold stable keys (`"roads"`, `"inProgress"`, `"beirut"`) that are translated when rendered. Seed issues carry Arabic `translations`; user-written text stays in the language it was written in.
- Styling uses CSS logical properties (`margin-inline-start`, `inset-inline-end`, …) so layouts flip automatically. Small `html[dir="rtl"]` overrides live at the end of `globals.css`. Directional icons mirror via `.icon-flip`; the map is forced left-to-right because Leaflet assumes it.
- To add a language: add it to `src/i18n/config.ts`, create a dictionary JSON, and register it in `src/i18n/dictionaries.ts`.

## Source layout

- `src/proxy.ts`, `src/i18n/`: locale routing, dictionaries, provider and `useI18n`.
- `src/app/[lang]/`: layout (sets `lang` and `dir`) and thin route entries for login, resident, municipal and master-admin.
- `src/components/baladi-app.tsx`: session guard and workspace composition.
- `src/components/shell/`: sidebar, topbar and view/role navigation rules.
- `src/components/resident/`: overview, issue browser, cards, table, filters.
- `src/components/report/`: three-step report dialog. `src/components/issue/`: issue detail, staff review, duplicate merging.
- `src/components/municipal/`, `src/components/master/`: staff boards and the master dashboard.
- `src/components/map/` (Leaflet map, location picker, markers), `src/components/ui/`, `src/components/dialogs/`: map and artwork, shared primitives, help and updates dialogs.
- `src/hooks/`: `use-issue-store` (state and persistence) and `use-workspace-session` (route guard).
- `src/lib/`: issue model and keys, seed data, session, storage, filtering, photo handling, history text.
- `src/app/globals.css`: design system and responsive layouts.
