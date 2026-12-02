import { PageHead } from "@/components/fab-ui";
import { TutorialList } from "@/components/tutorials";

export const metadata = { title: "Tutorials · 3256 Tools" };

/** Optional guided tours, one per area of the app (lib/tours.ts); a long one lists its sections. */
export default function LearnPage() {
  return (
    <>
      <PageHead eyebrow="Help" title="Tutorials" />
      <TutorialList />
    </>
  );
}
