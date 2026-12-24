export interface SmsProvider {
  /** Rejects if the message could not be handed over for delivery. */
  send(phone: string, text: string): Promise<void>;
}

// For development only: the code can be read in the server log.
const consoleProvider: SmsProvider = {
  async send(phone, text) {
    console.log(`[SMS to ${phone}] ${text}`);
  },
};

/** Null unless a provider is chosen, so codes are never logged by accident. */
export function getSmsProvider(): SmsProvider | null {
  return process.env.SMS_PROVIDER === "console" ? consoleProvider : null;
}
