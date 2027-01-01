import { Badge, Separator } from "@databricks/appkit-ui/react";
import type { JSX } from "react";

export interface AppHeaderProps {
  /** The name of the app showing the header. */
  title: string;
}

/** The banner every app shows, in the shared brand color. */
export function AppHeader({ title }: AppHeaderProps): JSX.Element {
  return (
    <header className="flex items-center gap-3 bg-(--orchard-brand) px-4 py-3 text-(--orchard-brand-foreground) md:px-6">
      <Badge variant="secondary">Orchard Apps</Badge>
      <Separator orientation="vertical" className="h-5! opacity-40" />
      <h1 className="text-lg font-semibold">{title}</h1>
    </header>
  );
}
