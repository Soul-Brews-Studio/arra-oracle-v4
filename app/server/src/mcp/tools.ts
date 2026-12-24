// The v1 tool catalogue (SPEC §6.2). Small on purpose — each tool must justify
// itself against "could the caller compose this from two others?".
//
// This slice ships the CONTENT and OBSERVABILITY tools, which the `memories`
// table already supports. Taxonomy MUTATION (§6.2 tag/untag/term_*/vocabulary_*)
// still waits on its own write path; but `remember`'s `type` field IS validated
// now (D5a, docs/overnight/DECISIONS.md) against the same sealed `type`
// vocabulary the knowledge transports read -- see `remember.validateType.ts`.
//
// NEVER an MCP tool, in any policy (§6.2.2): create/rename/delete a bank or
// workspace, vocabulary_delete, changing a vocabulary's kind or term_policy,
// and every form of revoke (§7.4). A hallucinated `delete_bank` must have no
// path to exist.

import { KNOWLEDGE_METHOD_NAMES } from "../knowledge/registry";
import { PEER_FIELDS } from "../knowledge/registry.peerFields";
import { ACTIVE_EMBEDDING_PROFILE } from "../publication/search-chunk.profiles";

export const MEMORY_TOOLS = [
  {
    name: "remember",
    description:
      "Write durable text into the connected bank without model I/O. Returns pending embedding; run explicit backfill to create its vector.",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", minLength: 1, description: "Required. The memory itself." },
        name: { type: "string", minLength: 1, description: "Slug. Generated from content if omitted." },
        type: {
          type: "string",
          description:
            "A term in this workspace's sealed 'type' vocabulary; default note. Validated against the same taxonomy kernel kb_publishRevision uses -- an unknown or retired term is refused (arra-taxonomy-error/v1 invalid_reference), it is not stored free-text.",
        },
        session_name: { type: "string", description: "File it in a session. Organisation, not scope." },
        peer_name: {
          type: "string",
          description:
            "Who wrote it. When this credential's grant carries an arra-auth/v1 peers binding, it must be one of those peers, else the call is refused (forbidden) and nothing is stored.",
        },
        subject_peer_name: { type: "string", description: "Who it is ABOUT, if different." },
      },
      required: ["content"],
    },
  },
  {
    name: "recall",
    description:
      "Search this bank. Text mode (default) is a substring match: character-trigram full-text, every hit re-checked to contain the query (case-insensitive); a query under 3 characters is a bounded substring scan instead. The answer is {mode, match, count, rows}, with match 'ngram' or 'substring_scan'. Vector mode is explicit and has no match field. Full revision/lifecycle eligibility and embedding-profile enforcement remain planned.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Required." },
        mode: { type: "string", enum: ["text", "vector"], description: "'text' (default) or 'vector'." },
        limit: { type: "integer", minimum: 1, maximum: 1000, description: "Default 10." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_memory",
    description: "Fetch one memory by id, with its provenance and sync state.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Required." } },
      required: ["id"],
    },
  },
  {
    name: "list_memories",
    description:
      "Filter by type, session, author/subject peer, sync_state or is_active before applying the limit. No continuation cursor yet; use recall for ranked search.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string" },
        session_name: { type: "string" },
        peer_name: { type: "string" },
        subject_peer_name: { type: "string" },
        sync_state: { type: "string", enum: ["pending", "synced", "failed"] },
        is_active: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 1000, description: "Default 20." },
      },
    },
  },
  {
    name: "bank_info",
    description:
      "Scoped memory/embedded/unembedded counts, embedder configuration and storage metadata. Counts are not an authorization guarantee.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "call_log",
    description:
      "Recent audited calls with arguments, outcome and duration — this server's own audit trail: MCP tools/call plus admitted HTTP knowledge and legacy memory-route calls, each under its MCP tool name. Successes AND failures; a call that errored is the one you most want to read later (§6.3).",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 1000, description: "Default 20." },
        status: { type: "string", enum: ["ok", "error"], description: "Filter: ok | error." },
      },
    },
  },
  {
    name: "call_stats",
    description: "Aggregate call counts and failure rates per tool.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "status",
    description:
      "Deployment version, storage, authentication status, embedder health, tool count and explicit active-vs-target contract state. Authentication is currently absent; target tables are not active.",
    inputSchema: { type: "object", properties: {} },
  },
] as const;

/**
 * #31 knowledge-transport tools — one per `knowledge/registry.ts` entry.
 *
 * Data-driven ON PURPOSE: adding a publication/taxonomy/context/evidence
 * method is a registry change, not a new tool definition here. `payload` is
 * the exact JSON body `POST /api/knowledge/:bank/<method>` expects; the
 * dispatcher in `mcp/index.ts` re-encodes it to bytes and hands it to the
 * SAME registry entry the HTTP transport uses, so both surfaces share one
 * parser and one validator.
 */
