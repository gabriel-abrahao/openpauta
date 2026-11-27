Sheet Music Player - desktop app (Windows)
==========================================

Start:   double-click SheetMusicPlayer.exe
         The player opens in an app window (Edge/Chrome). A small console window
         shows that it is running - close it to quit.

Works fully offline. Everything (player, sounds, OCR engine and models) is in this folder.

Importing sheet music:
  - MusicXML (.musicxml, .xml, .mxl): opens directly.
  - PDF / PNG / JPG: recognized by the built-in OCR (homr), about 10-20 s per page.
    These scores are marked "needs review": check them, OCR makes mistakes,
    especially with rhythms on scans and photos.

Your library is stored in the browser profile for http://localhost:8765
(keep using the same browser, and don't change the port, to keep it).

Windows SmartScreen may warn the first time because the app is not code-signed:
click "More info" -> "Run anyway".

Options (run from a terminal):
  SheetMusicPlayer.exe --port 9000        use another port
  SheetMusicPlayer.exe --no-browser       don't open a window
  SheetMusicPlayer.exe --host 0.0.0.0     also accept connections from your network

The OCR engine homr is licensed under AGPL-3.0: https://github.com/liebharc/homr
