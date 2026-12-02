// The public deployment example has no access to a signer or state store.
export default function handler(_req, res) {
  res.statusCode = 503;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({status: 'disabled'}));
}
