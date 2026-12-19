import assert from 'node:assert/strict';
import test from 'node:test';
import {desktopPlatform} from '../src/desktop-platform.js';
for (const [name,nav,expected] of [
  ['WebView2', {userAgentData:{platform:'Windows'},platform:'Win32'}, 'win32'],
  ['WebKitGTK without client hints',{platform:'Linux x86_64',userAgent:'X11; Linux x86_64'},'linux'],
  ['macOS',{platform:'MacIntel',userAgent:'Macintosh; Intel Mac OS X'},'darwin'],
  ['Android is not desktop Linux',{userAgent:'Android; Linux'},'unknown'],
  ['iPhone is not desktop macOS',{platform:'iPhone',userAgent:'like Mac OS X'},'unknown'],
  ['unknown platform',{},'unknown'],
]) test(name,()=>assert.equal(desktopPlatform(nav),expected));
