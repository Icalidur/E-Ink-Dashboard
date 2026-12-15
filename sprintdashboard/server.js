import path from 'node:path';
import { createApp, DISPLAYS } from './app.js';

const PORT = process.env.PORT || 3000;
// Mount this to a volume in production.
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');

createApp({ dataRoot: DATA_DIR }).listen(PORT, () => {
  for (const { name } of DISPLAYS) console.log(`Sprint Dashboard running at http://localhost:${PORT}/${name}/epaper/`);
});
