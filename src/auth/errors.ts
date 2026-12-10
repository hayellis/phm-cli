/** Authentication failed or no usable login is cached; the user should run `phm-cli login`. */
export class PhmAuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "PhmAuthError";
  }
}
