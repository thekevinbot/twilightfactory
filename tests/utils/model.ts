import { admin } from './github.ts';

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

const message = (stop: string, block: object, delta: object) =>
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
    event('content_block_start', { index: 0, content_block: block }),
    event('content_block_delta', { index: 0, delta }),
    event('content_block_stop', { index: 0 }),
    event('message_delta', {
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: 1 },
    }),
    event('message_stop', {}),
  ].join('');

const stream = (text: string) =>
  message('end_turn', { type: 'text', text: '' }, { type: 'text_delta', text });

interface Call {
  tool: string;
  input: object;
}

const calling = ({ tool, input }: Call, id: string) =>
  message(
    'tool_use',
    { type: 'tool_use', id, name: tool, input: {} },
    { type: 'input_json_delta', partial_json: JSON.stringify(input) },
  );

// WireMock fills in the id, as each call in a conversation needs its own.
const RANDOM_ID = "toolu_{{randomValue type='UUID'}}";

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

// From now on the model answers a message that has `has` in it and not `without` like this: a tool call, or text that
// ends the turn. WireMock prefers its newest answer.
export const answerModel = (
  token: string,
  { has, without }: { has: string; without?: string },
  answer: Call | string,
) =>
  admin('mappings', {
    method: 'POST',
    body: JSON.stringify({
      priority: 1,
      metadata: { token },
      request: {
        method: 'POST',
        urlPathPattern: '/v1/messages',
        headers: { Authorization: { contains: token } },
        bodyPatterns: [
          { contains: has },
          ...(without === undefined ? [] : [{ doesNotContain: without }]),
        ],
      },
      response: {
        status: 200,
        // A model that calls a tool on every turn takes a moment for each.
        fixedDelayMilliseconds: 20,
        ...(typeof answer === 'string'
          ? { body: stream(answer) }
          : {
              body: calling(answer, RANDOM_ID),
              transformers: ['response-template'],
            }),
        headers: { 'content-type': 'text/event-stream' },
      },
    }),
  });

// From now on a conversation that has `has` in it, and none of `without`, makes `calls` one after the other and then ends
// its turn. A call's own `id` shows in the conversation once it is made, so each is made once.
export const scriptModel = (
  token: string,
  { has, without = [] }: { has: string; without?: string[] },
  calls: (Call & { id: string })[],
) =>
  admin('mappings/import', {
    method: 'POST',
    body: JSON.stringify({
      mappings: calls.map((call, i) => ({
        priority: 1,
        metadata: { token },
        request: {
          method: 'POST',
          urlPathPattern: '/v1/messages',
          headers: { Authorization: { contains: token } },
          bodyPatterns: [
            { contains: has },
            ...calls.slice(Math.max(0, i - 1), i).map(({ id }) => ({
              contains: id,
            })),
            ...[...without, call.id].map(text => ({ doesNotContain: text })),
          ],
        },
        response: {
          status: 200,
          body: calling(call, call.id),
          headers: { 'content-type': 'text/event-stream' },
        },
      })),
    }),
  });
