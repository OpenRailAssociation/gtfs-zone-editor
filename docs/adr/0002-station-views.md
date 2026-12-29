---
status: accepted
date: 2026-12-26
---

# Station views: an open station as map, layers or graph

## Context and Problem Statement

A station's nodes and pathways lie on several levels, which a flat map draws
on top of each other. stations.gtfs.zone shows them level by level and as a
graph, with a component from web-common. How does the editor offer the same
for the feed that is being edited?

## Decision Drivers

- One notion of what is open: another view is another display of it
- Edits, undo and redo show at once, without moving the reader's view
- Links, reload and the browser's Back work
- Feeds without levels or pathways still give something sensible

## Considered Options

- A Map / Layers / Graph switch on the open station, hosting web-common's
  `DiagramView` over the map
- Levels in MapLibre, by a filter or in 3D
- A link to stations.gtfs.zone

## Decision Outcome

Chosen option: the switch with `DiagramView`, because it draws the feed's own
rows and is already shared. MapLibre cannot draw below street level, and
stations.gtfs.zone only has published feeds.

- **Open object**: the page, in every view. A click in a drawing goes through
  the map's click handling, so it opens the same page or the same list.
- **Default**: the map. The choice is `view=` in the URL and lasts while the
  station is open.
- **Editing**: the sidebar edits in every view. Placing and moving stops stays
  on the map: a point of the drawing is a different place on each level, and
  nodes without coordinates are drawn at an estimate.
- **Data**: only the feed. OpenStreetMap shapes, which stations.gtfs.zone
  draws on the levels, are left out: they would need a remote lookup.
  [ADR 0003](0003-osm-shapes.md) adds them behind a switch.

### Consequences

- Good, because the drawings follow web-common, with no second renderer
- Bad, because the map's tools (add stop, add pathway) are hidden in the
  drawings
- Bad, because diff mode marks changes on the map only

## More Information

- [Station views](../architecture.md#station-views) in the architecture notes
