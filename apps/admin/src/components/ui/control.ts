// The look every text-like form control shares, so an input, a dropdown and a
// text box sit together as one set. Height is added per control: single-line
// controls are all h-11 (44px, a comfortable touch target).
export const controlClass =
  "w-full min-w-0 rounded-lg border border-field-border bg-transparent px-2.5 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
