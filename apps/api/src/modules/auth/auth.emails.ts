import type { EmailMessage } from '../../lib/mailer';

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function emailLayout(title: string, body: string, linkText: string, link: string): string {
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f2937;max-width:560px;margin:auto;padding:24px">
<h2 style="color:#0f766e">CareBridge</h2><h3>${escapeHtml(title)}</h3><p>${body}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escapeHtml(linkText)}</a></p>
<p style="font-size:12px;color:#6b7280">If the button does not work, copy this link:<br>${escapeHtml(link)}</p></body></html>`;
}

export function verificationEmail(to: string, name: string, link: string): EmailMessage {
  return {
    to,
    subject: 'Verify your CareBridge email address',
    text: `Hi ${name},\n\nConfirm your email address to activate your CareBridge account:\n${link}\n\nThis link expires in 24 hours. If you did not sign up, ignore this email.`,
    html: emailLayout(
      'Verify your email address',
      `Hi ${escapeHtml(name)}, confirm your email address to activate your account. This link expires in 24 hours.`,
      'Verify email',
      link,
    ),
  };
}

export function passwordResetEmail(to: string, name: string, link: string): EmailMessage {
  return {
    to,
    subject: 'Reset your CareBridge password',
    text: `Hi ${name},\n\nUse this link to choose a new password:\n${link}\n\nThis link expires in 1 hour and can be used once. If you did not ask for a reset, ignore this email — your password is unchanged.`,
    html: emailLayout(
      'Reset your password',
      `Hi ${escapeHtml(name)}, use the button below to choose a new password. The link expires in 1 hour and can be used once.`,
      'Reset password',
      link,
    ),
  };
}

export function alreadyRegisteredEmail(to: string, name: string, loginLink: string, resetLink: string): EmailMessage {
  return {
    to,
    subject: 'You already have a CareBridge account',
    text: `Hi ${name},\n\nSomeone (hopefully you) tried to sign up with this email address, but an account already exists.\nSign in: ${loginLink}\nForgot your password? ${resetLink}`,
    html: emailLayout(
      'You already have an account',
      `Hi ${escapeHtml(name)}, someone tried to sign up with this email, but an account already exists. If this was you, sign in instead. Forgot your password? <a href="${escapeHtml(resetLink)}">Reset it</a>.`,
      'Sign in',
      loginLink,
    ),
  };
}
