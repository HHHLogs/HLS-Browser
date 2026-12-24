// Folders of tabs in front of the strip, and the arrows of a strip that is too
// long for the window.
class FolderBar {
  chips = "";
  constructor() {
    this.box = $("#folder-chips");
    this.strip = $("#tabs");
    for (const [id, side] of [
      ["#tabs-back", -1],
      ["#tabs-on", 1],
    ])
      $(id).onclick = () =>
        this.strip.scrollBy({
          left: side * stripStep(this.strip.clientWidth),
          behavior: effects.instant ? "instant" : "smooth",
        });
    this.strip.addEventListener("scroll", () => this.edges());
    this.box.onwheel = (e) => {
      if (!e.deltaY) return;
      e.preventDefault();
      this.box.scrollLeft += e.deltaY;
    };
    const sizes = new ResizeObserver(() => this.edges());
    sizes.observe(this.strip);
    sizes.observe(this.box);
  }
  edges() {
    const { strip, box } = this;
    const { back, on } = stripEdges(
      strip.scrollLeft,
      strip.clientWidth,
      strip.scrollWidth,
    );
    $("#tabs-back").hidden = !back;
    $("#tabs-on").hidden = !on;
    const chips = stripEdges(box.scrollLeft, box.clientWidth, box.scrollWidth);
    $("#folder-more").hidden = !chips.back && !chips.on;
  }
  render(s) {
    const chips = folderChips(s.tabs, s.folders, s.folder);
    // The language of the page is a part of the picture.
    const now = JSON.stringify([chips, document.documentElement.lang]);
    if (now === this.chips) return;
    this.chips = now;
    const { box } = this,
      focused = box.contains(document.activeElement),
      place = box.scrollLeft;
    box.hidden = !chips.length;
    box.replaceChildren(...chips.map((chip) => this.chip(chip)));
    box.scrollLeft = place;
    const active = box.querySelector(".active");
    active?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focused) active?.focus({ preventScroll: true });
    this.edges();
  }
  chip({ name, count, active, sound }) {
    const label = name || tr("Без папки");
    const node = button(
      "",
      () => {
        if (!active) return send("groupOpen", name);
        if (!name) return;
        anchor(node);
        send("groupActions", name);
      },
      "folder" + (active ? " active" : ""),
    );
    node.dataset.folder = name;
    node.setAttribute("aria-pressed", String(active));
    node.title =
      label +
      " · " +
      count +
      (active && name ? " · " + tr("Щёлкните, чтобы изменить папку") : "");
    node.append(icon(name ? "folder" : "house"));
    if (name) node.append(el("span", name));
    node.append(el("small", String(count)));
    if (sound) node.append(icon("volume-2"));
    node.oncontextmenu = (e) => {
      e.preventDefault();
      send("groupActions", name);
    };
    this.accept(node, name);
    if (name) {
      node.draggable = true;
      node.ondragstart = (e) => {
        this.dragged = name;
        e.dataTransfer.setData("text/plain", name);
      };
      node.ondragend = () => (this.dragged = undefined);
    }
    return node;
  }
  // A tab dropped on a folder goes into it, a folder takes its place.
  accept(node, name) {
    const fits = () =>
      drag ? true : !!this.dragged && !!name && this.dragged !== name;
    node.ondragover = (e) => {
      if (!fits()) return;
      e.preventDefault();
      node.classList.add("target");
    };
    node.ondragleave = () => node.classList.remove("target");
    node.ondrop = (e) => {
      node.classList.remove("target");
      if (!fits()) return;
      e.preventDefault();
      const id = drag;
      drag = null;
      if (id && state.folder !== name) send("group", id, name);
      else if (id) tabs(state, false);
      else send("groupMove", this.dragged, name);
      this.dragged = undefined;
    };
  }
}
