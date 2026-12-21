const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
};

/**
 * HTML built by `tHtml`, `gtfsName` and `escapeHtml` as plain text: tags
 * dropped, the five escaped characters restored.
 */
export function htmlText(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(amp|lt|gt|quot|#39);/g,
      (_, entity: string) => ENTITIES[entity]
    );
}

/**
 * `tHtml` output with `{name}` placeholders it was given no value for filled
 * with `values`, which are already HTML (ids in `<code>`, nested messages).
 */
export function fillHtml(html: string, values: Record<string, string>): string {
  return html.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? values[name] : match
  );
}
