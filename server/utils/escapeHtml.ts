const HTML_ESCAPES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

/**
 * Makes user text safe to put inside an HTML email.
 * Without it, a message like `<a href="https://evil">Reset your password</a>`
 * would render as a real link in the receiver's inbox, sent from our domain.
 */
export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
