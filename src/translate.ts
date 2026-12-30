import { Worker } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WebContents } from "electron";

export type Language = "en" | "ru";
export const language = (text: string): Language | "" => {
  const letters = text.match(/[\p{L}]/gu)?.length || 0;
  if (!letters) return "";
  if ((text.match(/[а-яё]/gi)?.length ?? 0) > letters * 0.55) return "ru";
  if ((text.match(/[a-z]/gi)?.length ?? 0) > letters * 0.8) return "en";
  return "";
};
const dir = path
  .join(__dirname, "lingua")
  .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
// Serialize CPU work and reclaim all WASM memory once the queue drains.
class Translator {
  private worker?: Worker;
  private pair = "";
  private chain: Promise<unknown> = Promise.resolve();
  private count = 0;
  private timer?: NodeJS.Timeout;
  private serial = 0;
  releaseIdle() {
    if (this.count) return;
    clearTimeout(this.timer);
    this.release();
  }
  private release() {
    const w = this.worker;
    this.worker = undefined;
    this.pair = "";
    if (w) void w.terminate();
  }
  private call(name: string, ...args: unknown[]) {
    const worker = this.worker!,
      id = ++this.serial;
    worker.ref();
    return new Promise<any>((resolve, reject) => {
      const finish = () => {
        clearTimeout(deadline);
        worker.off("message", receive);
        worker.off("error", fail);
        worker.off("exit", fail);
      };
      const fail = () => {
        finish();
        reject(Error("translation"));
      };
      const receive = (msg: any) => {
        if (msg.id === id) {
          if (msg.error) return fail();
          finish();
          resolve(msg.result);
        }
      };
      const deadline = setTimeout(fail, 45000);
      worker.on("message", receive).once("error", fail).once("exit", fail);
      worker.postMessage({ id, name, args });
    });
  }
  translate(texts: string[], from: Language, to: Language) {
    if (from === to) return Promise.resolve(texts);
    if (
      !["en", "ru"].includes(from) ||
      !["en", "ru"].includes(to) ||
      this.count >= 12 ||
      texts.join("").length > 64000
    )
      throw Error("limit");
    this.count++;
    clearTimeout(this.timer);
    const job = this.chain
      .then(async () => {
        const model = { from, to },
          pair = from + "-" + to;
        if (this.pair !== pair) {
          this.release();
          this.worker = new Worker(path.join(dir, "worker.cjs"));
          this.worker.on("error", () => {
            this.pair = "";
          });
          await this.call("initialize", { cacheSize: 0 });
          const load = (key: string) =>
            readFile(path.join(dir, pair + "." + key));
          await this.call("loadTranslationModel", model, {
            model: await load("model"),
            shortlist: await load("lex"),
            vocabs: [await load("vocab")],
          });
          this.pair = pair;
        }
        const output = await this.call("translate", {
          models: [model],
          texts: texts.map((text) => ({ text, html: false })),
        });
        if (output.length !== texts.length) throw Error("count");
        return output.map((r: any) => String(r.target.text)) as string[];
      })
      .catch(() => {
        this.release();
        throw Error("translation");
      })
      .finally(() => {
        if (!--this.count) {
          this.worker?.unref();
          this.timer = setTimeout(() => this.release(), 12000);
          this.timer.unref();
        }
      });
    this.chain = job.catch(() => {});
    return job;
  }
}
export const translator = new Translator();
const world = 1018;
const execute = (w: WebContents, code: string) =>
  w.executeJavaScriptInIsolatedWorld(world, [{ code }]);
