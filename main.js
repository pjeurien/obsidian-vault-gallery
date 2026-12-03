const { ItemView, Menu, Notice, Plugin, TFile, TFolder } = require("obsidian");

const VIEW_TYPE = "folder-image-masonry-view";
const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "avif",
]);

function isImageFile(file) {
  return (
    file instanceof TFile &&
    IMAGE_EXTENSIONS.has((file.extension || "").toLowerCase())
  );
}

function collectImages(folder, includeSubfolders) {
  const out = [];
  const walk = (f) => {
    for (const child of f.children || []) {
      if (isImageFile(child)) {
        out.push(child);
      } else if (includeSubfolders && child instanceof TFolder) {
        walk(child);
      }
    }
  };
  walk(folder);
  return out;
}

function buildImageBacklinks(app) {
  const map = new Map();
  const resolved = app.metadataCache?.resolvedLinks || {};
  for (const [sourcePath, targets] of Object.entries(resolved)) {
    if (!targets) continue;
    let srcFile = null;
    for (const targetPath of Object.keys(targets)) {
      const dot = targetPath.lastIndexOf(".");
      if (dot < 0) continue;
      const ext = targetPath.slice(dot + 1).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) continue;
      if (!srcFile) {
        const f = app.vault.getAbstractFileByPath(sourcePath);
        if (!(f instanceof TFile)) break;
        srcFile = f;
      }
      let list = map.get(targetPath);
      if (!list) {
        list = [];
        map.set(targetPath, list);
      }
      list.push(srcFile);
    }
  }
  return map;
}

