import { Resend } from 'resend';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env';

export interface SendEmailOptions {
    email: string;
    /** Used by the default verification template when no subject/text/html is given. */
    otp?: string;
    subject?: string;
    text?: string;
    html?: string;
    /** Page where the user can stop these emails. Sent as a List-Unsubscribe header (helps inbox placement). */
    unsubscribeUrl?: string;
}

/**
 * Two providers, chosen by configuration:
 * - Gmail SMTP when GMAIL_USER and GMAIL_APP_PASSWORD are set. Gmail can mail any address
 *   without owning a domain (about 500 emails/day), so every user gets their emails.
 * - Resend otherwise (as before). Without a verified domain, Resend only delivers to the
 *   account owner's own address.
 * Callers do not change: they call sendEmail() exactly as before.
 */

let gmail: Transporter | null = null;
/** One reusable SMTP connection setup per server instance. */
const gmailTransport = (): Transporter => {
    if (!gmail) {
        gmail = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD },
        });
    }
    return gmail;
};

export const emailProvider = (): 'gmail' | 'resend' => (env.GMAIL_USER && env.GMAIL_APP_PASSWORD ? 'gmail' : 'resend');

const sendEmail = async (options: SendEmailOptions) => {
    const { email, otp, subject, text, html, unsubscribeUrl } = options;

    const defaultSubject = 'Your CollegeMart verification code';
    const defaultText = `CollegeMart Email Verification\n\nYour verification code is:\n\n${otp}\n\nThis code expires in 10 minutes.\n\nIf you did not create this account, ignore this email.`;
    const defaultHtml = `<p>CollegeMart Email Verification</p><p>Your verification code is: <strong>${otp}</strong></p><p>This code expires in 10 minutes.</p><p>If you did not create this account, ignore this email.</p>`;

    const message = {
        subject: subject || defaultSubject,
        text: text || defaultText,
        html: html || defaultHtml,
    };

    if (emailProvider() === 'gmail') {
        try {
            const info = await gmailTransport().sendMail({
                from: `CollegeMart <${env.GMAIL_USER}>`,
                to: email,
                ...message,
                ...(unsubscribeUrl ? { list: { unsubscribe: unsubscribeUrl } } : {}),
            });
            console.log(`Email sent via Gmail. Message ID: ${info.messageId}`);
            return { data: { id: info.messageId }, error: null };
        } catch (error) {
            console.error('Error sending email via Gmail:', (error as Error).message);
            throw error;
        }
    }

    const resend = new Resend(env.RESEND_API_KEY);
    try {
        const data = await resend.emails.send({
            from: env.RESEND_FROM_EMAIL,
            to: [email],
            ...message,
            ...(unsubscribeUrl ? { headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>` } } : {}),
        });

        if (data.error) {
            throw new Error(`Resend Error: ${data.error.message || JSON.stringify(data.error)}`);
        }

        console.log(`Email sent to ${email} via Resend. Message ID: ${data.data?.id}`);
        return data;
    } catch (error) {
        console.error('Error sending email via Resend:', error);
        throw error;
    }
};

export default sendEmail;
