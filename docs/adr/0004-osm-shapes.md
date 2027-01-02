---
status: proposed
date: 2026-12-29
---

# OSM shapes: what OpenStreetMap has under an open station

## Context and Problem Statement

Stops and pathways of a station are points and lines. Whether a platform, a
stair or an entrance is in the right place and on the right level shows only
beside the building itself, which OpenStreetMap often has mapped indoors.
stations.gtfs.zone draws it, and [ADR 0002](0002-station-views.md) left it out
of the editor, because it needs a remote lookup. How does the editor offer it?

## Decision Drivers

- Any feed, with new stations and moved stops, not only published ones
- Nothing is sent anywhere unless the user asks for it
- The feed stays free of data under the ODbL
- The same shapes, levels and look as on stations.gtfs.zone

## Considered Options

- The grid cells of gtfs-zone-stations, matched to the open station in the
  browser by web-common
- The shapes files per published station
- The Overpass API, for the station that is open

## Decision Outcome

Chosen option: the grid cells, because they are cut without any feed, so they
serve every station, and web-common already loads, matches and draws them for
stations.gtfs.zone. A file per station leaves out everything that is not
published. Overpass is slow, limited and not ours to load.

- **Switch**: beside Map / Layers / Graph, off by default. While it is off
  nothing is asked for, not even the list of cells. Once on it stays on, across
  stations and reloads (`localStorage`). It is disabled in the graph, which has
  no places. Its tooltip names the server, which sees the area of the station.
- **A drawing, read only**: `OsmShapes` gets copies of the station's rows and
  gives shapes to the map and the drawing. It never sees the feed, so nothing of
  them can be in the export, the patches or the diff. There is no way to copy a
  shape into the feed: the ODbL would then apply to it.
- **Nothing to click**: a pointer finds what it finds without them. They have no
  page, and a click on empty space keeps its meaning. The legend of the layers
  names the kinds.
- **Credit**: shown on the map and in the layers for as long as shapes are.
- **Levels**: web-common's rules. A platform whose `ref` holds a `stop_id` of the
  station is on the level of that stop; the other floors are matched by the
  platforms. There is no way to correct a floor by hand as on stations.gtfs.zone.
- **Edits**: the shapes follow the rows after each edit. Files that are loaded are
  not asked for again.
- **Failure**: the station stays as it is, with one notice until something loads
  again. Where there are no shapes the switch says so; the files do not tell
  "nothing mapped" from "not covered".

### Consequences

- Good, because the editor adds a switch and the loading, and no drawing or
  matching of its own
- Good, because a station that is being built can be checked against the building
- Bad, because the shapes depend on a server and on the regions it covers
- Bad, because a wrong guess of a floor can only be seen, not corrected

## More Information

- [Station views](../architecture.md#station-views) in the architecture notes
- [OSM shapes](https://github.com/gtfs-zone/gtfs-zone-web-common#osm-shapes) in
  web-common
