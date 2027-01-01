# Connecting the frontend

Which endpoint each screen of `frontend/` uses, where the first prototype and the API differed,
and how to get a typed client. The frontend is connected and follows the API; its own README says
how it works. Swagger (<http://localhost:3000/v1/docs>) stays the contract: it has every
field, rule and error.

## Run both together

1. Start the backend: [getting-started.md](getting-started.md). It uses port 3000.
2. Start the frontend, which uses port 3001:

   ```bash
   npm run dev
   ```

The backend already accepts browser calls from ports 3001 and 5173 (`CORS_ORIGINS` in `.env`).

## A typed client

Generate the types from the running API with `npm run api:types`. Run it again whenever the API
changes: a field that
moved is then a type error, not a surprise in the browser.

```bash
npm run api:types
```

```ts
import createClient from 'openapi-fetch';
import type { paths } from './schema';

export const api = createClient<paths>({
  baseUrl: 'http://localhost:3000',
  // The API takes lists as one value: ?status=reported,resolved
  querySerializer: { array: { style: 'form', explode: false } },
});

const { data, error } = await api.GET('/v1/issues', {
  params: { query: { municipalityId: 'mun_demo', status: ['reported', 'in_progress'] } },
});
if (error) showMessage(error.error.code); // a code to translate, never text to show
```

A request with photos is `multipart/form-data`: build a `FormData` and pass
`bodySerializer: (body) => body`.

## Screens and endpoints

| Screen                        | Endpoint                                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First start of the app        | `POST /v1/devices` once; keep the ID and send it as `X-Device-Id`                                                                                                |
| Municipality picker           | `GET /v1/municipalities`                                                                                                                                         |
| Neighbourhood feed            | `GET /v1/municipalities/{municipalityId}/areas` for the names and outlines, then `GET /v1/issues?municipalityId=&areaId=`                                        |
| Home: the four numbers        | `GET /v1/issues/stats?municipalityId=`                                                                                                                           |
| Home: recent progress         | `GET /v1/issues?status=resolved&limit=3`                                                                                                                         |
| Explore: cards and table      | `GET /v1/issues` with `search`, `category`, `status`, `sort`                                                                                                     |
| Map                           | `GET /v1/map/issues?bbox=` for the visible area                                                                                                                  |
| My reports                    | `GET /v1/reports/mine`; open one with its `issueId`, unless `heldBack` is true: it is being checked and has no public page yet                                   |
| Supported                     | `GET /v1/issues?ids=` with the IDs the app remembers (the server cannot tell who supported what)                                                                 |
| Support button, on and off    | `POST` and `DELETE /v1/issues/{issueId}/support`                                                                                                                 |
| Issue details                 | `GET /v1/issues/{issueId}`                                                                                                                                       |
| Report form: email me         | `followEmail` on `POST /v1/reports`: the sender follows the issue the report becomes                                                                             |
| Logo and colour               | `branding` on each item of `GET /v1/municipalities`; the platform's own in `GET /v1/branding`                                                                    |
| Settings: logo and colour     | `PATCH /v1/staff/branding`, `PUT` and `DELETE /v1/staff/branding/logo`; the admin uses `/v1/admin/branding`                                                      |
| Charts on the dashboards      | `byCategory` and `trend` on `GET /v1/issues/stats`                                                                                                               |
| Issue details: where          | `areaId` of the issue (null outside every area); the name is in the list of areas above                                                                          |
| Issue details: email me       | `POST /v1/issues/{issueId}/followers` with `email` and `locale`; when the answer has `confirmationNeeded: true`, say "open the link in the email we sent you"    |
| Issue details: still there?   | `POST /v1/issues/{issueId}/still-there` with `answer`, shown when `stillThere.due` is true                                                                       |
| Unsubscribe page (`?token=`)  | `POST /v1/followers/unsubscribe` with the `token` of the link                                                                                                    |
| Confirm page (`?token=`)      | `POST /v1/followers/confirm` with the `token` of the link; the page is at the address in `FOLLOW_CONFIRM_URL`                                                    |
| Report: which municipality    | `GET /v1/geo/resolve` for the confirmed pin                                                                                                                      |
| Report: similar issues        | `GET /v1/map/nearby` for the pin and category                                                                                                                    |
| Report: category              | `POST /v1/reports/category-suggestion` with the text typed, and `lat`, `lng` once the pin is set: preselect `category`, and show `team.name` as where it will go |
| Report: send                  | `POST /v1/reports`, with `category` when the resident kept or chose one; `GET /v1/devices/me/report-quota` for what is left today                                |
| Staff sign-in                 | `POST /v1/auth/sign-in`, `/refresh`, `/sign-out`                                                                                                                 |
| Board, task list, viewer list | `GET /v1/staff/issues` with `search`, `fieldRoleId`, `severity`, `sort=priority`                                                                                 |
| Board: numbers                | `GET /v1/staff/dashboard/summary`: counts, resolution rate and time, recent activity                                                                             |
| Board: last week in short     | `GET /v1/staff/digests?limit=1` (managers and viewers)                                                                                                           |
| Board: departments            | `GET /v1/staff/field-roles`                                                                                                                                      |
| Areas (managers)              | `GET`, `POST /v1/staff/areas`, `PATCH`, `DELETE /v1/staff/areas/{areaId}`: `name` and `boundary`, a GeoJSON Polygon (it comes back as a MultiPolygon)            |
| Board: by area                | `GET /v1/staff/issues?areaId=`; every staff issue carries `areaId`                                                                                               |
| Review: status                | `POST /v1/staff/issues/{issueId}/status`; show only `allowedTransitions`                                                                                         |
| Review: resolve with a photo  | `POST /v1/staff/issues/{issueId}/resolve`                                                                                                                        |
| Review: title and description | `PATCH /v1/staff/issues/{issueId}/texts` with only the languages rewritten; `machineTranslated` says which languages the AI wrote                                |
| Review: priority              | `PATCH /v1/staff/issues/{issueId}/classification` (`severity`)                                                                                                   |
| Review: hazards               | `PATCH /v1/staff/issues/{issueId}/classification` with `hazards`, the whole right list (empty when nothing is dangerous)                                         |
| Review: not public yet        | `heldBack: true` on a staff issue: residents do not see it until staff change anything on it (confirming the classification is enough)                           |
| Review: team                  | `PATCH /v1/staff/issues/{issueId}/assignment`                                                                                                                    |
| Review: route elsewhere       | `POST /v1/staff/issues/{issueId}/transfer`                                                                                                                       |
| Review: merge duplicates      | `POST /v1/staff/issues/{issueId}/merge`                                                                                                                          |
| Master admin: table           | `GET /v1/admin/overview` (`total`, `byStatus`, `urgent`; the rate is `resolved / total`)                                                                         |
| Master admin: needs attention | `GET /v1/issues?severity=high,critical&status=reported,acknowledged,in_progress`                                                                                 |
| Master admin: no municipality | `GET /v1/admin/reports/unassigned` (place and nearest outline of each waiting report)                                                                            |

Every change by staff sends the `version` it last read. On `VERSION_CONFLICT`, reload the issue:
someone else changed it first.

## Names that differ

**Roles:** admin is `municipality_manager`, officer `field_officer`, viewer `viewer`, master
`master_admin`.

**Statuses:** the board has three columns, the API four open or resolved statuses. Show
`acknowledged` in the "In progress" column. Dragging from Reported to In progress is then one
call, to `acknowledged`; "work has started" is a second one, to `in_progress`. An issue can only
be resolved from `in_progress`, and a resolved one can be reopened for 7 days.

**Priority:** the high, medium and low of the prototype are the API's `severity`, which also has
`critical`. `priorityScore` (0 to 100) is computed; use it for the order, not as a label.

**Categories:** the API has more, because each one is routed to a team.

| Prototype    | API categories                                                    |
| ------------ | ----------------------------------------------------------------- |
| `roads`      | `pothole`, `road_damage`, `sidewalk`, `traffic_sign`              |
| `waste`      | `garbage`                                                         |
| `lighting`   | `streetlight`                                                     |
| `water`      | `water_leak`, `sewage`                                            |
| `spaces`     | `fallen_tree`, `graffiti`                                         |
| `violations` | none yet; `stray_animals` and `other` have no match the other way |

**Votes:** `upvoteCount` starts at 0 and does not count the first reporter. Show it plus one to
match the prototype.

**Teams** are created by each municipality, with names in its own languages, so they come from
the API and not from the dictionaries.

## To decide together

The prototype and the API disagreed here. The frontend now does what the API does; these stay open
until the team chooses.

| Question                              | Prototype                          | API today                                                                                                                                                           |
| ------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is a photo required?                  | Optional                           | Required, 1 to 3: the AI classifies from it                                                                                                                         |
| Who writes the title and category?    | The resident                       | The AI; staff can correct the category                                                                                                                              |
| Is there a street name?               | Required text                      | No field; only the map position                                                                                                                                     |
| Who picks the municipality?           | Two options, undecided             | Assigned from verified boundaries; `geo/resolve` lets the app show it                                                                                               |
| Are the description and photo public? | Shown to everyone                  | Hidden: they can identify someone. Only photos of the fix are public                                                                                                |
| Are staff notes public?               | Shown in the public timeline       | Hidden from residents                                                                                                                                               |
| Weekly email updates                  | A form that saves an email address | Built another way: an email per status change of one issue, for an address left on that issue (`POST /v1/issues/{issueId}/followers`). No weekly email to residents |
| A `violations` category               | Yes                                | No                                                                                                                                                                  |