class FolderImageMasonryView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.folderPath = "";
    this.includeSubfolders = false;
    this.unusedOnly = false;
    this.filterQuery = "";
    this.sortMode = "name-asc";
    this.columnWidth = 240;
    this.cacheBust = 0;
    this.backlinks = new Map();
    this.currentImages = [];
    this.lightboxIndex = -1;
    this.lightboxEl = null;
    this._onKeyDown = (e) => this.handleLightboxKey(e);
  }

  imageUrl(file) {
    const base = this.app.vault.getResourcePath(file);
    if (!this.cacheBust) return base;
    return `${base}${base.includes("?") ? "&" : "?"}fim=${this.cacheBust}`;
  }

  forceRefresh() {
    this.cacheBust = Date.now();
    this.render();
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    if (!this.folderPath) return "Vault Gallery";
    const parts = this.folderPath.split("/").filter(Boolean);
    return `${parts[parts.length - 1] || "Vault"} — Vault Gallery`;
  }

  getIcon() {
    return "layout-grid";
  }

  getState() {
    return {
      folderPath: this.folderPath,
      includeSubfolders: this.includeSubfolders,
      sortMode: this.sortMode,
      columnWidth: this.columnWidth,
    };
  }

  async setState(state, result) {
    if (state && typeof state.folderPath === "string") {
      this.folderPath = state.folderPath;
    }
    if (state && typeof state.includeSubfolders === "boolean") {
      this.includeSubfolders = state.includeSubfolders;
    }
    if (state && typeof state.sortMode === "string") {
      this.sortMode = state.sortMode;
    }
    if (state && typeof state.columnWidth === "number") {
      this.columnWidth = state.columnWidth;
    }
    this.render();
    await super.setState(state, result);
  }

  async onOpen() {
    this.addAction("refresh-cw", "Refresh images", () => this.forceRefresh());
    this.contentEl.empty();
    this.contentEl.addClass("fim-view");
    this.render();
  }

  async onClose() {
    this.closeLightbox();
    this.contentEl.empty();
  }

  getTargetFolder() {
    if (!this.folderPath || this.folderPath === "/") {
      return this.app.vault.getRoot();
    }
    const abstract = this.app.vault.getAbstractFileByPath(this.folderPath);
    return abstract instanceof TFolder ? abstract : null;
  }

  getFilteredImages(folder) {
    let files = collectImages(folder, this.includeSubfolders);
    const q = this.filterQuery.trim().toLowerCase();
    if (q) {
      files = files.filter((f) => f.path.toLowerCase().includes(q));
    }
    files.sort((a, b) => {
      switch (this.sortMode) {
        case "name-desc":
          return b.basename.localeCompare(a.basename, undefined, {
            numeric: true,
            sensitivity: "base",
          });
        case "mtime-desc":
          return (b.stat?.mtime || 0) - (a.stat?.mtime || 0);
        case "mtime-asc":
          return (a.stat?.mtime || 0) - (b.stat?.mtime || 0);
        case "name-asc":
        default:
          return a.basename.localeCompare(b.basename, undefined, {
            numeric: true,
            sensitivity: "base",
          });
      }
    });
    return files;
  }

  render() {
    this.closeLightbox();
    const container = this.contentEl;
    container.empty();

    const folder = this.getTargetFolder();
    if (!folder) {
      container.createEl("div", {
        cls: "fim-empty",
        text: `Folder not found: ${this.folderPath || "(none)"}`,
      });
      return;
    }

    // Header & controls
    const header = container.createDiv({ cls: "fim-header" });
    const titleRow = header.createDiv({ cls: "fim-title-row" });
    titleRow.createEl("h2", {
      cls: "fim-title",
      text: folder.path || "Vault Root",
    });
    const countBadge = titleRow.createSpan({ cls: "fim-count" });
    const headerRefresh = titleRow.createEl("button", {
      cls: "fim-refresh-btn",
      text: "⟳ Refresh",
      attr: { title: "Reload images from disk" },
    });
    headerRefresh.addEventListener("click", () => this.forceRefresh());

    const controls = header.createDiv({ cls: "fim-controls" });

    const searchInput = controls.createEl("input", {
      type: "search",
      cls: "fim-search",
      placeholder: "Filter images…",
      value: this.filterQuery,
    });
    searchInput.addEventListener("input", () => {
      this.filterQuery = searchInput.value;
      this.renderGrid(gridEl, countBadge, folder);
    });

    const subLabel = controls.createEl("label", { cls: "fim-toggle" });
    const subCb = subLabel.createEl("input", { type: "checkbox" });
    subCb.checked = this.includeSubfolders;
    subLabel.appendText("Include subfolders");
    subCb.addEventListener("change", () => {
      this.includeSubfolders = subCb.checked;
      this.app.workspace.requestSaveLayout();
      this.renderGrid(gridEl, countBadge, folder);
    });

    const unusedLabel = controls.createEl("label", {
      cls: "fim-toggle",
      title: "Show only images not linked or embedded in any note",
    });
    const unusedCb = unusedLabel.createEl("input", { type: "checkbox" });
    unusedCb.checked = this.unusedOnly;
    unusedLabel.appendText("Unused only");
    unusedCb.addEventListener("change", () => {
      this.unusedOnly = unusedCb.checked;
      this.renderGrid(gridEl, countBadge, folder);
    });

    const sortSel = controls.createEl("select", { cls: "fim-sort" });
    [
      ["name-asc", "Name A–Z"],
      ["name-desc", "Name Z–A"],
      ["mtime-desc", "Newest first"],
      ["mtime-asc", "Oldest first"],
    ].forEach(([val, label]) => {
      const opt = sortSel.createEl("option", { value: val, text: label });
      if (val === this.sortMode) opt.selected = true;
    });
    sortSel.addEventListener("change", () => {
      this.sortMode = sortSel.value;
      this.app.workspace.requestSaveLayout();
      this.renderGrid(gridEl, countBadge, folder);
    });

    const sizeWrap = controls.createEl("label", {
      cls: "fim-size-wrap",
      title: "Adjust thumbnail column width",
    });
    sizeWrap.createSpan({ text: "Size" });
    const sizeSlider = sizeWrap.createEl("input", {
      type: "range",
      cls: "fim-size-slider",
      attr: { min: "140", max: "440", step: "20" },
      value: String(this.columnWidth),
    });
    sizeSlider.addEventListener("input", () => {
      this.columnWidth = Number(sizeSlider.value) || 240;
      gridEl.style.setProperty("--fim-col-width", `${this.columnWidth}px`);
    });
    sizeSlider.addEventListener("change", () => {
      this.app.workspace.requestSaveLayout();
    });

    const gridEl = container.createDiv({ cls: "fim-masonry" });
    gridEl.style.setProperty("--fim-col-width", `${this.columnWidth}px`);

    this.renderGrid(gridEl, countBadge, folder);
  }

  renderGrid(gridEl, countBadge, folder) {
    gridEl.empty();
    this.backlinks = buildImageBacklinks(this.app);
    let files = this.getFilteredImages(folder);
    if (this.unusedOnly) {
      files = files.filter((f) => !(this.backlinks.get(f.path)?.length));
    }
    this.currentImages = files;
    countBadge.setText(
      `${files.length} image${files.length === 1 ? "" : "s"}`
    );

    if (!files.length) {
      gridEl.createDiv({
        cls: "fim-empty",
        text: this.unusedOnly
          ? "All images in this view are linked in at least one note."
          : this.filterQuery
            ? "No images match your filter."
            : this.includeSubfolders
              ? "No images found in this folder or its subfolders."
              : "No images directly in this folder. Try enabling “Include subfolders”.",
      });
      return;
    }

    const basePrefix = folder.path ? `${folder.path}/` : "";
    files.forEach((file, idx) => {
      const card = gridEl.createDiv({ cls: "fim-card" });
      const imgWrap = card.createDiv({ cls: "fim-img-wrap" });
      imgWrap.createEl("img", {
        cls: "fim-img",
        attr: {
          src: this.imageUrl(file),
          alt: file.name,
          loading: "lazy",
          decoding: "async",
        },
      });

      const meta = card.createDiv({ cls: "fim-card-meta" });
      meta.createDiv({
        cls: "fim-card-name",
        text: file.basename,
        attr: { title: file.path },
      });

      if (this.includeSubfolders && file.parent && file.parent.path !== folder.path) {
        const relFolder = file.parent.path.startsWith(basePrefix)
          ? file.parent.path.slice(basePrefix.length)
          : file.parent.path;
        meta.createDiv({ cls: "fim-card-sub", text: relFolder });
      }

      const refs = this.backlinks.get(file.path) || [];
      const linksRow = meta.createDiv({ cls: "fim-card-links" });
      if (refs.length) {
        refs.slice(0, 2).forEach((note) => {
          const pill = linksRow.createEl("button", {
            cls: "fim-note-link",
            text: note.basename,
            attr: { title: `Open ${note.path} (Ctrl+click: new tab)` },
          });
          pill.addEventListener("click", (e) => {
            e.stopPropagation();
            this.app.workspace
              .getLeaf(e.ctrlKey || e.metaKey ? "tab" : false)
              .openFile(note);
          });
        });
        if (refs.length > 2) {
          linksRow.createSpan({
            cls: "fim-note-more",
            text: `+${refs.length - 2}`,
            attr: { title: refs.map((n) => n.path).join("\n") },
          });
        }
      } else {
        linksRow.createSpan({ cls: "fim-note-unused", text: "Unused" });
      }

      card.addEventListener("click", (e) => {
        if (e.ctrlKey || e.metaKey) {
          this.app.workspace.getLeaf("tab").openFile(file);
        } else {
          this.openLightbox(idx);
        }
      });

      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const menu = new Menu();
        menu.addItem((item) =>
          item
            .setTitle("Copy ![[embed]] link")
            .setIcon("copy")
            .onClick(async () => {
              await navigator.clipboard.writeText(`![[${file.name}]]`);
              new Notice(`Copied ![[${file.name}]]`);
            })
        );
        menu.addItem((item) =>
          item
            .setTitle("Open in new tab")
            .setIcon("file-image")
            .onClick(() => {
              this.app.workspace.getLeaf("tab").openFile(file);
            })
        );
        menu.addSeparator();
        this.app.workspace.trigger("file-menu", menu, file, "folder-image-masonry");
        menu.showAtMouseEvent(e);
      });
    });
  }

  openLightbox(index) {
    if (index < 0 || index >= this.currentImages.length) return;
    this.closeLightbox();
    this.lightboxIndex = index;
    const file = this.currentImages[index];

    const overlay = document.body.createDiv({ cls: "fim-lightbox" });
    this.lightboxEl = overlay;

    const backdrop = overlay.createDiv({ cls: "fim-lightbox-backdrop" });
    backdrop.addEventListener("click", () => this.closeLightbox());

    const modal = overlay.createDiv({ cls: "fim-lightbox-modal" });

    const topBar = modal.createDiv({ cls: "fim-lightbox-bar" });
    topBar.createSpan({
      cls: "fim-lightbox-title",
      text: `${file.name} (${index + 1} / ${this.currentImages.length})`,
      attr: { title: file.path },
    });

    const actions = topBar.createDiv({ cls: "fim-lightbox-actions" });
    const copyBtn = actions.createEl("button", { text: "Copy ![[embed]]" });
    copyBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(`![[${file.name}]]`);
      new Notice(`Copied ![[${file.name}]]`);
    });

    const openBtn = actions.createEl("button", { text: "Open file" });
    openBtn.addEventListener("click", () => {
      this.closeLightbox();
      this.app.workspace.getLeaf("tab").openFile(file);
    });

    const closeBtn = actions.createEl("button", {
      cls: "fim-lightbox-close",
      text: "×",
      attr: { "aria-label": "Close" },
    });
    closeBtn.addEventListener("click", () => this.closeLightbox());

    const refs = this.backlinks.get(file.path) || [];
    if (refs.length) {
      const refsBar = modal.createDiv({ cls: "fim-lightbox-refs" });
      refsBar.createSpan({ cls: "fim-lightbox-refs-lbl", text: "Linked in:" });
      refs.forEach((note) => {
        const pill = refsBar.createEl("button", {
          cls: "fim-note-link",
          text: note.basename,
          attr: { title: note.path },
        });
        pill.addEventListener("click", (e) => {
          this.closeLightbox();
          this.app.workspace
            .getLeaf(e.ctrlKey || e.metaKey ? "tab" : false)
            .openFile(note);
        });
      });
    }

    const stage = modal.createDiv({ cls: "fim-lightbox-stage" });
    if (this.currentImages.length > 1) {
      const prevBtn = stage.createEl("button", {
        cls: "fim-lightbox-nav fim-prev",
        text: "‹",
        attr: { "aria-label": "Previous image" },
      });
      prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openLightbox(
          (this.lightboxIndex - 1 + this.currentImages.length) %
            this.currentImages.length
        );
      });
    }

    stage.createEl("img", {
      cls: "fim-lightbox-img",
      attr: {
        src: this.imageUrl(file),
        alt: file.name,
      },
    });

    if (this.currentImages.length > 1) {
      const nextBtn = stage.createEl("button", {
        cls: "fim-lightbox-nav fim-next",
        text: "›",
        attr: { "aria-label": "Next image" },
      });
      nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openLightbox((this.lightboxIndex + 1) % this.currentImages.length);
      });
    }

    window.addEventListener("keydown", this._onKeyDown);
  }

  handleLightboxKey(e) {
    if (!this.lightboxEl) return;
    if (e.key === "Escape") {
      e.preventDefault();
      this.closeLightbox();
    } else if (e.key === "ArrowLeft" && this.currentImages.length > 1) {
      e.preventDefault();
      this.openLightbox(
        (this.lightboxIndex - 1 + this.currentImages.length) %
          this.currentImages.length
      );
    } else if (e.key === "ArrowRight" && this.currentImages.length > 1) {
      e.preventDefault();
      this.openLightbox((this.lightboxIndex + 1) % this.currentImages.length);
    }
  }

  closeLightbox() {
    window.removeEventListener("keydown", this._onKeyDown);
    if (this.lightboxEl) {
      this.lightboxEl.remove();
      this.lightboxEl = null;
    }
    this.lightboxIndex = -1;
  }
}

