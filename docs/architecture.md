# Architecture

How the editor is put together, and the invariants that keep it correct.
`AGENTS.md` links here for each rule.

## Module groups

All modules live in `src/modules/` and are instantiated and wired together by
`GTFSEditor` in `src/index.ts`, via constructor injection and callbacks (no DI
framework). Circular references are resolved post-construction by passing
references explicitly.

| Group      | Modules                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feed       | `src/feed/`: `editor-feed.ts` (main-thread client), `feed-worker-api.ts` (store worker, patch log), `feed-loader.ts`, `patch-build.ts`, `patch-apply.ts`, `route-refs.ts` |
| Data       | `gtfs-validator.ts`, `zone-store.ts`                                                                                                                                      |
| Map        | `map-controller.ts`, `route-renderer.ts`, `layer-manager.ts`, `interaction-handler.ts`, `station-view.ts`, `stop-move.ts`                                                 |
| Editor     | `editor.ts` (Files table viewer, Clusterize grid), `ui.ts` (file list / editor / preview state machine), `history-controller.ts` (Changes panel UI)                       |
| Navigation | `page-state-manager.ts`, `breadcrumbs.ts`, `objects-navigation.ts`, `page-content-renderer.ts`                                                                            |
| Views      | `schedule-controller.ts`, `service-days-controller.ts`, `stop-view-controller.ts`, `timetable-*.ts`                                                                       |
| UI         | `navbar-action-list.ts`, `localization-modal.ts`, `reload-setting.ts`, `shortcut-list.ts`, `help-pages.ts`, `tab-lock.ts`                                                 |

## State model

There is no centralized state management (no Redux/Zustand). State is distributed:

- **Feed worker** (`EditorFeed`): the feed's columnar store and patch log;
  the base is an OPFS file, the log and its state live in IndexedDB
- **`PageStateManager`**: URL hash-based navigation state
- **Module-level state**: each controller owns its own state
- **DOM state**: tab selection, active view

The tab title follows the page's crumb trail (`documentTitle`). Home with no
feed open keeps the static page's title and intro, because search engines index
the page as rendered at boot.

## Patch system

Every user edit is a patch: build ops with `insertOp` / `updateOp` /
`deleteOp` from `src/feed/patch-build.ts` and send them with
`EditorFeed.apply` (or `edit` for a built patch). The worker applies the patch
to the store and logs it before the call resolves; nothing writes rows any
other way. Non-table entries (passthrough files, `locations.geojson`) are
patched whole with `EditorFeed.editFile`, or as `files` on `apply` to batch
them with row ops.

## Stop sequence numbers

A `stop_sequence` is an identity: stop_times are keyed on it and translations
name a row by it, so only an added stop changes any, and as few as it can
(`src/utils/stop-sequence.ts`). Time and field edits, clears, shifts and deletes
keep every number, whatever it is: repeated, negative, decimal, empty or text.
Sort and reverse deal the trip's own numbers out again in the new order. An
added stop takes a free whole number between its neighbours, or after the last
goes on with the trip's step; with none free, the rows after it shift up to the
next gap. So rows sharing a number come apart only when a stop goes between
them, and a row without a number, which sorts last, gets one only when a stop
goes after it.

Trip order is the store's: by number, rows without one last, equal ones in file
order. Do not sort a trip's rows again, `Number('')` is 0. A cell names its row
by number and by its index in that order (`StopTimeAt`), so an edit reaches the
right one of several rows sharing a number. The key cannot tell those apart, so
an edit of such a trip deletes and inserts all its rows in one patch
(`stopTimeUpdateOps`, `tripRewriteOps`), which undoes to the same rows in the
same order. The diff shows only what differs, as it compares content.

`tripRewriteOps` (`src/feed/stop-time-ops.ts`) turns a trip's rows before and
after into one patch. The translations naming a row by `record_sub_id` move
with it in the same patch, and are deleted with a row that is deleted; ones
matched by `field_value` name no row and stay. `tests/stop-sequence.test.ts` and
`tests/stop-time-edits.test.ts` hold this.

## Cost of an edit

The open timetable is drawn once per edit. With diff mode on that is after the
summary refresh, by `onPageDiffChanged`, so the marks are never the ones from
before the edit; a refresh that fails still fires it. A refresh overtaken by a
newer one draws nothing.

A redraw replaces only the trip cells whose markup changed when everything
around them is the same (`src/utils/timetable-markup.ts`); a cell whose DOM an
editor changed is always replaced. Cells render without their tooltips and
without the "more" button, which `ScheduleController.dressTimeCell` adds to the
cell under the pointer or holding focus.

`RouteRefsIndex` is built again only for edits writing a column it reads
(`writesColumns` in `src/feed/patch-build.ts`), and so are the places of the
stops without coordinates (`movesStops` in `src/utils/stop-positions.ts`).
`tests/timetable-markup.test.ts`, `tests/route-refs.test.ts` and
`tests/stop-positions.test.ts` hold this.

## Redraws and the open field

Every edit redraws the open page, often after a delay while the worker is busy,
so a redraw can land while the next field is being typed in. Removing a focused
input blurs it, and a blur commits, so `BrowseNavigation.render` leaves the page
alone until the field closes (`afterLiveEditor` in `src/utils/inline-edit.ts`).
A navigation to another page does not wait. `e2e/inline-edit.spec.ts` holds this.

## Frozen rows

