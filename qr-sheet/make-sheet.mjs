#!/usr/bin/env node
// Printable sheet with the two QR codes for silent disco guests.
//   node make-sheet.mjs --ssid NAME --password PASS --url http://ADDRESS:1780
// Writes sheet.html and sheet.pdf next to this script. Needs Google Chrome for the PDF.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { join } from 'node:path';

const { values: { ssid, password, url } } = parseArgs({
  options: { ssid: { type: 'string' }, password: { type: 'string' }, url: { type: 'string' } },
});
if (!ssid || !password || !url)
  throw new Error('--ssid, --password and --url are all needed');

const qr = text => {
  const temp = mkdtempSync(join(tmpdir(), 'qr-'));
  try {
    execFileSync('npx', ['-y', 'qrcode', '-e', 'M', '-q', '4', '-o', join(temp, 'qr.svg'), text], { stdio: 'pipe' });
    return readFileSync(join(temp, 'qr.svg'), 'utf8');
  } finally {
    rmSync(temp, { recursive: true });
  }
};
const wifiEscape = text => text.replace(/([\\;,:"])/g, '\\$1');
const html = text => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

const page = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Westie Pirates Silent Disco: how to listen</title>
<style>
  @page { size: Letter; margin: 0; }
  * { box-sizing: border-box; margin: 0; }
  body { width: 8.5in; height: 11in; padding: 0.6in 0.65in; font-family: system-ui, sans-serif; color: #0e1014;
    display: flex; flex-direction: column; }
  h1 { font-size: 44pt; font-weight: 800; letter-spacing: -0.02em; line-height: 1; }
  .lead { font-size: 18pt; margin-top: 10pt; }
  .codes { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5in; margin-top: 0.4in; }
  h2 { font-size: 23pt; line-height: 1.15; }
  .codes svg { display: block; width: 100%; margin: 12pt 0; border: 2pt solid #0e1014; border-radius: 16pt; }
  .codes p { font-size: 13pt; line-height: 1.4; }
  .play { margin-top: 0.3in; }
  .internet { margin-top: 0.3in; padding: 16pt 18pt; border-radius: 14pt; background: #ffe27a; }
  .internet p, .play p { font-size: 15pt; line-height: 1.4; margin-top: 5pt; }
  b { white-space: nowrap; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body>
<h1>Westie Pirates<br>Silent Disco</h1>
<p class="lead">Listen on your own phone and headphones. No app needed.</p>
<div class="codes">
  <section><h2>1. Join the WiFi</h2>${qr(`WIFI:T:WPA;S:${wifiEscape(ssid)};P:${wifiEscape(password)};;`)}
    <p>Network: <b>${html(ssid)}</b><br>Password: <b>${html(password)}</b></p></section>
  <section><h2>2. Open the player</h2>${qr(url)}
    <p>Or type this in your browser:<br><b>${html(url)}</b></p></section>
</div>
<section class="play"><h2>3. Press play</h2>
  <p>Wired headphones work best. Bluetooth adds an unpredictable delay.</p></section>
<section class="internet"><h2>“No internet” is normal here</h2>
  <p>This WiFi only carries the music. If your phone warns you, choose to <strong>stay connected</strong>.
  If the player doesn’t open, turn off mobile data and scan code 2 again.</p></section>
</body></html>`;

const dir = import.meta.dirname;
writeFileSync(join(dir, 'sheet.html'), page);
execFileSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--no-pdf-header-footer', `--print-to-pdf=${join(dir, 'sheet.pdf')}`, `file://${join(dir, 'sheet.html')}`],
  { stdio: 'ignore', timeout: 60000 });
console.log(join(dir, 'sheet.pdf'));
