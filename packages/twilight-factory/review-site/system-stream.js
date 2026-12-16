// The system tab's reads: one answer from /api/system, then each change from the loop's one stream, `/api/machines`, with no poll (#2536, #2701).

// A browser shuts an EventSource for good on the 503 the review server answers while tf's loop restarts (#2265).
const RETRY_MS = 3000;

export const readSystem = async () => {
  const answer = await fetch('/api/system');
  const body = await answer.json();
  if (!answer.ok) {
    throw new Error(body.error ?? `the system view answered ${answer.status}`);
  }
  return body;
};

// One `/api/machines` stream for the page, shared by every listener: a browser holds six connections to a host, and
// each EventSource keeps one.
const listeners = new Set();
let source;
let last;
const connect = () => {
  source = new EventSource('/api/machines');
  source.addEventListener('message', event => {
    const body = JSON.parse(event.data);
    last = body;
    for (const listener of listeners) {
      listener(body);
    }
  });
  source.addEventListener('error', () => {
    if (source.readyState === EventSource.CLOSED) {
      setTimeout(connect, RETRY_MS);
    }
  });
};

// Calls `listener` with the stream's last message, then each next one, until the returned stop is called.
export const onMachines = listener => {
  listeners.add(listener);
  if (!source) {
    connect();
  } else if (last) {
    listener(last);
  }
  return () => listeners.delete(listener);
};

export const followSystem = onChange =>
  onMachines(({ system }) => {
    if (system) {
      onChange(system);
    }
  });
