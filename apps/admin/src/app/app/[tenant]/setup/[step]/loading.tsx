import { FormSkeleton } from "@/components/dashboard/skeletons";

// Between steps: the wizard's full-screen frame stays up while the next step
// loads, rather than the dashboard showing through.
export default function Loading() {
  return (
    <div className="fixed inset-0 z-[45] flex bg-background">
      <div className="hidden w-72 shrink-0 border-r bg-sidebar lg:block" />
      <div className="mx-auto w-full max-w-3xl px-4 pt-8 sm:px-8 lg:pt-14">
        <FormSkeleton fields={4} />
      </div>
    </div>
  );
}
