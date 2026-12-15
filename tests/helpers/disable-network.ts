globalThis.fetch = () => Promise.reject(new Error('Network disabled in scratch repos'))
