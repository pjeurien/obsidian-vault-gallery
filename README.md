# Vault Gallery

An Obsidian plugin for browsing image folders as a responsive masonry gallery directly in the main workspace.

## Features

- **Right-click any folder** in the File Explorer and select **Show Vault Gallery** (or run **Show Vault Gallery for current folder** from the Command Palette).
- **Responsive masonry layout** with a live column-size slider, filename filter, sorting (name / modified date), and **Include subfolders** toggle.
- **Linked-note backlinks** powered by Obsidian's in-memory `metadataCache.resolvedLinks`: each image card and the lightbox list clickable chips for notes that embed or link the image, plus an **Unused only** filter to spot unreferenced artwork.
- **Click-to-zoom lightbox** with keyboard navigation (`←` / `→` / `Esc`), **Copy `![[embed]]`**, and **Open file**.
- **Cache-busting Refresh** action in the tab header so edited or cropped images reload immediately from disk.

## Installation

Copy `manifest.json`, `main.js`, and `styles.css` into `<vault>/.obsidian/plugins/vault-gallery/` and enable **Vault Gallery** in **Settings → Community plugins**.

## License

MIT — see [LICENSE](LICENSE).
