import { Resend } from 'resend';
import { env } from '../config/env';

export interface SendEmailOptions {
    email: string;
    /** Used by the default verification template when no subject/text/html is given. */
    otp?: string;
    subject?: string;
    text?: string;
    html?: string;
}

const sendEmail = async (options: SendEmailOptions) => {
    const resend = new Resend(env.RESEND_API_KEY);

    const { email, otp, subject, text, html } = options;

    const defaultSubject = 'LUMINA_ Email Verification';
    const defaultText = `LUMINA_ Email Verification\n\nYour verification code is:\n\n${otp}\n\nThis code expires in 10 minutes.\n\nIf you did not create this account, ignore this email.`;
    const defaultHtml = `<p>LUMINA_ Email Verification</p><p>Your verification code is: <strong>${otp}</strong></p><p>This code expires in 10 minutes.</p><p>If you did not create this account, ignore this email.</p>`;

    try {
        const data = await resend.emails.send({
            from: env.RESEND_FROM_EMAIL,
            to: [email],
            subject: subject || defaultSubject,
            text: text || defaultText,
            html: html || defaultHtml,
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
