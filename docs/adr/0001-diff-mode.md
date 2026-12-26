---
status: accepted
date: 2026-12-21
---

# Diff mode: compare the live feed with a reference feed in the editor

## Context and Problem Statement

Users edit a feed, or import a new version of one, and want to see what
changed: on the map, in the sidebar and on every element's page, with the
old values next to the new ones. The reference is the feed as first
imported, or another feed the user loads. How is the diff computed, how are
rows paired between the two feeds, and how is it shown?

## Decision Drivers

- Works for any reference, not only the editor's own history
- Predictable pairing: no guesses presented as facts
- Nothing hidden: every difference between the two feeds is visible
- Plain display: few states, the same look on every element

## Considered Options

- Replay the patch log from the import
- Compare the live store with a reference store, row by row
- Keep diffing in diff.gtfs.zone only

## Decision Outcome

Chosen option: compare the live store with a reference store, because it
works the same for the import and for any other feed, and needs no history.

- **Reference**: a read-only second `FeedStore` in the feed worker, loaded
  only while diff mode is on. The diff is computed between it and the live
  store. The diff never reads history: the patch log is not used, and no
  history is made up for any reference.
- **Choosing the reference**: the import is the reference by default.
  "Compare with..." in the diff banner picks another feed through the load
  modal: an upload, a URL, a catalog feed or another stored feed, taken at
  its current edited version. It is saved as a reference file and recorded
  in the feed state, so it survives a reload. "Back to the import" returns
  to the import. A swap deletes the previously chosen file, never the
  import's. Edits and undo are untouched. Session-only feeds cannot choose.
- **Matching**: rows pair by spec primary key (`getGTFSPrimaryKey`), then by
  one-to-one renames: a removed id and an added id whose entities match on
  content, as in diff.gtfs.zone's `renames.ts`. Ambiguous matches stay
  removed + added, with no suggestions. No merge or split heuristics.
  stop_times pair by trip_id (or its rename), then by stop order: rows at the
  same stop pair in order, as many as possible, and the rows left between
  them pair on stop_sequence. A trip numbered differently, or with a stop
  added or taken out, so compares each stop with itself. shapes compare
  per shape_id as a whole line; files without a primary key compare as
  multisets of whole rows.
- **States**: added (success colour), changed (warning), removed (error).
  Unchanged elements stay as today in the sidebar and are dimmed on the map.
