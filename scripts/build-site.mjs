// Build the front end alone for GitHub Pages: the workbench's page with no service behind it, where it shows the
// briefs that have an agent set the workbench up on the visitor's own machine. The result goes into docs/, the
// folder GitHub Pages serves; the documentation site lives in docs/guide/ and is left alone.
// Run it in a checkout of the public branch only: the private branch carries material that may not be published,
// and its Home page would be baked into the bundle.
// usage: node scripts/build-site.mjs
import { cpSync, existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
if (existsSync(join(root, "public/samples/Dry_Mud_Ground_2K_BaseColor.jpg"))) {
  console.error("This checkout holds the private sample material. Build the site from a checkout of the public branch (prompt-form).");
  process.exit(1);
}
// Relative asset URLs, so the page also works under the repository's directory on GitHub Pages.
const out = join(tmpdir(), "pbrmax-site");
rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--base", "./", "--outDir", out, "--emptyOutDir"],
  { cwd: root, stdio: "inherit" });

const docs = join(root, "docs");
for (const name of readdirSync(docs)) if (name !== "guide") rmSync(join(docs, name), { recursive: true, force: true });
cpSync(out, docs, { recursive: true });
// GitHub Pages would otherwise run the folder through Jekyll first.
writeFileSync(join(docs, ".nojekyll"), "");
const entries = readdirSync(docs).filter(name => name !== "guide");
console.log(`docs/ now holds the front end: ${entries.join(", ")}`);
