import { z } from "zod";

const category = z.enum(["bug", "security", "performance", "maintainability", "testing"]);
const severity = z.enum(["low", "medium", "high", "critical"]);

export const reviewSettingsSnapshotSchema = z
  .object({
    enabledCategories: z.array(category).max(category.options.length),
    minPublishSeverity: severity,
    mergeBlockingSeverity: severity,
    confidenceHigh: z.coerce.number().min(0).max(1),
    confidenceMedium: z.coerce.number().min(0).max(1),
    autoReview: z.boolean(),
    ignoredPaths: z.array(z.string().min(1).max(256)).max(50),
    customInstructions: z.string().max(2_000).nullable(),
    version: z.number().int().positive(),
  })
  .refine((settings) => settings.confidenceMedium <= settings.confidenceHigh);

export const findingCandidateSchema = z.strictObject({
  path: z.string().min(1).max(1024),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().nullable(),
  category,
  severity,
  title: z.string().trim().min(1).max(100),
  explanation: z.string().trim().min(1).max(500),
  evidence: z.string().trim().min(3).max(160),
  confidence: z.number().min(0).max(1),
});

export const findingSubmissionSchema = z.strictObject({
  findings: z.array(findingCandidateSchema).max(5),
});
export type FindingCandidate = z.output<typeof findingCandidateSchema>;
