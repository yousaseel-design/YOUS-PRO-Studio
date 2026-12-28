// Breaks the validate <-> tools51/templates import cycle: validate.ts
// registers its validateProject here on load; tools51/templates call it
// through this registry instead of importing validate.ts directly.
import type { Project } from './model.js';

type ProjectValidator = (v: unknown) => Project;
let validator: ProjectValidator | null = null;

export function registerProjectValidator(fn: ProjectValidator): void {
  validator = fn;
}

export function validateProjectViaRegistry(v: unknown): Project {
  if (!validator) {
    throw new Error('project validator not registered (validate.ts not loaded)');
  }
  return validator(v);
}
