# Stint

A small, precise focus and break timer. Work in stints, rest in between.

**Use it:** https://focus.daelus.co.ke

## What you get
- Any length from 6 seconds to 10 hours, your own presets, and a minute more or less while it runs
- Breaks start by themselves; work waits for you (both can be changed)
- Timing is kept against the clock, so pausing never adds drift
- A notification and a chime when each phase ends
- Works offline. No account, no tracking, no server

## Install
| Device | How |
|---|---|
| Windows 10, 11 | Run [stint-setup.exe](https://github.com/ken-muritu/stint/releases/latest/download/stint-setup.exe). Stint sits in the taskbar beside the clock |
| Android 8 and newer | Open [stint.apk](https://github.com/ken-muritu/stint/releases/latest/download/stint.apk). Android asks once to allow installs from your browser |
| Debian, Ubuntu, Mint, Pop!_OS | [stint.deb](https://github.com/ken-muritu/stint/releases/latest/download/stint.deb), then `sudo apt install ./stint.deb` |
| Fedora, openSUSE | [stint.rpm](https://github.com/ken-muritu/stint/releases/latest/download/stint.rpm), then `sudo dnf install ./stint.rpm` or `sudo zypper install --allow-unsigned-rpm ./stint.rpm` |
| Any other Linux | [stint-linux.tar.gz](https://github.com/ken-muritu/stint/releases/latest/download/stint-linux.tar.gz): unpack it and run `./install.sh`. No root needed. It says which packages are missing, if any |
| iPhone, iPad, Mac | Open the site: Share → Add to Home Screen, or in Safari on a Mac File → Add to Dock |

The apps look for a new release twice a day and update themselves, after checking that it carries our signature. Android 11 and older ask you to confirm.

The Windows installer is not signed by a certificate company yet, so Windows may say "Windows protected your PC". Choose **More info**, then **Run anyway**.

On Linux, Stint shows its icon where the desktop has a tray (KDE, COSMIC, XFCE, Cinnamon, MATE, Budgie, LXQt, Ubuntu's GNOME, waybar). Without one it is a window that keeps running when closed. `stint toggle`, `skip` and `stop` work from a terminal or a keyboard shortcut.

On iPhone keep Stint open (Options → Keep screen on). iOS stops background web apps, so the alarm cannot ring once the screen is off.

Keys: `Space` start or pause, `↑` `↓` one minute, `S` skip, `Esc` close.

## Link your devices
Open **Link devices** in Stint on two devices on the same Wi-Fi or hotspot. Each shows the other by name. Choose it, check that both show the same four digits, and confirm on both. They now share one timer: a pause on one pauses the other. To add another device, repeat it with any linked one.

- It needs no internet. The devices talk to each other directly (UDP port 47815).
- A change made while they are apart arrives when they are on the same network again. If both changed, the later one counts.
- Some school, office and café networks keep devices from seeing each other. A phone's hotspot works.
- Messages are signed with a key that only linked devices have. Others on the network cannot change your timer, but could see its numbers.

### Your own server
A website cannot find devices on a network, and devices that are apart need something in between. For that you can run the small relay in `sync/` yourself, free on Cloudflare. Stint does not provide one.

```sh
cd sync                                  # put your own domain in wrangler.toml first
npx wrangler deploy
npx wrangler secret put ROOMS            # optional: your link codes, so that nobody else can use it
```
Then enter its address in Stint under **Devices that are apart**, choose **Show a code** on one device and type it on the others.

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
npm test                                   # timing and linking rules
python3 linux/test_rules.py; python3 linux/test_lan.py    # the same rules in Python, and Python against JavaScript on real sockets
python3 -m http.server -d web 8000         # web app
python3 linux/stint_app.py                 # Linux app
```
`web/core.js` (timing), `web/lan.js` (linking nearby) and `web/link.js` (own server) are the sources; `npm run sync` copies them into the GNOME extension, and the Python and Java versions follow them line by line. `web/qrcode.js` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, MIT.

MIT licence. Made by [Daelus](https://daelus.co.ke).

## Release

Raise the version in `package.json`, `linux/stint.py` and `windows/Stint.cs`, merge to `main`, build `windows/out/stint-setup.exe` on Windows with `windows\build.ps1`, copy it here, then run `./release.sh`. It tests, builds and signs everything and publishes one release that every app updates from. The signing key is not in this repo: `android/build.sh` says where it looks. An app does not accept an update signed with another key.
