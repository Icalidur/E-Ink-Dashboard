// The dashboard: text feeds for e-paper displays. It gets all its data from
// files that people's own PCs push (see sources.js), and has no logins.
//
// Each display has a name, and everything of it is kept apart by that name:
//   /<name>/epaper/<feed>.txt   the feeds it fetches
//   <dataRoot>/<name>/          its data files
//   <name>-epaper.js            what its feeds look like
import express from 'express';
import { createFeeds } from './feeds.js';
import tycho from './tycho-epaper.js';

// Add a new display here.
export const DISPLAYS = [tycho];

export function createApp({ dataRoot, now = () => new Date(), displays = DISPLAYS }) {
  const app = express();
  const names = new Set();
  for (const display of displays) {
    const { name } = display;
    if (!/^[a-z0-9-]+$/.test(name ?? '')) {
      throw new Error(`A display needs a name of small letters, digits and "-", not ${JSON.stringify(name)}`);
    }
    if (names.has(name)) throw new Error(`Two displays are called ${name}`);
    names.add(name);
    app.use(`/${name}/epaper`, createFeeds(display, { dataRoot, now }));
  }
  return app;
}
