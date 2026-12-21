// LLM providers supported by SkillSpector for its optional semantic analysis
// (see "LLM Analysis" in the SkillSpector README). Each field is passed to the
// scan process as an environment variable.

export interface ProviderField {
  env: string
  label: string
  secret?: boolean
  required?: boolean
  placeholder?: string
}

export interface ProviderDef {
  id: string
  label: string
  fields: ProviderField[]
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: 'nv_build',
    label: 'NVIDIA Build (build.nvidia.com)',
    fields: [{ env: 'NVIDIA_INFERENCE_KEY', label: 'API key', secret: true, required: true, placeholder: 'nvapi-…' }]
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    fields: [
      { env: 'ANTHROPIC_API_KEY', label: 'API key', secret: true, required: true, placeholder: 'sk-ant-…' },
      { env: 'ANTHROPIC_BASE_URL', label: 'Base URL (optional)', placeholder: 'https://api.anthropic.com' }
    ]
  },
  {
    id: 'openai',
    label: 'OpenAI',
    fields: [
      { env: 'OPENAI_API_KEY', label: 'API key', secret: true, required: true, placeholder: 'sk-…' },
      { env: 'OPENAI_BASE_URL', label: 'Base URL (optional)', placeholder: 'https://api.openai.com/v1' }
    ]
  },
  {
    id: 'azure_openai',
    label: 'Azure OpenAI',
    fields: [
      { env: 'AZURE_OPENAI_API_KEY', label: 'API key', secret: true, required: true },
      { env: 'AZURE_OPENAI_ENDPOINT', label: 'Endpoint', required: true, placeholder: 'https://example.openai.azure.com/' },
      { env: 'AZURE_OPENAI_DEPLOYMENT', label: 'Deployment (optional)' }
    ]
  },
  {
    id: 'gemini',
    label: 'Gemini on Google Cloud',
    fields: [
      { env: 'GOOGLE_CLOUD_PROJECT', label: 'Google Cloud project', required: true },
      { env: 'GOOGLE_CLOUD_LOCATION', label: 'Location (optional)', placeholder: 'global' }
    ]
  },
  {
    id: 'bedrock',
    label: 'AWS Bedrock',
    fields: [
      { env: 'AWS_PROFILE', label: 'AWS profile (optional)' },
      { env: 'AWS_REGION', label: 'AWS region (optional)', placeholder: 'us-west-2' }
    ]
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    fields: [
      { env: 'MINIMAX_API_KEY', label: 'API key', secret: true, required: true },
      { env: 'MINIMAX_REGION', label: 'Region (optional)', placeholder: 'global_en' }
    ]
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    fields: [{ env: 'OLLAMA_BASE_URL', label: 'Base URL (optional)', placeholder: 'http://localhost:11434/v1' }]
  },
  {
    id: 'openai_compatible',
    label: 'OpenAI-compatible endpoint',
    fields: [
      { env: 'SKILLSPECTOR_COMPAT_API_KEY', label: 'API key', secret: true, required: true },
      { env: 'SKILLSPECTOR_COMPAT_BASE_URL', label: 'Base URL', required: true, placeholder: 'https://…/v1' }
    ]
  },
  { id: 'claude_cli', label: 'Claude CLI (local login)', fields: [] },
  { id: 'gemini_cli', label: 'Gemini CLI (local login)', fields: [] },
  { id: 'opencode_cli', label: 'OpenCode CLI (local login)', fields: [] }
]

export const DEFAULT_PROVIDER = 'nv_build'

export function providerById(id: string): ProviderDef | undefined {
  return PROVIDERS.find((p) => p.id === id)
}

/** Names of all environment variables that hold secrets. */
export const SECRET_ENV_NAMES = new Set(
  PROVIDERS.flatMap((p) => p.fields.filter((f) => f.secret).map((f) => f.env))
)