- **Removed entities** open a read-only page built from the reference.
- **Formatting-only differences** are shown, not hidden. They count as
  changed, flagged "formatting only" with both raw values shown, so they
  can be told apart from real changes and filtered out. For that flag,
  numbers compare as numbers (`1.0` = `1`), times as seconds (`8:00:00` =
  `08:00:00`), colours case-insensitively (`ff0000` = `FF0000`), and an
  absent column equals `""`. A `stop_times` row whose only difference is its
  `stop_sequence` is formatting only too: its stop keeps its place. Ids and text never normalize (as in
  diff.gtfs.zone's `normalize.ts`).
- **Columns**: a column with values on one side only is reported once per
  table, as an added or removed column, with a dot on its header. A column
  empty in every row counts as absent. A removed column stays in its
  table, so its old values have somewhere to show. Only rows with a value
  there differ.
- **State**: `diff=1` in the URL hash turns diff mode on, and `labels=1`
  beside it names the changed elements on the map; absent means off. The
  reference choice lives in feed state. Loading another feed (an import, a
  new empty feed, another stored feed) turns diff mode off; a boot, a
  reload, a deep link, a cancelled or failed load and "Compare with..." keep
  it.
- **Where it is**: a navbar button turns it on and off (or `d`), with the
  number of differences as its badge.
- **Out of scope**: stop merges and splits; smart groups (service window,
  time shifts, pattern and trip count changes); file-level checks (zip CRC,
  headers); GTFS Diff v2 and markdown exports.

### Display rules

- **Dots**: a field, row or header that differs gets a dot in its state's
  colour with its sign: success and `+` for added, warning and `~` for
  changed, error and `-` for removed, so that no state rests on colour. A
  formatting-only change has a paper dot and an outlined badge. The dot's
  tooltip names the state.
- **Old values**: a changed field shows its reference value struck under
  the live one. A formatting-only change shows both raw values; a rename
  says "renamed from".
- **Map**: a veil dims the basemap and the unchanged feed. Differing stops,
  shapes, stop lists, pathways and zones draw above it as their own
  mark in the state's colour with its sign, the old geometry dashed under the
  new. Formatting-only changes draw thin, with a paper inside. A merged
  pathway line or number badge of a station is marked when anything in it
  differs. While a route, stop, station, pathway, shape or zone is open, its
  own marks stay at full strength and the others fade.
- **Removed rows in tables**: shown as ghost rows, struck and read-only,
  after the live rows, with a removed dot. A removed row whose group is
  still live shows as struck members of that group instead.
- **Only changed rows**: a toggle beside an open table's counts in Files
  leaves the added, changed, formatting-only and removed rows, whole table
  included, a page at a time. The removed ones are ghost rows after the
  live ones. It is off by default, on for a file opened from the Changes
  list, and kept as `modal_changed=1` in the URL while diff mode is on.
- **Timetable trips**: an added or changed trip column gets a tint and a
  dot. Trips removed from the shown timetable are listed under the grid,
  each linking to its read-only page.
- **Timetable cells**: a changed `stop_times` row gets a warning outline,
  whatever column changed; the corner dot's tooltip lists the old values.
  An added row gets a success outline. A formatting-only change gets the
  hollow dot and no outline. A removed row shows its old time struck, in
  the error colour, under the live cell, which stays editable to add the
  stop back. A removed and an added row sharing a cell (another platform of
  the same station) show as one changed row. A stop gone from every shown trip has no row, so its
  removed times are not drawn.
- **Frequency periods**: an added period gets a success outline. A
  changed field gets a dot, with its old value in the tooltip. A removed
  period sits in its own struck, read-only slot, interleaved with the live
  periods by `start_time`.
- **Revert controls**: while diff mode is on, each difference offers a
  small action taking it back to the reference:
  - a changed field: an undo icon at the end of its struck old-value line
    (`stop_lat` and `stop_lon` revert together); a renamed id: the same
    icon on its "renamed from" line, which renames it back;
  - an entity page's header: "Revert all" on a changed entity, its id
    renamed back included ("Rename back" on a renamed service), in the same
    row and style as the page's other buttons, before its delete button. An
    added entity has no button of its own: deleting it takes it back;
  - a removed entity's read-only page: "Restore", and "Restore with N
    removed rows pointing at it" when there are any; the page then shows
    the live entity;
  - table and Files grid rows: revert a changed row, restore a ghost row or
    a struck group member, remove an added row;
  - the timetable: revert, restore or remove one stop time from its cell,
    where it stays between its neighbours and takes its old `stop_sequence`
    only if that fits there; revert a trip's stop times from its header,
    numbers included (a row that only has another number reverts there, not
    alone); restore a removed trip under the grid and a removed frequency
    period from its slot;
  - the Changes list: one icon per entry, which reverts a changed entry
    whole (renaming it back), restores a removed one or removes an added
    one. Non-table files (passthrough files and `locations.geojson`) have
    none.

  Every revert is one normal patch with its own undo step, a rename back
  and its cascade included. A restore that needs missing rows it points at
  (a trip's route or service) restores them too, after a confirm listing
  them. Removed rows pointing at a restored entity come back only on
  request. There is no bulk revert: a whole feed goes back to the
  reference by loading it again.

### Consequences

- Good, because the import and an uploaded feed are diffed the same way.
- Good, because no pairing is guessed: an unclear rename shows as removed +
  added.
- Good, because formatting noise is visible and flagged, never silently
  dropped.
- Bad, because two stores are in memory while diff mode is on, which
  matters on large feeds.
- Bad, because the reference file must be kept on disk alongside the base.
- Bad, because a stop removed from every shown trip leaves no trace in the
  timetable grid.

## More Information

- [docs/architecture.md](../architecture.md) for the feed worker and patch
  system
- [gtfs-zone-diff](https://github.com/gtfs-zone/gtfs-zone-diff) for the
  rename and normalization rules this follows
