# Baladi — Frontend Brief

Baladi helps residents report neighborhood issues and municipal teams track repairs. The current frontend is an interactive prototype for Lebanese municipalities.

## Main features, decisions, and tools

| Feature | Frontend decision | Tools / implementation |
| --- | --- | --- |
| Resident dashboard | Keep reporting, community support, statistics, and recent progress easy to find. | React components, Next.js App Router, local SVG illustrations. |
| Issue discovery | Offer cards, a list, and a map, with municipality selection, search, filters, and sorting. | React state, typed issue data, Leaflet map with OpenStreetMap tiles. |
| Anonymous reporting | Split reporting into four steps: details, location, an optional photo, and potential duplicate review. | React forms, FileReader, browser Canvas API; JPG/PNG/WebP validation and resized previews. |
| Distinct role layouts | Give administrators an operations board, field officers a task list, and viewers a read-only department overview. Separate staff navigation and styling from the resident experience. | Conditional React layouts in `baladi-app.tsx` and `municipal-workspace.tsx`, custom CSS. |
| Administrator Kanban | Track Reported → In progress → Resolved. Filter by department, including Electrical services, and prioritize urgent issues. | Reusable workspace component, native HTML drag-and-drop, status dropdowns for touch and keyboard use. |
| Issue management | Show progress history and support status, priority, team assignment, municipality rerouting, and manual duplicate merging. Require an after-photo when newly resolving an issue. | `issue-detail.tsx` and `staff-review.tsx`, typed callbacks, shared React issue state. |
| Responsive interface | Stack board columns on narrow screens, adapt card grids, and provide collapsible mobile navigation. | CSS Grid, Flexbox, media queries, touch-sized controls. |
| Accessibility and feedback | Provide labeled controls, visible keyboard focus, accessible dialogs, empty states, and save notifications. | Semantic HTML, ARIA labels/status messages, custom dialog component, reduced-motion CSS. |
| English and Arabic (RTL) | Support both languages across every screen, with the layout mirroring for Arabic. Keep data language-neutral so content can be translated at render time. | Next.js `[lang]` routes with `proxy.ts`, typed JSON dictionaries, CSS logical properties, `Intl` formatting, bundled Noto Sans Arabic. |
| Local persistence | Preserve reports, photos, votes, and email preferences between visits in the same browser. | `localStorage`, React effects, visible storage-failure warning. |

## Planned location and municipality routing

**Decision pending:** Keep both options below for a later decision. Neither option is implemented or selected.

| Option | Reporting flow | Main difference / tradeoff |
| --- | --- | --- |
| 1. Suggest and confirm | Suggest a municipality from the issue's confirmed location. Require the reporter to confirm or correct the municipality before submitting. | Gives the reporter explicit control over the destination, but adds a confirmation step and depends on their ability to recognize the correct municipality. |
| 2. Automatically assign verified matches | Automatically assign the municipality when the issue's confirmed location matches a verified municipal boundary and recipient mapping. Send missing or ambiguous matches for manual routing review. | Removes the municipality confirmation step for verified matches, but requires validated boundaries and recipient mappings to avoid silently misrouting reports. Show the assigned destination and provide a way to flag an error. |

Both options use the issue's confirmed location. The distinction is whether the reporter must also confirm the municipality or the system assigns a verified match automatically.

### Shared requirements

- Let the reporter set the issue location. Optional device GPS can provide a starting point, but the reporter must confirm or correct it: their current location may differ from the issue location.
- Do not route from unconfirmed device GPS alone. Apply the municipality confirmation or automatic assignment behavior of the option selected later.
- If location access is denied or unavailable, allow manual location and municipality selection. If the municipality match is missing or ambiguous, allow submission for manual routing review without claiming a verified destination.
- At any stage, a municipal administrator can redirect a task to another municipality if it falls outside their municipality's area. This applies to both routing options and to tasks that are reported, in progress, or resolved. Preserve the task's details and progress history, and record the originating municipality, receiving municipality, and reason for the transfer.

### Dataset references for future integration

- [Lebanon Districts D3 Map](https://github.com/EbrahimKaram/Lebanon-Districts-D3-Map): geographic boundary data that could support point-in-polygon location matching. Validate boundary coverage, administrative level, currency, and underlying data licensing before integration.
- [Lebanon Administrative Divisions](https://github.com/open-admin-data/lebanon-administrative-divisions/tree/master): bilingual administrative names, hierarchy, identifiers, and coordinates for search and labels. Coordinates alone do not establish jurisdiction boundaries. The dataset is published under CC-BY-4.0 and requires attribution.

Neither source alone establishes the responsible municipal recipient. Before enabling routing, verify the mapping from geographic areas/cadastres to municipalities and their receiving accounts. Actual delivery remains backend integration work under either option.

## Technology choices

- **Next.js + React + TypeScript:** application structure, interactive components, and typed issue/status models.
- **Custom CSS with Tailwind CSS v4 configured:** most styling lives in `src/app/globals.css`; no external UI component library is required.
- **Local SVG icons and artwork:** consistent visuals without remote image or font services. Maps use Leaflet with OpenStreetMap tiles, the one external dependency.
- **ESLint and TypeScript:** code-quality and type checks through `npm run lint` and `npm run typecheck`; production compilation through `npm run build`.

## Prototype boundaries

Roles demonstrate UI behavior; they are not secure authentication or server-side authorization. Department selection filters the workspace and does not enforce access restrictions. Data stays in the browser, map tiles use the public OpenStreetMap server, and email preferences do not send emails. Backend persistence, live municipal routing, municipal boundary data, and AI classification or verification remain integration work.
