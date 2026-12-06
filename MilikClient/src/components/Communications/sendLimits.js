// Mirrors the server's per-send cap (COMMS_MAX_RECIPIENTS_PER_SEND, default 2000).
export const MAX_RECIPIENTS_PER_SEND = 2000;
export const RECIPIENT_LIMIT_MESSAGE = `Up to ${MAX_RECIPIENTS_PER_SEND.toLocaleString("en-US")} recipients per send — split it into smaller groups.`;
