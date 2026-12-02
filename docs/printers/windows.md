# Windows: Chrome or Edge kiosk printing for the Auto-print station

Replace `https://your-store.example` with your store's address. The station page is
`https://your-store.example/_emdash/admin/plugins/niaga-autoprint`.

1. **Install the driver** from the printer maker's site and plug the printer in over USB.
2. **Default printer.** *Settings > Bluetooth & devices > Printers & scanners*: turn off *Let Windows manage my
   default printer*, click the label printer > *Set as default*.
3. **Paper size in the driver.** On that printer's page: *Printing preferences*. Pick or create a stock of 100 x 150 mm
   (or 4 x 6 in), portrait; set darkness, speed and media type as in [PRINTING.md](../PRINTING.md) section 3. Save.
4. **Make a shortcut.** Right-click the Desktop > *New > Shortcut*. As the location, paste (one line):

   ```text
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --user-data-dir="C:\NiagaPrint" "https://your-store.example/_emdash/admin/plugins/niaga-autoprint"
   ```

   With Edge instead of Chrome:

   ```text
   "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing --user-data-dir="C:\NiagaPrintEdge" "https://your-store.example/_emdash/admin/plugins/niaga-autoprint"
   ```

   Name it *Niaga Print*. If the browser lives elsewhere, find it with right-click on its icon > *Open file location*.
   The separate `--user-data-dir` keeps your normal browser unchanged.
5. **Sign in to the admin** in the window that opens.
6. **Print once by hand**: make a second shortcut without `--kiosk-printing` (same `--user-data-dir`), open the station,
   click *Print test*, and print with the label printer, paper 100 x 150 mm, margins None, scale Default, no headers
   and footers. The browser keeps these for the profile.
7. **Open it when Windows starts.** Press Win+R, type `shell:startup`, Enter, and copy the *Niaga Print* shortcut into
   that folder.
8. **Keep it awake.** *Settings > System > Power*: *When plugged in, put my device to sleep after* = *Never*. Keep the
   station window in front.

Check: click *Print test* on the station page. A sticker with no dialog means kiosk printing works.
