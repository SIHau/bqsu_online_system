import { describe, expect, it } from 'vitest';
import { CORE_VERSION } from './index';

describe('@bqsu/core', () => {
  it('可以載入', () => {
    expect(CORE_VERSION).toBe('0.1.0');
  });
});
