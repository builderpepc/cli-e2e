// Outputs repeated and unique text — used by strict-mode tests
process.stdout.write('--- start ---\n');
process.stdout.write('repeated-text\n');
process.stdout.write('repeated-text\n');
process.stdout.write('unique-text\n');
process.stdout.write('--- end ---\n');

process.stdin.resume();
process.stdin.on('data', () => process.exit(0));
