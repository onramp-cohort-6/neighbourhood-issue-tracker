# Baladi Frontend Report

**Status:** A working interactive prototype. It has no backend. Built with Next.js 16 (App Router), React 19, TypeScript, Tailwind 4 and Leaflet.

## Done

### Resident experience

- Dashboard with municipality selection, statistics and recent progress.
- Issue discovery as cards, a list or a Leaflet/OpenStreetMap map, with search, filters, sorting and voting.
- Four-step anonymous report form: details, location, optional photo, duplicate review.
  - Location offers a draggable map pin and optional device GPS. The reporter must confirm the GPS pin or move it.
  - Photos accept JPG, PNG and WebP, and are resized in the browser.
- Issue timelines, progress updates, and weekly email preferences.

### Staff and admin experience

- Sign-in with demo accounts (admin, officer, viewer, master) that sets the role and municipality.
- Admin Kanban board (Reported → In progress → Resolved) with drag-and-drop and status dropdowns. It filters by department.
- Officer task list and a read-only viewer overview.
- Issue management: priority, team assignment, status, rerouting between municipalities, and manual duplicate merging. Marking an issue resolved requires an after-photo.
- Master-admin dashboard.

### Cross-cutting

- English and Arabic with full RTL mirroring. This uses `[lang]` routes, a `proxy.ts` locale redirect, typed dictionaries, `Intl` formatting and a bundled Arabic font.
- Responsive layouts with a collapsible mobile menu.
- Accessible dialogs, keyboard focus, empty states and toast notifications.
- Local persistence of reports, photos, votes and preferences in `localStorage`, with a warning if storage fails.

## Not done / limitations

- No backend. Reports aren't sent to any municipality.
- Auth is a demo with a hard-coded password in client code, so it isn't secure.
- **Municipality routing is undecided.** `FRONTEND-BRIEF.md` lists two options: suggest-and-confirm, or auto-assign from verified boundaries. Neither is implemented.
