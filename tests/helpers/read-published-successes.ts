export const successes = (f) =>
  f.load().github.filter((args) => args.includes('state=success'));
