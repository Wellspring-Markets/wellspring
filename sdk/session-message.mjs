export const sessionLifetime = 12 * 60 * 60 * 1000;
export function sessionMessage(origin, s) {
  return [origin + ' requests a Wellspring sign-in.', s.address, '',
    (s.scope === 'app' ? 'Sign in to Wellspring.' : 'Sign in to launch on Wellspring.') + ' This signature does not authorize a transaction.',
    '', 'Nonce: ' + s.nonce, 'Issued at: ' + new Date(s.issued).toISOString()].join('\n');
}
