import { Logger } from '@nestjs/common';
import type { AiProvider } from '../ai-provider';
import { AnthropicProvider } from './anthropic.provider';
import { OpenAiProvider } from './openai.provider';

const VENDORS = {
  anthropic: {
    create: (key: string, model?: string) => new AnthropicProvider(key, model),
    keyVariable: 'WORK_DIARY_ANTHROPIC_API_KEY',
    modelVariable: 'WORK_DIARY_ANTHROPIC_MODEL',
  },
  openai: {
    create: (key: string, model?: string) => new OpenAiProvider(key, model),
    keyVariable: 'WORK_DIARY_OPENAI_API_KEY',
    modelVariable: 'WORK_DIARY_OPENAI_MODEL',
  },
};

function isVendor(name: string): name is keyof typeof VENDORS {
  return Object.prototype.hasOwnProperty.call(VENDORS, name);
}

/**
 * The provider named by WORK_DIARY_AI_PROVIDER, or null. AI is optional, so a mistake in
 * these settings is logged rather than stopping the app.
 */
export function configuredProvider(env: NodeJS.ProcessEnv = process.env): AiProvider | null {
  const logger = new Logger('AiProvider');
  const name = env.WORK_DIARY_AI_PROVIDER;
  if (!name) return null;
  if (!isVendor(name)) {
    logger.warn(`AI is disabled: WORK_DIARY_AI_PROVIDER must be one of ${Object.keys(VENDORS).join(', ')}, not ${name}`);
    return null;
  }
  const { create, keyVariable, modelVariable } = VENDORS[name];
  const key = env[keyVariable];
  if (!key) {
    logger.warn(`AI is disabled: WORK_DIARY_AI_PROVIDER is ${name} but ${keyVariable} is not set`);
    return null;
  }
  return create(key, env[modelVariable] || undefined);
}
