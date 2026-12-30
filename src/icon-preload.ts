import { ipcRenderer } from "electron";

// Chromium names the icons of a page only when it has loaded completely, and
// some pages take a minute for that. They stand in the document much earlier.
if (window === window.top)
  document.addEventListener("DOMContentLoaded", () => {
    const links = document.querySelectorAll<HTMLLinkElement>(
      'link[rel~="icon" i]',
    );
    const icons = Array.from(links, (link) => link.href).filter(Boolean);
    if (icons.length) ipcRenderer.send("icons", icons.slice(0, 20));
  });
