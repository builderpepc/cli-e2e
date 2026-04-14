import { TerminalSession } from '../src/TerminalSession';
import { platform } from 'os';

async function testClaude() {
  console.log('Starting Claude CLI test...');
  
  // Use a larger terminal for Claude
  const session = new TerminalSession({
    cols: 120,
    rows: 40,
  });

  // On Windows, 'claude' is often a .ps1 or .cmd script.
  // Using powershell -Command ensures it is found in the PATH correctly.
  const command = platform() === 'win32' ? 'powershell.exe' : 'claude';
  const args = platform() === 'win32' ? ['-NoProfile', '-Command', 'claude'] : [];

  console.log(`Executing: ${command} ${args.join(' ')}`);

  try {
    // Start session
    await session.start(command, args);

    console.log('Waiting for Claude startup message...');
    // Verify version string (e.g., "Claude Code v0.2.29")
    await session.waitForRegex(/Claude Code v\d+\.\d+\.\d+/, 15000);
    console.log('Claude started successfully!');

    console.log('Typing "/exit"...');
    session.write('/exit');
    session.pressKey('enter');

    console.log('Waiting for Claude to exit...');
    await session.waitForExit(10000);
    console.log('Claude exited successfully!');

    console.log('Test Passed!');
  } catch (err: any) {
    console.error('Test Failed:', err.message);
    process.exit(1);
  } finally {
    session.close();
  }
}

testClaude();
