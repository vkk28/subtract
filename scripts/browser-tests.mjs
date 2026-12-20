import { createServer } from 'node:net';
import { spawn } from 'node:child_process';

const socket = createServer();
socket.listen(0, '127.0.0.1', () => {
  const port = socket.address().port;
  socket.close(() => {
    const child = spawn('playwright', ['test', ...process.argv.slice(2)], {
      stdio: 'inherit', env: { ...process.env, SUBTRACT_TEST_PORT: String(port) },
    });
    child.on('exit', code => { process.exitCode = code ?? 1; });
  });
});
