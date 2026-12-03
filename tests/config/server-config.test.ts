/**
 * @fileoverview Verifies optional environment values reach the server config
 * through the framework's normalization layer.
 * @module tests/config/server-config.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let getServerConfig: typeof import('@/config/server-config.js').getServerConfig;

beforeEach(async () => {
  vi.resetModules();
  ({ getServerConfig } = await import('@/config/server-config.js'));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('getServerConfig', () => {
  it.each([
    [undefined, true],
    ['', true],
    ['true', true],
    ['false', false],
  ])('parses clamp policy %j as %j', (value, expected) => {
    vi.stubEnv('OURAIRPORTS_CLAMP_LIMITS', value);
    expect(getServerConfig().clampLimits).toBe(expected);
  });

  it('rejects an invalid clamp policy with the env name', () => {
    vi.stubEnv('OURAIRPORTS_CLAMP_LIMITS', 'sometimes');
    expect(() => getServerConfig()).toThrow('OURAIRPORTS_CLAMP_LIMITS');
  });

  it.each(['', `\${user_config.OURAIRPORTS_DATA_DIR}`])(
    'treats %j as an unset optional data directory',
    (value) => {
      vi.stubEnv('OURAIRPORTS_DATA_DIR', value);

      expect(getServerConfig().dataDir).toBeUndefined();
    },
  );

  it('preserves an explicit data directory', () => {
    vi.stubEnv('OURAIRPORTS_DATA_DIR', '/tmp/ourairports-data');

    expect(getServerConfig().dataDir).toBe('/tmp/ourairports-data');
  });
});
