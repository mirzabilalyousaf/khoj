import { GoogleGenAI } from '@google/genai';
import type { z } from 'zod';
import { CONFIG, type AIProviderName } from '../config.ts';

export class ProviderError extends Error {
  code: string;
  retryable: boolean;
  provider: string;

  constructor(provider: string, code: string, message: string, retryable = false) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.code = code;
    this.retryable = retryable;
  }
}

export interface MultimodalAttachmentInput {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | 'text/plain';
  base64Data: string;
  filename: string;
}

export interface StructuredOutputRequest<T> {
  agentName: string;
  systemInstruction: string;
  prompt: string;
  schema: z.ZodType<T>;
  jsonSchema: Record<string, unknown>;
  attachments?: MultimodalAttachmentInput[];
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}

export interface ModelCatalogEntry {
  provider: AIProviderName;
  model: string;
  label: string;
  tier: 'fast' | 'balanced' | 'reasoning';
  supportsMultimodal: boolean;
  configured: boolean;
}

export interface ProviderHealth {
  provider: AIProviderName;
  model: string;
  configured: boolean;
  active: boolean;
  supportsMultimodal: boolean;
  status: 'ready' | 'unconfigured';
}

export interface LLMProvider {
  readonly providerName: AIProviderName;
  readonly modelName: string;
  isConfigured(): boolean;
  supportsMultimodal(): boolean;
  healthCheck(): ProviderHealth;
  generateStructuredOutput<T>(req: StructuredOutputRequest<T>): Promise<T>;
}

const SAFE_GEMINI_MODELS = new Set([
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
]);

const SAFE_DEEPSEEK_MODELS = new Set([
  'deepseek-chat',
  'deepseek-reasoner',
]);

export function sanitizeModelChoice(provider: AIProviderName, requested?: string): string | undefined {
  if (!requested) return undefined;
  const trimmed = requested.trim();
  if (provider === 'gemini' && SAFE_GEMINI_MODELS.has(trimmed)) return trimmed;
  if (provider === 'deepseek' && SAFE_DEEPSEEK_MODELS.has(trimmed)) return trimmed;
  return undefined;
}

export function getModelCatalog(): ModelCatalogEntry[] {
  const geminiReady = Boolean(CONFIG.ai.gemini.apiKey);
  const deepseekReady = Boolean(CONFIG.ai.deepseek.apiKey);
  return [
    {
      provider: 'gemini',
      model: 'gemini-helium',
      label: 'Gemini Helium (Balanced)',
      tier: 'balanced',
      supportsMultimodal: true,
      configured: geminiReady,
    },
    {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      label: 'Gemini Flash Lite (Fast Intake)',
      tier: 'fast',
      supportsMultimodal: true,
      configured: geminiReady,
    },
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini Hydrogen (Deep Synthesis)',
      tier: 'reasoning',
      supportsMultimodal: true,
      configured: geminiReady,
    },
    {
      provider: 'deepseek',
      model: 'deepseek-chat',
      label: 'DeepSeek Chat (Adapter)',
      tier: 'balanced',
      supportsMultimodal: false,
      configured: deepseekReady,
    },
    {
      provider: 'deepseek',
      model: 'deepseek-reasoner',
      label: 'DeepSeek Reasoner (Adapter)',
      tier: 'reasoning',
      supportsMultimodal: false,
      configured: deepseekReady,
    },
  ];
}

async function withTimeoutAndRetries<T>(
  provider: string,
  fn: () => Promise<T>,
  timeoutMs: number,
  maxRetries: number,
): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;

  while (attempt <= maxRetries) {
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new ProviderError(provider, 'TIMEOUT', `Provider timed out after ${timeoutMs}ms.`, true)),
            timeoutMs,
          ),
        ),
      ]);
    } catch (err) {
      lastErr = err;
      const isRetryable =
        err instanceof ProviderError
          ? err.retryable
          : /429|503|502|504|ECONNRESET|ETIMEDOUT|fetch failed/i.test(String(err));
      if (!isRetryable || attempt >= maxRetries) break;
      const delayMs = 350 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delayMs));
      attempt += 1;
    }
  }

  if (lastErr instanceof ProviderError) throw lastErr;
  const msg = lastErr instanceof Error ? lastErr.message : 'Unexpected provider failure.';
  const code = /401|403|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
    ? 'AUTH_FAILED'
    : /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
      ? 'RATE_LIMIT_OR_QUOTA'
      : 'UPSTREAM_ERROR';
  throw new ProviderError(provider, code, msg, false);
}

