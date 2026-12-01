# Collections

A collection is a setlist / song book: an ordered list of songs. A song can be in no, one or several
collections; deleting a collection never deletes songs, deleting a song removes it from its collections.

## Data model

Dexie DB `sheet-music-player`, version 3 adds the table `collections` (`id, name, updatedAt`).
Record: `{ id, name, createdAt, updatedAt, songIds: string[] }`. `songIds` is both the membership and the
manual order. Scores have no collection field. The upgrade only adds the table.

`library.json` (folder mirror and `.smplib` backups) gets an optional `collections` array of the same records.
Old files without it are read as "no collections". Restoring maps backup song ids to the ids of songs with
identical content that already exist locally.

## Collection zip (`.zip`)

    01-Title.musicxml, 02-Other.musicxml, ...   MusicXML per song (titles/subtitles written into the XML)
    openpauta-collection.json                   manifest
    README.txt                                  one line + list of songs that were not exported

    { "format": "openpauta-collection", "version": 1, "name": "...", "createdAt": "ISO",
      "songs": [ { "file": "01-Title.musicxml", "title": "...", "subtitle": "...", "order": 1 } ],
      "skipped": [ { "title": "...", "reason": "..." } ] }

Import accepts any zip with `.musicxml/.xml/.mxl` files (manifest optional; without it songs are ordered by
file name). `__MACOSX`, hidden files and other types are ignored; PDFs/images in a zip are not imported.
