// For an employee whose login isn't linked to a staff entry yet: they see
// only the jobs given to that entry, so until then they see none.
export function NotLinkedNote() {
  return (
    <p role="status" className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/60 dark:text-amber-100">
      You&apos;ll see the jobs given to you here once your login is linked to your staff entry. Ask an admin or the
      owner to link it under Team, Logins &amp; access.
    </p>
  );
}
