import type { Clock } from '../../application/ports';

export class SystemClock implements Clock {
  now(): string {
    return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  nowMs(): number {
    return Date.now();
  }
}
