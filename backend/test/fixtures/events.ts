import { jest } from '@jest/globals';
import type { DomainEvents } from '../../src/common/events/domain-events.js';

/** DomainEvents palsu: setiap emit tercatat di `emit.mock.calls`. */
export function eventsMock() {
  const emit = jest.fn<DomainEvents['emit']>();
  return { emit, events: { emit } as unknown as DomainEvents };
}
