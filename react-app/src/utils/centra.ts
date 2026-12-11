import {
  CE_HARDSHIP_EXCEPTION_AUTHORITY,
  CE_HARDSHIP_EXCEPTION_LABEL,
  CE_HARDSHIP_KIND_LABELS,
  type CeHardshipKindCode,
} from "shared-types";

import { BLANK_VALUE } from "@/consts";

import { removeUnderscoresAndCapitalize } from "./textHelpers";

export function isCeHardshipException(authority?: string | null): boolean {
  return authority === CE_HARDSHIP_EXCEPTION_AUTHORITY;
}

/** Package Details. Missing authorities stay empty so other package types render unchanged. */
export function formatPackageAuthorityLabel(authority?: string | null): string | null | undefined {
  if (isCeHardshipException(authority)) return CE_HARDSHIP_EXCEPTION_LABEL;
  return authority;
}

/** SPAs grid Authority column. Non-CEntra values keep the existing display helper. */
export function formatSpaGridAuthority(authority?: string | null): string {
  if (!authority) return BLANK_VALUE;
  if (isCeHardshipException(authority)) return CE_HARDSHIP_EXCEPTION_LABEL;
  return removeUnderscoresAndCapitalize(authority);
}

export function formatHardshipKindLabel(kind?: string | null): string {
  if (!kind) return BLANK_VALUE;
  if (Object.prototype.hasOwnProperty.call(CE_HARDSHIP_KIND_LABELS, kind)) {
    return CE_HARDSHIP_KIND_LABELS[kind as CeHardshipKindCode];
  }
  return BLANK_VALUE;
}

type CentraRecord = {
  hardshipKind?: string | null;
  draft?: { data?: Record<string, unknown> | null } | null;
};

export function readCentraHardshipKind(record: CentraRecord): string | undefined {
  if (record.hardshipKind) return record.hardshipKind;
  const draftKind = record.draft?.data?.hardshipKind;
  return typeof draftKind === "string" && draftKind.trim() ? draftKind : undefined;
}
