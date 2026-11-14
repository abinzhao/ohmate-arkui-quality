/**
 * Test code is not product code.
 *
 * Project-wide quality checks report what ships. Test sources, mocks and
 * fixtures live beside it and would otherwise dominate the findings — a
 * generated fixture alone produced most of one 916-diagnostic run — so the
 * scan and the official check leave them out and say how many they left out.
 */

/** Directory segments that only ever hold test or fixture code. */
const TEST_SEGMENTS = new Set(['ohostest', 'test', 'tests', '__tests__', 'testdata', 'mock', 'mocks',
  'fixture', 'fixtures', 'largefixture', 'largefixtures']);

/** File suffixes that mark a test source. */
const TEST_SUFFIX = /\.(test|spec|bench)\.(ets|ts|tsx|js|mjs)$/i;

/**
 * Whether one project-relative path belongs to test or fixture code.
 * @param file - path relative to the project root, either separator.
 * @returns true when the file is test-only.
 */
export function isTestPath(file: string): boolean {
  const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '');
  if (TEST_SUFFIX.test(normalized)) return true;
  return normalized.split('/').slice(0, -1).some(segment => TEST_SEGMENTS.has(segment.toLowerCase()));
}
