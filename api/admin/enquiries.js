import { verifySessionToken } from '../_lib/auth.js';
import { listEnquiries } from '../_lib/db.js';

export default async function handler(req, res) {
  // No Access-Control-Allow-Origin header: the site's own pages call this from
  // the same address, so no other website needs to. Browsers on other sites are blocked.
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!verifySessionToken(token)) {
    return res.status(401).json({ success: false, message: 'Not authenticated.' });
  }

  const { rows, reason } = await listEnquiries();
  return res.status(200).json({ success: true, enquiries: rows, notice: reason || null });
}
