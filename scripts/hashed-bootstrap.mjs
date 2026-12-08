/**
 * Renderer build plugin: serves `bootstrap.js` under `assets/` with a content hash.
 *
 * `bootstrap.js` (packages/renderer/public) is a classic script every page runs before the app's
 * modules (canonical-host redirect, Firelog interception). Copied to the site root it keeps its
 * name, so hosting must revalidate it on every load (ISSUE-1797), a round trip on the network
 * before the app starts: about 180 ms of each reopen at 100 ms RTT. Emitted as `assets/bootstrap-<hash>.js`
 * and referenced from the built HTML, it is cached for a year like the other bundle files and a
 * change to it gets a new name. The root copy still ships, for any page opened before a deploy.
 * Dev serves the root copy unchanged.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

export const BOOTSTRAP_TAG =
  /(<script\b[^>]*?\bsrc=)(["'])((?:\.\/|\/)?)bootstrap\.js\2/g;

/** Points every `<script src=".../bootstrap.js">` in `html` at `fileName` (an `assets/...` path). */
export function rewriteBootstrapTags(html, fileName) {
  let count = 0;
  const rewritten = html.replace(
    BOOTSTRAP_TAG,
    (_match, open, quote, prefix) => {
      count += 1;
      return `${open}${quote}${prefix}${fileName}${quote}`;
    },
  );
  return { html: rewritten, count };
}

export function hashedBootstrap({ publicDir }) {
  return {
    name: "indii:hashed-bootstrap",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const pages = Object.values(bundle).filter(
        (file) => file.type === "asset" && file.fileName.endsWith(".html"),
      );
      const entry = pages.find((file) => file.fileName === "index.html");
      if (!entry) return;
      const referenceId = this.emitFile({
        type: "asset",
        name: "bootstrap.js",
        source: readFileSync(path.join(publicDir, "bootstrap.js")),
      });
      const fileName = this.getFileName(referenceId);
      for (const page of pages) {
        const { html, count } = rewriteBootstrapTags(
          String(page.source),
          fileName,
        );
        if (page === entry && count !== 1) {
          throw new Error(
            `index.html must load bootstrap.js exactly once (found ${count})`,
          );
        }
        page.source = html;
      }
    },
  };
}
