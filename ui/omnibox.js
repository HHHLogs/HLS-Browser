// The address input retains keyboard control even when suggestions are drawn
// in a separate native view above an external document.
function setupOmnibox(input) {
  const panel = $("#suggestions");
  let seq = 0,
    typed = "",
    rows = [],
    selected = 0;
  function hide() {
    typed = "";
    seq++;
    input.ariaExpanded = "false";
    input.removeAttribute("aria-activedescendant");
    panel.hidden = true;
    panel.replaceChildren();
    rows = [];
    selected = 0;
    send("hideSuggestions");
  }
  function execute(newTab = false) {
    const value = rows[selected]?.url || input.value;
    hide();
    input.blur();
    if (value.trim()) send(newTab ? "goNew" : "go", value);
  }
  function pick(token, index, newTab) {
    if (token !== seq || !rows[index]) return;
    selected = index;
    input.value = rows[index].url || typed;
    execute(newTab);
  }
  function show() {
    if (!rows.length) return;
    const r = $("#address").getBoundingClientRect();
    const width = Math.min(innerWidth - 16, Math.max(Math.round(r.width), 422));
    const left = Math.max(
      8,
      Math.min(innerWidth - width - 8, Math.round(r.left)),
    );
    panel.style.left = left + "px";
    panel.style.width = width + "px";
    panel.style.top = "89px";
    paintSuggestions(
      panel,
      {
        rows,
        selected,
        language: document.documentElement.lang,
        engine: state.settings.engine,
        token: seq,
      },
      pick,
    );
    panel.hidden = false;
    input.ariaExpanded = "true";
    input.setAttribute("aria-activedescendant", "choice-" + selected);
    if (current.url && !current.error)
      send("placeSuggestions", seq, { left, width, selected });
  }
  function request() {
    typed = input.value;
    if (!typed.trim() || !state.settings.suggest) return hide();
    rows = [];
    selected = 0;
    send("suggest", typed, ++seq);
  }
  input.oninput = (e) => {
    if (!e.isComposing) request();
  };
  input.oncompositionstart = hide;
  input.oncompositionend = request;
  // Giving the edit menu focus must not turn a partial selection into "select all".
  let editing = false;
  input.addEventListener("contextmenu", () => {
    editing = true;
    hide();
  });
  input.onfocus = () => {
    if (!editing) input.select();
    editing = false;
  };
  input.onblur = () => {
    if (
      document.querySelector("#popup:popover-open") ||
      (!document.hasFocus() && (editing || rows.length))
    )
      return;
    editing = false;
    hide();
    if (current) input.value = current.url;
  };
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (
        (e.ctrlKey || e.metaKey) &&
        /^[\p{L}\p{N}-]+$/u.test(input.value.trim())
      ) {
        const host = input.value.trim();
        hide();
        input.value = "https://www." + host + ".com/";
      }
      execute(e.altKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (rows.length) {
        input.value = typed;
        hide();
      } else {
        input.value = current.url;
        input.blur();
      }
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!rows.length) {
        if (input.value) request();
        return;
      }
      e.preventDefault();
      selected =
        (selected + (e.key === "ArrowUp" ? rows.length - 1 : 1)) % rows.length;
      input.value = rows[selected].url || typed;
      show();
    } else if (
      e.key === "Delete" &&
      e.shiftKey &&
      rows[selected]?.source === "history"
    ) {
      e.preventDefault();
      send("remove", "history", rows[selected].url);
      input.value = typed;
      request();
    }
  };
  $("#address").onsubmit = (e) => {
    e.preventDefault();
    execute();
  };
  window.addEventListener("resize", hide);
  return {
    hide,
    receive(topic, data) {
      if (
        topic === "suggestions" &&
        data.token === seq &&
        document.activeElement === input
      ) {
        rows = data.rows;
        if (rows.length) show();
        else hide();
      }
      if (topic === "suggestionPick") pick(data.token, data.index, data.newTab);
      if (topic === "dismissSuggestions") {
        editing = false;
        hide();
        if (current) input.value = current.url;
      }
    },
  };
}
