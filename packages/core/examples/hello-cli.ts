import * as readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

console.log('Welcome to the CLI E2E Test!');
rl.question('What is your name? ', (name) => {
  console.log(`\x1b[32mHello, ${name}!\x1b[0m`); // Using green color
  console.log('Testing complete.');
  rl.close();
});
