import { catalog } from './repository.mjs';

// Public callers cannot select the internal approved view or invoke editorial methods.
export function publicCatalog(db) {
  return catalog(db, { communityOnly: true });
}
