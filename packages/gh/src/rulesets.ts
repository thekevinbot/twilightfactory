export interface RulesetRule {
  type: string;
  parameters?: Record<string, unknown>;
}

// One of the repository's rulesets as GitHub's detail read gives it, `rules` included.
export interface Ruleset {
  id: number;
  name: string;
  target?: string;
  source_type?: string;
  enforcement: string;
  conditions?: { ref_name?: { include?: string[]; exclude?: string[] } };
  bypass_actors?: unknown[];
  rules?: RulesetRule[];
  updated_at?: string;
}
