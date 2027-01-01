// SPDX-License-Identifier: MIT
import { log, reason } from './log.ts';

export type Severity = 'info' | 'warning' | 'critical';

export interface Alert {
  /** Identifies the condition, not the moment: the same key is the same problem. */
  key: string;
  severity: Severity;
  message: string;
}

export type Send = (text: string) => Promise<void>;

/**
 * Posts to a chat webhook. `text` is read by Slack-compatible receivers and Telegram, `content` by Discord. For Telegram the
 * URL is https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>.
 */
export function webhook(url: string): Send {
  const target = new URL(url);
  const chat = target.hostname === 'api.telegram.org' ? target.searchParams.get('chat_id') : null;
  if (chat) target.search = '';
  return async (text) => {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(chat ? { chat_id: chat, text } : { text, content: text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`webhook answered ${response.status}`);
  };
}

/** Tells an outside service that the monitor is alive. That service raises the alarm when the calls stop. */
export async function ping(url: string): Promise<void> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`answered ${response.status}`);
  } catch (error) {
    log('warn', 'Ping failed', { reason: reason(error) });
  }
}

/** Sends each problem once, repeats it while it lasts, and says when it is over. */
export class Alerts {
  readonly #send: Send | undefined;
  readonly #repeatMs: number;
  readonly #now: () => number;
  readonly #active = new Map<string, { alert: Alert; sentAt: number }>();

  constructor(send: Send | undefined, repeatSeconds: number, now: () => number = Date.now) {
    this.#send = send;
    this.#repeatMs = repeatSeconds * 1_000;
    this.#now = now;
  }

  /** Takes the full list of current problems. Whatever is missing from it counts as solved. */
  async update(current: Alert[]): Promise<void> {
    const keys = new Set(current.map((a) => a.key));
    for (const alert of current) {
      const known = this.#active.get(alert.key);
      const due = !known || known.alert.severity !== alert.severity || this.#now() - known.sentAt >= this.#repeatMs;
      // Marked as sent only on success, so a failed webhook is tried again in the next round.
      if (due && (await this.once(alert))) this.#active.set(alert.key, { alert, sentAt: this.#now() });
    }
    for (const [key, { alert }] of this.#active) {
      if (keys.has(key)) continue;
      if (await this.once({ ...alert, severity: 'info', message: `Resolved: ${alert.message}` })) this.#active.delete(key);
    }
  }

  /** Sends one message without tracking it. Returns whether it was delivered. */
  async once(alert: Alert): Promise<boolean> {
    log(alert.severity === 'critical' ? 'error' : alert.severity === 'warning' ? 'warn' : 'info', alert.message, {
      alert: alert.key,
      severity: alert.severity,
    });
    if (!this.#send) return true;
    try {
      await this.#send(`[${alert.severity.toUpperCase()}] ${alert.message}`);
      return true;
    } catch (error) {
      log('error', 'Alert could not be delivered', { alert: alert.key, reason: reason(error) });
      return false;
    }
  }
}
