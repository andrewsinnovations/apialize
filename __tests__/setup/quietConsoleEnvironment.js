/**
 * Jest test environment that holds back console output and shows it only for
 * tests that fail.
 *
 * Each test's `console.log` / `info` / `warn` / `error` / `debug` / `trace`
 * output (including what libraries such as Express and Sequelize write, and
 * apialize's pino logger, which `routePinoToConsole.js` sends through the
 * console) is buffered while the test runs. When the test passes the buffer is
 * dropped; when it fails, or a hook fails, the buffer is printed as usual.
 * Output written outside any test (in `beforeAll` / `afterAll`, or at load
 * time) is printed at the end of the file only if something in it failed.
 *
 * Set `JEST_SHOW_CONSOLE=1` to see all output, as Jest normally would.
 */

const { TestEnvironment } = require('jest-environment-node');

const METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'];

class QuietConsoleEnvironment extends TestEnvironment {
  async setup() {
    await super.setup();
    if (process.env.JEST_SHOW_CONSOLE) {
      return;
    }

    const target = this.global.console;
    this.originals = {};
    this.buffer = [];
    this.anyFailure = false;

    for (const method of METHODS) {
      if (typeof target[method] !== 'function') {
        continue;
      }
      this.originals[method] = target[method].bind(target);
      target[method] = (...args) => {
        this.buffer.push([method, args]);
      };
    }
  }

  flush() {
    const entries = this.buffer;
    this.buffer = [];
    for (const [method, args] of entries) {
      this.originals[method](...args);
    }
  }

  handleTestEvent(event) {
    if (!this.buffer) {
      return;
    }

    switch (event.name) {
      case 'test_start':
        // Output from before the test (e.g. beforeAll) stays until the end of
        // the file, so keep it apart from the test's own output.
        this.pending = (this.pending || []).concat(this.buffer);
        this.buffer = [];
        break;
      case 'test_done':
        if (event.test.errors.length > 0) {
          this.anyFailure = true;
          this.flush();
        } else {
          this.buffer = [];
        }
        break;
      case 'hook_failure':
        this.anyFailure = true;
        this.flush();
        break;
      default:
        break;
    }
  }

  async teardown() {
    if (this.buffer) {
      const outsideTests = (this.pending || []).concat(this.buffer);
      this.buffer = this.anyFailure ? outsideTests : [];
      this.flush();
    }
    await super.teardown();
  }
}

module.exports = QuietConsoleEnvironment;
