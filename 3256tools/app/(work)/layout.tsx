import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getWorkUser } from "@/lib/work-auth";
import { Header } from "@/components/header";
import { CompModeProvider } from "@/components/comp-mode";
import { TourRunner } from "@/components/tour";
/** The frame around Work. The workspace itself loads in work/layout.tsx, behind loading.tsx. */
export default async function WorkFrame({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getWorkUser();
  if (!user) redirect("/work/login");
  return (
    <>
      {/* Only the header uses competition mode. Its value changes right after load, and a change
          above a page that is still streaming in makes React throw that page away and redraw it. */}
      <CompModeProvider>
        <Suspense fallback={null}>
          <Header isAdmin={user.role === "admin"} />
        </Suspense>
      </CompModeProvider>
      <main className="flex-1 mx-auto w-full max-w-[1800px] px-4 py-4 sm:py-5 pb-12">
        {children}
      </main>
      <TourRunner />
    </>
  );
}
