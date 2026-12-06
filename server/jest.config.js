/** Jest config for the API characterization tests. */
module.exports = {
    testEnvironment: 'node',
    roots: ['<rootDir>/tests'],
    globalSetup: '<rootDir>/tests/setup/globalSetup.js',
    globalTeardown: '<rootDir>/tests/setup/globalTeardown.js',
    setupFiles: ['<rootDir>/tests/setup/env.js'],
    setupFilesAfterEnv: ['<rootDir>/tests/setup/mocks.js', '<rootDir>/tests/setup/db.js'],
    clearMocks: true,
    testTimeout: 30000,
    collectCoverageFrom: ['controllers/**/*.js', 'middleware/**/*.js', 'routes/**/*.js', 'models/**/*.js', 'ai/**/*.js', 'utils/**/*.js'],
};
