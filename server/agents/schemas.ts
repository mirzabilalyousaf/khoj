import { z } from 'zod';

// PRD Section 7.5: Structured Output Schemas (validated strictly server-side)

export const IntakeExtractedFieldSchema = z.object({
  field_name: z.string().min(1).max(120),
  value: z.string().max(500),
  source_text: z.string().max(500),
  source_reference: z.string().max(120),
  extraction_note: z.string().max(400),
  requires_human_review: z.boolean().default(true),
});

export const IntakeOutputSchema = z.object({
  summary: z.string().min(1).max(1500),
  extracted_fields: z.array(IntakeExtractedFieldSchema).max(30),
  missing_fields: z.array(z.string().max(250)).max(25),
  ambiguities: z.array(z.string().max(350)).max(20),
  source_references: z.array(z.string().max(160)).max(30),
  limitations: z.array(z.string().max(350)).max(15),
});

export const EvidenceIssueSchema = z.object({
  related_record_ids: z.array(z.string().max(100)).max(10),
  issue_type: z.enum([
    'potential_duplicate',
    'potential_contradiction',
    'missing_information',
    'source_reliability_gap',
    'timestamp_conflict',
  ]),
  explanation: z.string().min(1).max(600),
  supporting_references: z.array(z.string().max(160)).max(12),
  requires_human_review: z.literal(true).default(true),
});

export const EvidenceOutputSchema = z.object({
  summary: z.string().min(1).max(1500),
  potential_duplicates: z.array(EvidenceIssueSchema).max(15),
  potential_contradictions: z.array(EvidenceIssueSchema).max(15),
  missing_information: z.array(EvidenceIssueSchema).max(15),
  verification_questions: z.array(z.string().max(350)).max(20),
  limitations: z.array(z.string().max(350)).max(15),
});

export const RecommendedTaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(600),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  priority_reason: z.string().min(1).max(400),
  supporting_evidence_ids: z.array(z.string().max(100)).max(15),
  required_role: z.enum(['responder', 'supervisor', 'partner_user']),
  approval_level: z.enum(['none', 'supervisor', 'two_person']),
  completion_criteria: z.string().min(1).max(400),
  requires_human_review: z.literal(true).default(true),
});

export const PlanningOutputSchema = z.object({
  summary: z.string().min(1).max(1500),
  recommended_tasks: z.array(RecommendedTaskSchema).max(12),
  unresolved_questions: z.array(z.string().max(350)).max(20),
  limitations: z.array(z.string().max(350)).max(15),
});

export const AttachmentAnalysisSchema = z.object({
  summary: z.string().min(1).max(1200),
  observed_details: z.array(z.string().max(400)).max(15),
  extracted_text_snippets: z.array(z.string().max(400)).max(15),
  uncertainties: z.array(z.string().max(350)).max(15),
  verification_questions: z.array(z.string().max(350)).max(12),
  limitations: z.array(z.string().max(350)).max(10),
  requires_human_review: z.literal(true).default(true),
});

export const CopilotAnswerSchema = z.object({
  answer: z.string().min(1).max(2500),
  cited_record_ids: z.array(z.string().max(120)).max(20),
  explicit_unknowns: z.array(z.string().max(300)).max(12),
  suggested_next_checks: z.array(z.string().max(300)).max(8),
  uncertainty_note: z.string().min(1).max(500),
  requires_human_review: z.literal(true).default(true),
});

export type IntakeOutput = z.infer<typeof IntakeOutputSchema>;
export type EvidenceOutput = z.infer<typeof EvidenceOutputSchema>;
export type PlanningOutput = z.infer<typeof PlanningOutputSchema>;
export type AttachmentAnalysisOutput = z.infer<typeof AttachmentAnalysisSchema>;
export type CopilotAnswerOutput = z.infer<typeof CopilotAnswerSchema>;

// PRD Section 6: Backend-enforced state transition maps
export const CASE_TRANSITIONS: Record<string, string[]> = {
  submitted: ['under_review', 'active', 'closed'],
  under_review: ['active', 'awaiting_information', 'resolved', 'closed'],
  active: ['awaiting_information', 'under_review', 'resolved', 'closed'],
  awaiting_information: ['active', 'under_review', 'resolved', 'closed'],
  resolved: ['active', 'closed'],
  closed: [],
};

export const EVIDENCE_TRANSITIONS: Record<string, string[]> = {
  unreviewed: ['unverified', 'under_verification', 'verified', 'contradicted', 'rejected'],
  unverified: ['under_verification', 'verified', 'contradicted', 'rejected'],
  under_verification: ['verified', 'contradicted', 'rejected', 'unverified'],
  verified: ['contradicted', 'under_verification'],
  contradicted: ['under_verification', 'verified', 'rejected'],
  rejected: ['under_verification'],
};

export const TASK_TRANSITIONS: Record<string, string[]> = {
  proposed: ['pending_approval', 'approved', 'assigned', 'in_progress', 'rejected', 'cancelled', 'blocked'],
  pending_approval: ['approved', 'rejected', 'cancelled'],
  approved: ['assigned', 'in_progress', 'blocked', 'cancelled'],
  assigned: ['in_progress', 'blocked', 'completed', 'cancelled'],
  in_progress: ['blocked', 'completed', 'cancelled', 'assigned'],
  blocked: ['in_progress', 'assigned', 'cancelled', 'completed'],
  completed: ['in_progress'],
  rejected: ['proposed'],
  cancelled: ['proposed'],
};

export const REFERRAL_TRANSITIONS: Record<string, string[]> = {
  submitted: ['under_review', 'more_information_requested', 'accepted_for_verification', 'rejected', 'closed'],
  under_review: ['more_information_requested', 'accepted_for_verification', 'rejected', 'closed'],
  more_information_requested: ['under_review', 'accepted_for_verification', 'rejected', 'closed'],
  accepted_for_verification: ['under_review', 'closed'],
  rejected: ['under_review', 'closed'],
  closed: [],
};
