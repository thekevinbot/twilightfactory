import { admin } from './github.ts';

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

const stream = (text: string) =>
  [
    event('message_start', {
      message: {
        id: 'msg_fake',
        type: 'message',
        role: 'assistant',
        model: 'claude-fake',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }),
    event('content_block_start', {
      index: 0,
      content_block: { type: 'text', text: '' },
    }),
    event('content_block_delta', {
      index: 0,
      delta: { type: 'text_delta', text },
    }),
    event('content_block_stop', { index: 0 }),
    event('message_delta', {
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 1 },
    }),
    event('message_stop', {}),
  ].join('');

// The model, as WireMock answers it under the token idleGitHub made, so github.stop() drops it too and
// github.requests() lists its calls. Every message gets `text` back, after `delayMs`: a long one is a model that never
// answers while the spec looks.
export const answeringModel = async (
  token: string,
  { text = 'Done.', delayMs = 0 }: { text?: string; delayMs?: number } = {},
) => {
  await admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: [
        {
          priority: 1,
          metadata: { token },
          request: {
            method: 'POST',
            urlPathPattern: '/v1/messages',
            headers: { Authorization: { contains: token } },
          },
          response: {
            status: 200,
            fixedDelayMilliseconds: delayMs,
            body: stream(text),
            headers: { 'content-type': 'text/event-stream' },
          },
        },
      ],
    }),
  });
  return { ANTHROPIC_AUTH_TOKEN: token };
};
