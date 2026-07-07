import { z } from "zod";

export interface PluginInput {
  client: any;
  directory: string;
}

export function tool(def: any): any {
  return def;
}

// Map tool.schema directly to zod
tool.schema = z;
