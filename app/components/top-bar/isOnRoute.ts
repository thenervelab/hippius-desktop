/** Whether `pathname` is `route` or a page under it ("/support/123"). */
export function isOnRoute(pathname: string | null | undefined, route: string): boolean {
  if (!pathname) return false;
  return pathname === route || pathname.startsWith(`${route}/`);
}