Mirror rows (`EditorFeed.table`, `byKey`) are frozen when they reach the
mirror, and a change replaces the row object instead of mutating it. A row
held across an edit keeps its old values; writing to one throws. Copy a row
(or the array) before handing it to anything that mutates it. Rows read from
the worker (`find`, `where`, `byKeys`, `read`) are copies already.

Values are strings, exactly as in the file; parse numbers where they are
used. An absent value is `''`, so test with `||`, not `??`.

## Networks

GTFS allows two mutually exclusive on-disk forms, `routes.network_id` or the
two network files. In the store it is always the two tables, `networks` +
`route_networks`: import synthesizes them from `routes.network_id` when that is
the form the feed used, then clears `routes.network_id`, and nothing reads it
afterwards. Which
form the feed arrived in is remembered as `networksMode` in the feed state
and decides the export form, unless a network has gained a name (which forces
the files form). Never write `routes.network_id` outside export, with one
exception: when the feed also has the network files, Check's
`route_networks_specified_in_more_than_one_file` fixes clear it (after moving
it into `route_networks`, or on its own), since import left it in place.

## Import and export

A feed imported and exported with no edits comes back with the same tables,
columns and rows (row order aside) and its other entries byte for byte. Import
trims values; export leaves out tables with no rows, writes the networks
form described above, and adds an empty `routes.route_short_name` column when
the feed has none (Google requires it). `tests/round-trip.test.ts` holds this
over every feed in `fixtures/`.

## Reference file

Import saves the feed's first base file and records its name as both
`baseName` and `referenceName` in the feed state. `referenceName` is the diff
reference ([ADR 0001](adr/0001-diff-mode.md)) and never changes: compaction
moves `baseName` to a new file but keeps the reference file, and the base file
sweep keeps every file a stored feed names as base or reference (`feedFiles`
in `src/feed/feed-log.ts`). Deleting the feed, evicting it as unedited, or
Settings -> Reset deletes the reference with the base.

The user can compare with another reference instead. `setReference(name,
label, bytes)` in the feed worker records an already written OPFS file as
`compare` in the feed state, so the choice survives a reload, and
`clearReference()` goes back to the import; `openReference()` opens
`compare.name` when set, else `referenceName`. A swap closes the open
reference and drops the diff, saves the state, and only then deletes the
previous compare file; the import's reference file is never deleted by a
swap. Edits, undo and the base are untouched. `feedFiles` and `storedBytes`
count the compare file, so the sweep and eviction keep it and deleting the
feed deletes it.

v0.50 and earlier stored no `referenceName` and deleted the imported base on
compaction. Opening such a feed names its base as the reference while that is
still the import (`withImportReference` in `src/feed/feed-log.ts`). Once
compacted it has none: `openReference()` throws `NO_IMPORT_MESSAGE` until a
compare file is set, and the notice offers "Compare with...".
`tests/reference-file.test.ts` holds this.

## Diff reference store

While diff mode is on, the feed worker holds the reference file as a second
store next to the live one: `openReference()` loads it and `closeReference()`
drops it (`FeedReference` in `src/feed/feed-reference.ts`). The store is
read-only: its writes and property sets throw, so nothing but the reference
file decides its rows. A failed load keeps nothing: a full disk throws
`QUOTA_MESSAGE` and session mode, which has no reference file, throws too.
Opening an open reference or closing a closed one does nothing. The worker
lives as long as its feed, so replacing the feed drops the reference with it.
`tests/reference-store.test.ts` holds this.

