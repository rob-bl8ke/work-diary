/** Whether the `archived` query param asks for archived artifacts too: ?archived=include. */
export function asksForArchived(value: unknown): boolean {
  return [value].flat().includes('include');
}
