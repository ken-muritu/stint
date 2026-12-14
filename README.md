# Stint

A small, precise focus and break timer. Work in stints, rest in between.

**Use it:** https://focus.daelus.co.ke

## What you get
- Any length from 6 seconds to 10 hours, your own presets, and −5/−1/+1/+5 while it runs
- Breaks start by themselves; work waits for you (both can be changed)
- Timing is kept against the clock, so pausing never adds drift
- A notification and a chime when each phase ends
- Works offline. No account, no tracking: your timer stays on your device

## Link your phone and computer
On one device open **Link your devices** and press **Show a code**. Type the 6-digit code on the other. That is it: both stay linked and show the same timer, and a pause on one pauses the other. A QR code and a copyable link work too. In the GNOME top bar the same options are under **Link devices**.

The relay keeps only the timer (no names or accounts); see [privacy](https://focus.daelus.co.ke/privacy.html).

## Install
| Device | How |
|---|---|
| Windows, Linux, Mac (Chrome, Edge) | Open the site, click the install icon in the address bar |
| Mac (Safari) | File → Add to Dock |
| iPhone, iPad | Share → Add to Home Screen |
| Android | Browser menu → Install app |

On phones keep Stint open (Settings → Keep screen on). Phones stop background web apps, so the alarm cannot ring once the screen is off.

Keys: `Space` start/pause, `↑` `↓` one minute, `R` restart, `S` skip, `Esc` stop.

## GNOME top bar
For Linux with GNOME 50: a countdown ring in the panel, plus previous / play / next for whatever is playing. It keeps running on the lock screen.

```sh
curl -LO https://github.com/ken-muritu/stint/releases/latest/download/stint-gnome.zip
gnome-extensions install --force stint-gnome.zip
# log out and back in, then:
gnome-extensions enable stint@daelus.co.ke
```
Middle-click pauses, scrolling adds or removes a minute, right-clicking a preset deletes it.

## Develop
```sh
npm test                                   # timing core
python3 -m http.server -d web 8000         # web app
```
`web/core.js` (timing) and `web/link.js` (sync) are the sources; `npm run sync` copies them into the extension. The relay is in `sync/` (`wrangler deploy`), and `node tests/sync.live.js` checks it end to end. `web/qrcode.js` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, MIT.

MIT licence. Made by [Daelus](https://daelus.co.ke).