`openReference()` also diffs the reference against the live store, and
`closeReference()` drops the diff ([Diff core](#diff-core)).

## Diff core

`FeedDiff` in `src/feed/feed-diff.ts` compares the reference store with the
live one ([ADR 0001](adr/0001-diff-mode.md)). It reads content only: the
patch log is never used, so how the live feed was reached never changes the
diff, and an id renamed in the editor pairs by content like any other.
`diffSummary()` gives counts per table, `diffList` its entries and
`diffEntity` both rows (store table names: `stops`, not `stops.txt`).
Entries are kept by key string, never by row id (live row ids change on
every fold), and unchanged rows are not stored.

**Tables.** A keyed table pairs rows by spec primary key (`keyOf`); rows left
over pair again on the key's canonical values, so `8:00:00` and `08:00:00`
pair as a formatting change. A table with duplicate or missing keys, or no
spec key, pairs as a multiset of whole rows, then of canonical rows; its
entries keep their live row. Single-row tables pair by position.

**Groups.** stop_times are diffed per trip and shapes per shape
(`diff-stop-times.ts`, `diff-shapes.ts`, shared pairing in
`diff-groups.ts`): one entry per trip_id or shape_id, with counts of rows
added, removed and changed. Shape points pair on their sequence compared as
a number; a repeated one pairs only its first row. stop_times pair by stop
order (`diff-stop-pairs.ts`): rows at the same stop pair first, through the
stop rename map, in order and as many as possible (a longest common
subsequence, where equal times and then an equal number choose between the
visits of a loop). The rows left between two such pairs pair on their number,
and the rest are removed or added, so a pair never crosses another. A pair
whose sequence differs keeps its place, so that alone is formatting only. A
trip unedited on both sides with the same pattern and times is unchanged
without reading a row; every shape is read. `tests/diff-stop-pairs.test.ts`
holds the pairing.

**Cells.** Each cell is equal, renamed, formatting only or changed
(`CellComparer` in `diff-cells.ts`). Numbers (enums and coordinates
included) compare as numbers, times as seconds, colours without case; ids
and text never normalize. An entry is formatting only when every differing
column is. A missing value reads as `""`, so a column dropped and a column
written empty are equal. A column with a value on one side only is listed
once per table (`addedColumns`, `removedColumns`), not on every row; a
column empty in every row counts as absent, and a table on one side only
lists none.

**Renames.** `findRenames` in `src/feed/diff-renames.ts` pairs a reference
id missing from live with a live id missing from the reference when their
content matches. `RENAME_STEPS` runs in dependency order, since later
signatures read earlier maps: agency (name, timezone), route (mapped
agency, names, type), stop (name and location_type, within 100 m), service
(days in the window both feeds cover), shape (exact coordinates), trip
(mapped route, direction, headsign, service, shape, stop pattern and
times), then services still one-sided settle through the matched trips.
Matching is one-to-one: a signature shared by more than one id on either
side leaves them all removed + added, with no suggestions, and only a log
line. A reference id then reads as its live id everywhere: a cell that
differs only by a rename is equal, so rows that only follow a rename have
no entry, and a row whose own id was renamed (or a renamed shape) is
changed, with `renamedFrom` and its own count (`DiffCounts.renamed`).
A renamed service with no calendar row on either side has no row of its
own, so it shows as one calendar_dates entry keyed by its live service_id,
changed in `service_id` only; `diffEntity` gives just that column on each
side, found again whenever a patch touches calendar or calendar_dates.

**Updates.** While the reference is open, every edit, undo and redo calls
`update` with the keys its patches touch (`touchedKeys` in
`src/feed/patch-build.ts`): for stop_times and shapes, the trip_ids and
shape_ids. The rename steps run again from the earliest one that reads a
touched table; each map found again is first cut back to its size before
that step (`Renames.before`), the earlier steps keep theirs. The trip step
reads stop_times only to tell unpaired trip_ids apart, so a stop_times edit
runs it only when both sides had some (`Renames.open`). If any map
changed, everything is re-diffed (logged). Otherwise a table paired by
unique raw key re-diffs only the touched keys; a table paired any other way,
or whose key reads a non-empty rename map, re-diffs whole. Every touched
table's column lists are computed again from the live side (the
reference's are cached). For stop_times and shapes, `FeedDiff` keeps the
live columns of each trip and shape (`GroupPresence`) and reads again only
the groups a patch touched, so a column set on one trip and taken back
counts nowhere. Shapes' are kept from the full diff, which reads every
point; trips' are built on the first update, and both again for a new live
store (a fold). A touched group id finds its pair through the trip
or shape map and its inverse (`groupIds`). That relies on a renamed id
existing on one side only in the table it groups: shape ids come from
shapes itself, and the trip step leaves a trip unrenamed while its id still
has stop_times on the other side. With all this, the diff always equals a
fresh full diff. `tests/feed-diff.test.ts`, `tests/diff-renames.test.ts`
and `tests/feed-diff-incremental.test.ts` hold this.

**Revert.** `diffRevert` (`FeedDiff.revert`, `src/feed/diff-revert.ts`)
builds the ops that take one entry, or some of its fields, back to the
reference; it writes nothing, so the ops go through `apply` like any edit.
Values are reference rows read through the rename maps, never the raw rows
`diffEntity` gives, so a reverted row points at the live ids. A changed row
is updated (a table keyed on all fields deletes and inserts); a removed row
is inserted with the rows it owns (`OWNED_ROWS`: a trip's stop_times and
frequencies, a service's calendar_dates, a route's route_networks) and,
recursively, every removed row it points at that live lacks (`parents`,
from the spec's foreign keys); removed rows pointing at it are listed as
`children` and restored only when asked. An added row is deleted with the
added rows it owns. Shapes revert whole. A trip's stop_times revert whole, to
the reference's rows and numbers, or per row, named by its stop_sequence on
each side: a row reverted alone stays between its neighbours and takes its
reference number only where that fits, a restored one else a free number as
an added stop does ([Stop sequence numbers](#stop-sequence-numbers)). Either
way translations follow the rows whose number changes, go with a removed row
and come back from the reference with a restored one. A row's own renamed id is not
written: the result names the `rename` to take back, refused when live
already holds the old id. The revert button plans it with its cascade
(`renamePlan`, which takes a service in calendar_dates only) and sends
`renameOps` after the revert's ops in the same batch, the rename seeing the
reverted values, so one undo takes both back. A shape has no natural key to
plan on, so the worker writes its rename itself (`renameInOps`): points
under the reference id, trips re-pointed. `tests/diff-revert.test.ts`,
`tests/stop-times-revert.test.ts` and `tests/diff-revert-rename.test.ts` hold that after the ops the entry is
gone or narrowed and the diff equals a fresh full diff.

**Files.** Non-table archive entries are diffed in `src/feed/diff-files.ts`
and sit in the summary and lists under their file name (`notes.md`,
`locations.geojson`; table names never hold a `.`, `isDiffFile`). A
passthrough file is one whole-file entry (key `WHOLE_FILE`, `''`) added,
removed or changed by bytes. `locations.geojson` has one entry per feature
id, its columns the differing members (`geometry`) and property names; its
whole-file entry is added or removed with the file, changed when a member
beside `features` differs, and formatting only when only the bytes differ
(spacing, key or feature order). A `locations.geojson` without a unique,
non-empty id on every feature compares by bytes. `diffFileEntity` gives
both texts (none when either side is not UTF-8) or both features. A patch
that writes a file (a file patch or a batch's `files`, `patchTargets`)
re-diffs that file whole.

**Geometry.** `diffGeometry` (`src/feed/diff-geometry.ts`) gives the map
the differing stops, shapes and stop lists as GeoJSON, each feature with
its table, key, state, side and formatting flag; unchanged elements are
left out. Stops sit at their live position, removed ones at their
reference position, and a stop whose coordinates differ as numbers also
gives its reference point and a move line. A changed shape gives its live
line, and its reference line when the points differ. A trip with no usable
shape whose stop list differs gives a line through its stops on each side,
once per distinct line. A zone gives its polygon, and its old outline when it
was redrawn. Pathways are marked along the merged lines and the icons of those
within one place, and stops on the number badges, that the map draws in a station (`src/feed/diff-station-marks.ts`): one is marked when
any row in it differs, so of two bowed lines each has its own mark. A removed
row marks what is still drawn between the same stops, or along the same path, and
is drawn where the reference has it when nothing is, an icon beside those left at
its place. It is built on demand
from the current entries and both stores, so it follows every update; only the
reference's own lines and badges are kept.
`tests/diff-geometry.test.ts` and `tests/diff-station-marks.test.ts` hold this.

**Map.** `DiffLayers` (`src/modules/diff-layers.ts`) draws it while diff
mode is on, refetching after every summary refresh and dropping a result
that lands after a newer request. A veil in the ground colour of the basemap
dims it and the normal layers. Above it each state takes its theme colour
(success, warning, error) and a sign (`+`, `~`, `-`), so that no state rests on
colour. A stop is its own mark with its inside in that colour (`kind` of the
feature), a line has a casing that stands out from the basemap. The old point
or line of a changed element sits under the new one, dashed and without a sign;
a formatting-only change has a paper inside or a thin line. With a route, stop, station, pathway, shape or zone open, its marks and
those of what is part of it (`owners`: a shape's routes, a stop's station, a
pathway line's rows and ends) stay at full strength and the others fade
(`diffFocus`). The layers are kept on top of any added later. A click opens the
live page of the element, or the trip's timetable, from any side of it, and the
read-only page of a removed element. Two removed rows that are one connection open
as one, and that page switches between them as a live pathway's does
(`src/utils/pathway-switch.ts`, held by `tests/removed-pathway-page.test.ts`).

**Layers of a station.** The same marks go over the layers of an open station.
`StationDiffs` (`src/modules/station-diff.ts`) reads the station's rows from the
reference, `stationDiff` (`src/utils/station-overlay.ts`) runs the rule of
`mergedMarks` over what the layers draw, where stops above each other are places
of their own, and `StationPane` gets the result as its `overlay`. The page of a
removed row that is drawn there keeps the station open.
`tests/station-overlay.test.ts` holds this.
`tests/diff-map-style.test.ts` holds this.

**Pages.** An entity page shows the diff through `src/modules/page-diff.ts`,
a module cache like the issue markers: a page awaits `loadDiff(table, keys)`,
which lists the table's entry keys once and fetches the differing ones in one
`diffEntities` call, then its fields read `entityDiff` and `fieldDiff`
synchronously as they render. A `locations.geojson` feature has no row, so
the zone page awaits `loadFeatureDiff` for both sides of it instead (and
`removedFeatures` lists the removed ones). Every change of diff mode (on, off, the summary
refresh after an edit) and every feed swap clears it and fires
`onPageDiffChanged`; the open page then redraws if it holds a
`[data-diff-slot]`, which every field of a stored row carries even while diff
mode is off. An edit clears it too, without a redraw, so the edit's own
redraw already reads the updated entities. The HTML of the dot, the struck
old value and the title badge is in `src/utils/diff-field.ts`.
Every entity page draws its title, badges and buttons through
`entityHeader` (`src/utils/entity-header.ts`), which fixes their order and
wraps at any panel width.
`tests/page-diff.test.ts`, `tests/diff-field.test.ts` and
`tests/entity-header.test.ts` hold this.

**Changed rows.** Files' "Only changed rows" reads `diffRows(table, cursor,
limit)` (`src/feed/diff-rows.ts`) instead of the table: the diff's entries
with both sides, live rows first, then the removed ones. `limit` counts rows,
so a page can end inside a trip or a shape, and the cursor (part, entry, row)
holds only until the next edit. A diff change therefore reloads from the
start, as many rows as were shown. Only rows with a stored live row enter
the grid's editable `tableData`; removed rows, and a renamed service's
calendar_dates entry, are drawn after them with no row index
(`src/utils/changed-rows.ts`). While a cell has the focus the rows stay where
they are and only their marks follow; they reload when it is gone. Pending
edits name their row by index, so they are saved before the rows are replaced.
Overlay files filter in their editable table. `tests/changed-rows.test.ts`
holds this.

**Cost.** Measured in Node on MBTA (126614 trips, 3.24 M stop_times rows,
452737 shape points, 2000 frequencies added), on a busy machine, so times
vary up to twice between runs. The full diff against its own import takes
2.7 to 4.9 s with a 140 MB heap peak; against a copy with half of every id
re-keyed, 17 to 31 s with a 380 MB peak. Per edit against its own import: a
shapes, stop, calendar_dates or agency edit 130 to 280 ms, most of it the
trip rename step, a stop_times edit (which skips it) or a frequencies edit
under 30 ms, the first stop_times edit 400 ms more (it builds the trips' live columns), and an
edit that changes a rename map a full re-diff. Against the re-keyed copy, every edit that reaches the
trip step takes over 2.5 s, and a calendar_dates edit that re-pairs a
service a full re-diff.

## Station views

While a station, or a stop or pathway in one, is open, a switch over the map
shows it as Map, Layers or Graph ([ADR 0002](adr/0002-station-views.md)).
The switch and the drawings are web-common's `StationPane`
([Station views](https://github.com/gtfs-zone/gtfs-zone-web-common#station-views)),
shared with stations.gtfs.zone; `StationView` (`src/modules/station-view.ts`)
gives it the rows and the open page. It covers the map, which keeps its size.

**One open object.** The page is what is open, in every view. A drawing lights
the page's stop or pathway (`focusOfPage`), and a click in one becomes the
click targets the map would have and goes through the map's
own handling: the page of a lone connection, or the "At this place" list for a
line of several pathways and for a number. What is pointed at in a drawing, on the open
station's part of the map or in a row of the page (`STATION_REF_ROWS`)
is marked in the others too. While a stop or pathway is open, what it does not
touch fades in every view; on the map `stopSpotlight`
(`src/utils/stop-spotlight.ts`) joins that with the route spotlight, and the
open station's stops follow the former. A click on empty space, or on a level's
plate, goes up as on the map: to the parent stop, or home from the station. It
waits for a second click first, which zooms. When the map is uncovered it
highlights the open object again, and moves to it if it is out of sight and
auto-zoom is on, or if it is the stop that was just moved.

**Which station.** `stationIdOfStop` (`src/utils/station-rows.ts`) climbs
`parent_station` to the nearest row with `location_type` 1, so a boarding
area is in its platform's station; the map's expanded station uses the same.
`stationRows` copies the rows the drawing needs, once per edit of stops,
pathways or levels: `DiagramView` compares them by identity, and keeps its
rotation and zoom while its `key` stays, which it does through edits, undo
and a rename of the station.

**URL.** `view=layers` or `view=graph` sits in the feed half of the hash, as
`diff=1` does; the map has none. The switch pushes an entry, moving within
the station keeps the param, and a page outside it drops it, one in another
station included. Moving a stop is only done on the map: the move starts with
`showMap()` and ends, saved or not, with `restoreView()`, neither of which is
a step in the history.

**OSM shapes.** With the switch beside the views on, `OsmShapes`
(`src/modules/osm-shapes.ts`) loads what OpenStreetMap has around the open
station and `StationView` hands it to the map and the drawing
([ADR 0004](adr/0004-osm-shapes.md)). It gets the copied rows and never the
feed, and asks for nothing while the switch is off. `LayerManager` draws the
shapes under everything of the feed, again with each style, and takes them off
the map when there are none. `tests/osm-shapes.test.ts` and
`e2e/osm-shapes.spec.ts` hold this.

`tests/station-rows.test.ts`, `tests/station-view.test.ts` and
`tests/station-view-restore.test.ts` hold the views, the first over
`fixtures/station`.

## Spec overlays

`baseGtfsSpec` in web-common's `gtfs/spec/gtfs-spec.ts` is the MobilityData spec, verbatim.
Additions from other sources are overlays (`GTFSSpecExtension` in
`gtfs/spec/extensions/types.ts`): files, fields (placed with `after`),
enum values and behavior notes. `applyExtensions` layers them onto a copy of
the base and stamps `origin` (e.g. `'google'`) on each item it adds; it throws
when an overlay targets a missing file or field or re-adds an existing name or
value. The result, `gtfsSpec`, is what the adapter and the rest of the app
read, so overlay fields and values are known: they get typed specs, enum
options and Zod schemas like base ones. Every field an overlay adds to a base
file is Optional, so its schema entry is optional and a feed without the
column still parses.

A field an overlay adds to a base file shows only when the rows carry the
column or the user added it (`specFieldShown` in
`src/utils/extension-fields.ts`, the same rule as extension fields); the Add
field dialog offers the hidden ones by name. Labels carry the overlay's badge
and link to its reference, and overlay notes render under the description in
field tooltips and, for file notes, in the Files view (`src/utils/spec-origin.ts`).

Fields of an overlay file carry no `origin` of their own; the file's `origin`
marks them. Enum values inside an overlay field likewise carry `origin` only
when set by hand, so base route types in `stops.txt` `vehicle_type` stay
unmarked.

Never put an overlay item in `gtfs/spec/files/*.ts`. Web-common's
`pnpm check-spec` checks the base against its `reference/gtfs-reference.md`
and every `origin: 'google'` item against `reference/google-reference.md`.

## Extension fields

Extension fields are unknown columns: neither the base spec nor an overlay
names them. (A column an overlay names is a known extension and has a real
spec; see [Spec overlays](#spec-overlays).) An unknown column of a CSV table
exists because rows carry that key, so
`extensionFields(tableName, rows)` in `src/utils/extension-fields.ts` is the
only source of the list, and `extensionFieldSpec` supplies the synthetic
optional-text spec every renderer needs. Both shared field renderers
(`editable-table.ts`'s `columnFields`, `inline-editable-field.ts`'s
`renderInlineEntityFields`) append them after the spec fields that show.

The one thing data-derivation cannot express, a column the user just created
with no values yet, lives in the feed state under `extensionColumns`. Never
add extension fields to the Zod schemas: those are generated from
web-common's `gtfs/spec/`, whose `pnpm check-spec` blocks the divergence.

## IndexedDB requests

No IndexedDB request may be waited on without a way out. An open or delete
queued behind a blocked version-change operation fires no event at all, not
success, not error, not even `blocked`, so a bare `await` on one hangs forever
with nothing logged. Everything on the boot path goes through the helpers in
`src/utils/idb-request.ts`.

A blocked delete is not a completed delete: reporting it as success and
reloading leaves the request queued and wedges every later request on that
database, including the next page load's version probe.

The other half of the rule is never to be the blocker: the open connection
carries a `blocking` handler that closes it when another tab needs an upgrade.

## File name links

A GTFS file name shown on its own (a title, an intro, a removed page) goes
through `fileLink` in `src/utils/file-link.ts`: the name opens the file in
Files over the current page, and an icon opens its GTFS reference section. A
file the Files list does not show keeps the icon only. Names inside a button
or a whole-row link, in a tooltip, a toast or a form stay plain.
`tests/file-link.test.ts` holds this.

## Yielding on long jobs

Never yield with `setTimeout` on a long job: a hidden tab clamps timers to
about one second, so a pass that yields per step turns into a hang that looks
like a wedged database. Measured in Firefox with the tab hidden: ten
`setTimeout(0)` round trips took 10059ms, ten MessageChannel round trips took
1ms. `yieldToEventLoop` in `src/utils/async-yield.ts` is the only yield
primitive, it posts on a shared MessageChannel, and it stays a macrotask so the
progress bar still paints.

## Feed-scoped caches

Every module is constructed and can read feed data before a feed exists, so a
cache guarded only by `if (this.cache)` or `=== null` pins the empty boot
scaffold for the whole session. Feed-scoped caches key on `feedGeneration` or
subscribe to `onFeedReplaced`.

`EditorFeed.adopt` is the single emit point and fires once the new feed is
open, its log replayed. Use the pull side (`feed.feedGeneration` as part of
the memo key) for anything recomputable synchronously; use `onFeedReplaced`
only when the invalidation needs imperative or async work.

Nothing begun on one feed may be written to or shown on the next. The first
`onFeedReplaced` listener (`src/index.ts`) drops the published Check issues,
the live inline editor, the raw grid's pending cells and the modals the URL
does not name, before any listener that redraws. A load saves what is being
typed into the open feed before releasing it.

## Service calendar

`EditorFeed.serviceCalendar(side)` gives every service's dates and trip count
for the live feed or the open diff reference, read in the worker in one scan
of `calendar`, `calendar_dates` and `trips` (`src/feed/service-calendar.ts`).
On the reference side a renamed service has its live id, as everywhere in the
[diff](#diff-core). Each side is read once and shared by its callers. An edit
or history move of one of the three tables drops the live side. Any edit drops
the reference side, since any table can change which services pair as renamed,
and so does opening, closing or swapping the reference. An edit that fails
drops both. A date that does not exist (`20260231`) is read as none, and an
end date past 2199 (`99991231`) as the end of 2199, since days are listed one
by one. `tests/service-calendar.test.ts` holds this.

`serviceDayTypes` (`src/utils/service-day-types.ts`) groups the dates by the
exact set of services with trips running on them
([ADR 0003](adr/0003-service-day-types-and-holidays.md)). It is pure and gives
name parts, not text. `tests/service-day-types.test.ts` holds that the types
partition the dates and that no two have the same name parts.

Holidays come from the `date-holidays` package through `loadHolidays`
(`src/utils/holidays.ts`), the only import of the package, so that it stays
out of the initial bundle. The region the user picked is `holidayRegion` in
the feed state, next to the patch log: it is kept in this browser, goes with
the feed, is no edit and is never exported. Null follows
`agency.agency_timezone`. A whole country
lists the holidays of its states too, each saying whose it is.
`tests/holidays.test.ts` holds what is listed.

`ServiceCalendarView` (`src/modules/service-calendar-view.ts`) draws it in the
Service Calendar window and on the feed page, with its day cells in
`service-calendar-cell.ts`. Where two months fit beside the list of services
(`yearFits`) it is a year next to that list; with less room it is one month
over it. The list (`service-calendar-services.ts`) has every service of the
feed, those without trips and those that are never active too, and says so of
them, most trips first and then by `service_id`. A selected day narrows it to
the services whose dates include that day. In diff mode the services only the
reference has, or that are no longer active on that day,
follow struck. Redraws replace the parts around the list and leave its rows to
`mountLazyList`.
`loadCalendarModel` gathers what it draws: the day types, each service's routes
and, in diff mode, `dayChanges` (`src/utils/service-day-changes.ts`), the
services that gained or lost each date against the reference. A changed day is
marked as such, next to its type: an edit to one service often also turns a
date into a special day, which alone would not say what changed.
`tests/service-calendar-model.test.ts` and `tests/service-day-changes.test.ts`
hold this. Holidays are drawn when they arrive and never waited for
(`HolidayRegionPicker`). The region is chosen in the
[Localization modal](#localization); `EditorFeed.onHolidayRegionChanged` tells
every picker, each of which redraws its calendar once
(`tests/holiday-region-picker.test.ts`). The grid itself (`src/utils/calendar-grid.ts`) knows
nothing of services. `e2e/service-calendar.spec.ts` covers the whole.

A route's timetables are rows, one per service, on the route page, on the stop
page and in the timetable browser (`src/modules/service-rows.ts`), with the
service's days in the same words as in that list and, from `loadServices`, a
diff dot. `tests/service-rows.test.ts` and `e2e/service-rows.spec.ts` hold this.

### Editing a service's days

`ServiceDaysView` (`src/modules/service-days-view.ts`) draws one service on
its page, on the same grid, one month at a time at every width, with each
day a switch. `setDayOps`
(`src/utils/service-day-edit.ts`) turns a day on or off by writing or deleting
its `calendar_dates` row, never the `calendar` row, and leaves the date with
the one row it needs: none when the weekly pattern already says so, never one
that repeats the pattern (an imported one is turned round or deleted), never
two for the same date. Edits run one after the other, each on the rows the
last one left, and are kept when the user leaves the page meanwhile.
`tests/service-day-edit.test.ts` holds the rows from any state. An edit redraws
the page, which asks the worker for all it needs at once: a read that waits for
the one before also waits for whatever the worker or the map does in between.

The calendar is also where the `calendar` row is edited: the weekday names over
the days are switches of the weekly pattern, and the Change Start Date
and Change End Date buttons take the next day selected. A service without the row gets one with its first weekday. The
form above has only the fields the calendar does not show.

Every service is drawn the same way, whether or not it has an active weekday:
a day active through `calendar_dates` and not through the weekly pattern is
"Service added", the start and end date are marked and the days beyond them
shaded, and the key is the same. One only in `calendar_dates` has no start or
end to mark. `tests/service-days-view.test.ts` holds this.

In diff mode the old pattern, the old start and end and each `calendar_dates`
row that differs can be reverted there, also when the rows differ and the days
do not.
`e2e/service-page.spec.ts` covers the page.

A new service is asked for its `service_id` only (`new-service-modal.ts`) and
starts with no active weekday. Its dates come from `defaultServiceRange`: each
from `feed_info`, else the first or last service day, else today and a year on,
never a start after the end. `tests/default-service-range.test.ts` and
`e2e/new-service.spec.ts` hold this.

## Check issues

Every issue the Check pass raises names its row as a `ValidationEntity`
(file, key, field, value), so Check lists each row, the entity pages mark the
field and a fix knows what to write. In `src/feed/feed-validate.ts`,
`Sweep.error` and `Sweep.warning` take the entity; `Sweep.feedError` is
the only way to raise without one, and takes only a `FEED_LEVEL_CODES` code
(`src/utils/issue-codes.ts`): an unreadable file, or neither calendar file.
A missing or empty required file goes through `Sweep.fileError`, whose entity
names the file alone. A problem spanning rows (a route_networks conflict, a
fare product's rider categories) is raised once per row.
`tests/issue-entities.test.ts` holds this over a broken feed.

A file-level kind (`IssueKind.oneRow`: unknown, missing or empty files,
unknown or missing columns) groups by code only, so Check lists it as one
row with each file as an instance and the column as its detail.

An issue about the whole row (`IssueKind.wholeRow`: unused rows, duplicates;
or raised on no field) is marked on the row's key field (`service_id`,
`stop_id`), and beside the page title only for files without a single key
field (shapes.txt, feed_info.txt). `tests/whole-row-markers.test.ts` holds
this.

A service page shows every issue on its `calendar` row and on its
`calendar_dates` rows: on the field, or for a date in the list of dates with
issues over the calendar and on the day. An issue that names the service but is
about some of its dates says which in `ValidationEntity.concerns`.
`service_outside_feed_dates` does: a service active outside the `feed_info`
dates, once per service. Its fix (`src/utils/service-trim.ts`) moves the
service's dates to the feed's and deletes the exceptions beyond them, and is
only offered where the service keeps an active day and a start before its end.
`tests/service-feed-dates.test.ts` holds this.
`added_date_outside_service_dates` is another: a service with added dates
outside the range of its own `calendar` row, once per service. It has two fixes
(`src/utils/added-outside.ts`): one moves `start_date` and `end_date` to the
added dates and edits the exceptions so that the same days stay active, the
other deletes the added dates. `tests/added-outside.test.ts` holds this.

## Map stops

Stops and stations are drawn by web-common's `StopMarkerLayers`, which owns
every size, colour and zoom; the editor only gives it data and states.
`MapTiles.buildStops` cuts the data in the feed worker: a stop carries its
kind and the colours and badges of the lines that serve it. Names and badges
are only in the tiles that draw them. An open station takes no other stop off
the map: like any open stop it spotlights the lines that serve it, those of its
platforms, and what they do not serve is dimmed.

The lines come from `routes.txt` and `stop_times.txt`, so the stops are
indexed again after an edit to `stops` or `routes`, and after an edit to
`trips` or `stop_times` that changes which routes stop where
(`RouteRefsIndex.onServiceChange`). A retimed trip indexes nothing.
`tests/map-stops.test.ts` holds this.

## Marks

How a stop, a pathway, a line or a diff state looks is defined once, in
web-common's `src/marks/` (tokens, glyphs, contrast), for the map, the lists,
the search and the map key. The editor draws with it: `stopRowIcon`
(web-common's `gtfs/stop-mark`) and `routeRowIcon` (`src/utils/entity-icons.ts`)
in every list and picker, `pathwayIcon` and `objectIcon` for the rest, `stopKind`
(`src/utils/stop-marks.ts`) and `stopMarkPx` for the marks it puts on the map
itself (diff, move mode).
Colours on the map follow the ground of the basemap (`mapGround`), never the
page's theme, and a theme colour passes through `mapAccent`, `onGround` or
`casingFor` first. What is out of focus is at `FADED`, and a hit area is at least
`HIT_PX` wide. `tests/marks.test.ts` and `tests/diff-map-style.test.ts` hold
this.

## Map style

`MapController.followStyle` is the one place that watches the basemap's style.
A feed can load before the style, and a new style drops every source and layer,
so each `style.load` draws the feed that is open at that moment, and a map
update waits for a style and starts over when the style changes under it.
`isStyleLoaded()` is no test for this: it is also false while the sources of a
usable style load. `RouteRenderer` and `LayerManager` add nothing to a map the
feed is not drawn on; the draw reads the rows and the focus as they are then.
`e2e/map-style.spec.ts` holds this.

## Map camera

The camera follows navigation, not edits. A page render moves it only when the
page is not the one the map was last pointed at (`lastFocusedPageState` in
`BrowseNavigation`), so an edit, an undo or a redo redraws the highlight and
leaves the view alone, also when the open page's row is gone. History moves
draw the whole map again with `MapController.redrawMap`; only `updateMap`, for
a feed just loaded, frames the feed. `tests/camera-on-edit.test.ts` holds
this.

## Clicks on the map

A click opens one object, unless several share its spot: a station's number
badge (its stops), the icon of several connections that start and end at one place
(up and down of one elevator are one, and open directly), a line that three or
more connections share, two bowed pathways less than 10 px apart, pathways at the point
where they cross, or stops drawn on the very same spot.
web-common's `station-choice` then opens the option picker over them, and
a pick takes the same path as a click on that object. Otherwise the nearest
pathway counts, and a stop comes before a pathway or a route label only where
its marker is hit.

A pathway published as one row per direction is one line and one entry in the
picker (web-common's `gtfs/pathway-connections.ts`; opposite escalators and
moving sidewalks are two). A click on the line opens the row that leaves from
the nearer end, or in diff mode the one that differs, and the pathway's page
links to the opposite one. In add-pathway mode the list has the stops that can
be an endpoint. What a click means is web-common's `map/station-click` and is
tested there; `src/modules/map-click-chooser.ts` adds the marks of diff mode, held
by `tests/map-click-chooser.test.ts`.

## Transfer lines

The open stop's transfers are drawn as one line per other stop, or a ring where
both are at one place (`src/utils/drawn-transfers.ts`, held by
`tests/drawn-transfers.test.ts`). Rows of both directions share the line, which
has an arrow only where they go one way. It is dashed when every row is type 0,
red with a sign when every row is type 3, and solid otherwise; a type 3 row
counts for nothing beside one that allows the transfer. Types 4 and 5 link trips
and are not drawn. The line is ink in a pale casing, the reverse of a walkway,
with the accent under the one that is pointed at, and the round icon of
`src/utils/transfer-icon.ts` in its middle. A click opens the Transfers modal
scrolled to the rows between the two stops, and leaves the stop open: stops and
pathways go first, as do changed lines of the diff, and routes and zones after.
Ids in a transfers table link to their stop, route or trip
(`src/utils/transfer-stops.ts`).

## Timetable modal

An open timetable follows every edit (`src/modules/timetable-modal.ts`). A
rename re-points it. When an undo, a redo or a revert leaves nothing that names
its service, no calendar row, exception or trip of its route, it closes
(`timetableServiceGone`), back to the page below.
`tests/timetable-service-gone.test.ts` holds this.

## Keyboard shortcuts

`src/modules/shortcut-list.ts` holds the commands, web-common's
`ui/keyboard-shortcuts.ts` runs them. While a modal is open only undo and redo
run, so other keys keep their browser defaults there (type-ahead in a select,
find in page). In a text field undo is the browser's own; a select has none, so
both run there too.
`tests/shortcut-list.test.ts` holds this.

## Localization

The Localization modal (`src/modules/localization-modal.ts`, `modal=localization`)
has the [units](#units) and the feed's [holiday region](#service-calendar). The
region is automatic by default (`holidayRegion` null): the country of the first
agency's `agency_timezone`, when only one country has that zone. The language is
web-common's own navbar menu (`kind: 'locale'`).

Language and units are read at boot, so changing one reloads the page, always
through `storeAndReload` (`src/modules/reload-setting.ts`): it waits until
`EditorFeed.settled` says that every edit is saved, and a session without
storage asks first when the feed has edits. `guardLanguageMenu` takes the
language menu's clicks before web-common's handler, which reloads at once. The
next boot opens the same feed without the load modal (`takeReopenFeed`), and the
URL brings the same page and modal back. `e2e/localization.spec.ts` covers it.

## Units

Metric is the default; the Localization modal switches to imperial and
reloads. The setting is read and written only through `getUnits` /
`setUnits` in `src/utils/units.ts`. All maths and stored values are metres
(speeds m/s or km/h); imperial is display only, through `formatDistance`,
`formatLength` and `formatSpeed`, with the metric value in brackets
("0.75 mi (1.2 km)"). The shape tolerance slider has one set of stops in
metres (`SIMPLIFY_LEVELS` in `src/utils/shape-tolerance.ts`), only labelled
in the current units, so a switch never changes the tolerance.

The worker stays metric. A Check issue that shows a distance or speed carries
`text`, a `{ key, params }` message with raw metres (`_m`) or m/s (`_mps`)
params, and Check formats it in the current units when shown
(`src/utils/issue-text.ts`). Deep pass issues carry the same `text`.
