import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  removeProcessMetadata,
  writeProcessMetadata,
} from "../../src/server/process-lifecycle.ts";

test("process metadata cleanup removes only the current process file", async () => {
  const pidFile = path.join(
    tmpdir(),
    `mock-process-lifecycle-${process.pid}-${Date.now()}.json`
  );

  await writeProcessMetadata(pidFile);
  const metadata = JSON.parse(await readFile(pidFile, "utf8")) as {
    pid: number;
  };
  assert.equal(metadata.pid, process.pid);

  removeProcessMetadata(pidFile);
  await assert.rejects(readFile(pidFile, "utf8"), /ENOENT/);
});
