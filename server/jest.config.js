/** Jest config for the API characterization tests. */
module.exports = {
    testEnvironment: 'node',
    // App code is TypeScript. ts-jest only transpiles here (fast);
    // type errors are caught separately by `npm run typecheck`.
    transform: { '^.+\\.ts$': ['ts-jest', { diagnostics: false }] },
    moduleFileExtensions: ['ts', 'js', 'json'],
    roots: ['<rootDir>/tests'],
    globalSetup: '<rootDir>/tests/setup/globalSetup.js',
    globalTeardown: '<rootDir>/tests/setup/globalTeardown.js',
    setupFiles: ['<rootDir>/tests/setup/env.js'],
    setupFilesAfterEnv: ['<rootDir>/tests/setup/mocks.js', '<rootDir>/tests/setup/db.js'],
    clearMocks: true,
    testTimeout: 30000,
    collectCoverageFrom: [
        'controllers/**/*.ts',
        'middleware/**/*.ts',
        'routes/**/*.ts',
        'models/**/*.ts',
        'ai/**/*.ts',
        'utils/**/*.ts',
        'validation/**/*.ts',
    ],
};
