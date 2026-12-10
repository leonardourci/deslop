export const note = (f, head) => JSON.parse(f.git('notes', '--ref=deslop', 'show', head));
