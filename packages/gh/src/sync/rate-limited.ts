export class RateLimited extends Error {
  override name = 'RateLimited';
  readonly reset: Date;
  constructor(reset: Date) {
    super(`GitHub rate limit until ${reset.toISOString()}`);
    this.reset = reset;
  }
}
