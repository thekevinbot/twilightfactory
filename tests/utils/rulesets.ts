import { admin } from './github.ts';
import { trainRules } from './train.ts';

// Main's ruleset before trains: it requires the check they replaced, with branches up to date.
export const oldRules = [
  {
    ...trainRules['rulesets.json'][0],
    rules: [
      { type: 'deletion' },
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [{ context: 'Main is green' }],
        },
      },
    ],
  },
];

const mapping = (token: string, body: object) =>
  admin('mappings', {
    method: 'POST',
    body: JSON.stringify({ priority: 1, metadata: { token }, ...body }),
  });

// GitHub's answers to tf rewriting ruleset 1, in order; the last one repeats.
export const answerRulesets = async (
  { token }: { token: string },
  repo: string,
  answers: object[],
) => {
  const headers = { Authorization: { contains: token } };
  await mapping(token, {
    request: { method: 'PATCH', urlPath: `/repos/${repo}`, headers },
    response: { status: 200, jsonBody: {} },
  });
  for (const [index, response] of answers.entries()) {
    await mapping(token, {
      scenarioName: `rulesets-${token}`,
      requiredScenarioState: index === 0 ? 'Started' : `answer ${index}`,
      ...(index < answers.length - 1
        ? { newScenarioState: `answer ${index + 1}` }
        : {}),
      request: { method: 'PUT', urlPath: `/repos/${repo}/rulesets/1`, headers },
      response,
    });
  }
};
