import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import YAML from "yaml";
import { rewriteBootstrapTags } from "./hashed-bootstrap.mjs";

test("points the bootstrap script at its hashed asset, keeping the page-relative or root prefix", () => {
  const relative = rewriteBootstrapTags(
    '<script src="./bootstrap.js" defer></script>',
    "assets/bootstrap-AbC123.js",
  );
  assert.deepEqual(relative, {
    html: '<script src="./assets/bootstrap-AbC123.js" defer></script>',
    count: 1,
  });
  const root = rewriteBootstrapTags(
    "<script defer src='/bootstrap.js'></script>",
    "assets/bootstrap-AbC123.js",
  );
  assert.deepEqual(root, {
    html: "<script defer src='/assets/bootstrap-AbC123.js'></script>",
    count: 1,
  });
});

test("leaves other scripts and look-alike names alone", () => {
  const html =
    '<script src="./assets/index-x.js"></script><script src="./my-bootstrap.js"></script><link href="./bootstrap.js">';
  assert.deepEqual(rewriteBootstrapTags(html, "assets/bootstrap-1.js"), {
    html,
    count: 0,
  });
});

test("the hosted entry, after the normalizer, passes deploy.yml's build-output checks", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hashed-bootstrap-"));
  try {
    const built = rewriteBootstrapTags(
      '<html><head><script type="importmap">{"imports":{"x":"./assets/x-1.js"}}</script>' +
        '<script src="./bootstrap.js" defer></script>' +
        '<script type="module" crossorigin src="./assets/index-AbC.js"></script></head></html>',
      "assets/bootstrap-AbC123.js",
    ).html;
    const entry = path.join(dir, "index.html");
    writeFileSync(entry, built);
    execFileSync(process.execPath, [
      fileURLToPath(
        new URL("./normalize-hosted-entry-assets.mjs", import.meta.url),
      ),
      entry,
    ]);
    const hosted = readFileSync(entry, "utf8");
    assert.match(hosted, /src="\/assets\/bootstrap-AbC123\.js"/);

    const workflow = YAML.parse(
      readFileSync(
        fileURLToPath(
          new URL("../.github/workflows/deploy.yml", import.meta.url),
        ),
        "utf8",
      ),
    );
    const step = Object.values(workflow.jobs)
      .flatMap((job) => job.steps ?? [])
      .find((candidate) => candidate.name === "Verify build outputs");
    const checks = [
      ...step.run.matchAll(
        /^\s*grep -E?q '([^']+)' dist\/renderer\/index\.html$/gm,
      ),
    ].map((match) => match[1]);
    assert.ok(
      checks.some((check) => check.includes("bootstrap")),
      "deploy.yml checks the bootstrap script",
    );
    for (const check of checks) {
      assert.match(hosted, new RegExp(check), `deploy.yml check ${check}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
