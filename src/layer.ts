import type { BrowserWindow, WebContentsView } from "electron";

// By default Windows gives a hidden page the lowest priority. While others keep
// the processor busy, such a page may never open, and the menu would not
// appear. One transparent pixel is enough for Chromium to treat it as visible.
export function awaken(win: BrowserWindow, view: WebContentsView) {
  view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
  win.contentView.addChildView(view);
  view.setVisible(true);
}
