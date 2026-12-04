/** Web 调试读取/执行的页面授权判定：活动、就绪、挂载、白名单与选中页缺一不可。 */
export function webPageAuthorized(active: boolean, ready: boolean, status: string, current: string,
  authorizedPages: string[], selectedPage: string): boolean {
  if (!active || !ready || status !== 'mounted' || !current) { return false; }
  if (!authorizedPages.includes(current)) { return false; }
  return !selectedPage || selectedPage === current;
}
