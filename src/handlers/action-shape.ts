/**
 * Forge action invocations (Automation, Rovo) deliver configured inputs either at the top level or
 * nested under `payload`, alongside a platform `context`. Inputs are taken from the nested object
 * when present; `context` is never treated as an input.
 */
export function unwrapActionPayload(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const obj = raw as Record<string, unknown>;
  const nested = obj.payload;
  const base = nested && typeof nested === 'object' && !Array.isArray(nested) ? (nested as Record<string, unknown>) : obj;
  const { context: _ctx, ...inputs } = base;
  return inputs;
}

/** Logs key names only (never values) so invocation shapes can be checked in `forge logs`. */
export function logInvocationShape(event: string, payload: unknown, context: unknown): void {
  const keys = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v as object).sort().slice(0, 20) : typeof v);
  const p = payload as Record<string, unknown> | undefined;
  console.info(
    JSON.stringify({
      level: 'info',
      event,
      payloadKeys: keys(payload),
      nestedPayloadKeys: p && typeof p === 'object' ? keys(p.payload) : undefined,
      payloadContextKeys: p && typeof p === 'object' ? keys(p.context) : undefined,
      contextKeys: keys(context),
    }),
  );
}
