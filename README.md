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
| Android | [Download the app](https://github.com/ken-muritu/stint/releases/latest/download/stint.apk) and open it. Android asks once to allow installs from your browser |
| Windows app | Unzip [stint-windows.zip](https://github.com/ken-muritu/stint/releases/latest/download/stint-windows.zip), then run `powershell -ExecutionPolicy Bypass -File windows\build.ps1` in that folder. It sits on the taskbar with player controls |
| Linux menu bar | `linux/`, used by the cosmic-mac-ui menu bar |

The Android, Windows and Linux apps look for a new release twice a day and update themselves. Android 11 and older ask you to confirm.

On iPhone keep Stint open (Options → Keep screen on). iOS stops background web apps, so the alarm cannot ring once the screen is off.

Keys: `Space` start/pause, `↑` `↓` one minute, `R` restart, `S` skip, `Esc` stop.

## GNOME top bar
For Linux with GNOME 50: one **island** in the top bar. It is the clock button, with the timer, the player and live activity inside it. It keeps running on the lock screen.

- **Open it** with a click or by hovering (your choice). The card holds the timer, the player with a progress bar, battery, notifications and the calendar.
- **Live in the island:** timer finished, charging started or stopped, low battery, volume and brightness (instead of the on-screen display), browser downloads, microphone in use, screen recording, the next calendar event, incoming call and message notifications (optional), and a Focus mode that silences banners during a work block (optional).
- **Settings:** open the card and choose *Island, dock and desktop settings…*, or run `gnome-extensions prefs stint@daelus.co.ke`. Every item above can be switched off. The same window also holds the Ubuntu Dock options and the desktop icons.
- Downloads show the size so far, because browsers do not publish the total. Calendar events come from GNOME's calendar service (Evolution Data Server).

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

## Release

Raise the version in `package.json`, `linux/stint.py` and `windows/Stint.cs`, merge to `main`, then run `./release.sh`. It tests, builds and signs everything and publishes one release that every app updates from. The Android key is not in this repo: `android/build.sh` says where it looks. An app signed with another key cannot update an installed one.
