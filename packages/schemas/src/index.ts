import errorCodes from '../error-codes.json' with { type: 'json' };

export type * from './generated.js';
export { assertJobProfile } from './jobs.js';

export type ErrorCode = keyof typeof errorCodes;

export interface ErrorInfo {
  /** User-facing message (SPEC §5.4 voice rules). */
  message: string;
  /** Capture-guide section that fixes it, if any. */
  guide: string | null;
}

export const ERROR_CODES: Record<ErrorCode, ErrorInfo> = errorCodes;
