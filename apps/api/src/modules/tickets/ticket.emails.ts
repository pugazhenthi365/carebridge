import { TICKET_STATUS_LABELS, type TicketStatus } from '@carebridge/shared';
import type { JobPayloads } from '../../jobs/queue';
import { emailLayout, escapeHtml } from '../auth/auth.emails';

/**
 * Customer-facing ticket emails. Every function receives ONLY public data:
 * callers pass the body of a PUBLIC_REPLY, never an internal note, and no
 * function here accepts assignee, team or internal fields.
 */
type Email = JobPayloads['email.send'];

interface TicketRef {
  orgName: string;
  number: number;
  subject: string;
  link: string;
}

const paragraphs = (text: string) => escapeHtml(text).replace(/\n/g, '<br>');

export function ticketReceivedEmail(to: string, name: string, t: TicketRef): Email {
  return {
    to,
    subject: `[${t.orgName}] We received your request #${t.number}: ${t.subject}`,
    text: `Hi ${name},\n\nThanks for contacting ${t.orgName}. Your request #${t.number} ("${t.subject}") has been received and our team will reply soon.\n\nView it any time: ${t.link}`,
    html: emailLayout(`Request #${t.number} received`, `Hi ${escapeHtml(name)}, thanks for contacting ${escapeHtml(t.orgName)}. Your request <b>${escapeHtml(t.subject)}</b> has been received and our team will reply soon.`, 'View request', t.link),
  };
}

export function ticketOpenedForYouEmail(to: string, name: string, t: TicketRef, firstMessage: string): Email {
  return {
    to,
    subject: `[${t.orgName}] Ticket #${t.number} opened for you: ${t.subject}`,
    text: `Hi ${name},\n\n${t.orgName} support opened ticket #${t.number} for you:\n\n${firstMessage}\n\nView and reply: ${t.link}`,
    html: emailLayout(`Ticket #${t.number} opened`, `Hi ${escapeHtml(name)}, ${escapeHtml(t.orgName)} support opened a ticket for you:<br><br>${paragraphs(firstMessage)}`, 'View ticket', t.link),
  };
}

export function staffReplyEmail(to: string, name: string, t: TicketRef, agentName: string, publicReply: string): Email {
  return {
    to,
    subject: `[${t.orgName}] Re: #${t.number} ${t.subject}`,
    text: `Hi ${name},\n\n${agentName} replied to your request #${t.number}:\n\n${publicReply}\n\nReply or view the conversation: ${t.link}`,
    html: emailLayout(`New reply on #${t.number}`, `Hi ${escapeHtml(name)}, ${escapeHtml(agentName)} replied:<br><br>${paragraphs(publicReply)}`, 'View conversation', t.link),
  };
}

export function statusChangedEmail(to: string, name: string, t: TicketRef, status: TicketStatus): Email {
  const label = TICKET_STATUS_LABELS[status];
  const extra = status === 'RESOLVED' ? ' If anything is still not working, just reply and we will pick it up again.' : '';
  return {
    to,
    subject: `[${t.orgName}] #${t.number} is now ${label}`,
    text: `Hi ${name},\n\nYour request #${t.number} ("${t.subject}") is now ${label}.${extra}\n\n${t.link}`,
    html: emailLayout(`#${t.number} is now ${label}`, `Hi ${escapeHtml(name)}, your request <b>${escapeHtml(t.subject)}</b> is now <b>${escapeHtml(label)}</b>.${escapeHtml(extra)}`, 'View request', t.link),
  };
}
