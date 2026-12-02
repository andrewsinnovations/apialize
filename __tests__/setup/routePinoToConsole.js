/**
 * Sends apialize's pino logger output through `console.error` during tests.
 *
 * Pino normally writes straight to file descriptor 2, which bypasses Jest's
 * console, so `quietConsoleEnvironment.js` could not hold it back. Routing it
 * through the console lets a passing test stay quiet while a failing test still
 * shows what was logged. The log lines themselves are unchanged.
 */

jest.mock('pino', () => {
  const actualPino = jest.requireActual('pino');
  const toConsole = {
    write(line) {
      console.error(String(line).trimEnd());
    },
  };

  const pino = (options, _destination) => actualPino(options, toConsole);
  Object.assign(pino, actualPino);
  pino.destination = () => toConsole;
  return pino;
});
