/**
 * Application-wide configuration constants.
 * All magic numbers live here: import CONFIG rather than inlining literals.
 */
export const CONFIG = {
  // IndexedDB database of the previous storage layer, deleted at boot.
  LEGACY_DB_NAME: 'GTFSZoneDB',

  // IndexedDB: how long an open or delete request may sit unanswered before we
  // treat the database as wedged. A request queued behind a blocked
  // version-change operation fires no event at all, so without this the boot
  // hangs forever with nothing logged.
  DB_REQUEST_TIMEOUT_MS: 8_000,

  // Editor (table view)
  // Rows the Files grid loads; a longer table shows its first rows only.
  FILES_GRID_MAX_ROWS: 100_000,
  CLUSTERIZE_ROWS_IN_BLOCK: 50,
  CLUSTERIZE_BLOCKS_IN_CLUSTER: 4,

  // Long lists (top-bar modals): rows a lazy list appends per
  // page as it scrolls.
  MODAL_LIST_ROWS: 50,
  // Timetable browser: services above which a section lists each route's
  // timetables instead of drawing a route x service matrix.
  TIMETABLE_BROWSER_MAX_COLUMNS: 30,
  // Timetable opened on a trip: how long its column highlight holds before
  // fading, and how long the fade takes.
  TRIP_HIGHLIGHT_MS: 1_200,
  TRIP_HIGHLIGHT_FADE_MS: 1_000,
  // Service calendar: groups of services with the same dates its service list
  // shows, and adds per "Show more".
  CALENDAR_SERVICE_GROUPS: 20,
  // Service page: added or removed dates above which their list is folded.
  SERVICE_EXCEPTIONS_SHOWN: 12,

  // Enum menus: option count above which the searchable modal opens instead.
  ENUM_MODAL_THRESHOLD: 15,

  // Renaming an ID: cascade size above which the impact modal warns before
  // applying. A stop rename on a city feed rewrites every stop_times row that
  // stops there, which is slow but fine - the patch log holds it.
  RENAME_CASCADE_WARN: 5_000,

  // Feed worker: IndexedDB holding the patch log and the pointer to the
  // active OPFS base file.
  FEED_DB_NAME: 'GTFSZoneFeed',
  // Patches to replay at boot (both directions, bridge included) above which
  // the patch log is folded into a new base file.
  FEED_FOLD_PATCHES: 500,
  // Feed validation in the worker: work per `validateStep` call, and rows
  // between checks of that budget.
  VALIDATE_STEP_MS: 30,
  VALIDATE_CHUNK_ROWS: 5_000,
  // Quiet time after the last edit before the feed is validated again.
  VALIDATE_DEBOUNCE_MS: 1_000,
  // Default shape simplify tolerance, in metres: the "shapes with redundant
  // points" cleanup and the Shapes modal slider start here until the Check
  // slider stores another stop. Must be one of SIMPLIFY_LEVELS.
  SHAPE_CLEANUP_TOLERANCE_M: 1,
  // WCAG contrast below which a route's text color is a cleanup issue (3:1 is
  // the large-text minimum).
  ROUTE_TEXT_MIN_CONTRAST: 3,
  // Stops with the same name and identifying fields this close, in metres,
  // are a duplicate-stop cleanup issue. Kept small: stops on opposite sides
  // of a street often share a name and sit 15 to 30 m apart.
  DUPLICATE_STOP_RADIUS_M: 10,
  // Dates an issue instance lists before "and n more".
  ISSUE_DETAIL_DATES: 5,
  // Ids a duplicate set lists before "and n more".
  ISSUE_DETAIL_IDS: 5,
  // Export in the worker: work per `exportStep` call, CSV rows encoded and
  // zipped at a time, and zip output gathered per Blob part.
  EXPORT_STEP_MS: 50,
  EXPORT_CHUNK_ROWS: 5_000,
  EXPORT_BLOB_PART_BYTES: 16 * 1024 * 1024,

  // Map navigation: zoom level used when focusing a single stop or station.
  // For stations with multiple child stops, this is the max zoom; fitBounds
  // will zoom out further if children don't fit at this level so subsidiaries
  // aren't cut off.
  STOP_FOCUS_ZOOM: 19,

  // Zoom the map eases in to for a newly added stop, when it is further out:
  // from here every stop is drawn in full.
  NEW_STOP_ZOOM: 12.5,

  // Map spotlight: opacity/width treatment applied when a route is
  // selected. Non-matching routes dim; the matched route's line and casing get
  // a width bump.
  SPOTLIGHT_ROUTE_DIM: 0.2,
  SPOTLIGHT_LINE_BUMP: 1.35,
  SPOTLIGHT_CASING_BUMP: 1.3,

  // Map spotlight: zoom range over which the direction arrows on the single
  // spotlighted route fade in, and their opacity once faded in. Ends above
  // the zooms the stops fade in over, so arrows appear last.
  ROUTE_ARROW_FADE_ZOOM_MIN: 12,
  ROUTE_ARROW_FADE_ZOOM_MAX: 13.5,
  ROUTE_ARROW_OPACITY: 0.85,

  // Route lines: Douglas-Peucker tolerance in degrees applied in the worker
  // before the lines reach the map (1e-5 is about 1m).
  ROUTE_LINE_SIMPLIFY_DEG: 1e-5,
  // Map vector tiles cut in the feed worker: deepest zoom tiled per layer
  // (deeper zooms overscale it), line simplification in tile pixels, and tile
  // buffer in tile pixels (of 4096).
  MAP_ROUTES_MAXZOOM: 14,
  MAP_STOPS_MAXZOOM: 18,
  MAP_TILE_TOLERANCE: 0.5,
  MAP_TILE_BUFFER: 64,

  // Map spotlight: line-sort-key applied to the focused route so it paints
  // above every other route. Far above any natural key (max ~90999).
  SPOTLIGHT_SORT_KEY: 1_000_000,

  // Which day a week starts on in the calendar input and the service calendar, 0 for
  // Sunday through 6 for Saturday. The other gtfs.zone apps answer this
  // differently, so `calendar-input.ts` takes it as an argument rather than
  // holding an opinion.
  WEEK_START: 0,

  // Boot timing: set to true locally to emit console.time measurements for each
  // init stage. Leave false in production (logs are noisy and measured overhead
  // accumulates in tight loops).
  DEBUG_BOOT: false,

  // Where a path-only feed URL resolves to. Always the deployed feed server:
  // unlike gtfs-zone-rt-viewer, this app has no local realtime stack to talk to in
  // dev.
  RT_BASE: 'https://rt.gtfs.zone',
} as const;
