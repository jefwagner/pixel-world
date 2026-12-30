// Start the demo. Everything else is Rust, in crates/web.

import start from './pixelworld_web.js';

start().catch((error) => {
  // The Rust side shows its own failures. This is for when it can't even load.
  console.error(error);
  const message = document.getElementById('message');
  message.textContent = 'The demo couldn\'t load. Try reloading the page.';
  message.hidden = false;
  document.getElementById('help').hidden = true;
  document.getElementById('demo').hidden = true;
});
