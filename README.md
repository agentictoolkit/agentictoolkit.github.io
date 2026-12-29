# agentictoolkit

A small JavaScript module for code that calls models and tools, and a page that shows how long a retry plan can take.

**Use it: https://agentictoolkit.github.io**

## The module

Copy `toolkit.js` into your project. It has no dependencies.

```js
import { retry, withTimeout, limit, trimMessages } from './toolkit.js';

const run = limit(3); // at most 3 at once
const data = await run(() =>
  retry(() => withTimeout((signal) => fetch(url, { signal }), 5000), { retries: 4, jitter: 'full' }));

const { messages, fits } = trimMessages(history, 8000);
```

| Function | What it does |
|---|---|
| `retry(fn, options)` | Retries with exponential backoff and `full`, `equal` or `none` jitter. Options: `retries`, `base`, `factor`, `max`, `jitter`, `shouldRetry`, `onRetry`, `signal` |
| `withTimeout(fn, ms, { signal })` | Rejects with `TimeoutError` and aborts the signal it gave to `fn` |
| `limit(max)` | Returns `run(fn)`, which keeps to `max` at once, in order |
| `trimMessages(messages, budget, { countTokens })` | Drops the oldest messages, and keeps system messages and tool call pairs |

## Limits

- Token counts are rough estimates unless you pass your own `countTokens`.
- `retry` does not read `Retry-After` headers.
- `withTimeout` can only stop work that listens to the signal.
- The page shows the worst case, where every try runs until its timeout.
- Only retry calls that are safe to repeat.

## Develop

```sh
npm test        # needs Node 20 or later
npm start       # http://localhost:8000
```

There is no build step and there are no dependencies.

## License

MIT
