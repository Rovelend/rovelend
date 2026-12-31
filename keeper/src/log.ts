// SPDX-License-Identifier: MIT
type Level = 'info' | 'warn' | 'error';

const secrets = new Set<string>();

/** Registers a value (RPC URL, webhook, key) that must never reach the output. */
export function hide(value: string | undefined): void {
  if (value) secrets.add(value);
}

export function redact(message: string): string {
  let out = message;
  for (const secret of secrets) out = out.replaceAll(secret, '[hidden]');
  return out;
}

/** One JSON object per line. */
export function log(level: Level, message: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...fields }, (_, v) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
  (level === 'error' ? console.error : console.log)(redact(line));
}

/** Short reason of an error. viem's full messages contain the RPC URL and the whole request. */
export function reason(error: unknown): string {
  const e = error as { shortMessage?: string; message?: string; walk?: (f: (x: any) => boolean) => any };
  const reverted = e?.walk?.((x) => x?.data?.errorName || x?.signature);
  const name = reverted?.data?.errorName ?? reverted?.signature;
  return redact([name, e?.shortMessage ?? e?.message ?? String(error)].filter(Boolean).join(': ')).slice(0, 300);
}
