/** Splits a db path into segments, ignoring leading/trailing/duplicate slashes. */
export function splitPath(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

/** Normalizes a path to "a/b/c" form. */
export function normalizePath(path: string): string {
  return splitPath(path).join('/');
}

/** Deep clone of a JSON-compatible value. */
export function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}
