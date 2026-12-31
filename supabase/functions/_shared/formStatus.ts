// The one wording for a form's status, from entry_forms.requirement.
// The Entry card shows the same word ("required" / "recommended"), so the
// brief and texts never describe a form in their own terms ("asks for").

export type Requirement = "required" | "recommended";

/** "required", or "recommended, not required". */
export function statusPhrase(r: Requirement): string {
  return r === "required" ? "required" : "recommended, not required";
}

/** Words a reworded line must keep, so it can't drop or change the status. */
export function mustKeep(r: Requirement): string[] {
  return r === "required" ? ["required"] : ["recommended", "not required"];
}

/** For one form filed both ways: "required", or "required for entry and recommended for exit". */
export function pairPhrase(entry: Requirement, exit: Requirement): string {
  return entry === exit ? statusPhrase(entry) : `${entry} for entry and ${exit} for exit`;
}
