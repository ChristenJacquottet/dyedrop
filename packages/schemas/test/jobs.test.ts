import { describe, expect, it } from 'vitest';
import { assertJobProfile } from '../src/index.js';

describe('enqueue profile contract', () => {
  it('rejects capture requests assigned to a different profile', () => {
    expect(() =>
      assertJobProfile({
        type: 'process_capture',
        queue: 'batch',
        required_profile: 'draft',
        payload: { video_key: 'fixture', profile: 'standard' },
      }),
    ).toThrow('profile');
  });
  it('requires the effective source profile for publish jobs', () => {
    const job = {
      type: 'publish' as const,
      queue: 'batch' as const,
      required_profile: 'high' as const,
      payload: { drop_id: 'drop' },
    };
    expect(() => assertJobProfile(job)).toThrow('profile');
    expect(() => assertJobProfile(job, 'standard')).toThrow('profile');
    expect(() => assertJobProfile(job, 'high')).not.toThrow();
  });
});
