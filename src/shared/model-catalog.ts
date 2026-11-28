export const modelCatalog = {
  deepseek: { label: 'DeepSeek', id: 'deepseek-flash' },
  groq: { label: 'Groq', id: 'openai/gpt-oss-120b' },
} as const;

export type ModelProvider = keyof typeof modelCatalog;
export type StoredModelProvider = ModelProvider | 'mistral';
