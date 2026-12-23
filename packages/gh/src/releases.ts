import type { Octokit } from '@octokit/rest';

const split = (repo: string) => {
  const [owner = '', name = ''] = repo.split('/');
  return { owner, repo: name };
};

export const createRelease = async (github: Octokit, repo: string, tag: string, sha: string): Promise<string> => {
  const { data } = await github.rest.repos.createRelease({
    ...split(repo),
    tag_name: tag,
    target_commitish: sha,
    name: tag,
    generate_release_notes: true,
  });
  return data.html_url;
};
