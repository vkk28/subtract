import type { Clock } from '../../application/ports';

export class FakeClock implements Clock {
  private ms: number;
  constructor(initialIso = '2026-12-04T11:30:00Z') {
    this.ms = Date.parse(initialIso);
  }
  now(): string {
    return new Date(this.ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  nowMs(): number {
    return this.ms;
  }
  setIso(iso: string): void {
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed)) throw new Error(`Invalid ISO timestamp: ${iso}`);
    this.ms = parsed;
  }
  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }
  advanceSeconds(seconds: number): void {
    this.ms += seconds * 1000;
  }
}
