import { HarnessError } from '@deepseek-ai/dsh-llm';

/** Stable QualLens plugin failure codes surfaced through DSH tool errors. */
export class QuallensError extends HarnessError {
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, code, options);
    this.name = 'QuallensError';
  }
}