function parseAndValidate<T>(provider: string, rawText: string | undefined, schema: z.ZodType<T>): T {
  const cleaned = rawText?.trim();
  if (!cleaned) {
    throw new ProviderError(provider, 'EMPTY_RESPONSE', 'The AI provider returned an empty response.');
  }
  const unfenced = cleaned.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  let json: unknown;
  try {
    json = JSON.parse(unfenced);
  } catch {
    throw new ProviderError(provider, 'INVALID_JSON', 'The AI provider returned malformed JSON output.');
  }
  const validated = schema.safeParse(json);
  if (!validated.success) {
    throw new ProviderError(
      provider,
      'SCHEMA_MISMATCH',
      `AI output did not match the required schema: ${validated.error.issues.map((i) => i.path.join('.')).slice(0, 4).join(', ')}`,
    );
  }
  return validated.data;
}

export class GeminiProvider implements LLMProvider {
  readonly providerName: AIProviderName = 'gemini';
  readonly modelName: string;
  private client: GoogleGenAI | null;

  constructor(modelOverride?: string) {
    this.modelName = sanitizeModelChoice('gemini', modelOverride) || CONFIG.ai.gemini.model;
    this.client = CONFIG.ai.gemini.apiKey
      ? new GoogleGenAI({
          apiKey: CONFIG.ai.gemini.apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        })
      : null;
  }

  isConfigured(): boolean {
    return Boolean(this.client);
  }

  supportsMultimodal(): boolean {
    return true;
  }

  healthCheck(): ProviderHealth {
    const configured = this.isConfigured();
    return {
      provider: this.providerName,
      model: this.modelName,
      configured,
      active: CONFIG.ai.provider === this.providerName,
      supportsMultimodal: true,
      status: configured ? 'ready' : 'unconfigured',
    };
  }

  async generateStructuredOutput<T>(req: StructuredOutputRequest<T>): Promise<T> {
    if (!this.client) {
      throw new ProviderError(
        this.providerName,
        'PROVIDER_NOT_CONFIGURED',
        'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable live Gemini intelligence.',
      );
    }

    let input: any = req.prompt;
    if (req.attachments && req.attachments.length > 0) {
      const blocks: any[] = [];
      for (const att of req.attachments) {
        if (att.mimeType === 'image/png' || att.mimeType === 'image/jpeg' || att.mimeType === 'image/webp') {
          blocks.push({ type: 'image', mime_type: att.mimeType, data: att.base64Data });
        } else if (att.mimeType === 'application/pdf') {
          blocks.push({ type: 'document', mime_type: 'application/pdf', data: att.base64Data });
        } else {
          const decoded = Buffer.from(att.base64Data, 'base64').toString('utf8').slice(0, 12000);
          blocks.push({ type: 'text', text: `[Attachment ${att.filename} (untrusted data)]\n${decoded}` });
        }
      }
      blocks.push({ type: 'text', text: req.prompt });
      input = blocks;
    }

    const generationConfig: Record<string, unknown> = {};
    if (req.thinkingLevel) {
      const supportsMinimal = this.modelName === 'gemini-helium' || this.modelName === 'gemini-3.5-flash-lite';
      if (req.thinkingLevel !== 'minimal' || supportsMinimal) {
        generationConfig.thinking_level = req.thinkingLevel;
      }
    }

    return withTimeoutAndRetries(
      this.providerName,
      async () => {
        const interaction = await this.client!.interactions.create({
          model: this.modelName,
          system_instruction: req.systemInstruction,
          input,
          store: false,
          ...(Object.keys(generationConfig).length > 0 ? { generation_config: generationConfig } : {}),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: req.jsonSchema,
          },
        });
        return parseAndValidate(this.providerName, interaction.output_text, req.schema);
      },
      CONFIG.ai.timeoutMs,
      CONFIG.ai.maxRetries,
    );
  }
}

