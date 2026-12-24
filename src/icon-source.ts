import { net, type Session } from "electron";
import { allowedIcon, type IconSource } from "./site-icons";

const heaviest = 512 * 1024;
// A thin layer over the network. No cookies and nothing in the cache, so that
// an icon cannot be used to recognise the user.
export class NetIconSource implements IconSource {
  constructor(private readonly session: Session) {}
  download(url: string, page: string) {
    return new Promise<Uint8Array | undefined>((resolve) => {
      const request = net.request({
        url,
        session: this.session,
        // The guards of the session see on whose behalf it is asked.
        origin: new URL(page).origin,
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      const finish = (bytes?: Uint8Array) => {
        clearTimeout(timer);
        resolve(bytes);
        request.abort();
      };
      const timer = setTimeout(finish, 6000);
      let steps = 0;
      request.on("redirect", (_status, _method, next) => {
        if (++steps <= 5 && allowedIcon(next, page)) request.followRedirect();
        else finish();
      });
      request.on("response", (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        if (response.statusCode !== 200) return finish();
        response.on("data", (chunk) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > heaviest) finish();
        });
        response.on("end", () => finish(new Uint8Array(Buffer.concat(chunks))));
        response.on("error", () => finish());
      });
      request.on("error", () => finish());
      request.end();
    });
  }
}
