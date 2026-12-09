import { isAdminConfigured, verifyCredentials, createSessionToken } from '../_lib/auth.js';
import { LIMITS, clientIp, hit, peek, reset, waitText } from '../_lib/rate-limit.js';

export default async function handler(req, res) {
  // No Access-Control-Allow-Origin header: the site's own pages call this from
  // the same address, so no other website needs to. Browsers on other sites are blocked.
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  if (!isAdminConfigured()) {
    return res.status(503).json({
      success: false,
      message: 'Admin login is not set up yet. Add ADMIN_USERNAME, ADMIN_PASSWORD, and ADMIN_SESSION_SECRET to your environment variables.'
    });
  }

  // 5 wrong tries per 15 minutes from one address, 20 from everyone together.
  // Checked before the password, so a blocked guess learns nothing.
  const ipKey = `login:ip:${clientIp(req)}`;
  const limits = [
    [ipKey, LIMITS.loginPerIp],
    ['login:all', LIMITS.loginAll],
  ];
  const gate = limits.map(([k, l]) => peek(k, l)).find((g) => !g.ok);
  if (gate) {
    res.setHeader('Retry-After', String(gate.retryAfter));
    return res.status(429).json({
      success: false,
      message: `Too many wrong tries. Wait ${waitText(gate.retryAfter)} and try again.`
    });
  }

  const { username, password } = req.body || {};

  if (!verifyCredentials(username, password)) {
    for (const [k, l] of limits) hit(k, l);
    return res.status(401).json({ success: false, message: 'Incorrect username or password.' });
  }
  reset(ipKey);

  const token = createSessionToken(username);
  return res.status(200).json({ success: true, token });
}
