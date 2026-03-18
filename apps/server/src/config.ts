export interface ServerConfig {
  host: string;
  port: number;
}

export function readServerConfig(): ServerConfig {
  const host = process.env.HOST ?? "0.0.0.0";
  const portValue = process.env.PORT ?? "3000";
  const port = Number.parseInt(portValue, 10);

  return {
    host,
    port: Number.isFinite(port) ? port : 3000
  };
}