module.exports = class FolderImageMasonryPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE, (leaf) => new FolderImageMasonryView(leaf, this));

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) => {
          item
            .setTitle("Show Vault Gallery")
            .setIcon("layout-grid")
            .onClick(() => this.openFolderMasonry(file));
        });
      })
    );

    this.addCommand({
      id: "open-current-folder-image-masonry",
      name: "Show Vault Gallery for current folder",
      callback: () => {
        const active = this.app.workspace.getActiveFile();
        const folder = active?.parent || this.app.vault.getRoot();
        this.openFolderMasonry(folder);
      },
    });

    const refreshOpenViews = (file) => {
      if (!isImageFile(file)) return;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof FolderImageMasonryView) {
          leaf.view.render();
        }
      }
    };
    this.registerEvent(this.app.vault.on("create", refreshOpenViews));
    this.registerEvent(this.app.vault.on("delete", refreshOpenViews));
    this.registerEvent(this.app.vault.on("rename", refreshOpenViews));
  }

  async openFolderMasonry(folder) {
    const folderPath = folder.path || "";
    // Reuse an existing masonry tab for this exact folder if already open.
    const existing = this.app.workspace
      .getLeavesOfType(VIEW_TYPE)
      .find((l) => l.view?.folderPath === folderPath);
    const leaf = existing || this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE,
      active: true,
      state: { folderPath },
    });
    this.app.workspace.revealLeaf(leaf);
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }
};
