// Detached background process started by spawnBackgroundCheck: refreshes the update-check cache.
import { refreshCache } from "./update.js";

const configDir = process.argv[2];
if (configDir) await refreshCache(configDir).catch(() => undefined);
