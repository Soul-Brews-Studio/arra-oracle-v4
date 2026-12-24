import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const PROFILES_PATH = join(import.meta.dir, "../src/publication/search-chunk.profiles.ts");
const SCHEMA_PATH = join(import.meta.dir, "../src/publication/storage.schema.ts");
const EMBED_PATH = join(import.meta.dir, "../src/embed.embed.ts");
const TOOLS_PATH = join(import.meta.dir, "../src/mcp/tools.ts");

function runProbe(envOverrides: Record<string, string | undefined>) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env.EMBEDDING_DIMENSIONS;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const script = `
    const { EMBEDDING_DIMENSION, ACTIVE_EMBEDDING_PROFILE } = await import(${JSON.stringify(PROFILES_PATH)});
    const { TARGET_SCHEMA } = await import(${JSON.stringify(SCHEMA_PATH)});
    const { DIMS } = await import(${JSON.stringify(EMBED_PATH)});
    const { TOOLS } = await import(${JSON.stringify(TOOLS_PATH)});
    const embeddingField = TARGET_SCHEMA.search_chunks_v1.find(([name]) => name === "embedding");
    const semanticTool = TOOLS.find((t) => t.name === "kb_searchKnowledgeSemantic");
    console.log(JSON.stringify({
      EMBEDDING_DIMENSION,
      DIMS,
      profile_id: ACTIVE_EMBEDDING_PROFILE.profile_id,
      embeddingField,
      semanticDescription: semanticTool?.description ?? "",
    }));
  `;
  return Bun.spawnSync([process.execPath, "-e", script], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
}

describe("EMBEDDING_DIMENSIONS configuration", () => {
  test("EMBEDDING_DIMENSIONS=1024 configures EMBEDDING_DIMENSION, TARGET_SCHEMA, DIMS, and tool description", () => {
    const child = runProbe({ EMBEDDING_DIMENSIONS: "1024" });
    expect(child.exitCode, child.stderr.toString()).toBe(0);
    const out = JSON.parse(child.stdout.toString()) as {
      EMBEDDING_DIMENSION: number;
      DIMS: number;
      profile_id: string;
      embeddingField: [string, string, boolean];
      semanticDescription: string;
    };
    expect(out.EMBEDDING_DIMENSION).toBe(1024);
    expect(out.DIMS).toBe(1024);
    expect(out.embeddingField).toEqual(["embedding", "fixed_size_list<float32?>[1024]", true]);
    expect(out.profile_id).toContain("/1024/none");
    expect(out.semanticDescription).toContain(out.profile_id);
  });

  test("invalid EMBEDDING_DIMENSIONS throws at import with a clear message", () => {
    for (const bad of ["abc", "0", "-384", "3.5", ""]) {
      const child = runProbe({ EMBEDDING_DIMENSIONS: bad });
      expect(child.exitCode).not.toBe(0);
      expect(child.stderr.toString()).toContain("EMBEDDING_DIMENSIONS");
    }
  });
});
