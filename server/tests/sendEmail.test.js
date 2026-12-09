/**
 * sendEmail picks Gmail SMTP when GMAIL_USER + GMAIL_APP_PASSWORD are set, else Resend.
 * Both are mocked here: nothing is really sent.
 */
const mockSendMail = jest.fn();
const mockCreateTransport = jest.fn(() => ({ sendMail: mockSendMail }));
jest.mock('nodemailer', () => ({
    __esModule: true,
    default: { createTransport: (...args) => mockCreateTransport(...args) },
}));
const mockResendSend = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send: mockResendSend } })) }));

const load = () => {
    let mod;
    jest.isolateModules(() => {
        mod = jest.requireActual('../utils/sendEmail');
    });
    return mod;
};

afterEach(() => {
    process.env.GMAIL_USER = '';
    process.env.GMAIL_APP_PASSWORD = '';
    mockSendMail.mockReset();
    mockResendSend.mockReset();
});

it('uses Gmail when both Gmail settings are set (spaces in the app password are removed)', async () => {
    process.env.GMAIL_USER = 'campusx.mailer@gmail.com';
    process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
    mockSendMail.mockResolvedValue({ messageId: 'm1' });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { default: sendEmail, emailProvider } = load();

    expect(emailProvider()).toBe('gmail');
    await sendEmail({ email: 'student@college.ac.in', otp: '123456' });

    expect(mockCreateTransport).toHaveBeenCalledWith(
        expect.objectContaining({ auth: { user: 'campusx.mailer@gmail.com', pass: 'abcdefghijklmnop' } })
    );
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail).toMatchObject({ from: 'CollegeMart <campusx.mailer@gmail.com>', to: 'student@college.ac.in' });
    expect(mail.text).toContain('123456');
    expect(mockResendSend).not.toHaveBeenCalled();
    console.log.mockRestore();
});

it('falls back to Resend when Gmail is not configured', async () => {
    mockResendSend.mockResolvedValue({ data: { id: 'r1' }, error: null });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { default: sendEmail, emailProvider } = load();

    expect(emailProvider()).toBe('resend');
    await sendEmail({ email: 'student@college.ac.in', subject: 'Hi', text: 'x', html: '<p>x</p>' });
    expect(mockResendSend).toHaveBeenCalledTimes(1);
    expect(mockSendMail).not.toHaveBeenCalled();
    console.log.mockRestore();
});

it('a Gmail failure is thrown to the caller (callers already handle it)', async () => {
    process.env.GMAIL_USER = 'campusx.mailer@gmail.com';
    process.env.GMAIL_APP_PASSWORD = 'abcdefghijklmnop';
    mockSendMail.mockRejectedValue(new Error('Invalid login'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { default: sendEmail } = load();
    await expect(sendEmail({ email: 'a@b.c', otp: '1' })).rejects.toThrow('Invalid login');
    console.error.mockRestore();
});
