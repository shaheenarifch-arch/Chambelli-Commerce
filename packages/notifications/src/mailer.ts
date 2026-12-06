/**
 * Sends one email through Brevo's transactional API (https://developers.brevo.com/reference/sendtransacemail).
 * Set BREVO_API_KEY to turn emails on. Until then nothing is sent and nothing is marked sent.
 * Help: docs/ORDER-EMAILS.md
 */
export interface MailConfig {
  apiKey: string;
  fromEmail: string;
  fromName: string;
  replyTo: string;
}

export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const fromEmail = (env.MAIL_FROM_EMAIL ?? "").trim() || "agents@getservices.ai";
  return {
    apiKey: (env.BREVO_API_KEY ?? "").trim(),
    fromEmail,
    fromName: (env.MAIL_FROM_NAME ?? "").trim() || "Chambelli",
    replyTo: (env.MAIL_REPLY_TO ?? "").trim() || fromEmail,
  };
}

export const mailConfigured = (c: MailConfig = mailConfig()) => c.apiKey.length > 0;

export interface Email {
  to: string;
  toName?: string | null;
  /** Shown as the sender's name, e.g. the store's name. Falls back to MAIL_FROM_NAME. */
  fromName?: string;
  subject: string;
  html: string;
  text: string;
  tag?: string;
}

export async function sendEmail(
  email: Email,
  c: MailConfig = mailConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ messageId: string | null }> {
  if (!mailConfigured(c)) throw new Error("MAIL_NOT_CONFIGURED");
  const r = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": c.apiKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: { email: c.fromEmail, name: email.fromName || c.fromName },
      to: [{ email: email.to, ...(email.toName ? { name: email.toName } : {}) }],
      replyTo: { email: c.replyTo },
      subject: email.subject,
      htmlContent: email.html,
      textContent: email.text,
      ...(email.tag ? { tags: [email.tag] } : {}),
    }),
  });
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new Error(`MAIL_SEND_FAILED_${r.status}${body?.message ? `: ${body.message}` : ""}`);
  }
  const body = (await r.json().catch(() => ({}))) as { messageId?: string };
  return { messageId: body.messageId ?? null };
}
