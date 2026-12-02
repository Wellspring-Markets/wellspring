// Only errors authored by the interface may supply their own display text.
export class UserMessage extends Error {}
export function displayMessage(error, fallback) {
  return error instanceof UserMessage ? error.message : fallback;
}
