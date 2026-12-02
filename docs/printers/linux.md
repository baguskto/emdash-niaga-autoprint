# Linux: CUPS and Chrome kiosk printing for the Auto-print station

Chrome and Chromium print through CUPS on Linux, so the printer is set up in CUPS first. Replace
`https://your-store.example` with your store's address. The station page is
`https://your-store.example/_emdash/admin/plugins/niaga-autoprint`.

## 1. The printer in CUPS

Most 203 dpi label printers need the maker's Linux driver (a PPD file, sometimes with a filter package). Install it as
the maker describes, then:

```bash
lpinfo -v                                   # find the printer's device URI, e.g. usb://Xprinter/XP-420B
sudo lpadmin -p Thermal -E -v "usb://Xprinter/XP-420B" -P /path/to/maker.ppd
lpoptions -d Thermal                        # make it the default printer
lpoptions -p Thermal -o media=Custom.100x150mm    # or Custom.4x6in for 4 x 6 in rolls
lpoptions -p Thermal -l                     # the driver's own options: darkness, speed, media type
```

Set darkness, speed and gap media as in [PRINTING.md](../PRINTING.md) section 3, using the option names `lpoptions -l`
lists (they differ per driver). The CUPS web page at `http://localhost:631` does the same in a browser.

Check the printer with a PDF of the test sheet (Print documents > Test sheet > Save as PDF):

```bash
lp -d Thermal -o media=Custom.100x150mm -o print-scaling=none test-sheet.pdf
```

The frame must be whole on all four sides and the 50 mm line exactly 50 mm.

## 2. Chrome kiosk printing

Open a separate profile with kiosk printing on the station page:

```bash
google-chrome --kiosk-printing --user-data-dir="$HOME/.config/niaga-print" "https://your-store.example/_emdash/admin/plugins/niaga-autoprint"
```

(`chromium --kiosk-printing ...` or `microsoft-edge --kiosk-printing ...` work the same.) Sign in once in that window.
Then print once by hand so the browser remembers the settings: open the same profile **without** `--kiosk-printing`,
click *Print test*, choose the label printer, paper 100 x 150 mm, margins None, scale Default, no headers and footers,
and print. Close it and start it again with the command above.

## 3. Start on login, stay awake

Autostart on most desktops (GNOME, KDE, XFCE): save this as `~/.config/autostart/niaga-print.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=Niaga Print
Exec=google-chrome --kiosk-printing --user-data-dir=%h/.config/niaga-print https://your-store.example/_emdash/admin/plugins/niaga-autoprint
```

Stop the computer from sleeping: on GNOME, *Settings > Power* > *Automatic Suspend* off, or
`gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing'`. Keep the station window in
front.

Check: click *Print test* on the station page. A sticker with no dialog means kiosk printing works.