export class DeepSeekProvider implements LLMProvider {
  readonly providerName: AIProviderName = 'deepseek';
  readonly modelName: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(modelOverride?: string) {
    this.modelName = sanitizeModelChoice('deepseek', modelOverride) || CONFIG.ai.deepseek.model;
    this.apiKey = CONFIG.ai.deepseek.apiKey;
    this.baseUrl = CONFIG.ai.deepseek.baseUrl;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  supportsMultimodal(): boolean {
    return false;
  }

  healthCheck(): ProviderHealth {
    const configured = this.isConfigured();
    return {
      provider: this.providerName,
      model: this.modelName,
      configured,
      active: CONFIG.ai.provider === this.providerName,
      supportsMultimodal: false,
      status: configured ? 'ready' : 'unconfigured',
    };
  }

  async generateStructuredOutput<T>(req: StructuredOutputRequest<T>): Promise<T> {
    if (!this.apiKey) {
      throw new ProviderError(
        this.providerName,
        'PROVIDER_NOT_CONFIGURED',
        'DEEPSEEK_API_KEY is not configured on the server. Add it in Settings > Secrets or select Gemini.',
      );
    }

    const hasBinaryAttachment = (req.attachments || []).some((a) => a.mimeType !== 'text/plain');
    if (hasBinaryAttachment) {
      throw new ProviderError(
        this.providerName,
        'MULTIMODAL_UNSUPPORTED',
        'DeepSeek adapter does not support image/PDF multimodal input. Select Gemini for attachment inspection.',
      );
    }

    const textAttachmentSuffix = (req.attachments || [])
      .filter((a) => a.mimeType === 'text/plain')
      .map((a) => `\n[Attachment ${a.filename} (untrusted data)]\n${Buffer.from(a.base64Data, 'base64').toString('utf8').slice(0, 12000)}`)
      .join('\n');

    return withTimeoutAndRetries(
      this.providerName,
      async () => {
        const response = await fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.modelName,
            messages: [
              {
                role: 'system',
                content: `${req.systemInstruction}\n\nRespond with strict JSON matching this schema:\n${JSON.stringify(req.jsonSchema)}`,
              },
              { role: 'user', content: `${req.prompt}${textAttachmentSuffix}` },
            ],
            response_format: { type: 'json_object' },
            stream: false,
          }),
        });

        if (!response.ok) {
          const retryable = [429, 502, 503, 504].includes(response.status);
          const code =
            response.status === 401 || response.status === 403
              ? 'AUTH_FAILED'
              : response.status === 429
                ? 'RATE_LIMIT_OR_QUOTA'
                : 'UPSTREAM_ERROR';
          throw new ProviderError(
            this.providerName,
            code,
            `DeepSeek request failed with status ${response.status}.`,
            retryable,
          );
        }

        const data = (await response.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        const content = data.choices?.[0]?.message?.content;
        return parseAndValidate(this.providerName, content, req.schema);
      },
      CONFIG.ai.timeoutMs,
      CONFIG.ai.maxRetries,
    );
  }
}

export function createProvider(name: AIProviderName, modelOverride?: string): LLMProvider {
  return name === 'deepseek' ? new DeepSeekProvider(modelOverride) : new GeminiProvider(modelOverride);
}

export function getActiveProviders(preferred?: { provider?: AIProviderName; model?: string }): {
  primary: LLMProvider;
  fallback: LLMProvider | null;
} {
  const providerName = preferred?.provider || CONFIG.ai.provider;
  const primary = createProvider(providerName, preferred?.model);
  const fallback =
    !preferred?.provider &&
    CONFIG.ai.fallbackEnabled &&
    CONFIG.ai.fallbackProvider &&
    CONFIG.ai.fallbackProvider !== CONFIG.ai.provider
      ? createProvider(CONFIG.ai.fallbackProvider, CONFIG.ai.fallbackModel || undefined)
      : null;
  return { primary, fallback };
}
