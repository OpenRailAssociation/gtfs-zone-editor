/** Which stops are at full strength, from the two things that dim others. */

export interface SpotlightInput {
  /** Stops of the lines that are spotlit; empty without any. */
  routeStops: readonly string[];
  /** The stops of the open station. */
  members: readonly string[];
  /** Lit whatever is spotlit. */
  always: readonly string[];
  /** What the open stop or pathway touches; null when it dims nothing. */
  touched: readonly string[] | null;
}

/**
 * For `StopMarkerLayers`: `kept` shows at any zoom, `spotlit` is null when
 * nothing is dimmed. Inside the open station what is touched decides, elsewhere
 * the lines do.
 */
export function stopSpotlight({
  routeStops,
  members,
  always,
  touched,
}: SpotlightInput): { kept: string[]; spotlit: string[] | null } {
  if (touched === null) {
    return {
      kept: [...members, ...always],
      spotlit: routeStops.length > 0 ? [...routeStops] : null,
    };
  }
  const inside = new Set(members);
  return {
    kept: [...touched, ...always],
    spotlit: [...touched, ...routeStops.filter((id) => !inside.has(id))],
  };
}
