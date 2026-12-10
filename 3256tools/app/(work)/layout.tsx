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
    <CompModeProvider>
      <Suspense fallback={null}>
        <Header isAdmin={user.role === "admin"} />
      </Suspense>
      <main className="flex-1 mx-auto w-full max-w-[1800px] px-4 py-4 sm:py-5 pb-12">
        {children}
      </main>
      <TourRunner />
    </CompModeProvider>
  );
}
