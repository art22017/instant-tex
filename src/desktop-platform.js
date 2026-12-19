// Expose a platform only under a real desktop bridge. WebView2 reports Win32
// even on 64-bit Windows; WebKitGTK often has no userAgentData API at all.
export function desktopPlatform(nav) {
  const hint=[nav?.userAgentData?.platform,nav?.platform,nav?.userAgent].filter(Boolean).join(' ');
  if (/android|iphone|ipad|ipod/i.test(hint)) return 'unknown';
  if (/windows|win32|win64|wow64/i.test(hint)) return 'win32';
  if (/macintosh|macintel|macos|mac os x/i.test(hint)) return 'darwin';
  if (/linux/i.test(hint)) return 'linux';
  return 'unknown';
}
