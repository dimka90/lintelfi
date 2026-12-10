import { bundledBlueprint } from "./blueprint.generated.js";

/** Plutus language version used by all LintelFi on-chain validators. */
export const LANGUAGE_VERSION = "V3" as const;

/** Shape of the CIP-57 blueprint produced by `aiken build`. */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** Compiled validators required by the LintelFi off-chain library. */
export type LintelValidators = {
  /** Delegated withdraw-0 protocol policy (`publish` + `withdraw`). */
  lintelPolicy: string;
  /** Single-deployment Invoice NFT multivalidator (`mint` + `spend`). */
  invoiceEscrow: string;
};

/**
 * Look up a validator's compiled CBOR code in a CIP-57 blueprint by its
 * `<validator>.<purpose>` suffix so module renaming never breaks lookups.
 */
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

/** Extract LintelFi's custom validators from a CIP-57 blueprint. */
export function getLintelValidators(blueprint: Blueprint): LintelValidators {
  return {
    lintelPolicy: findValidator(blueprint, "lintel_policy.withdraw"),
    invoiceEscrow: findValidator(blueprint, "invoice_escrow.spend"),
  };
}

/** The blueprint inlined at build time, or null if none was bundled. */
export { bundledBlueprint };

/** Whether a CIP-57 blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

/** Return the bundled LintelFi validators or throw an actionable message. */
export function getBundledValidators(): LintelValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run `just build-off-chain`.",
    );
  }
  return getLintelValidators(bundledBlueprint);
}
