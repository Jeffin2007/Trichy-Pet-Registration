/**
 * Test-only fault injection. Inert unless LICENCE_TEST_FAULTS=1, and production start-up refuses
 * to run when that variable is set. Each armed fault fires once.
 */
export type FaultPoint =
  | 'render'
  | 'sign'
  | 'store-signed'
  | 'store-print'
  | 'commit'
  | 'amend-commit';

const armed = new Set<FaultPoint>();

export function armFault(point: FaultPoint): void {
  if (process.env.LICENCE_TEST_FAULTS !== '1') {
    throw new Error('Fault injection is disabled.');
  }
  armed.add(point);
}

export function clearFaults(): void {
  armed.clear();
}

export function maybeFault(point: FaultPoint): void {
  if (process.env.LICENCE_TEST_FAULTS === '1' && armed.has(point)) {
    armed.delete(point);
    throw new Error(`INJECTED_FAULT: simulated failure at "${point}".`);
  }
}
