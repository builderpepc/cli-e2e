// Outputs 100 numbered lines then waits — used by scroll tests
for (let i = 1; i <= 100; i++) {
  process.stdout.write(`Line ${String(i).padStart(3, '0')} of 100\n`);
}
process.stdout.write('--- End of scroll output ---\n');

process.stdin.resume();
process.stdin.on('data', () => process.exit(0));
