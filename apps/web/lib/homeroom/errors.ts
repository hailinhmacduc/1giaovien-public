/** Typed errors for homeroom services, mapped to HTTP status by route handlers. */
export class HomeroomUnauthorizedError extends Error {
  constructor() {
    super("Homeroom action requires authentication");
    this.name = "HomeroomUnauthorizedError";
  }
}

export class HomeroomNoOrganizationError extends Error {
  constructor() {
    super("Caller has no organization membership");
    this.name = "HomeroomNoOrganizationError";
  }
}

export class HomeroomForbiddenError extends Error {
  constructor(message = "Not allowed to manage this class") {
    super(message);
    this.name = "HomeroomForbiddenError";
  }
}

export class HomeroomNotFoundError extends Error {
  constructor(message = "Homeroom resource not found") {
    super(message);
    this.name = "HomeroomNotFoundError";
  }
}

export class HomeroomValidationError extends Error {
  constructor(public readonly issues: unknown) {
    super("Homeroom input validation failed");
    this.name = "HomeroomValidationError";
  }
}
