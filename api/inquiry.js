import {
  createTransporter,
  generateBookingId,
  buildOwnerAlertEmail,
  buildCustomerConfirmationEmail
} from './_lib/email.js';
import { saveEnquiry } from './_lib/db.js';
import { LIMITS, clientIp, hit, waitText } from './_lib/rate-limit.js';

export default async function handler(req, res) {
  // No Access-Control-Allow-Origin header: the site's own pages call this from
  // the same address, so no other website needs to. Browsers on other sites are blocked.
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  try {
    const {
      fullName,
      email,
      phone,
      carType = '',
      place = '',
      message = '',
      website = ''
    } = req.body || {};

    // Hidden box: people never see it, bots fill it in. Pretend it worked, send nothing.
    if (typeof website === 'string' && website.trim() !== '') {
      return res.status(200).json({ success: true, message: 'Thank you! We will contact you soon.' });
    }

    if (!fullName || !phone || !email) {
      return res.status(400).json({
        success: false,
        message: 'Full Name, Phone Number, and Email are required.'
      });
    }

    // Each enquiry sends two real emails (to the owner and to the address typed
    // in). Limits per sender and per typed address stop the form being used to
    // flood either inbox, which would also get the Gmail account locked.
    const ip = clientIp(req);
    const checks = [
      hit(`inq:ip10:${ip}`, LIMITS.inquiryPerIp10m),
      hit(`inq:ipday:${ip}`, LIMITS.inquiryPerIpDay),
      hit(`inq:email:${String(email).trim().toLowerCase()}`, LIMITS.inquiryPerEmailDay),
    ];
    const blocked = checks.find((c) => !c.ok);
    if (blocked) {
      res.setHeader('Retry-After', String(blocked.retryAfter));
      return res.status(429).json({
        success: false,
        message: `Too many requests. Please wait ${waitText(blocked.retryAfter)}, or call us.`
      });
    }

    const bookingId = generateBookingId();
    const submissionTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

    const ownerHtml = buildOwnerAlertEmail({ bookingId, submissionTime, fullName, email, phone, carType, place, message });
    const customerHtml = buildCustomerConfirmationEmail({ bookingId, fullName, carType, place });

    const transporter = createTransporter();

    let mode = 'mock';
    let emailSent = false;
    let emailError = null;

    if (!transporter) {
      console.log(`[MOCK] Enquiry ${bookingId} from ${fullName} (${phone}, ${email}) - Car: ${carType || 'N/A'}, Place: ${place || 'N/A'}`);
    } else {
      const receiver = process.env.NOTIFICATION_RECEIVER || process.env.GMAIL_USER;

      try {
        await transporter.sendMail({
          from: `"Jit Tours and Travels Enquiry System" <${process.env.GMAIL_USER}>`,
          to: receiver,
          subject: `🚘 [NEW ENQUIRY ${bookingId}] ${fullName} — ${carType || 'Any Car'} to ${place || 'Not Specified'}`,
          html: ownerHtml
        });

        await transporter.sendMail({
          from: `"Jit Tours and Travels" <${process.env.GMAIL_USER}>`,
          to: email,
          subject: `We've Received Your Enquiry [${bookingId}] - Jit Tours and Travels`,
          html: customerHtml
        });

        mode = 'live';
        emailSent = true;
      } catch (mailError_) {
        console.error('[GMAIL ERROR]:', mailError_.message);
        mode = 'logged_fallback';
        emailError = mailError_.message;
      }
    }

    // Best-effort — an unconfigured or unreachable database never blocks
    // the customer from getting their confirmation.
    await saveEnquiry({ bookingId, fullName, email, phone, carType, place, message, emailSent });

    return res.status(200).json({
      success: true,
      mode,
      emailSent,
      emailError,
      bookingId,
      message: emailSent ? 'Enquiry submitted! Confirmation email sent.' : 'Enquiry received! Ref: ' + bookingId
    });

  } catch (error) {
    console.error('Error handling enquiry:', error);
    return res.status(500).json({
      success: false,
      message: 'Server error processing enquiry.',
      error: error.message
    });
  }
}
