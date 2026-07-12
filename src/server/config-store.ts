import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ReturnMode } from "../shared/contracts.js";

export type PortConfig = { port: number; mode: ReturnMode };
export type AppConfig = { apiKey: string; ports: PortConfig[] };

export function createConfigStore({
  configPath,
  defaultConfig,
  webPort,
  minPorts,
  maxPorts,
  portRangeMin,
  portRangeMax,
  statusToMode,
  isValidMode,
}: {
  configPath: string;
  defaultConfig: AppConfig;
  webPort: number;
  minPorts: number;
  maxPorts: number;
  portRangeMin: number;
  portRangeMax: number;
  statusToMode: Record<number, ReturnMode>;
  isValidMode: (value: unknown) => value is ReturnMode;
}) {
  const state = {
    config: structuredClone(defaultConfig),
    updatedAt: new Date().toISOString(),
  };

  function dedupAndValidatePorts(ports: PortConfig[]): PortConfig[] {
    const seen = new Set<number>();
    const result: PortConfig[] = [];
    for (const item of ports) {
      if (item.port === webPort) continue;
      if (item.port < portRangeMin || item.port > portRangeMax) continue;
      if (seen.has(item.port)) continue;
      seen.add(item.port);
      result.push(item);
    }
    return result.slice(0, maxPorts);
  }

  function normalize(input: Partial<AppConfig> | undefined): AppConfig {
    const next = structuredClone(defaultConfig);

    if (typeof input?.apiKey === "string" && input.apiKey.trim()) {
      next.apiKey = input.apiKey.trim();
    }

    const ports = input?.ports as unknown;
    if (Array.isArray(ports)) {
      const mapped = (
        ports as Array<{ port?: number; mode?: string; status?: number }>
      )
        .filter(
          (item) =>
            typeof item?.port === "number" &&
            (isValidMode(item.mode) || typeof item.status === "number")
        )
        .map((item) => ({
          port: item.port as number,
          mode: isValidMode(item.mode)
            ? item.mode
            : statusToMode[item.status as number] ?? "success",
        }));
      next.ports = dedupAndValidatePorts(mapped);
    } else if (ports && typeof ports === "object") {
      const mapped = Object.values(
        ports as Record<
          string,
          { port: number; status?: number; mode?: string }
        >
      )
        .filter((item) => item && typeof item.port === "number")
        .map((item) => ({
          port: item.port,
          mode: isValidMode(item.mode)
            ? item.mode
            : statusToMode[item.status as number] ?? "success",
        }));
      next.ports = dedupAndValidatePorts(mapped);
    }

    if (next.ports.length < minPorts) {
      next.ports = structuredClone(defaultConfig.ports);
    }
    return next;
  }

  async function save(config: Partial<AppConfig>): Promise<void> {
    const nextConfig = normalize(config);
    const tmpPath = `${configPath}.tmp`;
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(tmpPath, JSON.stringify(nextConfig, null, 2), "utf8");
    await rename(tmpPath, configPath);
    state.config = nextConfig;
    state.updatedAt = new Date().toISOString();
  }

  async function load(): Promise<void> {
    await mkdir(path.dirname(configPath), { recursive: true });
    if (!existsSync(configPath)) {
      await save(defaultConfig);
      return;
    }
    const raw = await readFile(configPath, "utf8");
    try {
      const jsonText = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
      state.config = normalize(JSON.parse(jsonText) as Partial<AppConfig>);
    } catch (error) {
      console.warn(
        `配置文件解析失败，回退默认配置：${(error as Error).message}`
      );
      state.config = structuredClone(defaultConfig);
    }
    state.updatedAt = new Date().toISOString();
  }

  return { state, normalize, load, save };
}
