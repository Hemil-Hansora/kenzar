import { createOpenAI } from "@ai-sdk/openai";
import { describe, expect, it, vi } from "vitest";
import { reviewSettingsSnapshotSchema } from "@repo/shared";
import { parseFilePatch } from "../github/pull-requests/diff";
import { createBaselineModel, validateFindings } from "./baseline";

const diff = parseFilePatch({
  patch:
    "@@ -1,3 +1,4 @@\n const total = 1;\n-return 1;\n+return total + 1;\n+return 0;\n unchanged",
  additions: 2,
  deletions: 1,
});
if (diff.status !== "parsed") throw new Error("Invalid fixture");

const input = {
  path: "src/example.ts",
  diff,
  settings: reviewSettingsSnapshotSchema.parse({
    enabledCategories: ["bug"],
    minPublishSeverity: "medium",
    mergeBlockingSeverity: "critical",
    confidenceHigh: 0.85,
    confidenceMedium: 0.7,
    autoReview: true,
    ignoredPaths: [],
    customInstructions: null,
    version: 1,
  }),
};
const finding = {
  path: input.path,
  line: 2,
  endLine: null,
  category: "bug",
  severity: "medium",
  title: "Changes the return value",
  explanation: "Callers receive a different result.",
  evidence: "return total + 1",
  confidence: 0.85,
};

describe("baseline candidate validation", () => {
  it("accepts only findings with matching path, category, changed range, and exact evidence", () => {
    expect(
      validateFindings(input, {
        findings: [
          finding,
          { ...finding, path: "src/other.ts" },
          { ...finding, line: 1 },
          { ...finding, endLine: 4 },
          { ...finding, evidence: "return 0" },
        ],
      }),
    ).toEqual([finding]);
    expect(
      validateFindings(input, {
        findings: [finding, finding, { ...finding, category: "testing" }],
      }),
    ).toEqual([finding]);
  });

  it("distinguishes an empty submission from invalid structured output", () => {
    expect(validateFindings(input, { findings: [] })).toEqual([]);
    expect(
      validateFindings(input, { findings: [{ ...finding, confidence: 1.1 }] }),
    ).toBeUndefined();
    expect(
      validateFindings(input, { findings: [{ ...finding, suggestion: "return 1" }] }),
    ).toBeUndefined();
  });
});

it("uses one Responses API call with a required finding submission and storage disabled", async () => {
  const fetch = vi.fn(async (_url: string, request: RequestInit) => {
    expect(JSON.parse(String(request.body))).toMatchObject({
      model: "gpt-fixture",
      store: false,
      parallel_tool_calls: false,
      tool_choice: { type: "function", name: "report_finding" },
    });
    return Response.json({
      id: "resp_1",
      model: "gpt-fixture",
      output: [
        {
          type: "function_call",
          id: "fc_1",
          call_id: "call_1",
          name: "report_finding",
          arguments: JSON.stringify({ findings: [finding] }),
        },
      ],
      usage: { input_tokens: 150, output_tokens: 25 },
    });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    await expect(
      createBaselineModel(createOpenAI({ apiKey: "fixture-key" }).responses("gpt-fixture"), {
        apiMode: "responses",
        timeoutMs: 20_000,
        maxOutputTokens: 2_000,
      }).review(input),
    ).resolves.toMatchObject({
      candidates: [finding],
      validation: { submitted: 1, validLocations: 1, traceableEvidence: 1, duplicates: 0 },
      responseModel: "gpt-fixture",
      inputTokens: 150,
      outputTokens: 25,
    });
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses a configured MeshAPI gateway and preserves one required finding tool call", async () => {
  vi.stubEnv("OPENAI_API_KEY", "fixture-gateway-key");
  vi.stubEnv("OPENAI_BASE_URL", "https://api.meshapi.ai/v1/");
  vi.stubEnv("REVIEW_MODEL", "anthropic/claude-fixture");
  const fetch = vi.fn(async (url: string, request: RequestInit) => {
    expect(url).toBe("https://api.meshapi.ai/v1/chat/completions");
    expect(new Headers(request.headers).get("authorization")).toBe("Bearer fixture-gateway-key");
    expect(JSON.parse(String(request.body))).toMatchObject({
      model: "anthropic/claude-fixture",
      store: false,
      max_tokens: 700,
      tool_choice: { type: "function", function: { name: "report_finding" } },
    });
    return Response.json({
      id: "chatcmpl_1",
      model: "anthropic/claude-fixture",
      choices: [
        {
          index: 0,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: {
                  name: "report_finding",
                  arguments: JSON.stringify({ findings: [finding] }),
                },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 150, completion_tokens: 25, total_tokens: 175 },
    });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const { aiProvider } = await import("../ai/provider");
    const { reviewEnv, reviewEnvSchema } = await import("@repo/env");
    expect(reviewEnvSchema.safeParse({ OPENAI_BASE_URL: "file:///tmp/gateway" }).success).toBe(
      false,
    );
    expect(
      reviewEnvSchema.safeParse({ OPENAI_BASE_URL: "https://user:secret@host.test" }).success,
    ).toBe(false);
    const model = aiProvider!.chat(reviewEnv.REVIEW_MODEL!);
    await expect(
      createBaselineModel(model, {
        apiMode: "chat",
        timeoutMs: 10_000,
        maxOutputTokens: 700,
      }).review(input),
    ).resolves.toMatchObject({
      candidates: [finding],
      inputTokens: 150,
      outputTokens: 25,
    });
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