/**
 * #87 / R3 (docs/overnight/DECISIONS.md): the message reads -- and, since the
 * overnight R18 amendment, the member list -- carry an authorization rule a
 * generic "exact request body" line would hide, so the catalogue states it
 * and declares the one optional payload key.
 */
const READ_BOUNDARY_NOTE =
  " Membership is a read boundary: set payload.requester_peer_name to read as that peer, which must be a CURRENT" +
  " member of the session read (a stranger or departed member is refused; getMessage answers null)." +
  " Omit it for the operator view, which needs audit:read on this bank; a content:read-only credential that" +
  " names no requester is refused with forbidden.";
const REQUESTER_PROPERTY = {
  requester_peer_name: {
    type: "string",
    description: "Optional. The peer reading; omit (or null) for the audit:read operator view.",
  },
};
const READ_BOUNDARY_METHODS: ReadonlySet<string> = new Set(["getMessage", "listMessages", "listSessionMembers"]);

/** Methods whose payload names an ACTING peer (`registry.peerFields.ts`). */
const BINDING_NOTE =
  " If this credential's grant carries an arra-auth/v1 peers binding, every acting-peer field must name a bound" +
  " peer, else forbidden.";

/**
 * #30 (overnight R7 #30 part + R14): the two recall tools say what an answer
 * is, since "search" alone would suggest chunks, fusion or history.
 */
const SEARCH_NOTES: Readonly<Record<string, string>> = Object.freeze({
  searchKnowledgeKeyword:
    " Keyword recall: payload {workspace_name, query, limit?} (limit 1..50, default 10). Answers NODES at their" +
    " current head revision whose text (title and body, across chunk boundaries) contains the query," +
    ' case-insensitive; retired and superseded nodes are excluded. match is "ngram" (trigram index, every hit' +
    ' re-checked as a substring) or "substring_scan" (a query under 3 characters, or no index built yet); a' +
    ' hit with match "substring_scan" in an ngram answer was found at a chunk seam. Hits are ordered by this' +
    " workspace's own data only: more occurrences of the query in the node's text first, then the most recently" +
    " accepted revision, then node id; hits[].rank is the 1-based position in that order, never a raw score." +
    " The shared trigram index only picks candidates, and all of them are read and ordered before limit" +
    " applies, up to 4096 candidate chunks. A candidate is ANY chunk of this workspace sharing one" +
    " 3-character sequence with the query, including chunks of old revisions, of retired or superseded nodes" +
    " and of every embedding profile, so it can far outnumber the answers. Past 4096 candidate chunks, which" +
    " ones are considered depends on the shared index's scoring, so other workspaces' writes and exact score" +
    " ties can change the answer. coverage is \"partial\" (coverage_reason \"candidate_ceiling\") when a" +
    " candidate read reached candidate_ceiling rows, so the answer may be incomplete; \"full\" when every" +
    " candidate was read. It counts this workspace's rows only." +
    " Never fused with semantic results.",
  searchKnowledgeSemantic:
    " Semantic recall: payload {workspace_name, query, limit?, embedding_profile?} (profile defaults to the" +
    ` server's query embedder's own, the active embedding profile id ${ACTIVE_EMBEDDING_PROFILE.profile_id};` +
    " any other profile is refused)." +
    " Answers NODES at their current head revision, nearest READY chunk vector first by squared" +
    " L2 distance; retired and superseded nodes are excluded. coverage is \"partial\" (coverage_reason" +
    " \"candidate_ceiling\") when candidate_ceiling nearest chunks were read and fewer than limit nodes" +
    " survived, so a farther match may be missing. Never fused with keyword results.",
});

export const KNOWLEDGE_TOOLS = KNOWLEDGE_METHOD_NAMES.map((method) => ({
  name: `kb_${method}`,
  description:
    `Publication/taxonomy/context/evidence kernel method "${method}", scoped to this connection's bank.` +
    (SEARCH_NOTES[method] ?? "") +
    (READ_BOUNDARY_METHODS.has(method) ? READ_BOUNDARY_NOTE : "") +
    (Object.hasOwn(PEER_FIELDS, method) ? BINDING_NOTE : ""),
  inputSchema: {
    type: "object",
    properties: {
      payload: {
        type: "object",
        description: "The exact request body this method's HTTP route expects.",
        ...(READ_BOUNDARY_METHODS.has(method) ? { properties: REQUESTER_PROPERTY } : {}),
      },
    },
    required: ["payload"],
  },
}));

export const TOOLS = [...MEMORY_TOOLS, ...KNOWLEDGE_TOOLS];

export const TOOL_NAMES = TOOLS.map((t) => t.name);
