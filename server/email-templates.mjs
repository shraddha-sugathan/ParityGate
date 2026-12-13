function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(minutes) {
  const mins = Math.max(1, Math.round(Number(minutes) || 30));
  if (mins === 1) return '1 minute';
  if (mins % 60 === 0 && mins >= 60) {
    const hours = mins / 60;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return `${mins} minutes`;
}

function renderEmailShell({ preheader, eyebrow, heading, intro, ctaLabel, ctaUrl, expiryLabel, ignoreNotice }) {
  const safePreheader = escapeHtml(preheader);
  const safeEyebrow = escapeHtml(eyebrow);
  const safeHeading = escapeHtml(heading);
  const safeIntro = escapeHtml(intro);
  const safeCtaLabel = escapeHtml(ctaLabel);
  const safeUrl = escapeHtml(ctaUrl);
  const safeExpiry = escapeHtml(expiryLabel);
  const safeIgnore = escapeHtml(ignoreNotice);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#0b1220;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e6ecf8;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0b1220;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#111a2e;border:1px solid #243456;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;border-bottom:1px solid #1e2c4a;background-color:#0e1628;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="font-size:15px;font-weight:700;letter-spacing:0.14em;color:#ffffff;">
                    PARITY
                  </td>
                  <td align="right" style="font-size:10px;font-weight:600;letter-spacing:0.16em;color:#8fa6d4;">
                    ${safeEyebrow}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 28px 24px;">
              <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700;color:#ffffff;">
                ${safeHeading}
              </h1>
              <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#c7d3ea;">
                ${safeIntro}
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;">
                <tr>
                  <td align="center" bgcolor="#e53935" style="border-radius:8px;background-color:#e53935;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:14px;font-weight:700;letter-spacing:0.04em;color:#ffffff;text-decoration:none;border-radius:8px;">
                      ${safeCtaLabel}
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 16px;font-size:13px;line-height:1.55;color:#9fb2d6;">
                <strong style="color:#e6ecf8;">Link expiration:</strong> ${safeExpiry}
              </p>
              <div style="margin:0 0 20px;padding:14px 16px;background-color:#0b1220;border:1px solid #223252;border-radius:8px;">
                <p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#8fa6d4;">
                  If the button above does not work, copy and paste this link into your browser:
                </p>
                <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;color:#9cc2ff;">
                  <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#9cc2ff;text-decoration:underline;">${safeUrl}</a>
                </p>
              </div>
              <p style="margin:0;font-size:13px;line-height:1.55;color:#8fa2c4;">
                ${safeIgnore}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;border-top:1px solid #1e2c4a;background-color:#0e1628;font-size:12px;line-height:1.5;color:#7386aa;">
              Sent by Parity. This is an automated security notification; please do not reply to this message.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildVerificationEmail({ verificationUrl, expiryMinutes = 30 }) {
  const duration = formatDuration(expiryMinutes);
  const subject = 'Verify your email address — Parity';
  const html = renderEmailShell({
    preheader: `Verify your Parity email address. This link expires in ${duration}.`,
    eyebrow: 'EMAIL VERIFICATION',
    heading: 'Verify your email address',
    intro:
      'You received this email because a new Parity account was registered using this email address. Confirm your email address below to activate your account and sign in.',
    ctaLabel: 'Verify Email Address',
    ctaUrl: verificationUrl,
    expiryLabel: `This single-use verification link expires in ${duration}.`,
    ignoreNotice:
      'If you did not create a Parity account, you can safely ignore this email. No account will be activated without verification.',
  });

  const text = [
    'PARITY — Verify your email address',
    '',
    'You received this email because a new Parity account was registered using this email address.',
    'Open the link below to verify your email address and activate your account:',
    '',
    verificationUrl,
    '',
    `This single-use verification link expires in ${duration}.`,
    '',
    'If you did not create a Parity account, you can safely ignore this email.',
  ].join('\n');

  return { subject, html, text };
}

export function buildPasswordResetEmail({ resetUrl, expiryMinutes = 30 }) {
  const duration = formatDuration(expiryMinutes);
  const subject = 'Reset your Parity password';
  const html = renderEmailShell({
    preheader: `Reset your Parity password. This link expires in ${duration}.`,
    eyebrow: 'PASSWORD RESET',
    heading: 'Reset your Parity password',
    intro:
      'We received a request to reset the password for your Parity account. Use the button below to choose a new password.',
    ctaLabel: 'Reset Password',
    ctaUrl: resetUrl,
    expiryLabel: `This single-use reset link expires in ${duration}.`,
    ignoreNotice:
      'If you did not request a password reset, you can safely ignore this email. Your existing password remains unchanged.',
  });

  const text = [
    'PARITY — Reset your password',
    '',
    'We received a request to reset the password for your Parity account.',
    'Open the link below to choose a new password:',
    '',
    resetUrl,
    '',
    `This single-use reset link expires in ${duration}.`,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  return { subject, html, text };
}
