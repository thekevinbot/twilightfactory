import type { Api } from './api.js';
import * as shape from './shapes.js';
import type { Store } from './store.js';

type Node = shape.IssueNode | shape.PullNode | null | undefined;

// Writes the issues and pull requests a GraphQL read answered, each to its own file.
export const itemFiles = (github: Api, files: Store, at: string) => {
  const pullFiles = async (node: shape.PullNode) => {
    if (node.state !== 'OPEN') {
      return [];
    }
    const known = await files.read<{ headSha: string; files: shape.PullFile[] }>(`pull-requests/${node.number}.json`);
    if (known?.headSha === node.headRefOid && known.files.length > 0) {
      return known.files;
    }
    const listed = await github.pages<shape.ListedFile>(`${at}/pulls/${node.number}/files?per_page=100`);
    return listed.data.map(shape.listedFile);
  };

  const write = async (node: Node) => {
    if (node?.kind === 'Issue') {
      await files.write(`issues/${node.number}.json`, shape.issueFile(node));
    } else if (node?.kind === 'PullRequest') {
      await files.write(`pull-requests/${node.number}.json`, shape.pullFile(node, await pullFiles(node)));
    }
  };

  // Whether any of them is a pull request.
  return async (repository: Record<string, unknown>, numbers: number[]) => {
    const nodes = numbers.map(number => repository[`n${number}`] as Node);
    await Promise.all(nodes.map(write));
    return nodes.some(node => node?.kind === 'PullRequest');
  };
};
