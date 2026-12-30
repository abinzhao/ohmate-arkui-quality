/** 服务端与侧栏表单都按 CLI 的分隔符拆分，保留首次出现的顺序。 */
export function reviewPages(input: string | readonly string[]): string[] {
  const values = typeof input === 'string' ? [input] : input;
  return [...new Set(values.flatMap(value => value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean)))];
}

export function validPageSelectors(pages: readonly string[]): boolean {
  return pages.length > 0 && pages.length <= 64 &&
    pages.every(page => page.length <= 200 && !page.startsWith('-') && !/[\0\r]/u.test(page));
}

export function validReviewPages(input: string): boolean {
  return !input.trim() || validPageSelectors(reviewPages(input));
}
