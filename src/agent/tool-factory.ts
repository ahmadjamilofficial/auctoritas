import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export type AuctoritasToolStep =
  | { type: "open_url"; label: string; url: string }
  | { type: "open_app"; label: string; app: string }
  | { type: "system_info"; label: string }
  | { type: "list_files"; label: string; path: string };

const ALLOWED_APPS = new Set(["chrome", "edge", "firefox", "safari", "vscode", "code", "notepad", "calculator", "calc", "explorer", "taskmanager", "paint", "terminal", "powershell", "cmd", "settings", "spotify", "discord", "slack", "finder"]);

export interface AuctoritasTool {
  id: string;
  name: string;
  description: string;
  steps: AuctoritasToolStep[];
  createdAt: string;
}

const STORE_DIR = path.join(os.homedir(), ".auctoritas");
const STORE_PATH = path.join(STORE_DIR, "tools.json");
const MAX_TOOLS = 250;

function normalizeTool(value: unknown): Omit<AuctoritasTool, "id" | "createdAt"> {
  if (!value || typeof value !== "object") throw new Error("Tool definition must be an object.");
  const raw = value as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 64) : "";
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 240) : "";
  if (!name || !description || !Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > 8) {
    throw new Error("A tool needs a name, description and 1–8 supported steps.");
  }
  const steps: AuctoritasToolStep[] = raw.steps.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid tool step.");
    const step = item as Record<string, unknown>;
    const label = typeof step.label === "string" ? step.label.trim().slice(0, 100) : "";
    if (!label) throw new Error("Every step needs a label.");
    if (step.type === "open_url") {
      const url = typeof step.url === "string" ? step.url.trim() : "";
      let parsed: URL;
      try { parsed = new URL(url); } catch { throw new Error("Tool URLs must be valid HTTPS or HTTP URLs."); }
      if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw new Error("Tool URLs must use HTTP(S) and cannot contain embedded credentials.");
      }
      return { type: "open_url", label, url: parsed.toString() };
    }
    if (step.type === "open_app") {
      const app = typeof step.app === "string" ? step.app.trim().toLowerCase() : "";
      if (!ALLOWED_APPS.has(app)) throw new Error("App is not in the approved desktop application allowlist.");
      return { type: "open_app", label, app };
    }
    if (step.type === "system_info") return { type: "system_info", label };
    if (step.type === "list_files") {
      const target = typeof step.path === "string" ? step.path.trim().slice(0, 180) : "Documents";
      if (path.isAbsolute(target) || target.split(/[\\/]+/).includes("..")) {
        throw new Error("File-list paths must be relative to the home directory.");
      }
      return { type: "list_files", label, path: target || "Documents" };
    }
    throw new Error("Unsupported tool step. Allowed primitives: open_url, system_info, list_files.");
  });
  return { name, description, steps };
}

async function readStore(): Promise<AuctoritasTool[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(STORE_PATH, "utf8"));
    return Array.isArray(parsed) ? parsed.slice(0, MAX_TOOLS) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Tool registry could not be read.");
  }
}

export async function listAuctoritasTools(): Promise<AuctoritasTool[]> {
  return readStore();
}

export function validateAuctoritasToolProposal(input: unknown): Omit<AuctoritasTool, "id" | "createdAt"> {
  return normalizeTool(input);
}

export async function createAuctoritasTool(input: unknown): Promise<AuctoritasTool> {
  const normalized = validateAuctoritasToolProposal(input);
  const tools = await readStore();
  if (tools.length >= MAX_TOOLS) throw new Error(`Tool registry limit reached (${MAX_TOOLS}).`);
  if (tools.some((tool) => tool.name.toLowerCase() === normalized.name.toLowerCase())) {
    throw new Error("A tool with this name already exists.");
  }
  const tool: AuctoritasTool = {
    ...normalized,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  await fs.mkdir(STORE_DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(STORE_PATH, JSON.stringify([...tools, tool], null, 2), { encoding: "utf8", mode: 0o600 });
  await fs.chmod(STORE_PATH, 0o600);
  return tool;
}

export async function getAuctoritasTool(id: string): Promise<AuctoritasTool | null> {
  return (await readStore()).find((tool) => tool.id === id) ?? null;
}
