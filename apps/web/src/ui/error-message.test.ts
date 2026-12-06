import { describe, expect, it } from 'vitest';
import { errorMessage } from './error-message';

describe('errorMessage', () => {
  it('shows an error by its message, without the class name', () => {
    expect(errorMessage(new TypeError('Failed to fetch'))).toBe('Failed to fetch');
  });

  it('shows anything else as text', () => {
    expect(errorMessage('offline')).toBe('offline');
  });
});
