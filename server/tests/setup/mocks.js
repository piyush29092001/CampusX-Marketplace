// Replace every external service so tests are fast, free and offline.
// Nothing here sends real email, calls Firebase or calls OpenRouter.

jest.mock('../../utils/sendEmail', () => ({
    __esModule: true,
    default: jest.fn().mockResolvedValue({ data: { id: 'test-email' } }),
}));

jest.mock('firebase-admin/app', () => ({
    getApps: () => [],
    initializeApp: jest.fn(),
}));

jest.mock('firebase-admin/auth', () => {
    const auth = { verifyIdToken: jest.fn() };
    return { getAuth: () => auth };
});

jest.mock('../../ai/services/openRouterService', () => ({
    analyzeListing: jest.fn(),
}));

// The controllers log a lot. Keep test output readable; set DEBUG_TESTS=1 to see logs.
if (!process.env.DEBUG_TESTS) {
    beforeAll(() => {
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });
}