export async function detect(w: WebContents): Promise<Language | ""> {
  const [lang, text] = await execute(
    w,
    '(()=>{const lang=document.documentElement.lang.split("-")[0].toLowerCase();return [lang,lang?"":document.body?.innerText.slice(0,1400)||""]})()',
  );
  return lang === "ru" || lang === "en" ? lang : lang ? "" : language(text);
}
// Lives in a separate Chromium world. References to original text never leave
// the document except for a bounded batch sent to the local model.
const start = `(()=>{
 const skip='script,style,form,button,textarea,input,select,option,code,pre,noscript,svg,math,[contenteditable],[translate=no],.notranslate';
 const originals=new Map(),queue=new Set();
 let pending=[];
 function collect(root){
  if(root.nodeType===3){queue.add(root);return}
  const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  while(walk.nextNode())queue.add(walk.currentNode);
 }
 const watcher=new MutationObserver(records=>{
   for(const r of records){
    if(r.type==='characterData')queue.add(r.target);
    else for(const n of r.addedNodes)collect(n);
   }
   if(records.some(r=>r.removedNodes.length)){
     for(const n of originals.keys())if(!n.isConnected)originals.delete(n);
     for(const n of queue)if(!n.isConnected)queue.delete(n);
   }
 });
 collect(document.body);watcher.observe(document.body,{childList:true,subtree:true,characterData:true});
 const allowed=n=>n.isConnected&&n.parentElement&&!n.parentElement.closest(skip);
 globalThis.hlsText={
 take(){
   pending=[];let bytes=0;
   for(const n of queue){
    queue.delete(n);
    if(!allowed(n)||originals.get(n)?.translated===n.data||!/[\\p{L}]/u.test(n.data))continue;
    if(n.data.length>60000)continue;
    if(bytes+n.data.length>60000){queue.add(n);break}
    pending.push([n,n.data]);bytes+=n.data.length;
    if(pending.length===24||bytes>5000)break;
   }
   return pending.map(([n,value])=>value.trim());
 },
 apply(results){
  pending.forEach(([n,source],i)=>{
   if(!allowed(n)||source!==n.data||!results[i])return;
   const translated=source.replace(source.trim(),()=>results[i]);
   originals.set(n,{source,translated});n.data=translated;
  });pending=[];
 },
 restore(){
  watcher.disconnect();
  for(const [n,v] of originals)if(n.isConnected&&n.data===v.translated)n.data=v.source;
  delete globalThis.hlsText;
 }
 };
})()`;
export class PageTranslation {
  private active = false;
  private serial = 0;
  private timer?: NodeJS.Timeout;
  private running = false;
  private from: Language = "en";
  private to: Language = "ru";
  constructor(
    private page: WebContents,
    private visible: () => boolean,
    private feedback: (value: string) => void,
  ) {
    page.on("did-navigate", () => this.cancel());
    page.once("destroyed", () => this.cancel());
  }
  get translated() {
    return this.active;
  }
  pause() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  private cancel() {
    this.pause();
    this.active = false;
    this.serial++;
    this.running = false;
  }
  async restore() {
    this.cancel();
    if (!this.page.isDestroyed())
      await execute(this.page, "globalThis.hlsText?.restore()");
  }
  async begin(from: Language, to: Language) {
    if (
      from === to ||
      !["en", "ru"].includes(from) ||
      !["en", "ru"].includes(to)
    )
      throw Error("language");
    const generation = this.serial + 1;
    await this.restore();
    if (generation !== this.serial) return;
    await execute(this.page, start);
    if (this.serial !== generation) return;
    this.from = from;
    this.to = to;
    this.active = true;
    this.poll();
  }
  poll() {
    this.pause();
    if (!this.active || !this.visible() || this.running) return;
    const id = this.serial;
    this.running = true;
    const update = async () => {
      while (id === this.serial && this.visible()) {
        const texts: string[] = await execute(
          this.page,
          "globalThis.hlsText?.take()",
        );
        if (id !== this.serial || !texts?.length) break;
        const result = await translator.translate(texts, this.from, this.to);
        if (id !== this.serial) return;
        await execute(
          this.page,
          "globalThis.hlsText?.apply(" + JSON.stringify(result) + ")",
        );
      }
    };
    void update()
      .catch(() => {
        if (this.serial !== id) return;
        void this.restore().catch(() => {});
        this.feedback("error");
      })
      .finally(() => {
        if (this.serial !== id) return;
        this.running = false;
        if (this.active && this.visible()) {
          this.timer = setTimeout(() => this.poll(), 2000);
          this.timer.unref();
        }
      });
  }
}
