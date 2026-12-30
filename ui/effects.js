const effects = new (class PerformanceManager extends EventTarget {
  media = matchMedia("(prefers-reduced-motion: reduce)");
  turbo = false;
  get instant() {
    return (
      this.deep ||
      this.background ||
      this.turbo ||
      this.media.matches ||
      document.hidden
    );
  }
  constructor() {
    super();
    this.media.onchange = () => this.notify();
    document.addEventListener("visibilitychange", () => this.notify());
  }
  setTurbo(value) {
    if (value === this.turbo) return;
    this.turbo = value;
    document.documentElement.toggleAttribute("data-turbo", value);
    this.notify();
  }
  notify() {
    this.dispatchEvent(new Event("change"));
    if (this.instant) for (const a of document.getAnimations()) a.cancel();
  }
  play(node, frames, duration = 180) {
    if (!this.instant)
      return node.animate(frames, {
        duration,
        easing: "cubic-bezier(.2,.8,.25,1)",
      });
  }
})();

function installTooltips() {
  const tip = el("div");
  tip.id = "hls-tip";
  tip.popover = "manual";
  tip.role = "tooltip";
  document.body.append(tip);
  function convert(node) {
    if (!node.title) return;
    const old = node.dataset.tip;
    node.dataset.tip = node.title;
    if (!node.ariaLabel || node.ariaLabel === old) node.ariaLabel = node.title;
    node.removeAttribute("title");
  }
  document.querySelectorAll("[title]").forEach(convert);
  new MutationObserver((records) => {
    if (owner && !owner.isConnected) hide();
    for (const record of records) {
      if (record.type === "attributes") convert(record.target);
      for (const node of record.addedNodes)
        if (node.nodeType === 1) {
          convert(node);
          node.querySelectorAll("[title]").forEach(convert);
        }
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["title"],
  });
  let owner, timer, animation;
  function hide() {
    clearTimeout(timer);
    owner = null;
    animation?.cancel();
    if (!tip.matches(":popover-open")) return;
    animation = effects.play(tip, [{ opacity: 1 }, { opacity: 0 }], 90);
    if (animation)
      animation.onfinish = () => {
        if (!owner) tip.hidePopover();
      };
    else tip.hidePopover();
  }
  function show(node) {
    if (!node.isConnected || node !== owner || !node.getClientRects().length)
      return;
    const svg = node.querySelector("svg");
    tip.replaceChildren(
      svg
        ? svg.cloneNode(true)
        : icon(node.id === "bookmark" ? "bookmark" : "globe"),
      node.dataset.tip || node.ariaLabel,
    );
    tip.showPopover();
    const r = node.getBoundingClientRect();
    const rail = node.closest("#rail") || node.id === "collapse";
    let x = rail ? r.right + 9 : r.x + (r.width - tip.offsetWidth) / 2;
    let y = rail ? r.y : r.bottom + 6;
    if (
      current?.url &&
      !current.error &&
      !document.querySelector("#drawer[data-open]")
    )
      y = Math.min(
        y,
        document.querySelector("nav").getBoundingClientRect().bottom -
          1 -
          tip.offsetHeight,
      );
    else if (y + tip.offsetHeight > innerHeight)
      y = r.top - tip.offsetHeight - 6;
    tip.style.left =
      Math.max(5, Math.min(innerWidth - tip.offsetWidth - 5, x)) + "px";
    tip.style.top = Math.max(3, y) + "px";
    tip.style.transformOrigin = rail ? "left center" : "center top";
    animation = effects.play(
      tip,
      document.documentElement.dataset.theme === "night"
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: "translateY(-4px) scale(.86,.6)" },
            { opacity: 1, transform: "scale(1.02,1.03)" },
            { transform: "none" },
          ],
    );
  }
  function enter(e) {
    const node = e.target.closest("[data-tip],#night");
    if (!node || node === owner || node.disabled) return;
    hide();
    animation?.cancel();
    tip.hidePopover();
    owner = node;
    if (effects.instant) show(node);
    else timer = setTimeout(() => show(node), 390);
  }
  document.addEventListener("pointerover", enter);
  document.addEventListener("click", hide, true);
  document.addEventListener("focusin", (e) => {
    if (
      !e.target.matches(".drawer-close") &&
      e.target.matches(":focus-visible")
    )
      enter(e);
  });
  document.addEventListener("pointerout", (e) => {
    if (owner && !owner.contains(e.relatedTarget)) hide();
  });
  for (const name of [
    "pointerdown",
    "focusout",
    "keydown",
    "blur",
    "resize",
    "scroll",
  ])
    window.addEventListener(name, hide, true);
  effects.addEventListener("change", hide);
}
let closeDialog = () => {};
function hlsDialog({ message, confirm, cancel, note, fields = [] }) {
  const modal = el("dialog");
  modal.id = "confirm";
  modal.setAttribute("aria-labelledby", "confirm-message");
  const heading = el("h2", message);
  heading.id = "confirm-message";
  const actions = el("div", null, "tools");
  const inputs = fields.map(({ label, text, value = "" }) => {
    const input = el("input");
    input.type = text ? "text" : "password";
    input.autocomplete = "off";
    input.maxLength = 512;
    input.placeholder = input.ariaLabel = label;
    input.value = value;
    input.onkeydown = (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      finish(true);
    };
    return input;
  });
  // Send the decision in the same event as dismissal. Waiting for the
  // asynchronous close event could swallow the next keyboard shortcut.
  function finish(ok) {
    if (!modal.isConnected) return;
    modal.close();
    modal.remove();
    send(
      "answer",
      ok,
      inputs.map((input) => input.value),
    );
    for (const input of inputs) input.value = "";
  }
  closeDialog = () => finish(false);
  if (confirm !== "OK")
    actions.append(button(cancel || tr("Отмена"), () => finish(false)));
  actions.append(button(confirm, () => finish(true), "primary"));
  modal.append(icon("shield-check"), heading);
  if (note) modal.append(el("p", note));
  modal.append(...inputs, actions);
  document.body.append(modal);
  modal.oncancel = (e) => {
    e.preventDefault();
    finish(false);
  };
  modal.onclose = () => finish(false);
  modal.showModal();
  (inputs[0] ?? actions.firstChild).focus();
  inputs[0]?.select();
}
const tabMotion = new (class TabMotionController {
  capture(bar) {
    if (effects.instant) return;
    const rect = (n) => n?.getBoundingClientRect();
    return {
      items: new Map(
        [...bar.children].map((n) => [n.dataset.tabId, { n, r: rect(n) }]),
      ),
      active: rect(bar.querySelector(".active")),
      plus: rect($("#new")),
    };
  }
  play(bar, old) {
    if (!old?.items.size || effects.instant) return;
    for (const node of [...bar.children, $("#new")]) {
      const r = node.getBoundingClientRect();
      const prior =
        node.id === "new" ? old.plus : old.items.get(node.dataset.tabId)?.r;
      old.items.delete(node.dataset.tabId);
      if (!prior) {
        if (state.pixel) {
          pixels.assemble(node);
          continue;
        }
        effects.play(
          node,
          [
            { opacity: 0, clipPath: "inset(0 100% 0 0)" },
            { opacity: 1, clipPath: "inset(0)" },
          ],
          215,
        );
      } else if (
        Math.abs(prior.x - r.x) > 0.5 ||
        Math.abs(prior.width - r.width) > 0.5
      ) {
        effects.play(
          node,
          [
            {
              transformOrigin: "left",
              transform:
                "translateX(" +
                (prior.x - r.x) +
                "px) scaleX(" +
                prior.width / r.width +
                ")",
            },
            { transformOrigin: "left", transform: "none" },
          ],
          215,
        );
      }
    }
    for (const { n, r } of old.items.values()) {
      if (r.right < 0 || r.left > old.plus.x) continue;
      const ghost = n.cloneNode(true);
      ghost.inert = true;
      ghost.removeAttribute("data-tab-id");
      ghost.classList.add("ghost");
      Object.assign(ghost.style, {
        position: "fixed",
        left: r.left + "px",
        top: r.top + "px",
        width: r.width + "px",
        pointerEvents: "none",
        zIndex: 5,
      });
      document.body.append(ghost);
      if (state.pixel) {
        pixels.shatter(ghost, r);
        continue;
      }
      effects
        .play(
          ghost,
          [
            { opacity: 1, clipPath: "inset(0)" },
            { opacity: 0, clipPath: "inset(0 100% 0 0)" },
          ],
          155,
        )
        .finished.catch(() => {})
        .finally(() => ghost.remove());
    }
    const next = bar.querySelector(".active")?.getBoundingClientRect();
    if (next && old.active && Math.abs(next.x - old.active.x) > 2) {
      const line = el("div", null, "active-line");
      Object.assign(line.style, {
        left: next.left + "px",
        width: next.width + "px",
      });
      document.body.append(line);
      effects
        .play(
          line,
          [
            { translate: old.active.x - next.x + "px", opacity: 0.35 },
            { translate: "0px", opacity: 1 },
            { opacity: 0 },
          ],
          280,
        )
        .finished.catch(() => {})
        .finally(() => line.remove());
    }
  }
})();
