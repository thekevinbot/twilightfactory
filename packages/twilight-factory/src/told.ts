// A failure whose message says all there is to say, so a command prints it alone, without a stack trace.
export class Told extends Error {
  override name = 'Told';
}
