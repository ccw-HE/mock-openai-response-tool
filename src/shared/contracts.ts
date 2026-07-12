export type ReturnMode =
  | "success"
  | "empty"
  | "rate_limit"
  | "forbidden"
  | "unauthorized"
  | "server_error"
  | "unavailable"
  | "timeout";

export type ReturnModeMeta = {
  mode: ReturnMode;
  status: number;
  label: string;
};

export type EndpointSet = {
  baseUrl: string;
  chatUrl: string;
  modelUrl: string;
  openaiModelsUrl: string;
};

export type PortConfigView = {
  port: number;
  mode: ReturnMode;
  status: number;
  modelName: string;
  chatUrl: string;
  modelUrl: string;
  openaiModelsUrl: string;
  local: EndpointSet;
  docker: EndpointSet;
};

export type ConfigView = {
  apiKey: string;
  updatedAt: string;
  chatPath: string;
  modelPath: string;
  openaiModelsPath: string;
  openaiApiBasePath: string;
  webPort: number;
  minPorts: number;
  maxPorts: number;
  portRange: { min: number; max: number };
  ports: PortConfigView[];
  returnModes: ReturnModeMeta[];
};

export type RequestLogEntry = {
  id: string;
  isoTime: string;
  port: number;
  method: string;
  path: string;
  status: number;
  mode: ReturnMode | "unknown";
  durationMs: number;
};
