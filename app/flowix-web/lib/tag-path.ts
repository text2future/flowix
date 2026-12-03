const TAG_SEGMENT_RE = /^(?:[-_]|[^/\s\p{P}])+$/u;
const TAG_PATH_QUERY_RE = /^(?:[-_/]|[^/\s\p{P}])*$/u;
const HEX_COLOR_RE = /^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;

/** Keep the frontend tag grammar aligned with flowix-core's normalize_tag_path, including hex color exclusion. */
export function isValidTagPath(value: string): boolean {
  if (!value || HEX_COLOR_RE.test(value) || value.startsWith('/') || value.endsWith('/') || value.includes('//')) {
    return false;
  }

  return value.split('/').every((segment) => (
    TAG_SEGMENT_RE.test(segment)
    && [...segment].some((character) => character !== '-' && character !== '_')
  ));
}

/** Accept incomplete-but-typeable paths such as `project/` and `-` in mention queries. */
export function isValidTagPathQuery(value: string): boolean {
  return !HEX_COLOR_RE.test(value) && TAG_PATH_QUERY_RE.test(value);
}
