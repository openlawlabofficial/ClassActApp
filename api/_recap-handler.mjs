import { handleRecapRequest } from '../server.mjs';

// Serverless routes share the Node server's proxy and token validation.
export default async function recapHandler(req, res) {
  const handled = await handleRecapRequest(req, res);
  if (handled === false) {
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found.' }));
  }
}
