module.exports = {
  // Console output is shown only for failing tests; JEST_SHOW_CONSOLE=1 shows all.
  testEnvironment: '<rootDir>/__tests__/setup/quietConsoleEnvironment.js',
  setupFilesAfterEnv: ['<rootDir>/__tests__/setup/routePinoToConsole.js'],
  testMatch: ['**/__tests__/**/*.test.js', '**/?(*.)+(spec|test).js'],
  testPathIgnorePatterns: ['/node_modules/', '/__tests__/fixtures/(?!.*\\.test\\.js$).*\\.js$'],
  collectCoverageFrom: ['src/**/*.js', '!**/node_modules/**', '!**/__tests__/**'],
};
