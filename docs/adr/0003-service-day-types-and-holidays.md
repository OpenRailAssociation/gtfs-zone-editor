---
status: accepted
date: 2026-12-28
---

# Service calendar: exact day types, and holidays from date-holidays

## Context and Problem Statement

One row per service does not answer "what runs on this date", and it does not
scale: MBTA has 128 services, and up to 42 run on one day. The service
calendar is redesigned around day types, groups of dates that run alike. When
do two dates run alike? And where do the holidays shown next to them, and
excluded from a service in one step, come from for any country?

## Decision Drivers

- Nothing hidden: a date that differs by one service is visible
- Predictable: no threshold decides which services a date is said to run
- Works for feeds with `calendar_dates.txt` only, and for any country
- No hand-written holiday lists to maintain
- No cost at load for users who never open the calendar

## Considered Options

For day types:

- Exact sets of services per date
- web-common's `gtfs/day-types.ts`, which merges dates with similar trips

For holidays:

- `date-holidays`, imported on first use
- Extend `us-federal.ts` by hand
- A holiday web API

## Decision Outcome

Chosen options: exact sets, because an editor has to show the one service that
is missing on a date, and `date-holidays`, because it covers over 200
countries and their states offline.

### Day types

- A type is the exact set of services with trips running on a date. Services
  without trips (fare validity, reference trips) would split types for no
  visible reason, so they are left out; the list of services says which have
  none.
- A type is regular when, somewhere, it runs on at least half of the dates of
  its weekdays over 4 weeks or 5 dates; otherwise its dates are special days.
  This only decides how a type is named and coloured, never what is in it.
- Names are parts (weekdays, then a date range, else a service only that type
  runs or lacks, else the number of dates and the range), unique in a feed.
  The caller words them through `t()`.
- A special day is compared with the regular type on the nearest date with
  the same weekday.
- `day-types.ts` stays what timetables use; it compares trips and merges.

### Holidays

- The package is imported dynamically: a chunk of 662 kB, 187 kB gzipped.
- The country comes from `agency_timezone`, by the zones the package lists per
  country. A zone of several countries, or of none, is reported as such and
  the user chooses. A state or province is never guessed.
- A whole country lists every date that any of its states keeps, so nothing is
  missing before a state is chosen: Thanksgiving is no holiday of all of
  Canada. Such a date is listed once and says who keeps it.
- Only public holidays by default. A substitute day counts as the type of the
  holiday it stands for: the package types the US Veterans Day substitute
  `bank`, but it is as much a day off as the others.
- The package reads time zones through `Temporal`, which not every browser
  has, so we pass our own adapter over `Intl`.
- The chosen region is in the feed state in this browser, not in the GTFS,
  which has no field for it, and not in the patch log, since it is no edit.
- Excluding holidays from a service replaces the button for US federal
  holidays, whose hand-written list is gone. It shows the dates first and any
  can be ticked or not. Ticked at first are the holidays of the whole region,
  each once: on its substitute only when the service does not run on the day
  itself. Only days the service runs are listed, and only those get a row: the
  old button also wrote rows for days outside the weekly pattern, which changed
  nothing.
- Licence: the package's code is ISC and its data CC BY-SA 4.0. Nothing of it
  is copied into this repo, so `LICENSES/` and `REUSE.toml` do not change. The
  About page credits it, with its licence and its list of sources.

### Consequences

- Good, because a type never claims a service that does not run on its dates.
- Good, because holidays work for any country, in the app's language when the
  package has the name.
- Bad, because a feed with many irregular dates has many types (31 for Levis),
  so the UI has to keep special days apart from the regular types. The types
  are not listed: a day's cell names its type, and selecting the day lists its
  services and how a special day differs from the usual one.
- Bad, because the holidays are only as right as the package: it lists
  Evacuation Day for all of Massachusetts, though one county observes it.
- Bad, because version 4 of the package declares Node 26 while this repo runs
  Node 24; the parts used here run on both.

## More Information

- [docs/architecture.md](../architecture.md#service-calendar)
- [ADR 0001](0001-diff-mode.md) for the reference side and renames
- [date-holidays](https://github.com/commenthol/date-holidays)
