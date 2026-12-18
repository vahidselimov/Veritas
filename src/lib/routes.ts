/** The screens and their addresses. They live in the hash, so Back, reload and links work. */

export type Route =
  | { view: 'home' | 'library' | 'history' | 'benchmarks' | 'settings' }
  | { view: 'answer'; id: string }
  | { view: 'document'; id: string; page: number; chunkId: string | null };

const ID = /^[\w-]{1,64}$/;

export function parseRoute(hash: string): Route {
  const [view, id = '', page = '', chunkId = ''] = hash.replace(/^#/, '').split('/');
  if (view === 'library' || view === 'history' || view === 'benchmarks' || view === 'settings') return { view };
  if (view === 'answer' && ID.test(id)) return { view, id };
  if (view === 'document' && ID.test(id)) {
    return { view, id, page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1, chunkId: ID.test(chunkId) ? chunkId : null };
  }
  return { view: 'home' };
}

export const documentHref = (id: string, page = 1, chunkId?: string | null) =>
  `#document/${id}/${page}${chunkId ? `/${chunkId}` : ''}`;
export const answerHref = (id: string) => `#answer/${id}`;
