import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Writes dist/sw.js: pwa/sw.js, with the list of this build's files and a version made from them. */
export function serviceWorker(): Plugin {
  return {
    name: "pots-service-worker",
    apply: "build",
    enforce: "post", // after index.html is in the bundle
    generateBundle(_, bundle) {
      const hash = createHash("sha256");
      const names = Object.keys(bundle).sort();
      for (const name of names) {
        const file = bundle[name];
        hash.update(name).update(file.type === "chunk" ? file.code : file.source);
      }
      const icons = readdirSync(here("../public")).sort();
      for (const name of icons) hash.update(name).update(readFileSync(here(`../public/${name}`)));
      const source = readFileSync(here("./sw.js"), "utf8");
      hash.update(source);
      const files = ["/index.html", ...names.filter((n) => n !== "index.html").map((n) => `/${n}`), ...icons.map((n) => `/${n}`)];
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: `const VERSION = "${hash.digest("hex").slice(0, 12)}";\nconst FILES = ${JSON.stringify(files)};\n${source}`,
      });
    },
  };
}
