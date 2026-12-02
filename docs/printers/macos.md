# macOS: Chrome kiosk printing for the Auto-print station

Replace `https://your-store.example` with your store's address. The station page is
`https://your-store.example/_emdash/admin/plugins/niaga-autoprint`.

1. **Install the printer.** Plug it in over USB and install the maker's driver. Open *System Settings > Printers &
   Scanners*, click *Add Printer*, pick the label printer.
2. **Make it the default printer.** In *Printers & Scanners*, set *Default printer* to the label printer.
3. **Paper size in the driver.** Click the printer > *Options & Supplies* (or the maker's utility) and set 100 x 150 mm
   (or 4 x 6 in), labels with gap, darkness and speed as in [PRINTING.md](../PRINTING.md) section 3. macOS prints
   through CUPS, so the same can be set in Terminal: `lpstat -p` lists printer names, then
   `lpoptions -p <name> -o media=Custom.100x150mm` sets the default paper.
4. **Make a separate Chrome profile for printing.** In Terminal, paste and press Enter:

   ```bash
   open -na "Google Chrome" --args --kiosk-printing --user-data-dir="$HOME/Library/Application Support/NiagaPrint" "https://your-store.example/_emdash/admin/plugins/niaga-autoprint"
   ```

   This opens a **separate Chrome** with its own profile; your normal Chrome does not change. The station page shows
   the same command with a Copy button. For Edge, use `open -na "Microsoft Edge" --args --kiosk-printing ...`.
5. **Sign in to the admin in that window.** The sign-in stays in the print profile.
6. **Print once by hand** so Chrome remembers the settings: close the kiosk window, open the same profile **without**
   `--kiosk-printing`:

   ```bash
   open -na "Google Chrome" --args --user-data-dir="$HOME/Library/Application Support/NiagaPrint" "https://your-store.example/_emdash/admin/plugins/niaga-autoprint"
   ```

   Click *Print test*. In Chrome's dialog: *Destination* the label printer, *Paper size* 100 x 150 mm, *Margins* None,
   *Scale* Default (100), *Headers and footers* off. Print. Chrome keeps these for the profile. Close it and open it
   again with the command from step 4.
7. **Open it on login.** Save this as `Niaga Print.command` on the Desktop:

   ```bash
   #!/bin/zsh
   open -na "Google Chrome" --args --kiosk-printing --user-data-dir="$HOME/Library/Application Support/NiagaPrint" "https://your-store.example/_emdash/admin/plugins/niaga-autoprint"
   ```

   Run `chmod +x ~/Desktop/"Niaga Print.command"` in Terminal, then add the file under *System Settings > General >
   Login Items*.
8. **Keep it awake.** Let the display sleep, but stop the computer from sleeping: *System Settings > Energy* (or
   *Battery > Options* on a laptop) > *Prevent automatic sleeping when the display is off*. Keep the station window in
   front.

Check: click *Print test* on the station page. A sticker with no dialog means kiosk printing works.
