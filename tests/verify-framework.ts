import { TerminalSession } from '../src/TerminalSession';
import path from 'path';

async function runTest() {
  console.log('Starting E2E test...');
  const session = new TerminalSession({
    cols: 80,
    rows: 24,
  });

  const cliPath = path.resolve('examples/hello-cli.ts');
  const tsNodePath = path.resolve('node_modules/ts-node/dist/bin.js');
  const command = process.execPath;
  const args = [tsNodePath, cliPath];

  console.log(`Running command: ${command} ${args.join(' ')}`);

  await session.start(command, args);

  console.log('Waiting for initial prompt...');
  await session.waitForText('Welcome to the CLI E2E Test!');
  await session.waitForText('What is your name?');

  console.log('Entering name "Gemini"...');
  session.write('Gemini');
  session.pressKey('enter');

  console.log('Waiting for response...');
  await session.waitForRegex(/Hello, Gemini!/);
  await session.waitForText('Testing complete.');

  console.log('All tests passed!');
  session.close();
}

runTest().catch((err) => {
  console.error('Test failed:', err.message);
  process.exit(1);
});
