// One release as tf keeps it on disk for dirsql (#3397).
export interface Release {
  id: number;
  tag: string;
  name: string | null;
  // The branch or commit GitHub tagged.
  target: string;
  url: string;
  draft: boolean;
  prerelease: boolean;
  createdAt: string;
  publishedAt: string | null;
}
