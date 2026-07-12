import { readFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export type ProcessMetadata = {
  pid: number;
  startedAt: string;
  cwd: string;
  entry: string;
};

function currentProcessMetadata(): ProcessMetadata {
  return {
    pid: process.pid,
    startedAt: new Date(
      Date.now() - Math.round(process.uptime() * 1000)
    ).toISOString(),
    cwd: process.cwd(),
    entry: path.resolve(process.argv[1] ?? ""),
  };
}

export async function writeProcessMetadata(
  filePath: string | undefined
): Promise<void> {
  if (!filePath) return;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    `${JSON.stringify(currentProcessMetadata(), null, 2)}\n`,
    "utf8"
  );
}

export function removeProcessMetadata(filePath: string | undefined): void {
  if (!filePath) return;
  try {
    const metadata = JSON.parse(readFileSync(filePath, "utf8")) as {
      pid?: unknown;
    };
    if (metadata.pid !== process.pid) return;
    rmSync(filePath, { force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(
        `清理 PID 文件失败：${(error as Error).message}`
      );
    }
  }
}
