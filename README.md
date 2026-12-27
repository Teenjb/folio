# Folio

Folio is a local macOS app for converting PDFs to EPUB and editing existing EPUBs. It includes offline OCR, a rich-text editor, a searchable library, and automatic saving.

[Download for Mac (Apple Silicon)](https://github.com/Teenjb/folio/releases/latest/download/Folio.dmg) · [Release notes and checksums](https://github.com/Teenjb/folio/releases/latest) · [Open Folio Web](https://teenjb.me/folio/)

The app is ad hoc signed and unnotarized. macOS may block installation.

## Development

On Apple Silicon, use a recent Node.js version with `node:sqlite` support. From the repository root, run

```sh
npm ci
node node_modules/electron/install.js
npm start
```

Run `npm test` for engine checks. Both `npm start` and `npm run build` regenerate the editor bundle from `editor.mjs`. Run `npm run build` on a Mac for the unpacked app, then `npm run dmg` for a local disk image. Public distribution requires separate signing and notarization.

## Library

Import a PDF or EPUB from the library or drag it into the window. Choose a scan language in Settings before importing a scanned PDF. Folio stores project copies and rendered pages under the Electron user data Library folder. You can pause and resume a PDF conversion. Trash retains projects for 30 days unless you delete them permanently.

Page numbers refer to the original PDF. Fixed pages preserve appearance. Switch to Reflow to edit individual regions and adjust image percentages. Read region lets you review local OCR before replacing a crop. Undo and redo apply to the current page during the editing session. Book details controls the cover, language and navigation. Leave Include page 1 on for documents with important text on the first page.

The app uses PDF.js, Tesseract.js and heuristic layout rules. English and Indonesian tessdata_fast models are bundled from https://github.com/tesseract-ocr/tessdata_fast under Apache 2.0. Additional language downloads contact GitHub. Test unusual typography and complex layouts before relying on the output. Links use source page anchors. The preview approximates the reader. Temporary test files and licensed books do not belong in source control.

## Releases

Update the package version and versioned build and test paths together. Push a matching stable version tag such as `v1.9.4` to build, test, and publish the disk image and checksum through GitHub Actions.

## Version 1.1

Use Analyze copy on a saved project to run the improved detector. This leaves previous edits intact in the original project. For new imports, review detected tables, quotations, list items and inline emphasis. Use Preview to compare with the original. Change the region type to correct a misclassification. For a table, edit individual cells, set the header row and enter a caption. Lists support numbering, indentation and the starting number. Select text before applying an inline style. Use fixed page mode for decorative layouts and complex tables with spanning cells.

Run npm test and node rich-ui.test.cjs --packaged after building to check sample extraction and the packaged editor. The full book smoke test takes a local PDF path as its argument. The versioned app directory avoids touching a previous running build.

## Version 1.2

Use Insert text at a section boundary to create a new paragraph. Edit text, list items and cells directly. Select a range and use the toolbar or Command-B, Command-I and Command-U. Select a table cell to add a row below or a column to its right. Undo and redo are scoped to the current page. Hide PDF gives the draft more space.

Delete page excludes the page from export. The original and its draft remain available for Restore page in the review dropdown. Related chapter entries and links are omitted during export. A deleted cover source falls back to the first remaining page. Previous app versions do not understand page exclusions, so export edited projects with this version or later.

The editor uses ProseMirror. Run npm run editor to bundle editor.mjs, or npm start to bundle and launch. Run npm run ui after npm run build for packaged interaction tests.

## Version 1.3

The library opens the last viewed project and page with Continue editing. Search by title or author with Command-F. Switch between covers and a list, or sort by recent activity, title or author. Use the three-dot menu to analyze a new copy or delete a project. Drop a PDF or use Import PDF for a new project.

Settings (Command-comma) controls the default OCR language and whether to recognize every page. Optional language packs download from GitHub and remain on this Mac. Changing these defaults applies to future imports. Thumbnails are derived from project covers locally.

Run npm run library after packaging for isolated library tests, or node library.test.cjs --packaged --download to include a real French pack download.

## Version 1.4

New imports compare text sizes across the document and use PDF bookmarks and section numbering to infer H1 through H6. Scanned pages use local line heights when bookmarks and numbering are unavailable. Check unusual layouts with the heading level selector in the editor. For existing projects, choose Analyze copy in the library to preserve the edited original.

Run the private book regression with FOLIO_TINY_PDF set to the local PDF path when running npm test.

## Version 1.5

The review editor uses original PDF page numbers, including deleted pages. Click the page number or press Command-G to enter a destination, then Enter to go or Escape to cancel. Page Up and Page Down step through pages outside text fields. During conversion only processed pages are available.

Toggle the sidebar beside the page controls. Outline follows H1–H6 edits in reflowable pages independently of the EPUB navigation edited in Book details. Flagged shows pages awaiting review. Select a deleted page under Deleted to restore it. The sidebar opens over the document on smaller windows.

Run node navigation.test.cjs to verify these interactions in an isolated Electron profile, or add --packaged to test the most recent build.

## Version 1.6

Press Command-/ for shortcuts. In the library, Command-F focuses search and Down moves to the first result. Use arrows to move between projects and Enter to open. In the editor, Left and Right change pages. Command-1, Command-2 and Command-3 focus Outline, Flagged and Deleted. Up and Down jump between entries while the sidebar has focus. Arrow keys retain their normal behavior in editable fields.

## Version 1.7

Choose Move to Trash on a library project. Press Command-Z within 15 seconds in the library or use Trash → Restore for 30 days. Saved edits, cover, page data and metadata remain in the same project. The undo stack for editor changes still lasts only during the editing session. Delete forever requires confirmation. Automatic cleanup runs on startup and hourly while open. Use this release or newer to open the library, as older versions do not recognize Trash.

Run node restore.test.cjs after packaging to check restoration across restarts in an isolated profile.

## Version 1.8

Use Import PDF or EPUB, Command-O, or drag a file into the library. PDF OCR uses a single language at a time, defaulting to English. Reflowable EPUB imports bypass OCR and use one section per XHTML spine document. Folio rebuilds common text formatting, headings, lists, tables, quotes, raster images, navigation, cover and metadata in its own editor. The original file stays separate. Export to a new filename.

This is a semantic import. Custom CSS, fonts, embedded media, exact layout, inline links and within-section navigation anchors are not preserved. Images are converted to JPEG. Encrypted resources, including obfuscated fonts, are rejected. The archive limit is 256 MB. Review the exported book before replacing an existing copy.

Run node epub-ui.test.cjs after packaging to verify EPUB import, edit, reopen and export.

## Version 1.9

Folio buffers page, section, metadata and contents edits in memory. It commits after 2 seconds idle or after 30 seconds of continuous editing. Navigation, export, returning to the library, closing Book details and normal window/app close flush outstanding edits. Failed writes retain the buffer and block leaving until the changes can be saved. A forced quit, crash or power loss can still discard changes since the last successful save. Covers and other file operations remain immediate.

Run node autosave.test.cjs --checkpoint on macOS after packaging for the full durability test, or pass a packaged version as the first argument to compare against 1.8.1. The benchmark types 100 characters in a temporary project. It samples the SQLite file change counter and macOS proc_pid_rusage main-process write bytes. These are OS counters, not physical flash wear.
