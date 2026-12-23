import type { JobSubmission } from './generated.js';

/** Called after JSON Schema validation; source profile is read from the persisted model. */
export function assertJobProfile(job: JobSubmission, sourceProfile?: string): void {
  const expected = job.type === 'process_capture' ? job.payload.profile : sourceProfile;
  if (!expected || expected !== job.required_profile) {
    throw new Error('Job profile must match the capture request or effective source-model profile');
  }
}
