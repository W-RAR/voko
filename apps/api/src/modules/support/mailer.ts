// Support messages leave as email and are kept nowhere here. With SUPPORT_PGP_KEY only the person
// holding that key can read them, not the email service that carries them.
import { createMessage, encrypt, readKey, type Key } from 'openpgp';
import { createTransport, type SendMailOptions } from 'nodemailer';
import type { Config } from '../../config.ts';

export interface SupportMessage {
  reference: string;
  message: string;
  email?: string | undefined;
  accountId?: string | undefined;
}

export interface SupportMailer {
  send(message: SupportMessage): Promise<void>;
  /** Tells the operator what failed (src/alerts.ts). */
  alert(text: string): Promise<void>;
}

type Deliver = (mail: SendMailOptions) => Promise<unknown>;

// https://nodemailer.com/smtp/ and, for Proton, https://proton.me/support/smtp-submission
const smtp = (config: Config): Deliver => {
  const transport = createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: true,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
    // All of it inside the browser's 20 s.
    connectionTimeout: 6000,
    greetingTimeout: 6000,
    socketTimeout: 6000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return (mail) => transport.sendMail(mail);
};

/** null when support is off. Throws on a key that can't encrypt, rather than send in the clear. */
export async function createSupportMailer(
  config: Config,
  deliver: Deliver = smtp(config),
): Promise<SupportMailer | null> {
  const to = config.SUPPORT_TO;
  if (!to) return null;
  let key: Key | null = null;
  if (config.SUPPORT_PGP_KEY) {
    try {
      key = await readKey({ armoredKey: Buffer.from(config.SUPPORT_PGP_KEY, 'base64').toString('utf8') });
      if (key.isPrivate()) throw new Error('private');
      await key.getEncryptionKey();
    } catch {
      throw new Error(
        'SUPPORT_PGP_KEY must be a current PGP public key file, base64-encoded (base64 -w0 publickey.asc)',
      );
    }
  }
  const mail = async (subject: string, text: string): Promise<void> => {
    await deliver({
      from: config.SUPPORT_FROM ?? config.SMTP_USER,
      to,
      subject,
      text: key
        ? ((await encrypt({ message: await createMessage({ text }), encryptionKeys: key })) as string)
        : text,
      xMailer: false,
    });
  };
  const site = new URL(config.PUBLIC_ORIGINS[0] ?? 'http://localhost').host;
  return {
    alert: (text) => mail(`Voko errors on ${site}`, `${text}\n\nDetails are in the API's log on the server.`),
    async send({ reference, message, email, accountId }) {
      // The reply address goes in the text: as a header it would travel unencrypted.
      const text = [
        `Reference: ${reference}`,
        `Reply to: ${email ?? 'no address given, no reply possible'}`,
        `Account: ${accountId ?? 'not given'}`,
        '',
        message,
      ].join('\n');
      await mail(`Voko support ${reference}`, text);
    },
  };
}
